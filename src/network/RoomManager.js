import Peer from 'peerjs';
import { GameEngine } from '../game/GameEngine';

const PEER_PREFIX = 'toripeli-v1-room-';
const LOCAL_CHANNEL_NAME = 'toripeli-local-rooms-v1';
const LOCAL_PROBE_TIMEOUT_MS = 280;
const HOST_SIGNAL_TIMEOUT_MS = 6000;
const JOIN_TIMEOUT_MS = 8500;
const MAX_CODE_ATTEMPTS = 6;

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

        this.listeners = {
            state: new Set(),
            roomClosed: new Set(),
            notice: new Set()
        };

        this._boundUnload = () => this.leaveRoom(true);
        if (typeof window !== 'undefined')
        {
            window.addEventListener('beforeunload', this._boundUnload);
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

    // ---- Host-only controls ----

    setGameMode (mode)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.setGameMode(mode);
    }

    setTotalRounds (count)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.setTotalRounds(count);
    }

    setScoringMode (mode)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.setScoringMode(mode);
    }

    setClosestBonus (enabled)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.setClosestBonus(enabled);
    }

    toggleClosestBonus ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.toggleClosestBonus();
    }

    toggleCategory (category)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.toggleCategory(category);
    }

    setAllCategories (enabled)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.setAllCategories(enabled);
    }

    setPriceRange (minPrice, maxPrice)
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.setPriceRange(minPrice, maxPrice);
    }

    resetPriceRange ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.resetPriceRange();
    }

    launchGame ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.startGame();
    }

    togglePause ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.togglePause();
    }

    skipCurrentPhase ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.skipCurrentPhase();
    }

    nextRound ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        return this.engine.nextRound();
    }

    returnToLobby ()
    {
        if (this.role !== 'host' || !this.engine)
        {
            return false;
        }
        this.engine.returnToLobby();
        return true;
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

    _tryRegisterHostPeer (code)
    {
        return new Promise((resolve) =>
        {
            let settled = false;
            const peer = new Peer(`${PEER_PREFIX}${code}`, { debug: 0 });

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
                        conn.send({
                            type: 'JOIN_ERROR',
                            message: 'A player name is required to join.'
                        });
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

                    // Send explicit confirmation including inheritance notice if applicable
                    if (joinResult && joinResult.inherited)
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

                    this._broadcastHostState();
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
                else if (msg.type === 'DRAFT_VOTE')
                {
                    this.engine.setDraftVote(msg.playerId || boundPlayerId, msg.choiceId);
                }
                else if (msg.type === 'LOCK_VOTE')
                {
                    this.engine.lockVote(msg.playerId || boundPlayerId, msg.choiceId);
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
            else if (msg.type === 'DRAFT_VOTE')
            {
                this.engine.setDraftVote(msg.playerId, msg.choiceId);
            }
            else if (msg.type === 'LOCK_VOTE')
            {
                this.engine.lockVote(msg.playerId, msg.choiceId);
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
            const peer = new Peer(undefined, { debug: 0 });
            this.peer = peer;
            this.mode = 'online';

            const failJoin = (message) =>
            {
                if (settled)
                {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                this.leaveRoom(false);
                reject(new Error(message));
            };

            const timer = setTimeout(() =>
            {
                failJoin(`No live room found with code ${code}. Check the code and try again.`);
            }, JOIN_TIMEOUT_MS);

            peer.on('open', () =>
            {
                const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
                this.hostConnection = conn;

                conn.on('open', () =>
                {
                    conn.send({
                        type: 'JOIN',
                        playerId,
                        name
                    });
                });

                conn.on('data', (msg) =>
                {
                    if (!msg || typeof msg !== 'object')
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
                            clearTimeout(timer);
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
                        this.leaveRoom(false);
                        this._emit('roomClosed', { reason });
                    }
                });

                const handleHostDrop = () =>
                {
                    if (!settled)
                    {
                        failJoin(`No live room found with code ${code}.`);
                    }
                    else if (joined)
                    {
                        this.leaveRoom(false);
                        this._emit('roomClosed', { reason: 'Connection to the host was lost.' });
                    }
                };

                conn.on('close', handleHostDrop);
                conn.on('error', handleHostDrop);
            });

            peer.on('error', (err) =>
            {
                if (!settled)
                {
                    if (err && err.type === 'peer-unavailable')
                    {
                        failJoin(`No live room found with code ${code}.`);
                    }
                    else
                    {
                        failJoin('Could not reach the room server. Please check your connection and try again.');
                    }
                }
            });
        });
    }
}
