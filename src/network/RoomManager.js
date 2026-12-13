import Peer from 'peerjs';

const PEER_PREFIX = 'toripeli-v1-room-';
const LOCAL_CHANNEL_NAME = 'toripeli-local-rooms-v1';
const LOCAL_PROBE_TIMEOUT_MS = 280;
const HOST_SIGNAL_TIMEOUT_MS = 6000;
const JOIN_TIMEOUT_MS = 8500;
const MAX_CODE_ATTEMPTS = 6;

function createPlayerId ()
{
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    {
        return crypto.randomUUID();
    }
    return `player-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function generateRoomCode ()
{
    // 3-digit numeric code from 100 to 999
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
        this.peerConnections = new Map();
        this.channel = null;

        this.code = null;
        this.isHost = false;
        this.mode = null; // 'online' | 'local'
        this.status = 'idle'; // 'idle' | 'waiting' | 'playing'
        this.localPlayer = null;
        this.players = [];

        this.listeners = {
            update: new Set(),
            gameStart: new Set(),
            roomClosed: new Set()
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
        return {
            code: this.code,
            isHost: this.isHost,
            mode: this.mode,
            status: this.status,
            localPlayer: this.localPlayer ? { ...this.localPlayer } : null,
            players: this.players.map((p) => ({ ...p }))
        };
    }

    async createRoom (rawName)
    {
        const name = sanitizeName(rawName);
        if (!name)
        {
            throw new Error('Please enter your name first.');
        }

        this.leaveRoom(false);

        const localPlayer = {
            id: createPlayerId(),
            name,
            isHost: true
        };

        this.localPlayer = localPlayer;
        this.isHost = true;
        this.status = 'waiting';
        this.players = [localPlayer];

        let attempt = 0;
        let lastCode = null;

        while (attempt < MAX_CODE_ATTEMPTS)
        {
            attempt += 1;
            const candidateCode = generateRoomCode();
            lastCode = candidateCode;

            // Avoid colliding with a live room hosted in another tab on this browser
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
                const state = this.getState();
                this._emit('update', state);
                return state;
            }

            if (result.status === 'unavailable-id')
            {
                // Code already taken on PeerJS server; retry with a new 3-digit code
                continue;
            }

            // Signaling unreachable (offline / blocked): gracefully fall back to local multi-tab room
            this.code = candidateCode;
            this.mode = 'local';
            this._bindHostLocalChannel();
            const state = this.getState();
            this._emit('update', state);
            return state;
        }

        // If all random codes collided online, fall back to local mode with the last code
        this.code = lastCode || generateRoomCode();
        this.mode = 'local';
        this._bindHostLocalChannel();
        const state = this.getState();
        this._emit('update', state);
        return state;
    }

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

        const localPlayer = {
            id: createPlayerId(),
            name,
            isHost: false
        };

        this.localPlayer = localPlayer;
        this.isHost = false;
        this.code = code;

        // 1) Fast path: check if a live room with this code exists in another browser tab
        const localAck = await this._probeLocalRoom(code);
        if (localAck)
        {
            if (localAck.status !== 'waiting')
            {
                this._resetState();
                throw new Error(`Room ${code} has already launched its game.`);
            }
            return this._joinLocalRoom(code, localPlayer);
        }

        // 2) Cross-device path: connect to host via PeerJS
        return this._joinPeerRoom(code, localPlayer);
    }

    launchGame ()
    {
        if (!this.isHost || this.status !== 'waiting')
        {
            return false;
        }

        this.status = 'playing';
        const message = {
            type: 'GAME_START',
            code: this.code,
            players: this.players.map((p) => ({ ...p }))
        };

        this._sendToAllGuests(message);

        const state = this.getState();
        this._emit('update', state);
        this._emit('gameStart', state);
        return true;
    }

    leaveRoom (notify = true)
    {
        if (notify && this.code)
        {
            if (this.isHost)
            {
                this._sendToAllGuests({
                    type: 'ROOM_CLOSED',
                    code: this.code,
                    reason: 'The host closed the room.'
                });
            }
            else if (this.localPlayer)
            {
                const leaveMsg = {
                    type: 'LEAVE',
                    code: this.code,
                    playerId: this.localPlayer.id
                };
                if (this.hostConnection && this.hostConnection.open)
                {
                    try
                    {
                        this.hostConnection.send(leaveMsg);
                    }
                    catch (_)
                    {
                        // Ignore errors while tearing down
                    }
                }
                if (this.channel)
                {
                    try
                    {
                        this.channel.postMessage({
                            type: 'LOCAL_LEAVE',
                            code: this.code,
                            playerId: this.localPlayer.id
                        });
                    }
                    catch (_)
                    {
                        // Ignore errors while tearing down
                    }
                }
            }
        }

        for (const conn of this.peerConnections.values())
        {
            try
            {
                conn.close();
            }
            catch (_)
            {
                // Ignore
            }
        }
        this.peerConnections.clear();

        if (this.hostConnection)
        {
            try
            {
                this.hostConnection.close();
            }
            catch (_)
            {
                // Ignore
            }
            this.hostConnection = null;
        }

        if (this.peer)
        {
            try
            {
                this.peer.destroy();
            }
            catch (_)
            {
                // Ignore
            }
            this.peer = null;
        }

        if (this.channel)
        {
            try
            {
                this.channel.close();
            }
            catch (_)
            {
                // Ignore
            }
            this.channel = null;
        }

        this._resetState();
    }

    destroy ()
    {
        this.leaveRoom(true);
        if (typeof window !== 'undefined')
        {
            window.removeEventListener('beforeunload', this._boundUnload);
        }
    }

    _resetState ()
    {
        this.code = null;
        this.isHost = false;
        this.mode = null;
        this.status = 'idle';
        this.localPlayer = null;
        this.players = [];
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
                try
                {
                    peer.destroy();
                }
                catch (_)
                {
                    // Ignore
                }
                finish({ status: 'offline' });
            }, HOST_SIGNAL_TIMEOUT_MS);

            peer.on('open', () =>
            {
                finish({ status: 'open', peer });
            });

            peer.on('error', (err) =>
            {
                if (settled)
                {
                    return;
                }
                try
                {
                    peer.destroy();
                }
                catch (_)
                {
                    // Ignore
                }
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
                if (!msg || typeof msg !== 'object')
                {
                    return;
                }

                if (msg.type === 'JOIN')
                {
                    if (this.status !== 'waiting')
                    {
                        conn.send({
                            type: 'JOIN_ERROR',
                            message: `Room ${this.code} has already launched its game.`
                        });
                        setTimeout(() => conn.close(), 150);
                        return;
                    }

                    const guestName = sanitizeName(msg.name);
                    if (!guestName)
                    {
                        conn.send({
                            type: 'JOIN_ERROR',
                            message: 'A player name is required to join.'
                        });
                        setTimeout(() => conn.close(), 150);
                        return;
                    }

                    boundPlayerId = msg.playerId || createPlayerId();
                    this.peerConnections.set(boundPlayerId, conn);
                    this._addPlayer({
                        id: boundPlayerId,
                        name: guestName,
                        isHost: false
                    });
                }
                else if (msg.type === 'LEAVE')
                {
                    const targetId = msg.playerId || boundPlayerId;
                    if (targetId)
                    {
                        this.peerConnections.delete(targetId);
                        this._removePlayer(targetId);
                    }
                }
            });

            const handleDisconnect = () =>
            {
                if (boundPlayerId)
                {
                    this.peerConnections.delete(boundPlayerId);
                    this._removePlayer(boundPlayerId);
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
            if (!msg || typeof msg !== 'object' || msg.code !== this.code)
            {
                return;
            }

            if (msg.type === 'LOCAL_PROBE')
            {
                this.channel.postMessage({
                    type: 'LOCAL_PROBE_ACK',
                    code: this.code,
                    probeId: msg.probeId,
                    status: this.status
                });
            }
            else if (msg.type === 'LOCAL_JOIN')
            {
                if (this.status !== 'waiting')
                {
                    this.channel.postMessage({
                        type: 'LOCAL_JOIN_ERROR',
                        code: this.code,
                        targetPlayerId: msg.playerId,
                        message: `Room ${this.code} has already launched its game.`
                    });
                    return;
                }

                const guestName = sanitizeName(msg.name);
                if (!guestName)
                {
                    return;
                }

                this._addPlayer({
                    id: msg.playerId,
                    name: guestName,
                    isHost: false
                });
            }
            else if (msg.type === 'LOCAL_LEAVE')
            {
                if (msg.playerId)
                {
                    this._removePlayer(msg.playerId);
                }
            }
        };
    }

    _probeLocalRoom (code)
    {
        if (typeof BroadcastChannel === 'undefined')
        {
            return Promise.resolve(null);
        }

        return new Promise((resolve) =>
        {
            const probeId = createPlayerId();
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

    _joinLocalRoom (code, localPlayer)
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

                if (msg.type === 'LOCAL_JOIN_ERROR' && msg.targetPlayerId === localPlayer.id)
                {
                    clearTimeout(timer);
                    this.leaveRoom(false);
                    reject(new Error(msg.message || 'Unable to join room.'));
                    return;
                }

                if (msg.type === 'ROOM_STATE')
                {
                    this.players = Array.isArray(msg.players) ? msg.players : [];
                    this.status = msg.status || 'waiting';
                    const state = this.getState();

                    if (!joined && this.players.some((p) => p.id === localPlayer.id))
                    {
                        joined = true;
                        clearTimeout(timer);
                        this._emit('update', state);
                        resolve(state);
                    }
                    else if (joined)
                    {
                        this._emit('update', state);
                    }
                }
                else if (msg.type === 'GAME_START' && joined)
                {
                    this.players = Array.isArray(msg.players) ? msg.players : this.players;
                    this.status = 'playing';
                    const state = this.getState();
                    this._emit('update', state);
                    this._emit('gameStart', state);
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
                playerId: localPlayer.id,
                name: localPlayer.name
            });
        });
    }

    _joinPeerRoom (code, localPlayer)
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
                        playerId: localPlayer.id,
                        name: localPlayer.name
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

                    if (msg.type === 'ROOM_STATE')
                    {
                        this.players = Array.isArray(msg.players) ? msg.players : [];
                        this.status = msg.status || 'waiting';
                        const state = this.getState();

                        if (!settled)
                        {
                            settled = true;
                            joined = true;
                            clearTimeout(timer);
                            this._emit('update', state);
                            resolve(state);
                        }
                        else
                        {
                            this._emit('update', state);
                        }
                    }
                    else if (msg.type === 'GAME_START' && joined)
                    {
                        this.players = Array.isArray(msg.players) ? msg.players : this.players;
                        this.status = 'playing';
                        const state = this.getState();
                        this._emit('update', state);
                        this._emit('gameStart', state);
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
                    else if (joined && this.status === 'waiting')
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

    _addPlayer (player)
    {
        if (!this.players.some((p) => p.id === player.id))
        {
            this.players.push(player);
        }
        this._broadcastState();
    }

    _removePlayer (playerId)
    {
        const before = this.players.length;
        this.players = this.players.filter((p) => p.id !== playerId);
        if (this.players.length !== before)
        {
            this._broadcastState();
        }
    }

    _broadcastState ()
    {
        const message = {
            type: 'ROOM_STATE',
            code: this.code,
            status: this.status,
            players: this.players.map((p) => ({ ...p }))
        };

        this._sendToAllGuests(message);
        this._emit('update', this.getState());
    }

    _sendToAllGuests (message)
    {
        for (const conn of this.peerConnections.values())
        {
            if (conn && conn.open)
            {
                try
                {
                    conn.send(message);
                }
                catch (_)
                {
                    // Ignore broken peer sockets; close handler cleans them up
                }
            }
        }

        if (this.channel)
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
}
