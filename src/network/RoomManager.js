import Peer from 'peerjs';
import { EMOJI_SPAM_POOL, GameEngine } from '../game/GameEngine';

const PEER_PREFIX = 'toripeli-v1-room-';
const LOCAL_CHANNEL_NAME = 'toripeli-local-rooms-v1';
const LOCAL_PROBE_TIMEOUT_MS = 280;
const HOST_SIGNAL_TIMEOUT_MS = 7000;
const JOIN_SIGNAL_TIMEOUT_MS = 7000;
const JOIN_ATTEMPT_TIMEOUT_MS = 7500;
const JOIN_RESEND_DELAY_MS = 2500;
const PEER_UNAVAILABLE_RETRY_DELAY_MS = 900;
const MAX_JOIN_ATTEMPTS = 2;
const MAX_UNAVAILABLE_RETRIES = 1;
const MAX_CODE_ATTEMPTS = 6;

// Verified dual-stack (IPv4 + IPv6) STUN servers across independent providers & ports.
// Explicitly overrides PeerJS defaults to drop defunct *.turn.peerjs.com entries.
const PEER_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
];

const FATAL_HOST_PEER_ERRORS = new Set([
    'unavailable-id',
    'invalid-id',
    'invalid-key',
    'ssl-unavailable',
    'browser-incompatible'
]);

function createPeerOptions ()
{
    return {
        debug: 0,
        config: {
            iceServers: PEER_ICE_SERVERS.map((entry) => ({ ...entry })),
            iceCandidatePoolSize: 4
        }
    };
}

function createId ()
{
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    {
        return crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function generateRoomCode ()
{
    return String(Math.floor(100 + Math.random() * 900));
}

function sanitizeName (rawName)
{
    return String(rawName ?? '').trim().slice(0, 20);
}

export class RoomManager
{
    constructor ()
    {
        this.peer = null;
        this.hostConnection = null;
        this.peerConnections = new Map(); // playerId -> DataConnection
        this.localPlayerIds = new Set();  // playerIds connected via BroadcastChannel
        this.channel = null;
        this.engine = null; // Host-only authoritative GameEngine

        this.code = null;
        this.role = null; // 'host' | 'player'
        this.mode = null; // 'online' | 'local'
        this.localPlayerId = null;
        this.currentState = null;

        this._hostReconnectTimer = null;
        this._hostReconnectAttempts = 0;
        this._hostReconnectFatal = false;

        this.listeners = {
            state: new Set(),
            roomClosed: new Set(),
            notice: new Set(),
            emojiRain: new Set()
        };

        this._boundUnload = () => this.leaveRoom(true);
        this._boundNetworkOnline = () => this._maybeReconnectHostPeer();
        this._boundVisibilityChange = () =>
        {
            if (typeof document !== 'undefined' && document.visibilityState === 'visible')
            {
                this._maybeReconnectHostPeer();
            }
        };

        if (typeof window !== 'undefined')
        {
            window.addEventListener('beforeunload', this._boundUnload);
            window.addEventListener('online', this._boundNetworkOnline);
        }
        if (typeof document !== 'undefined')
        {
            document.addEventListener('visibilitychange', this._boundVisibilityChange);
        }
    }

    on (eventName, callback)
    {
        const bucket = this.listeners[eventName];
        if (bucket)
        {
            bucket.add(callback);
        }
        return () => this.off(eventName, callback);
    }

    off (eventName, callback)
    {
        const bucket = this.listeners[eventName];
        if (bucket)
        {
            bucket.delete(callback);
        }
    }

    _emit (eventName, payload)
    {
        const bucket = this.listeners[eventName];
        if (!bucket)
        {
            return;
        }
        for (const cb of bucket)
        {
            try
            {
                cb(payload);
            }
            catch (err)
            {
                console.error(`[RoomManager] Listener error for "${eventName}":`, err);
            }
        }
    }

    getState ()
    {
        return this.currentState;
    }

    /**
     * Host creates a new room WITHOUT needing a name. Host does not play.
     */
    async createRoomAsHost ()
    {
        this.leaveRoom(false);

        this.role = 'host';
        this.engine = new GameEngine({
            onStateChange: () => this._broadcastHostState()
        });

        let attempt = 0;
        let lastCode = null;

        while (attempt < MAX_CODE_ATTEMPTS)
        {
            attempt += 1;
            const candidateCode = generateRoomCode();
            lastCode = candidateCode;

            const existingLocal = await this._probeLocalRoom(candidateCode);
            if (existingLocal)
            {
                continue;
            }

            const result = await this._tryRegisterHostPeer(candidateCode);
            if (result.status === 'open')
            {
                this.code = candidateCode;
                this.mode = 'online';
                this.peer = result.peer;
                this._bindHostPeerEvents(this.peer);
                this._bindHostLocalChannel();
                this._broadcastHostState();
                return this.currentState;
            }

            if (result.status === 'unavailable-id')
            {
                continue;
            }

            // Offline fallback: local multi-tab room
            this.code = candidateCode;
            this.mode = 'local';
            this._bindHostLocalChannel();
            this._broadcastHostState();
            return this.currentState;
        }

        this.code = lastCode || generateRoomCode();
        this.mode = 'local';
        this._bindHostLocalChannel();
        this._broadcastHostState();
        return this.currentState;
    }

    /**
     * Player joins a live room (waiting OR ongoing).
     */
    async joinRoom (rawCode, rawName)
    {
        const name = sanitizeName(rawName);
        if (!name)
        {
            throw new Error('Please enter your name first.');
        }

        const code = String(rawCode ?? '').trim();
        if (!/^\d{3}$/.test(code))
        {
            throw new Error('Please enter a valid 3-digit room code.');
        }

        this.leaveRoom(false);

        this.role = 'player';
        this.code = code;
        this.localPlayerId = createId();

        // 1) Fast local check via BroadcastChannel
        const localAck = await this._probeLocalRoom(code);
        if (localAck)
        {
            return this._joinLocalRoom(code, this.localPlayerId, name);
        }

        // 2) Cross-device P2P via PeerJS
        return this._joinPeerRoom(code, this.localPlayerId, name);
    }

    // ---- Host & Player-Host (VIP) controls ----

    _canSendPlayerHostControl ()
    {
        return (
            this.role === 'player'
            && Boolean(this.code)
            && Boolean(this.localPlayerId)
            && Boolean(this.currentState?.me?.isHostPlayer)
        );
    }

    _sendPlayerHostControl (action, payload = {})
    {
        if (!this._canSendPlayerHostControl())
        {
            return false;
        }
        this._sendToHost({
            type: 'HOST_CONTROL',
            code: this.code,
            playerId: this.localPlayerId,
            action,
            payload
        });
        return true;
    }

    _executeHostControl (senderPlayerId, action, payload = {})
    {
        if (!this.engine || !senderPlayerId || senderPlayerId !== this.engine.hostPlayerId)
        {
            return false;
        }

        switch (action)
        {
            case 'setGameMode':
                return this.engine.setGameMode(payload.mode);
            case 'setScammersTask':
                return this.engine.setScammersTask(payload.task);
            case 'setPhaseDuration':
                return this.engine.setPhaseDuration(payload.phaseKey, payload.seconds);
            case 'setSpyDurationMin':
                return this.engine.setSpyDurationMin(payload.minutes);
            case 'setSpyCandidateCount':
                return this.engine.setSpyCandidateCount(payload.count);
            case 'setSpyViewMode':
                return this.engine.setSpyViewMode(payload.mode);
            case 'setSpyAutoEliminate':
                return this.engine.setSpyAutoEliminate(payload.enabled);
            case 'toggleSpyAutoEliminate':
                return this.engine.toggleSpyAutoEliminate();
            case 'setSpyMineReveal':
                return this.engine.setSpyMineReveal(payload.enabled);
            case 'toggleSpyMineReveal':
                return this.engine.toggleSpyMineReveal();
            case 'setSpyAllSpies':
                return this.engine.setSpyAllSpies(payload.enabled);
            case 'toggleSpyAllSpies':
                return this.engine.toggleSpyAllSpies();
            case 'setEmojiSpamEnabled':
                return this.engine.setEmojiSpamEnabled(payload.enabled);
            case 'toggleEmojiSpam':
                return this.engine.toggleEmojiSpam();
            case 'resetPhaseDurations':
                return this.engine.resetPhaseDurations(payload.mode);
            case 'setTotalRounds':
                return this.engine.setTotalRounds(payload.count);
            case 'setScoringMode':
                return this.engine.setScoringMode(payload.mode);
            case 'setClosestBonus':
                return this.engine.setClosestBonus(payload.enabled);
            case 'toggleClosestBonus':
                return this.engine.toggleClosestBonus();
            case 'toggleCategory':
                return this.engine.toggleCategory(payload.category);
            case 'setAllCategories':
                return this.engine.setAllCategories(payload.enabled);
            case 'setPriceRange':
                return this.engine.setPriceRange(payload.minPrice, payload.maxPrice);
            case 'resetPriceRange':
                return this.engine.resetPriceRange();
            case 'launchGame':
                return this.engine.startGame();
            case 'togglePause':
                return this.engine.togglePause();
            case 'skipCurrentPhase':
                return this.engine.skipCurrentPhase();
            case 'declareSpyGuessed':
                return this.engine.declareSpyGuessed();
            case 'nextRound':
                return this.engine.nextRound();
            case 'returnToLobby':
                this.engine.returnToLobby();
                return true;
            case 'setQrModalOpen':
                return this.engine.setQrModalOpen(payload.open);
            case 'toggleQrModal':
                return this.engine.toggleQrModal();
            case 'transferHostPlayer':
                return this.engine.transferHostPlayer(senderPlayerId, payload.targetPlayerId);
            default:
                return false;
        }
    }

    setGameMode (mode)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setGameMode(mode);
        }
        return this._sendPlayerHostControl('setGameMode', { mode });
    }

    setScammersTask (task)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setScammersTask(task);
        }
        return this._sendPlayerHostControl('setScammersTask', { task });
    }

    setPhaseDuration (phaseKey, seconds)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setPhaseDuration(phaseKey, seconds);
        }
        return this._sendPlayerHostControl('setPhaseDuration', { phaseKey, seconds });
    }

    setSpyDurationMin (minutes)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setSpyDurationMin(minutes);
        }
        return this._sendPlayerHostControl('setSpyDurationMin', { minutes });
    }

    setSpyCandidateCount (count)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setSpyCandidateCount(count);
        }
        return this._sendPlayerHostControl('setSpyCandidateCount', { count });
    }

    setSpyViewMode (mode)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setSpyViewMode(mode);
        }
        return this._sendPlayerHostControl('setSpyViewMode', { mode });
    }

    setSpyAutoEliminate (enabled)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setSpyAutoEliminate(enabled);
        }
        return this._sendPlayerHostControl('setSpyAutoEliminate', { enabled });
    }

    toggleSpyAutoEliminate ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleSpyAutoEliminate();
        }
        return this._sendPlayerHostControl('toggleSpyAutoEliminate');
    }

    setSpyMineReveal (enabled)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setSpyMineReveal(enabled);
        }
        return this._sendPlayerHostControl('setSpyMineReveal', { enabled });
    }

    toggleSpyMineReveal ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleSpyMineReveal();
        }
        return this._sendPlayerHostControl('toggleSpyMineReveal');
    }

    setSpyAllSpies (enabled)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setSpyAllSpies(enabled);
        }
        return this._sendPlayerHostControl('setSpyAllSpies', { enabled });
    }

    toggleSpyAllSpies ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleSpyAllSpies();
        }
        return this._sendPlayerHostControl('toggleSpyAllSpies');
    }

    setEmojiSpamEnabled (enabled)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setEmojiSpamEnabled(enabled);
        }
        return this._sendPlayerHostControl('setEmojiSpamEnabled', { enabled });
    }

    toggleEmojiSpam ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleEmojiSpam();
        }
        return this._sendPlayerHostControl('toggleEmojiSpam');
    }

    resetPhaseDurations (mode)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.resetPhaseDurations(mode);
        }
        return this._sendPlayerHostControl('resetPhaseDurations', { mode });
    }

    setTotalRounds (count)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setTotalRounds(count);
        }
        return this._sendPlayerHostControl('setTotalRounds', { count });
    }

    setScoringMode (mode)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setScoringMode(mode);
        }
        return this._sendPlayerHostControl('setScoringMode', { mode });
    }

    setClosestBonus (enabled)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setClosestBonus(enabled);
        }
        return this._sendPlayerHostControl('setClosestBonus', { enabled });
    }

    toggleClosestBonus ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleClosestBonus();
        }
        return this._sendPlayerHostControl('toggleClosestBonus');
    }

    toggleCategory (category)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleCategory(category);
        }
        return this._sendPlayerHostControl('toggleCategory', { category });
    }

    setAllCategories (enabled)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setAllCategories(enabled);
        }
        return this._sendPlayerHostControl('setAllCategories', { enabled });
    }

    setPriceRange (minPrice, maxPrice)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setPriceRange(minPrice, maxPrice);
        }
        return this._sendPlayerHostControl('setPriceRange', { minPrice, maxPrice });
    }

    resetPriceRange ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.resetPriceRange();
        }
        return this._sendPlayerHostControl('resetPriceRange');
    }

    launchGame ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.startGame();
        }
        return this._sendPlayerHostControl('launchGame');
    }

    togglePause ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.togglePause();
        }
        return this._sendPlayerHostControl('togglePause');
    }

    skipCurrentPhase ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.skipCurrentPhase();
        }
        return this._sendPlayerHostControl('skipCurrentPhase');
    }

    declareSpyGuessed ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.declareSpyGuessed();
        }
        return this._sendPlayerHostControl('declareSpyGuessed');
    }

    nextRound ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.nextRound();
        }
        return this._sendPlayerHostControl('nextRound');
    }

    returnToLobby ()
    {
        if (this.role === 'host' && this.engine)
        {
            this.engine.returnToLobby();
            return true;
        }
        return this._sendPlayerHostControl('returnToLobby');
    }

    setQrModalOpen (open)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.setQrModalOpen(open);
        }
        return this._sendPlayerHostControl('setQrModalOpen', { open: Boolean(open) });
    }

    toggleQrModal ()
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.toggleQrModal();
        }
        return this._sendPlayerHostControl('toggleQrModal');
    }

    transferHostPlayer (targetPlayerId)
    {
        if (this.role === 'host' && this.engine)
        {
            return this.engine.transferHostPlayer(null, targetPlayerId);
        }
        return this._sendPlayerHostControl('transferHostPlayer', { targetPlayerId });
    }

    // ---- Player-only controls ----

    setDraftGuess (rawValue)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'DRAFT_GUESS',
            code: this.code,
            playerId: this.localPlayerId,
            price: rawValue
        });
    }

    submitGuess (price)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SUBMIT_GUESS',
            code: this.code,
            playerId: this.localPlayerId,
            price
        });
    }

    keepGuess ()
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'KEEP_GUESS',
            code: this.code,
            playerId: this.localPlayerId
        });
    }

    setDraftTitle (title)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'DRAFT_TITLE',
            code: this.code,
            playerId: this.localPlayerId,
            title
        });
    }

    submitTitle (title)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SUBMIT_TITLE',
            code: this.code,
            playerId: this.localPlayerId,
            title
        });
    }

    submitSafetyQuip ()
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SUBMIT_SAFETY_QUIP',
            code: this.code,
            playerId: this.localPlayerId
        });
    }

    setDraftVote (choiceId)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'DRAFT_VOTE',
            code: this.code,
            playerId: this.localPlayerId,
            choiceId
        });
    }

    lockVote (choiceId)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'LOCK_VOTE',
            code: this.code,
            playerId: this.localPlayerId,
            choiceId
        });
    }

    setDraftVoteOrder (order)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'DRAFT_VOTE_ORDER',
            code: this.code,
            playerId: this.localPlayerId,
            order
        });
    }

    lockVoteOrder (order)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'LOCK_VOTE_ORDER',
            code: this.code,
            playerId: this.localPlayerId,
            order
        });
    }

    setSpySuspect (targetPlayerId)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SPY_SUSPECT',
            code: this.code,
            playerId: this.localPlayerId,
            targetPlayerId
        });
    }

    lockSpyVote (targetPlayerId)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SPY_LOCK_VOTE',
            code: this.code,
            playerId: this.localPlayerId,
            targetPlayerId
        });
    }

    unlockSpyVote ()
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SPY_UNLOCK_VOTE',
            code: this.code,
            playerId: this.localPlayerId
        });
    }

    submitSpyGuess (listingId)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId)
        {
            return;
        }
        this._sendToHost({
            type: 'SPY_GUESS_LISTING',
            code: this.code,
            playerId: this.localPlayerId,
            listingId
        });
    }

    sendEmojiSpam (emoji)
    {
        if (this.role !== 'player' || !this.code || !this.localPlayerId || !emoji)
        {
            return;
        }
        this._sendToHost({
            type: 'EMOJI_SPAM',
            code: this.code,
            playerId: this.localPlayerId,
            emoji: String(emoji).slice(0, 8)
        });
    }

    _handleHostEmojiSpam (playerId, rawEmoji)
    {
        if (this.role !== 'host' || !this.engine || !this.engine.emojiSpamEnabled)
        {
            return;
        }
        const emoji = String(rawEmoji ?? '').trim();
        if (!emoji || !EMOJI_SPAM_POOL.includes(emoji))
        {
            return;
        }
        const player = this.engine.players.find((p) => p.id === playerId) || null;
        this._emit('emojiRain', {
            emoji,
            playerId: player ? player.id : playerId,
            playerName: player ? player.name : ''
        });
    }

    // ---- Teardown ----

    leaveRoom (notify = true)
    {
        if (notify && this.code)
        {
            if (this.role === 'host')
            {
                const closeMsg = {
                    type: 'ROOM_CLOSED',
                    code: this.code,
                    reason: 'The host closed the room.'
                };
                for (const conn of this.peerConnections.values())
                {
                    if (conn && conn.open)
                    {
                        try { conn.send(closeMsg); } catch (_) { /* ignore */ }
                    }
                }
                if (this.channel)
                {
                    try { this.channel.postMessage(closeMsg); } catch (_) { /* ignore */ }
                }
            }
            else if (this.localPlayerId)
            {
                this._sendToHost({
                    type: 'LEAVE',
                    code: this.code,
                    playerId: this.localPlayerId
                });
            }
        }

        if (this.engine)
        {
            this.engine.destroy();
            this.engine = null;
        }

        for (const conn of this.peerConnections.values())
        {
            try { conn.close(); } catch (_) { /* ignore */ }
        }
        this.peerConnections.clear();
        this.localPlayerIds.clear();

        if (this.hostConnection)
        {
            try { this.hostConnection.close(); } catch (_) { /* ignore */ }
            this.hostConnection = null;
        }

        this._clearHostReconnectTimer();
        this._hostReconnectAttempts = 0;
        this._hostReconnectFatal = false;

        if (this.peer)
        {
            try { this.peer.destroy(); } catch (_) { /* ignore */ }
            this.peer = null;
        }

        if (this.channel)
        {
            try { this.channel.close(); } catch (_) { /* ignore */ }
            this.channel = null;
        }

        this.code = null;
        this.role = null;
        this.mode = null;
        this.localPlayerId = null;
        this.currentState = null;
    }

    destroy ()
    {
        this.leaveRoom(true);
        if (typeof window !== 'undefined')
        {
            window.removeEventListener('beforeunload', this._boundUnload);
            window.removeEventListener('online', this._boundNetworkOnline);
        }
        if (typeof document !== 'undefined')
        {
            document.removeEventListener('visibilitychange', this._boundVisibilityChange);
        }
    }

    // ---- Internal Host Logic ----

    _meta ()
    {
        return { code: this.code, mode: this.mode };
    }

    _broadcastHostState ()
    {
        if (this.role !== 'host' || !this.engine || !this.code)
        {
            return;
        }

        const meta = this._meta();
        const hostView = this.engine.getHostView(meta);
        this.currentState = hostView;
        this._emit('state', hostView);

        // Send tailored private state to every PeerJS player
        for (const [playerId, conn] of this.peerConnections.entries())
        {
            if (conn && conn.open)
            {
                try
                {
                    conn.send({
                        type: 'PLAYER_STATE',
                        state: this.engine.getPlayerView(playerId, meta)
                    });
                }
                catch (_)
                {
                    // Ignore transient write errors
                }
            }
        }

        // Send tailored private state to every BroadcastChannel local player
        if (this.channel && this.localPlayerIds.size > 0)
        {
            for (const playerId of this.localPlayerIds)
            {
                try
                {
                    this.channel.postMessage({
                        type: 'LOCAL_PLAYER_STATE',
                        code: this.code,
                        targetPlayerId: playerId,
                        state: this.engine.getPlayerView(playerId, meta)
                    });
                }
                catch (_)
                {
                    // Ignore
                }
            }
        }
    }

    _handleReplacedPlayerSession (replacedPlayerId)
    {
        if (!replacedPlayerId)
        {
            return;
        }

        const oldConn = this.peerConnections.get(replacedPlayerId);
        if (oldConn)
        {
            this.peerConnections.delete(replacedPlayerId);
            try
            {
                if (oldConn.open)
                {
                    oldConn.send({
                        type: 'ROOM_CLOSED',
                        code: this.code,
                        reason: 'Another device joined with your player name and inherited your session.'
                    });
                }
                setTimeout(() => oldConn.close(), 120);
            }
            catch (_)
            {
                // Ignore
            }
        }

        if (this.localPlayerIds.has(replacedPlayerId))
        {
            this.localPlayerIds.delete(replacedPlayerId);
            if (this.channel)
            {
                try
                {
                    this.channel.postMessage({
                        type: 'LOCAL_SESSION_REPLACED',
                        code: this.code,
                        targetPlayerId: replacedPlayerId,
                        reason: 'Another tab joined with your player name and inherited your session.'
                    });
                }
                catch (_)
                {
                    // Ignore
                }
            }
        }
    }

    _clearHostReconnectTimer ()
    {
        if (this._hostReconnectTimer)
        {
            clearTimeout(this._hostReconnectTimer);
            this._hostReconnectTimer = null;
        }
    }

    _scheduleHostReconnect (peer)
    {
        if (
            this.role !== 'host'
            || this.mode !== 'online'
            || this.peer !== peer
            || !peer
            || peer.destroyed
            || this._hostReconnectFatal
            || this._hostReconnectTimer
        )
        {
            return;
        }

        const delayMs = Math.min(15000, 1000 * (2 ** Math.min(this._hostReconnectAttempts, 4)));
        this._hostReconnectAttempts += 1;

        this._hostReconnectTimer = setTimeout(() =>
        {
            this._hostReconnectTimer = null;
            if (
                this.role !== 'host'
                || this.mode !== 'online'
                || this.peer !== peer
                || peer.destroyed
                || !peer.disconnected
                || this._hostReconnectFatal
            )
            {
                return;
            }

            try
            {
                peer.reconnect();
            }
            catch (err)
            {
                console.warn('[RoomManager] Host signaling reconnect failed:', err);
                this._scheduleHostReconnect(peer);
            }
        }, delayMs);
    }

    _maybeReconnectHostPeer ()
    {
        const peer = this.peer;
        if (
            this.role !== 'host'
            || this.mode !== 'online'
            || !peer
            || peer.destroyed
            || !peer.disconnected
            || this._hostReconnectFatal
        )
        {
            return;
        }

        this._clearHostReconnectTimer();
        this._hostReconnectAttempts = 0;

        try
        {
            peer.reconnect();
        }
        catch (err)
        {
            console.warn('[RoomManager] Immediate host signaling reconnect failed:', err);
            this._scheduleHostReconnect(peer);
        }
    }

    _tryRegisterHostPeer (code)
    {
        return new Promise((resolve) =>
        {
            let settled = false;
            const peer = new Peer(`${PEER_PREFIX}${code}`, createPeerOptions());

            const finish = (outcome) =>
            {
                if (settled)
                {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                resolve(outcome);
            };

            const timer = setTimeout(() =>
            {
                try { peer.destroy(); } catch (_) { /* ignore */ }
                finish({ status: 'offline' });
            }, HOST_SIGNAL_TIMEOUT_MS);

            peer.on('open', () => finish({ status: 'open', peer }));

            peer.on('error', (err) =>
            {
                if (settled)
                {
                    return;
                }
                try { peer.destroy(); } catch (_) { /* ignore */ }
                if (err && err.type === 'unavailable-id')
                {
                    finish({ status: 'unavailable-id' });
                }
                else
                {
                    finish({ status: 'offline', error: err });
                }
            });
        });
    }

    _bindHostPeerEvents (peer)
    {
        peer.on('open', () =>
        {
            if (this.peer !== peer)
            {
                return;
            }
            this._hostReconnectAttempts = 0;
            this._clearHostReconnectTimer();
        });

        peer.on('disconnected', () =>
        {
            this._scheduleHostReconnect(peer);
        });

        peer.on('connection', (conn) =>
        {
            let boundPlayerId = null;

            conn.on('data', (msg) =>
            {
                if (!msg || typeof msg !== 'object' || !this.engine)
                {
                    return;
                }

                if (msg.type === 'JOIN')
                {
                    const guestName = sanitizeName(msg.name);
                    if (!guestName)
                    {
                        if (conn.open)
                        {
                            try
                            {
                                conn.send({
                                    type: 'JOIN_ERROR',
                                    message: 'A player name is required to join.'
                                });
                            }
                            catch (_)
                            {
                                // Ignore
                            }
                        }
                        setTimeout(() => conn.close(), 120);
                        return;
                    }

                    boundPlayerId = msg.playerId || createId();
                    this.peerConnections.set(boundPlayerId, conn);

                    const joinResult = this.engine.addOrReclaimPlayer(boundPlayerId, guestName);
                    if (joinResult && joinResult.replacedPlayerId)
                    {
                        this._handleReplacedPlayerSession(joinResult.replacedPlayerId);
                    }

                    const sendInheritNotice = () =>
                    {
                        if (joinResult && joinResult.inherited && conn.open)
                        {
                            try
                            {
                                conn.send({
                                    type: 'NOTICE',
                                    message: `Welcome back, ${guestName}! Inherited ${joinResult.inheritedPoints} pts.`
                                });
                            }
                            catch (_)
                            {
                                // Ignore
                            }
                        }
                    };

                    if (conn.open)
                    {
                        sendInheritNotice();
                        this._broadcastHostState();
                    }
                    else
                    {
                        this._broadcastHostState();
                        const pid = boundPlayerId;
                        conn.once('open', () =>
                        {
                            if (!this.engine || this.peerConnections.get(pid) !== conn || !conn.open)
                            {
                                return;
                            }
                            sendInheritNotice();
                            try
                            {
                                conn.send({
                                    type: 'PLAYER_STATE',
                                    state: this.engine.getPlayerView(pid, this._meta())
                                });
                            }
                            catch (_)
                            {
                                // Ignore
                            }
                        });
                    }
                }
                else if (msg.type === 'DRAFT_GUESS')
                {
                    this.engine.setDraftGuess(msg.playerId || boundPlayerId, msg.price);
                }
                else if (msg.type === 'SUBMIT_GUESS')
                {
                    this.engine.submitGuess(msg.playerId || boundPlayerId, msg.price);
                }
                else if (msg.type === 'KEEP_GUESS')
                {
                    this.engine.keepGuess(msg.playerId || boundPlayerId);
                }
                else if (msg.type === 'DRAFT_TITLE')
                {
                    this.engine.setDraftTitle(msg.playerId || boundPlayerId, msg.title);
                }
                else if (msg.type === 'SUBMIT_TITLE')
                {
                    this.engine.submitTitle(msg.playerId || boundPlayerId, msg.title);
                }
                else if (msg.type === 'SUBMIT_SAFETY_QUIP')
                {
                    this.engine.submitSafetyQuip(msg.playerId || boundPlayerId);
                }
                else if (msg.type === 'DRAFT_VOTE')
                {
                    this.engine.setDraftVote(msg.playerId || boundPlayerId, msg.choiceId);
                }
                else if (msg.type === 'LOCK_VOTE')
                {
                    this.engine.lockVote(msg.playerId || boundPlayerId, msg.choiceId);
                }
                else if (msg.type === 'DRAFT_VOTE_ORDER')
                {
                    this.engine.setDraftVoteOrder(msg.playerId || boundPlayerId, msg.order);
                }
                else if (msg.type === 'LOCK_VOTE_ORDER')
                {
                    this.engine.lockVoteOrder(msg.playerId || boundPlayerId, msg.order);
                }
                else if (msg.type === 'SPY_SUSPECT')
                {
                    this.engine.setSpySuspect(msg.playerId || boundPlayerId, msg.targetPlayerId);
                }
                else if (msg.type === 'SPY_LOCK_VOTE')
                {
                    this.engine.lockSpyVote(msg.playerId || boundPlayerId, msg.targetPlayerId);
                }
                else if (msg.type === 'SPY_UNLOCK_VOTE')
                {
                    this.engine.unlockSpyVote(msg.playerId || boundPlayerId);
                }
                else if (msg.type === 'SPY_GUESS_LISTING')
                {
                    this.engine.submitSpyGuess(msg.playerId || boundPlayerId, msg.listingId);
                }
                else if (msg.type === 'EMOJI_SPAM')
                {
                    this._handleHostEmojiSpam(msg.playerId || boundPlayerId, msg.emoji);
                }
                else if (msg.type === 'HOST_CONTROL')
                {
                    this._executeHostControl(msg.playerId || boundPlayerId, msg.action, msg.payload || {});
                }
                else if (msg.type === 'LEAVE')
                {
                    const pid = msg.playerId || boundPlayerId;
                    if (pid)
                    {
                        this.peerConnections.delete(pid);
                        this.engine.handlePlayerDisconnect(pid);
                        boundPlayerId = null;
                    }
                }
            });

            const handleDisconnect = () =>
            {
                if (boundPlayerId && this.peerConnections.get(boundPlayerId) === conn)
                {
                    this.peerConnections.delete(boundPlayerId);
                    if (this.engine)
                    {
                        this.engine.handlePlayerDisconnect(boundPlayerId);
                    }
                    boundPlayerId = null;
                }
            };

            conn.on('close', handleDisconnect);
            conn.on('error', handleDisconnect);
        });

        peer.on('error', (err) =>
        {
            console.warn('[RoomManager] Host peer error:', err);
            if (err && FATAL_HOST_PEER_ERRORS.has(err.type))
            {
                this._hostReconnectFatal = true;
                this._clearHostReconnectTimer();
                return;
            }
            if (peer.disconnected && !peer.destroyed)
            {
                this._scheduleHostReconnect(peer);
            }
        });
    }

    _bindHostLocalChannel ()
    {
        if (typeof BroadcastChannel === 'undefined')
        {
            return;
        }

        if (this.channel)
        {
            this.channel.close();
        }

        this.channel = new BroadcastChannel(LOCAL_CHANNEL_NAME);
        this.channel.onmessage = (event) =>
        {
            const msg = event.data;
            if (!msg || typeof msg !== 'object' || msg.code !== this.code || !this.engine)
            {
                return;
            }

            if (msg.type === 'LOCAL_PROBE')
            {
                this.channel.postMessage({
                    type: 'LOCAL_PROBE_ACK',
                    code: this.code,
                    probeId: msg.probeId,
                    phase: this.engine.phase
                });
            }
            else if (msg.type === 'LOCAL_JOIN')
            {
                const guestName = sanitizeName(msg.name);
                if (!guestName || !msg.playerId)
                {
                    return;
                }

                this.localPlayerIds.add(msg.playerId);
                const joinResult = this.engine.addOrReclaimPlayer(msg.playerId, guestName);
                if (joinResult && joinResult.replacedPlayerId)
                {
                    this._handleReplacedPlayerSession(joinResult.replacedPlayerId);
                }

                if (joinResult && joinResult.inherited)
                {
                    this.channel.postMessage({
                        type: 'LOCAL_NOTICE',
                        code: this.code,
                        targetPlayerId: msg.playerId,
                        message: `Welcome back, ${guestName}! Inherited ${joinResult.inheritedPoints} pts.`
                    });
                }

                this._broadcastHostState();
            }
            else if (msg.type === 'DRAFT_GUESS')
            {
                this.engine.setDraftGuess(msg.playerId, msg.price);
            }
            else if (msg.type === 'SUBMIT_GUESS')
            {
                this.engine.submitGuess(msg.playerId, msg.price);
            }
            else if (msg.type === 'KEEP_GUESS')
            {
                this.engine.keepGuess(msg.playerId);
            }
            else if (msg.type === 'DRAFT_TITLE')
            {
                this.engine.setDraftTitle(msg.playerId, msg.title);
            }
            else if (msg.type === 'SUBMIT_TITLE')
            {
                this.engine.submitTitle(msg.playerId, msg.title);
            }
            else if (msg.type === 'SUBMIT_SAFETY_QUIP')
            {
                this.engine.submitSafetyQuip(msg.playerId);
            }
            else if (msg.type === 'DRAFT_VOTE')
            {
                this.engine.setDraftVote(msg.playerId, msg.choiceId);
            }
            else if (msg.type === 'LOCK_VOTE')
            {
                this.engine.lockVote(msg.playerId, msg.choiceId);
            }
            else if (msg.type === 'DRAFT_VOTE_ORDER')
            {
                this.engine.setDraftVoteOrder(msg.playerId, msg.order);
            }
            else if (msg.type === 'LOCK_VOTE_ORDER')
            {
                this.engine.lockVoteOrder(msg.playerId, msg.order);
            }
            else if (msg.type === 'SPY_SUSPECT')
            {
                this.engine.setSpySuspect(msg.playerId, msg.targetPlayerId);
            }
            else if (msg.type === 'SPY_LOCK_VOTE')
            {
                this.engine.lockSpyVote(msg.playerId, msg.targetPlayerId);
            }
            else if (msg.type === 'SPY_UNLOCK_VOTE')
            {
                this.engine.unlockSpyVote(msg.playerId);
            }
            else if (msg.type === 'SPY_GUESS_LISTING')
            {
                this.engine.submitSpyGuess(msg.playerId, msg.listingId);
            }
            else if (msg.type === 'EMOJI_SPAM')
            {
                this._handleHostEmojiSpam(msg.playerId, msg.emoji);
            }
            else if (msg.type === 'HOST_CONTROL')
            {
                this._executeHostControl(msg.playerId, msg.action, msg.payload || {});
            }
            else if (msg.type === 'LEAVE')
            {
                if (msg.playerId)
                {
                    this.localPlayerIds.delete(msg.playerId);
                    this.engine.handlePlayerDisconnect(msg.playerId);
                }
            }
        };
    }

    // ---- Internal Guest Logic ----

    _sendToHost (message)
    {
        if (this.mode === 'online' && this.hostConnection && this.hostConnection.open)
        {
            try
            {
                this.hostConnection.send(message);
            }
            catch (_)
            {
                // Ignore
            }
        }
        else if (this.mode === 'local' && this.channel)
        {
            try
            {
                this.channel.postMessage(message);
            }
            catch (_)
            {
                // Ignore
            }
        }
    }

    _probeLocalRoom (code)
    {
        if (typeof BroadcastChannel === 'undefined')
        {
            return Promise.resolve(null);
        }

        return new Promise((resolve) =>
        {
            const probeId = createId();
            const probeChannel = new BroadcastChannel(LOCAL_CHANNEL_NAME);
            let done = false;

            const finish = (ack) =>
            {
                if (done)
                {
                    return;
                }
                done = true;
                clearTimeout(timer);
                probeChannel.close();
                resolve(ack);
            };

            const timer = setTimeout(() => finish(null), LOCAL_PROBE_TIMEOUT_MS);

            probeChannel.onmessage = (event) =>
            {
                const msg = event.data;
                if (
                    msg &&
                    msg.type === 'LOCAL_PROBE_ACK' &&
                    msg.code === code &&
                    msg.probeId === probeId
                )
                {
                    finish(msg);
                }
            };

            probeChannel.postMessage({
                type: 'LOCAL_PROBE',
                code,
                probeId
            });
        });
    }

    _joinLocalRoom (code, playerId, name)
    {
        return new Promise((resolve, reject) =>
        {
            const channel = new BroadcastChannel(LOCAL_CHANNEL_NAME);
            this.channel = channel;
            this.mode = 'local';

            let joined = false;

            const timer = setTimeout(() =>
            {
                if (!joined)
                {
                    this.leaveRoom(false);
                    reject(new Error(`No live room found with code ${code}.`));
                }
            }, 2500);

            channel.onmessage = (event) =>
            {
                const msg = event.data;
                if (!msg || typeof msg !== 'object' || msg.code !== code)
                {
                    return;
                }

                if (msg.type === 'LOCAL_PLAYER_STATE' && msg.targetPlayerId === playerId)
                {
                    this.currentState = msg.state;
                    if (!joined)
                    {
                        joined = true;
                        clearTimeout(timer);
                        this._emit('state', msg.state);
                        resolve(msg.state);
                    }
                    else
                    {
                        this._emit('state', msg.state);
                    }
                }
                else if (msg.type === 'LOCAL_NOTICE' && msg.targetPlayerId === playerId)
                {
                    this._emit('notice', { message: msg.message });
                }
                else if (msg.type === 'LOCAL_SESSION_REPLACED' && msg.targetPlayerId === playerId && joined)
                {
                    const reason = msg.reason || 'Your session was taken over.';
                    this.leaveRoom(false);
                    this._emit('roomClosed', { reason });
                }
                else if (msg.type === 'ROOM_CLOSED' && joined)
                {
                    const reason = msg.reason || 'The host closed the room.';
                    this.leaveRoom(false);
                    this._emit('roomClosed', { reason });
                }
            };

            channel.postMessage({
                type: 'LOCAL_JOIN',
                code,
                playerId,
                name
            });
        });
    }

    _joinPeerRoom (code, playerId, name)
    {
        return new Promise((resolve, reject) =>
        {
            let settled = false;
            let joined = false;
            let activeConn = null;
            let attempt = 0;
            let unavailableRetries = 0;
            let sawHostSignaling = false;

            let signalTimer = null;
            let attemptTimer = null;
            let retryTimer = null;
            let resendJoinTimer = null;

            const peer = new Peer(undefined, createPeerOptions());
            this.peer = peer;
            this.mode = 'online';

            const clearAllTimers = () =>
            {
                if (signalTimer)
                {
                    clearTimeout(signalTimer);
                    signalTimer = null;
                }
                if (attemptTimer)
                {
                    clearTimeout(attemptTimer);
                    attemptTimer = null;
                }
                if (retryTimer)
                {
                    clearTimeout(retryTimer);
                    retryTimer = null;
                }
                if (resendJoinTimer)
                {
                    clearTimeout(resendJoinTimer);
                    resendJoinTimer = null;
                }
            };

            const closeActiveConn = () =>
            {
                const stale = activeConn;
                activeConn = null;
                if (stale)
                {
                    if (this.hostConnection === stale)
                    {
                        this.hostConnection = null;
                    }
                    try { stale.close(); } catch (_) { /* ignore */ }
                }
            };

            const failJoin = (message) =>
            {
                if (settled)
                {
                    return;
                }
                settled = true;
                clearAllTimers();
                closeActiveConn();
                if (this.peer === peer)
                {
                    this.leaveRoom(false);
                }
                reject(new Error(message));
            };

            const buildP2PFailureMessage = () =>
            {
                if (sawHostSignaling)
                {
                    return `Could not establish a direct connection to room ${code}. Your Wi-Fi or mobile network may be blocking peer-to-peer traffic — try switching between Wi-Fi and mobile data, then retry.`;
                }
                return `Timed out connecting to room ${code}. Your network may be blocking direct peer-to-peer traffic — try switching between Wi-Fi and mobile data, or check the room code.`;
            };

            const startConnectAttempt = () =>
            {
                if (settled || joined || this.peer !== peer)
                {
                    return;
                }

                if (peer.destroyed || peer.disconnected)
                {
                    failJoin('Could not reach the room server. Please check your connection and try again.');
                    return;
                }

                if (attemptTimer)
                {
                    clearTimeout(attemptTimer);
                    attemptTimer = null;
                }
                if (retryTimer)
                {
                    clearTimeout(retryTimer);
                    retryTimer = null;
                }
                if (resendJoinTimer)
                {
                    clearTimeout(resendJoinTimer);
                    resendJoinTimer = null;
                }

                closeActiveConn();
                attempt += 1;

                const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
                if (!conn)
                {
                    failJoin('Could not reach the room server. Please check your connection and try again.');
                    return;
                }

                activeConn = conn;
                this.hostConnection = conn;

                const sendJoinPacket = () =>
                {
                    if (conn !== activeConn || !conn.open || settled)
                    {
                        return;
                    }
                    try
                    {
                        conn.send({
                            type: 'JOIN',
                            playerId,
                            name
                        });
                    }
                    catch (_)
                    {
                        // Ignore transient write errors
                    }
                };

                const handleAttemptFailure = () =>
                {
                    if (conn !== activeConn || this.peer !== peer)
                    {
                        return;
                    }

                    if (!settled)
                    {
                        if (attempt < MAX_JOIN_ATTEMPTS)
                        {
                            startConnectAttempt();
                            return;
                        }
                        failJoin(buildP2PFailureMessage());
                    }
                    else if (joined)
                    {
                        clearAllTimers();
                        this.leaveRoom(false);
                        this._emit('roomClosed', {
                            reason: 'Connection to the host was lost. Rejoin with the same name and code to keep your points.'
                        });
                    }
                };

                attemptTimer = setTimeout(() =>
                {
                    if (settled || conn !== activeConn || this.peer !== peer)
                    {
                        return;
                    }
                    handleAttemptFailure();
                }, JOIN_ATTEMPT_TIMEOUT_MS);

                conn.on('iceStateChanged', (iceState) =>
                {
                    if (conn !== activeConn || this.peer !== peer)
                    {
                        return;
                    }
                    if (iceState === 'checking' || iceState === 'connected' || iceState === 'completed')
                    {
                        sawHostSignaling = true;
                    }
                    if (!settled && iceState === 'failed')
                    {
                        handleAttemptFailure();
                    }
                });

                conn.on('open', () =>
                {
                    if (conn !== activeConn || settled || this.peer !== peer)
                    {
                        return;
                    }
                    sawHostSignaling = true;
                    sendJoinPacket();

                    // Guard against rare initial JOIN packet drop/race on the host DataChannel
                    resendJoinTimer = setTimeout(() =>
                    {
                        if (!settled && conn === activeConn && conn.open && this.peer === peer)
                        {
                            sendJoinPacket();
                        }
                    }, JOIN_RESEND_DELAY_MS);
                });

                conn.on('data', (msg) =>
                {
                    if (conn !== activeConn || this.peer !== peer || !msg || typeof msg !== 'object')
                    {
                        return;
                    }

                    if (msg.type === 'JOIN_ERROR')
                    {
                        failJoin(msg.message || 'Unable to join room.');
                        return;
                    }

                    if (msg.type === 'NOTICE')
                    {
                        this._emit('notice', { message: msg.message });
                        return;
                    }

                    if (msg.type === 'PLAYER_STATE')
                    {
                        this.currentState = msg.state;
                        if (!settled)
                        {
                            settled = true;
                            joined = true;
                            clearAllTimers();
                            this._emit('state', msg.state);
                            resolve(msg.state);
                        }
                        else
                        {
                            this._emit('state', msg.state);
                        }
                    }
                    else if (msg.type === 'ROOM_CLOSED' && joined)
                    {
                        const reason = msg.reason || 'The host closed the room.';
                        clearAllTimers();
                        this.leaveRoom(false);
                        this._emit('roomClosed', { reason });
                    }
                });

                conn.on('close', handleAttemptFailure);
                conn.on('error', handleAttemptFailure);
            };

            signalTimer = setTimeout(() =>
            {
                if (settled || this.peer !== peer)
                {
                    return;
                }
                failJoin('Could not reach the room server. Please check your connection and try again.');
            }, JOIN_SIGNAL_TIMEOUT_MS);

            peer.on('open', () =>
            {
                if (settled || this.peer !== peer)
                {
                    return;
                }
                if (signalTimer)
                {
                    clearTimeout(signalTimer);
                    signalTimer = null;
                }
                startConnectAttempt();
            });

            peer.on('error', (err) =>
            {
                if (settled || this.peer !== peer)
                {
                    return;
                }

                if (err && err.type === 'peer-unavailable')
                {
                    closeActiveConn();
                    if (attemptTimer)
                    {
                        clearTimeout(attemptTimer);
                        attemptTimer = null;
                    }
                    if (resendJoinTimer)
                    {
                        clearTimeout(resendJoinTimer);
                        resendJoinTimer = null;
                    }

                    // Brief single retry in case the host is momentarily reconnecting to signaling
                    if (unavailableRetries < MAX_UNAVAILABLE_RETRIES)
                    {
                        unavailableRetries += 1;
                        attempt = Math.max(0, attempt - 1);
                        retryTimer = setTimeout(() =>
                        {
                            retryTimer = null;
                            startConnectAttempt();
                        }, PEER_UNAVAILABLE_RETRY_DELAY_MS);
                        return;
                    }

                    failJoin(`No live room found with code ${code}. Check the code and try again.`);
                }
                else
                {
                    failJoin('Could not reach the room server. Please check your connection and try again.');
                }
            });
        });
    }
}
