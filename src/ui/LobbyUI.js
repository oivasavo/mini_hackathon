import './lobby.css';
import './quiplash.css';
import { ALLOWED_ROUND_COUNTS } from '../game/GameEngine';
import { ALL_CATEGORIES, LISTINGS_LAST_UPDATED } from '../data/toriListings.js';
import { createQuiplashAvatarElement } from '../data/characters';
import { soundFX } from '../audio/SoundFX';
import { LobbyListingStreams } from './LobbyListingStreams';

const STORAGE_NAME_KEY = 'toripeli-player-name';

export class LobbyUI
{
    constructor (mountTarget, roomManager)
    {
        this.mountTarget = typeof mountTarget === 'string'
            ? document.getElementById(mountTarget)
            : mountTarget;
        this.roomManager = roomManager;

        this.currentView = 'home'; // 'home' | 'join' | 'waiting'
        this.busy = false;
        this.copyTimer = null;
        this._seenLobbyPlayerIds = new Set();
        this._playerPositions = new Map();

        this._renderShell();
        this._cacheElements();
        this.listingStreams = new LobbyListingStreams(
            this.els.streamLeft,
            this.els.streamRight,
            this.els.lobbyHeader
        );
        this._bindDomEvents();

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
            // Ignore storage restrictions
        }

        this._showView('home');
    }

    showHome (noticeMessage = '')
    {
        this.els.root.classList.remove('is-hidden');
        this.els.closeConfirmModal.classList.add('is-hidden');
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

    showWaiting (state)
    {
        this.els.root.classList.remove('is-hidden');
        this._renderWaitingRoom(state);
        this._showView('waiting');

        if (state && state.role === 'host')
        {
            this.listingStreams.start();
        }
        else
        {
            this.listingStreams.stopSpawning();
        }
    }

    hide ()
    {
        this.els.root.classList.add('is-hidden');
        this.listingStreams.clear();
    }

    _renderShell ()
    {
        const root = document.createElement('div');
        root.className = 'tori-lobby';
        root.innerHTML = `
            <header class="tori-header" data-el="lobbyHeader">
                <div class="tori-header-inner">
                    <button type="button" class="tori-brand" data-el="brandLogo" aria-label="ToriPeli - Back to front page">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                    </button>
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

            <div class="tori-lobby-streams" aria-hidden="true">
                <div class="tori-stream-col tori-stream-col--left" data-el="streamLeft"></div>
                <div class="tori-stream-col tori-stream-col--right" data-el="streamRight"></div>
            </div>

            <main class="tori-main">
                <section class="tori-card" aria-label="ToriPeli Lobby">
                    <div class="tori-card-banner">
                        <h1>ToriPeli</h1>
                        <p>Guess the real Tori listing price across 3 clues</p>
                    </div>

                    <div class="tori-card-body">
                        <div class="tori-alert is-hidden" role="alert" data-el="alert"></div>

                        <!-- HOME VIEW -->
                        <div class="tori-view" data-view="home">
                            <div class="tori-field">
                                <label class="tori-label" for="toripeli-name-input">
                                    <span>Player name</span>
                                    <span class="tori-required">Required to join</span>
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
                                        placeholder="Enter your name to join a room..."
                                        data-el="nameInput"
                                    />
                                </div>
                                <p class="tori-helper">Hosting a room does not need a name. The host does not play.</p>
                            </div>

                            <div class="tori-actions tori-actions--stack" style="margin-top: 18px;">
                                <button type="button" class="tori-btn tori-btn--primary" data-el="openJoinBtn">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <circle cx="11" cy="11" r="7"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    <span>Join a Room</span>
                                </button>
                                <button type="button" class="tori-btn tori-btn--secondary" data-el="createRoomBtn">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <circle cx="12" cy="12" r="9"></circle>
                                        <line x1="12" y1="8" x2="12" y2="16"></line>
                                        <line x1="8" y1="12" x2="16" y2="12"></line>
                                    </svg>
                                    <span data-el="createRoomBtnText">Create a room as a host</span>
                                </button>
                            </div>
                        </div>

                        <!-- JOIN VIEW -->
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
                                    <p class="tori-helper">You can join waiting or ongoing games. Matching an existing player name inherits their points.</p>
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
                                    <div class="tori-ticket-top-row">
                                        <span class="tori-room-ticket-label">Room</span>
                                        <span class="tori-ticket-host-pill is-hidden" data-el="hostTicketBadge">host</span>
                                    </div>
                                    <span class="tori-room-code" data-el="roomCodeDisplay">---</span>
                                    <span class="tori-room-mode">
                                        <span class="tori-mode-dot" data-el="roomModeDot"></span>
                                        <span data-el="roomModeText">Live</span>
                                    </span>
                                </div>
                                <button type="button" class="tori-copy-btn" data-el="copyCodeBtn">
                                    Copy Code
                                </button>
                            </div>

                            <!-- Host-only Round Selector (3, 5, 10) -->
                            <div class="tori-rounds-box is-hidden" style="margin-top: 14px;" data-el="hostRoundsBox">
                                <div class="tori-rounds-head">
                                    <span class="tori-rounds-label">Rounds</span>
                                </div>
                                <div class="tori-rounds-grid" data-el="roundsButtons">
                                    ${ALLOWED_ROUND_COUNTS.map((n) => `
                                        <button type="button" class="tori-round-pill" data-round-count="${n}">
                                            ${n}
                                        </button>
                                    `).join('')}
                                </div>
                            </div>

                            <!-- Host-only Category Toggles -->
                            <div class="tori-categories-box is-hidden" style="margin-top: 10px;" data-el="hostCategoriesBox">
                                <button type="button" class="tori-cat-toggle-head" data-el="catCollapseBtn" aria-expanded="false">
                                    <span class="tori-rounds-label">Categories (<span data-el="catCountText">${ALL_CATEGORIES.length}/${ALL_CATEGORIES.length}</span>)</span>
                                    <span class="tori-cat-chevron" data-el="catChevron">▾</span>
                                </button>
                                <div class="tori-cat-panel is-hidden" data-el="catPanel">
                                    <div class="tori-cat-grid" data-el="catButtons">
                                        ${ALL_CATEGORIES.map((cat) => `
                                            <button type="button" class="tori-cat-chip is-active" data-category="${cat}">
                                                <span class="tori-cat-check">✓</span>
                                                <span>${cat}</span>
                                            </button>
                                        `).join('')}
                                    </div>
                                    <div class="tori-cat-footer">
                                        <span class="tori-cat-avail" data-el="catAvailText"></span>
                                        <button type="button" class="tori-cat-all-btn" data-el="catAllBtn">Select all</button>
                                    </div>
                                </div>
                            </div>

                            <!-- Guest read-only rounds summary -->
                            <div class="tori-guest-meta is-hidden" style="margin-top: 14px;" data-el="guestRoundsInfo">
                                <strong data-el="guestRoundsValue">5 rounds</strong>
                            </div>

                            <!-- Player List (Host is NOT included) -->
                            <div class="tori-players-box" style="margin-top: 14px;">
                                <div class="tori-players-header">
                                    <h2 class="tori-players-title">Players</h2>
                                    <span class="tori-player-count" data-el="playerCountBadge">0</span>
                                </div>
                                <ul class="tori-player-list" data-el="playerList"></ul>
                                <div class="tori-empty-players is-hidden" data-el="emptyPlayersMsg">
                                    Waiting for players...
                                </div>
                            </div>

                            <!-- Host-only Launch Game button -->
                            <div class="tori-actions tori-actions--stack is-hidden" style="margin-top: 14px;" data-el="hostControls">
                                <button type="button" class="tori-btn tori-btn--primary tori-btn--launch" data-el="launchGameBtn">
                                    Launch Game
                                </button>
                            </div>

                            <!-- Guest-only Waiting Indicator -->
                            <div class="tori-waiting-banner is-hidden" style="margin-top: 14px;" data-el="guestWaitingBanner">
                                <span class="tori-pulse-dot" aria-hidden="true"></span>
                                <span>Waiting for host</span>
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

            <!-- Host Close Room Confirmation Modal -->
            <div class="tori-confirm-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="toripeli-lobby-close-title" data-el="closeConfirmModal">
                <div class="tori-confirm-dialog">
                    <h2 id="toripeli-lobby-close-title">Close this room?</h2>
                    <p>This will disconnect all joined players.</p>
                    <div class="tori-confirm-actions">
                        <button type="button" class="tori-btn tori-btn--ghost" data-el="cancelCloseBtn">
                            Cancel
                        </button>
                        <button type="button" class="tori-btn tori-btn--primary" data-el="confirmCloseBtn">
                            Close Room
                        </button>
                    </div>
                </div>
            </div>
        `;

        this.mountTarget.appendChild(root);
        this.root = root;
    }

    _cacheElements ()
    {
        const q = (selector) => this.root.querySelector(selector);
        this.els = {
            root: this.root,
            lobbyHeader: q('[data-el="lobbyHeader"]'),
            brandLogo: q('[data-el="brandLogo"]'),
            streamLeft: q('[data-el="streamLeft"]'),
            streamRight: q('[data-el="streamRight"]'),
            card: q('.tori-card'),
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
            hostTicketBadge: q('[data-el="hostTicketBadge"]'),
            roomModeDot: q('[data-el="roomModeDot"]'),
            roomModeText: q('[data-el="roomModeText"]'),
            copyCodeBtn: q('[data-el="copyCodeBtn"]'),

            hostRoundsBox: q('[data-el="hostRoundsBox"]'),
            roundsButtons: Array.from(this.root.querySelectorAll('[data-round-count]')),
            hostCategoriesBox: q('[data-el="hostCategoriesBox"]'),
            catCollapseBtn: q('[data-el="catCollapseBtn"]'),
            catCountText: q('[data-el="catCountText"]'),
            catChevron: q('[data-el="catChevron"]'),
            catPanel: q('[data-el="catPanel"]'),
            catButtons: Array.from(this.root.querySelectorAll('[data-category]')),
            catAvailText: q('[data-el="catAvailText"]'),
            catAllBtn: q('[data-el="catAllBtn"]'),
            guestRoundsInfo: q('[data-el="guestRoundsInfo"]'),
            guestRoundsValue: q('[data-el="guestRoundsValue"]'),

            playersHeader: q('.tori-players-header'),
            playerCountBadge: q('[data-el="playerCountBadge"]'),
            playerList: q('[data-el="playerList"]'),
            emptyPlayersMsg: q('[data-el="emptyPlayersMsg"]'),

            hostControls: q('[data-el="hostControls"]'),
            launchGameBtn: q('[data-el="launchGameBtn"]'),
            guestWaitingBanner: q('[data-el="guestWaitingBanner"]'),
            leaveRoomBtn: q('[data-el="leaveRoomBtn"]'),

            closeConfirmModal: q('[data-el="closeConfirmModal"]'),
            cancelCloseBtn: q('[data-el="cancelCloseBtn"]'),
            confirmCloseBtn: q('[data-el="confirmCloseBtn"]')
        };
    }

    _bindDomEvents ()
    {
        this.els.brandLogo.addEventListener('click', () => this._handleGoHome());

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

        this.els.createRoomBtn.addEventListener('click', () => this._handleCreateRoomAsHost());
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

        for (const btn of this.els.roundsButtons)
        {
            btn.addEventListener('click', () =>
            {
                const count = Number(btn.getAttribute('data-round-count'));
                this.roomManager.setTotalRounds(count);
            });
        }

        this.els.catCollapseBtn.addEventListener('click', () =>
        {
            const isOpen = !this.els.catPanel.classList.contains('is-hidden');
            this.els.catPanel.classList.toggle('is-hidden', isOpen);
            this.els.catCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.catChevron.textContent = isOpen ? '▾' : '▴';
        });

        for (const btn of this.els.catButtons)
        {
            btn.addEventListener('click', () =>
            {
                const category = btn.getAttribute('data-category');
                this.roomManager.toggleCategory(category);
            });
        }

        this.els.catAllBtn.addEventListener('click', () =>
        {
            this.roomManager.setAllCategories(true);
        });

        this.els.copyCodeBtn.addEventListener('click', () => this._handleCopyCode());

        this.els.launchGameBtn.addEventListener('click', () =>
        {
            this.roomManager.launchGame();
        });

        this.els.leaveRoomBtn.addEventListener('click', () =>
        {
            if (this.roomManager.role === 'host')
            {
                this.els.closeConfirmModal.classList.remove('is-hidden');
                return;
            }
            this.roomManager.leaveRoom(true);
            this._clearAlert();
            this._showView('home');
        });

        this.els.cancelCloseBtn.addEventListener('click', () =>
        {
            this.els.closeConfirmModal.classList.add('is-hidden');
        });

        this.els.closeConfirmModal.addEventListener('click', (event) =>
        {
            if (event.target === this.els.closeConfirmModal)
            {
                this.els.closeConfirmModal.classList.add('is-hidden');
            }
        });

        this.els.confirmCloseBtn.addEventListener('click', () =>
        {
            this.els.closeConfirmModal.classList.add('is-hidden');
            this.roomManager.leaveRoom(true);
            this._clearAlert();
            this._showView('home');
        });
    }

    _handleGoHome ()
    {
        if (this.busy)
        {
            return;
        }

        if (this.currentView === 'waiting')
        {
            if (this.roomManager.role === 'host')
            {
                this.els.closeConfirmModal.classList.remove('is-hidden');
                return;
            }
            this.roomManager.leaveRoom(true);
        }

        this._clearAlert();
        if (this.currentView !== 'home')
        {
            this._showView('home');
        }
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
            this._setAlert('Please enter your player name before joining a room.', 'error');
            this.els.nameInput.focus();
            return null;
        }
        return name.slice(0, 20);
    }

    async _handleCreateRoomAsHost ()
    {
        if (this.busy)
        {
            return;
        }

        this._clearAlert();
        this._setBusy(true, 'creating');

        try
        {
            await this.roomManager.createRoomAsHost();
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
            await this.roomManager.joinRoom(code, name);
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

    _getOrCreateStagePosition (playerId)
    {
        if (this._playerPositions.has(playerId))
        {
            return this._playerPositions.get(playerId);
        }

        const existing = Array.from(this._playerPositions.values());
        let best = { x: 14 + Math.random() * 72, y: 22 + Math.random() * 58 };
        let bestMinDist = -1;

        for (let i = 0; i < 20; i += 1)
        {
            const cand = {
                x: 12 + Math.random() * 76,
                y: 22 + Math.random() * 58
            };
            if (existing.length === 0)
            {
                best = cand;
                break;
            }
            let minDist = Infinity;
            for (const pt of existing)
            {
                const dx = cand.x - pt.x;
                const dy = (cand.y - pt.y) * 0.75;
                const dist = Math.hypot(dx, dy);
                if (dist < minDist) minDist = dist;
            }
            if (minDist > bestMinDist)
            {
                bestMinDist = minDist;
                best = cand;
            }
        }

        this._playerPositions.set(playerId, best);
        return best;
    }

    _renderWaitingRoom (state)
    {
        const isHost = state.role === 'host';
        const players = isHost ? (state.players || []) : (state.me ? [state.me] : []);
        const count = isHost ? players.length : (state.playerCount || players.length);

        this.els.card.classList.toggle('tori-card--host-waiting', isHost);
        this.els.roomCodeDisplay.textContent = state.code || '---';
        this.els.hostTicketBadge.classList.toggle('is-hidden', !isHost);

        const isOnline = state.mode === 'online';
        this.els.roomModeDot.className = isOnline
            ? 'tori-mode-dot'
            : 'tori-mode-dot tori-mode-dot--local';
        this.els.roomModeText.textContent = isOnline
            ? 'Live online room'
            : 'Local browser room';

        this.els.playerCountBadge.textContent = `${count} ${count === 1 ? 'player' : 'players'}`;
        this.els.headerStatusText.textContent = isHost
            ? `Host • Room ${state.code}`
            : `Room ${state.code}`;

        // Round selector & categories (host only) vs read-only round info (players)
        this.els.hostRoundsBox.classList.toggle('is-hidden', !isHost);
        this.els.hostCategoriesBox.classList.toggle('is-hidden', !isHost);
        this.els.guestRoundsInfo.classList.toggle('is-hidden', isHost);
        this.els.guestRoundsValue.textContent = `${state.totalRounds} rounds`;

        if (isHost)
        {
            const selectedRounds = state.selectedRoundCount || state.totalRounds;
            for (const btn of this.els.roundsButtons)
            {
                const n = Number(btn.getAttribute('data-round-count'));
                btn.classList.toggle('is-active', n === selectedRounds);
            }

            const selectedCats = new Set(state.selectedCategories || ALL_CATEGORIES);
            this.els.catCountText.textContent = `${selectedCats.size}/${ALL_CATEGORIES.length}`;
            for (const btn of this.els.catButtons)
            {
                const cat = btn.getAttribute('data-category');
                const active = selectedCats.has(cat);
                btn.classList.toggle('is-active', active);
                const check = btn.querySelector('.tori-cat-check');
                if (check)
                {
                    check.textContent = active ? '✓' : '';
                }
            }

            const avail = state.availableListingCount ?? 0;
            this.els.catAvailText.textContent = `${avail} unused ${avail === 1 ? 'listing' : 'listings'} (last updated on ${LISTINGS_LAST_UPDATED})`;
            this.els.launchGameBtn.disabled = avail === 0;
        }

        // Host sees large scattered arena of all players; Players see ONLY their own figure & name
        this.els.playersHeader.classList.toggle('is-hidden', !isHost);
        this.els.playerList.innerHTML = '';

        if (isHost)
        {
            this.els.playerList.className = players.length > 0 ? 'tori-stage-arena' : 'tori-stage-arena is-hidden';
            this.els.emptyPlayersMsg.classList.toggle('is-hidden', players.length > 0);

            const currentIds = new Set();
            let anyNewJoined = false;

            for (const player of players)
            {
                currentIds.add(player.id);
                const isNew = !this._seenLobbyPlayerIds.has(player.id);
                if (isNew)
                {
                    anyNewJoined = true;
                }

                const pos = this._getOrCreateStagePosition(player.id);

                const li = document.createElement('li');
                li.className = 'tori-stage-player';
                li.style.left = `${pos.x.toFixed(1)}%`;
                li.style.top = `${pos.y.toFixed(1)}%`;

                const avatar = createQuiplashAvatarElement(player.characterId, {
                    mood: 'idle',
                    size: 'xl',
                    popIn: isNew
                });

                const nameSpan = document.createElement('span');
                nameSpan.className = 'tori-stage-name';
                nameSpan.textContent = player.name;

                li.appendChild(avatar);
                li.appendChild(nameSpan);
                this.els.playerList.appendChild(li);
            }

            // Prune positions for players who left
            for (const existingId of this._playerPositions.keys())
            {
                if (!currentIds.has(existingId))
                {
                    this._playerPositions.delete(existingId);
                }
            }

            this._seenLobbyPlayerIds = currentIds;
            if (anyNewJoined)
            {
                soundFX.playJoin();
            }
        }
        else
        {
            this.els.playerList.className = 'tori-solo-stage';
            this.els.emptyPlayersMsg.classList.add('is-hidden');

            const me = state.me;
            if (me)
            {
                const isNew = !this._seenLobbyPlayerIds.has(me.id);
                const li = document.createElement('li');
                li.className = 'tori-solo-player';

                const avatar = createQuiplashAvatarElement(me.characterId, {
                    mood: 'idle',
                    size: 'xl',
                    popIn: isNew
                });

                const nameSpan = document.createElement('span');
                nameSpan.className = 'tori-solo-name';
                nameSpan.textContent = me.name;

                li.appendChild(avatar);
                li.appendChild(nameSpan);
                this.els.playerList.appendChild(li);
                this._seenLobbyPlayerIds = new Set([me.id]);
            }
        }

        // Launch Game button is strictly HOST ONLY
        this.els.hostControls.classList.toggle('is-hidden', !isHost);
        this.els.guestWaitingBanner.classList.toggle('is-hidden', isHost);
        this.els.leaveRoomBtn.textContent = isHost ? 'Close Room' : 'Leave Room';
    }

    _showView (viewName)
    {
        this.currentView = viewName;
        this.els.viewHome.classList.toggle('is-hidden', viewName !== 'home');
        this.els.viewJoin.classList.toggle('is-hidden', viewName !== 'join');
        this.els.viewWaiting.classList.toggle('is-hidden', viewName !== 'waiting');

        if (viewName === 'home' || viewName === 'join')
        {
            this.listingStreams.start();
        }

        if (viewName === 'home')
        {
            this.els.card.classList.remove('tori-card--host-waiting');
            this._playerPositions.clear();
            this._seenLobbyPlayerIds.clear();
            this.els.headerStatusText.textContent = 'Lobby';
        }
        else if (viewName === 'join')
        {
            this.els.card.classList.remove('tori-card--host-waiting');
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
            this.els.createRoomBtnText.textContent = 'Create a room as a host';
        }

        if (busy && mode === 'joining')
        {
            this.els.joinSubmitBtnText.textContent = `Joining Room ${code}...`;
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
