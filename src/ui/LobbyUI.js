import './lobby.css';

const STORAGE_NAME_KEY = 'toripeli-player-name';

export class LobbyUI
{
    constructor (mountTarget, roomManager, options = {})
    {
        this.mountTarget = typeof mountTarget === 'string'
            ? document.getElementById(mountTarget)
            : mountTarget;
        this.roomManager = roomManager;
        this.onGameStart = options.onGameStart || (() => {});

        this.currentView = 'home'; // 'home' | 'join' | 'waiting'
        this.busy = false;
        this.copyTimer = null;

        this._renderShell();
        this._cacheElements();
        this._bindDomEvents();
        this._bindRoomEvents();

        // Restore previously typed name if available
        try
        {
            const savedName = window.localStorage.getItem(STORAGE_NAME_KEY);
            if (savedName)
            {
                this.els.nameInput.value = savedName.slice(0, 20);
            }
        }
        catch (_)
        {
            // Ignore storage access restrictions
        }

        this._showView('home');
    }

    show (noticeMessage = '')
    {
        this.els.root.classList.remove('is-hidden');
        this._showView('home');
        if (noticeMessage)
        {
            this._setAlert(noticeMessage, 'info');
        }
        else
        {
            this._clearAlert();
        }
    }

    hide ()
    {
        this.els.root.classList.add('is-hidden');
    }

    _renderShell ()
    {
        const root = document.createElement('div');
        root.className = 'tori-lobby';
        root.innerHTML = `
            <header class="tori-header">
                <div class="tori-header-inner">
                    <div class="tori-brand" aria-label="ToriPeli">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                    </div>
                    <div class="tori-header-nav">
                        <span class="tori-nav-pill" data-el="headerStatus">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                                <circle cx="12" cy="7" r="4"></circle>
                            </svg>
                            <span data-el="headerStatusText">Lobby</span>
                        </span>
                    </div>
                </div>
            </header>

            <main class="tori-main">
                <section class="tori-card" aria-label="ToriPeli Lobby">
                    <div class="tori-card-banner">
                        <h1>ToriPeli</h1>
                        <p>Create a live room or join friends with a 3-digit code</p>
                    </div>

                    <div class="tori-card-body">
                        <div class="tori-alert is-hidden" role="alert" data-el="alert"></div>

                        <!-- HOME VIEW: Mandatory Name + Create / Join -->
                        <div class="tori-view" data-view="home">
                            <div class="tori-icons-strip" aria-hidden="true">
                                <div class="tori-icon-tile">
                                    <svg viewBox="0 0 24 24">
                                        <path d="M4 11V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v4"></path>
                                        <path d="M2 12a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5H2v-5z"></path>
                                        <path d="M5 17v3M19 17v3"></path>
                                    </svg>
                                    <span>Koti</span>
                                </div>
                                <div class="tori-icon-tile">
                                    <svg viewBox="0 0 24 24">
                                        <path d="M6 4l3-1 3 2 3-2 3 1 3 4-3 2v10H6V10L3 8l3-4z"></path>
                                    </svg>
                                    <span>Vaatteet</span>
                                </div>
                                <div class="tori-icon-tile">
                                    <svg viewBox="0 0 24 24">
                                        <rect x="6" y="3" width="12" height="18" rx="2"></rect>
                                        <line x1="12" y1="17" x2="12.01" y2="17"></line>
                                    </svg>
                                    <span>Elektroniikka</span>
                                </div>
                                <div class="tori-icon-tile">
                                    <svg viewBox="0 0 24 24">
                                        <path d="M5 14l2-5h10l2 5"></path>
                                        <rect x="3" y="14" width="18" height="5" rx="2"></rect>
                                        <circle cx="7" cy="19" r="1.5"></circle>
                                        <circle cx="17" cy="19" r="1.5"></circle>
                                    </svg>
                                    <span>Autot</span>
                                </div>
                                <div class="tori-icon-tile">
                                    <svg viewBox="0 0 24 24">
                                        <circle cx="12" cy="12" r="8"></circle>
                                        <path d="M8 12h8M12 8v8"></path>
                                    </svg>
                                    <span>Pelit</span>
                                </div>
                            </div>

                            <div class="tori-field" style="margin-top: 16px;">
                                <label class="tori-label" for="toripeli-name-input">
                                    <span>Your name</span>
                                    <span class="tori-required">Required *</span>
                                </label>
                                <div class="tori-input-wrap">
                                    <svg class="tori-input-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                                        <circle cx="12" cy="7" r="4"></circle>
                                    </svg>
                                    <input
                                        id="toripeli-name-input"
                                        class="tori-input"
                                        type="text"
                                        maxlength="20"
                                        autocomplete="nickname"
                                        placeholder="Enter your name..."
                                        required
                                        data-el="nameInput"
                                    />
                                </div>
                                <p class="tori-helper">Choose a display name before creating or joining a room.</p>
                            </div>

                            <div class="tori-actions" style="margin-top: 18px;">
                                <button type="button" class="tori-btn tori-btn--primary" data-el="createRoomBtn">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <circle cx="12" cy="12" r="9"></circle>
                                        <line x1="12" y1="8" x2="12" y2="16"></line>
                                        <line x1="8" y1="12" x2="16" y2="12"></line>
                                    </svg>
                                    <span data-el="createRoomBtnText">Create a Room</span>
                                </button>
                                <button type="button" class="tori-btn tori-btn--secondary" data-el="openJoinBtn">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <circle cx="11" cy="11" r="7"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    <span>Join a Room</span>
                                </button>
                            </div>
                        </div>

                        <!-- JOIN VIEW: 3-Digit Room Code Entry -->
                        <div class="tori-view is-hidden" data-view="join">
                            <div class="tori-subhead">
                                <h2>Join a Room</h2>
                                <button type="button" class="tori-back-btn" data-el="joinBackBtn">
                                    &#8592; Back
                                </button>
                            </div>

                            <form data-el="joinForm" novalidate style="display: flex; flex-direction: column; gap: 16px; margin-top: 14px;">
                                <div class="tori-field">
                                    <label class="tori-label" for="toripeli-code-input">
                                        <span>3-digit room code</span>
                                        <span class="tori-required">000 - 999</span>
                                    </label>
                                    <input
                                        id="toripeli-code-input"
                                        class="tori-input tori-input--code"
                                        type="text"
                                        inputmode="numeric"
                                        pattern="[0-9]*"
                                        maxlength="3"
                                        autocomplete="off"
                                        placeholder="123"
                                        data-el="codeInput"
                                    />
                                    <p class="tori-helper">Ask the host for their 3-number room code.</p>
                                </div>

                                <div class="tori-actions tori-actions--stack">
                                    <button type="submit" class="tori-btn tori-btn--primary" data-el="joinSubmitBtn">
                                        <span data-el="joinSubmitBtnText">Join Room</span>
                                    </button>
                                </div>
                            </form>
                        </div>

                        <!-- WAITING AREA VIEW -->
                        <div class="tori-view is-hidden" data-view="waiting">
                            <div class="tori-room-ticket">
                                <div class="tori-room-ticket-meta">
                                    <span class="tori-room-ticket-label">Room Code</span>
                                    <span class="tori-room-code" data-el="roomCodeDisplay">---</span>
                                    <span class="tori-room-mode" data-el="roomModeDisplay">
                                        <span class="tori-mode-dot" data-el="roomModeDot"></span>
                                        <span data-el="roomModeText">Live room</span>
                                    </span>
                                </div>
                                <button type="button" class="tori-copy-btn" data-el="copyCodeBtn">
                                    Copy Code
                                </button>
                            </div>

                            <div class="tori-players-box" style="margin-top: 16px;">
                                <div class="tori-players-header">
                                    <h2 class="tori-players-title">Waiting Area</h2>
                                    <span class="tori-player-count" data-el="playerCountBadge">1 player</span>
                                </div>
                                <ul class="tori-player-list" data-el="playerList"></ul>
                            </div>

                            <!-- Host Controls -->
                            <div class="tori-actions tori-actions--stack" style="margin-top: 16px;" data-el="hostControls">
                                <button type="button" class="tori-btn tori-btn--primary tori-btn--launch" data-el="launchGameBtn">
                                    Launch Game
                                </button>
                            </div>

                            <!-- Guest Waiting Indicator -->
                            <div class="tori-waiting-banner is-hidden" style="margin-top: 16px;" data-el="guestWaitingBanner">
                                <span class="tori-pulse-dot" aria-hidden="true"></span>
                                <span>Waiting for host to launch the game...</span>
                            </div>

                            <div class="tori-actions tori-actions--stack" style="margin-top: 10px;">
                                <button type="button" class="tori-btn tori-btn--ghost" data-el="leaveRoomBtn">
                                    Leave Room
                                </button>
                            </div>
                        </div>
                    </div>
                </section>
            </main>
        `;

        this.mountTarget.appendChild(root);
        this.root = root;
    }

    _cacheElements ()
    {
        const q = (selector) => this.root.querySelector(selector);
        this.els = {
            root: this.root,
            alert: q('[data-el="alert"]'),
            headerStatusText: q('[data-el="headerStatusText"]'),

            viewHome: q('[data-view="home"]'),
            viewJoin: q('[data-view="join"]'),
            viewWaiting: q('[data-view="waiting"]'),

            nameInput: q('[data-el="nameInput"]'),
            createRoomBtn: q('[data-el="createRoomBtn"]'),
            createRoomBtnText: q('[data-el="createRoomBtnText"]'),
            openJoinBtn: q('[data-el="openJoinBtn"]'),

            joinBackBtn: q('[data-el="joinBackBtn"]'),
            joinForm: q('[data-el="joinForm"]'),
            codeInput: q('[data-el="codeInput"]'),
            joinSubmitBtn: q('[data-el="joinSubmitBtn"]'),
            joinSubmitBtnText: q('[data-el="joinSubmitBtnText"]'),

            roomCodeDisplay: q('[data-el="roomCodeDisplay"]'),
            roomModeDot: q('[data-el="roomModeDot"]'),
            roomModeText: q('[data-el="roomModeText"]'),
            copyCodeBtn: q('[data-el="copyCodeBtn"]'),
            playerCountBadge: q('[data-el="playerCountBadge"]'),
            playerList: q('[data-el="playerList"]'),
            hostControls: q('[data-el="hostControls"]'),
            launchGameBtn: q('[data-el="launchGameBtn"]'),
            guestWaitingBanner: q('[data-el="guestWaitingBanner"]'),
            leaveRoomBtn: q('[data-el="leaveRoomBtn"]')
        };
    }

    _bindDomEvents ()
    {
        this.els.nameInput.addEventListener('input', () =>
        {
            this.els.nameInput.classList.remove('is-invalid');
            this._clearAlert();
            try
            {
                window.localStorage.setItem(STORAGE_NAME_KEY, this.els.nameInput.value.trim());
            }
            catch (_)
            {
                // Ignore
            }
        });

        this.els.createRoomBtn.addEventListener('click', () => this._handleCreateRoom());
        this.els.openJoinBtn.addEventListener('click', () => this._handleOpenJoin());

        this.els.joinBackBtn.addEventListener('click', () =>
        {
            if (this.busy)
            {
                return;
            }
            this._clearAlert();
            this._showView('home');
        });

        this.els.codeInput.addEventListener('input', () =>
        {
            const digitsOnly = this.els.codeInput.value.replace(/\D/g, '').slice(0, 3);
            if (this.els.codeInput.value !== digitsOnly)
            {
                this.els.codeInput.value = digitsOnly;
            }
            this.els.codeInput.classList.remove('is-invalid');
            this._clearAlert();
        });

        this.els.joinForm.addEventListener('submit', (event) =>
        {
            event.preventDefault();
            this._handleJoinSubmit();
        });

        this.els.copyCodeBtn.addEventListener('click', () => this._handleCopyCode());

        this.els.launchGameBtn.addEventListener('click', () =>
        {
            this.roomManager.launchGame();
        });

        this.els.leaveRoomBtn.addEventListener('click', () =>
        {
            this.roomManager.leaveRoom(true);
            this._clearAlert();
            this._showView('home');
        });
    }

    _bindRoomEvents ()
    {
        this.roomManager.on('update', (state) =>
        {
            if (state.status === 'waiting')
            {
                this._renderWaitingRoom(state);
            }
        });

        this.roomManager.on('gameStart', (state) =>
        {
            this.hide();
            this.onGameStart(state);
        });

        this.roomManager.on('roomClosed', ({ reason }) =>
        {
            this.show(reason || 'The room was closed.');
        });
    }

    _getValidatedName ()
    {
        const name = this.els.nameInput.value.trim();
        if (!name)
        {
            this.els.nameInput.classList.add('is-invalid');
            this.els.nameInput.classList.remove('tori-shake');
            void this.els.nameInput.offsetWidth;
            this.els.nameInput.classList.add('tori-shake');
            this._setAlert('Please enter your name before continuing.', 'error');
            this.els.nameInput.focus();
            return null;
        }
        return name.slice(0, 20);
    }

    async _handleCreateRoom ()
    {
        if (this.busy)
        {
            return;
        }

        const name = this._getValidatedName();
        if (!name)
        {
            return;
        }

        this._clearAlert();
        this._setBusy(true, 'creating');

        try
        {
            const state = await this.roomManager.createRoom(name);
            this._renderWaitingRoom(state);
            this._showView('waiting');
        }
        catch (err)
        {
            this._setAlert(err?.message || 'Could not create a room. Please try again.', 'error');
        }
        finally
        {
            this._setBusy(false);
        }
    }

    _handleOpenJoin ()
    {
        if (this.busy)
        {
            return;
        }

        const name = this._getValidatedName();
        if (!name)
        {
            return;
        }

        this._clearAlert();
        this.els.codeInput.value = '';
        this.els.codeInput.classList.remove('is-invalid');
        this._showView('join');
        this.els.codeInput.focus();
    }

    async _handleJoinSubmit ()
    {
        if (this.busy)
        {
            return;
        }

        const name = this._getValidatedName();
        if (!name)
        {
            this._showView('home');
            return;
        }

        const code = this.els.codeInput.value.trim();
        if (!/^\d{3}$/.test(code))
        {
            this.els.codeInput.classList.add('is-invalid');
            this.els.codeInput.classList.remove('tori-shake');
            void this.els.codeInput.offsetWidth;
            this.els.codeInput.classList.add('tori-shake');
            this._setAlert('Please enter a 3-digit room code (e.g. 482).', 'error');
            this.els.codeInput.focus();
            return;
        }

        this._clearAlert();
        this._setBusy(true, 'joining', code);

        try
        {
            const state = await this.roomManager.joinRoom(code, name);
            this._renderWaitingRoom(state);
            this._showView('waiting');
        }
        catch (err)
        {
            this.els.codeInput.classList.add('is-invalid');
            this._setAlert(err?.message || `No live room found with code ${code}.`, 'error');
            this.els.codeInput.focus();
            this.els.codeInput.select();
        }
        finally
        {
            this._setBusy(false);
        }
    }

    async _handleCopyCode ()
    {
        const code = this.roomManager.code;
        if (!code)
        {
            return;
        }

        try
        {
            if (navigator.clipboard && navigator.clipboard.writeText)
            {
                await navigator.clipboard.writeText(code);
            }
            this.els.copyCodeBtn.textContent = 'Copied!';
        }
        catch (_)
        {
            this.els.copyCodeBtn.textContent = `Code: ${code}`;
        }

        clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() =>
        {
            this.els.copyCodeBtn.textContent = 'Copy Code';
        }, 1600);
    }

    _renderWaitingRoom (state)
    {
        this.els.roomCodeDisplay.textContent = state.code || '---';

        const isOnline = state.mode === 'online';
        this.els.roomModeDot.className = isOnline
            ? 'tori-mode-dot'
            : 'tori-mode-dot tori-mode-dot--local';
        this.els.roomModeText.textContent = isOnline
            ? 'Live online room'
            : 'Local browser room';

        const count = state.players.length;
        this.els.playerCountBadge.textContent = `${count} ${count === 1 ? 'player' : 'players'}`;
        this.els.headerStatusText.textContent = `Room ${state.code}`;

        // Rebuild player list safely using DOM nodes
        this.els.playerList.innerHTML = '';
        for (const player of state.players)
        {
            const li = document.createElement('li');
            li.className = 'tori-player-item';

            const main = document.createElement('div');
            main.className = 'tori-player-main';

            const avatar = document.createElement('span');
            avatar.className = 'tori-avatar';
            avatar.textContent = (player.name.trim()[0] || '?').toUpperCase();

            const nameSpan = document.createElement('span');
            nameSpan.className = 'tori-player-name';
            nameSpan.textContent = player.name;

            main.appendChild(avatar);
            main.appendChild(nameSpan);

            const badges = document.createElement('div');
            badges.className = 'tori-player-badges';

            if (state.localPlayer && player.id === state.localPlayer.id)
            {
                const youBadge = document.createElement('span');
                youBadge.className = 'tori-badge-you';
                youBadge.textContent = 'you';
                badges.appendChild(youBadge);
            }

            if (player.isHost)
            {
                const hostBadge = document.createElement('span');
                hostBadge.className = 'tori-badge-host';
                hostBadge.textContent = 'host';
                badges.appendChild(hostBadge);
            }

            li.appendChild(main);
            li.appendChild(badges);
            this.els.playerList.appendChild(li);
        }

        // Toggle host launch controls vs guest waiting banner
        if (state.isHost)
        {
            this.els.hostControls.classList.remove('is-hidden');
            this.els.guestWaitingBanner.classList.add('is-hidden');
            this.els.leaveRoomBtn.textContent = 'Close Room';
        }
        else
        {
            this.els.hostControls.classList.add('is-hidden');
            this.els.guestWaitingBanner.classList.remove('is-hidden');
            this.els.leaveRoomBtn.textContent = 'Leave Room';
        }
    }

    _showView (viewName)
    {
        this.currentView = viewName;
        this.els.viewHome.classList.toggle('is-hidden', viewName !== 'home');
        this.els.viewJoin.classList.toggle('is-hidden', viewName !== 'join');
        this.els.viewWaiting.classList.toggle('is-hidden', viewName !== 'waiting');

        if (viewName === 'home')
        {
            this.els.headerStatusText.textContent = 'Lobby';
        }
        else if (viewName === 'join')
        {
            const currentName = this.els.nameInput.value.trim();
            this.els.headerStatusText.textContent = currentName || 'Join Room';
        }
    }

    _setBusy (busy, mode = '', code = '')
    {
        this.busy = busy;
        this.els.createRoomBtn.disabled = busy;
        this.els.openJoinBtn.disabled = busy;
        this.els.joinSubmitBtn.disabled = busy;
        this.els.joinBackBtn.disabled = busy;

        if (busy && mode === 'creating')
        {
            this.els.createRoomBtnText.textContent = 'Creating Room...';
        }
        else
        {
            this.els.createRoomBtnText.textContent = 'Create a Room';
        }

        if (busy && mode === 'joining')
        {
            this.els.joinSubmitBtnText.textContent = `Looking for Room ${code}...`;
        }
        else
        {
            this.els.joinSubmitBtnText.textContent = 'Join Room';
        }
    }

    _setAlert (message, type = 'error')
    {
        this.els.alert.textContent = message;
        this.els.alert.className = `tori-alert tori-alert--${type}`;
    }

    _clearAlert ()
    {
        this.els.alert.textContent = '';
        this.els.alert.className = 'tori-alert is-hidden';
    }
}
