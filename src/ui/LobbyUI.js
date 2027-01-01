import './lobby.css';
import './quiplash.css';
import {
    ALLOWED_ROUND_COUNTS,
    DEFAULT_SPY_DURATION_MIN,
    MAX_PHASE_DURATION_SEC,
    MAX_SPY_CANDIDATE_COUNT,
    MAX_SPY_DURATION_MIN,
    MIN_PHASE_DURATION_SEC,
    MIN_SPY_CANDIDATE_COUNT,
    MIN_SPY_DURATION_MIN,
    PHASE_DURATIONS_SEC,
    SPY_CANDIDATE_COUNT
} from '../game/GameEngine';
import {
    CLOSEST_BONUS_POINTS,
    DEFAULT_SCORING_MODE,
    SCORING_MODES,
    getScoringModeMeta
} from '../game/scoring';
import {
    DEFAULT_GAME_MODE,
    DEFAULT_SCAMMERS_TASK,
    GAME_MODES,
    SCAMMERS_TASKS,
    getGameModeMeta,
    getScammersTaskMeta
} from '../game/scammersTitles';
import { ALL_CATEGORIES, GLOBAL_PRICE_BOUNDS, LISTINGS_LAST_UPDATED } from '../data/toriListings.js';
import { createQuiplashAvatarElement } from '../data/characters';
import { soundFX } from '../audio/SoundFX';
import { LobbyListingStreams } from './LobbyListingStreams';
import {
    buildRoomJoinUrl,
    clearRoomCodeFromUrl,
    isLocalhostOrigin,
    parseRoomCodeFromUrl,
    renderRoomQrSvg
} from './roomInvite';

const STORAGE_NAME_KEY = 'toripeli-player-name';
const PRICE_SLIDER_STEPS = 1000;

const TIMER_ROWS_BY_MODE = {
    price: [
        { key: 'part1', label: 'Part 1 • Title' },
        { key: 'part2', label: 'Part 2 • Image' },
        { key: 'part3', label: 'Part 3 • Description' }
    ],
    scammers_titles: [
        { key: 'write', label: 'Part 1 • Write Title' },
        { key: 'vote', label: 'Part 2 • Vote' }
    ]
};

function renderTimerRowHtml(row) {
    const def = PHASE_DURATIONS_SEC[row.key] || 20;
    return `
        <div class="tori-timer-row">
            <span class="tori-timer-row-label">${row.label}</span>
            <div class="tori-timer-stepper">
                <button
                    type="button"
                    class="tori-timer-step-btn"
                    data-timer-step="-5"
                    data-timer-key="${row.key}"
                    aria-label="Decrease ${row.label} by 5 seconds"
                >−5</button>
                <div class="tori-timer-input-wrap">
                    <input
                        type="text"
                        inputmode="numeric"
                        pattern="[0-9]*"
                        maxlength="3"
                        class="tori-timer-input"
                        data-timer-input="${row.key}"
                        value="${def}"
                        aria-label="${row.label} duration in seconds"
                    />
                    <span class="tori-timer-unit">s</span>
                </div>
                <button
                    type="button"
                    class="tori-timer-step-btn"
                    data-timer-step="5"
                    data-timer-key="${row.key}"
                    aria-label="Increase ${row.label} by 5 seconds"
                >+5</button>
            </div>
        </div>
    `;
}

function formatEuro(value) {
    const n = Number.isFinite(value) ? Math.round(value) : 0;
    return `${n.toLocaleString('fi-FI')} €`;
}

function roundNiceEuro(raw, boundsMin, boundsMax) {
    let step = 1;
    if (raw >= 20000) step = 500;
    else if (raw >= 5000) step = 100;
    else if (raw >= 1000) step = 50;
    else if (raw >= 200) step = 10;
    else if (raw >= 50) step = 5;

    const rounded = Math.round(raw / step) * step;
    return Math.max(boundsMin, Math.min(boundsMax, rounded));
}

function priceToSliderStep(price, boundsMin, boundsMax) {
    if (boundsMax <= boundsMin) {
        return 0;
    }
    const clamped = Math.max(boundsMin, Math.min(boundsMax, price));
    const ratio = Math.log1p(clamped - boundsMin) / Math.log1p(boundsMax - boundsMin);
    return Math.round(ratio * PRICE_SLIDER_STEPS);
}

function sliderStepToPrice(step, boundsMin, boundsMax) {
    if (boundsMax <= boundsMin || step <= 0) {
        return boundsMin;
    }
    if (step >= PRICE_SLIDER_STEPS) {
        return boundsMax;
    }
    const ratio = step / PRICE_SLIDER_STEPS;
    const raw = boundsMin + Math.expm1(ratio * Math.log1p(boundsMax - boundsMin));
    return roundNiceEuro(raw, boundsMin, boundsMax);
}

export class LobbyUI {
    constructor(mountTarget, roomManager) {
        this.mountTarget = typeof mountTarget === 'string'
            ? document.getElementById(mountTarget)
            : mountTarget;
        this.roomManager = roomManager;

        this.currentView = 'home'; // 'home' | 'join' | 'waiting'
        this._vipTab = 'game'; // 'game' | 'settings' | 'give_host' (for Player-Host on phone)
        this._lastWaitingState = null;
        this._lastVipTargetsKey = null;
        this.busy = false;
        this.copyLinkTimer = null;
        this.invitedRoomCode = null;
        this._lastQrCode = null;
        this._lastQrUrl = '';
        this._seenLobbyPlayerIds = new Set();
        this._playerPositions = new Map();
        this._lastPriceRange = {
            min: GLOBAL_PRICE_BOUNDS.min,
            max: GLOBAL_PRICE_BOUNDS.max,
            boundsMin: GLOBAL_PRICE_BOUNDS.min,
            boundsMax: GLOBAL_PRICE_BOUNDS.max,
            isCustom: false
        };
        this._lastPhaseDurationsSec = {
            part1: PHASE_DURATIONS_SEC.part1,
            part2: PHASE_DURATIONS_SEC.part2,
            part3: PHASE_DURATIONS_SEC.part3,
            write: PHASE_DURATIONS_SEC.write,
            vote: PHASE_DURATIONS_SEC.vote
        };
        this._lastSpyDurationMin = DEFAULT_SPY_DURATION_MIN;
        this._lastSpyCandidateCount = SPY_CANDIDATE_COUNT;

        this._renderShell();
        this._cacheElements();
        this.listingStreams = new LobbyListingStreams(
            this.els.streamLeft,
            this.els.streamRight,
            this.els.lobbyHeader
        );
        this._bindDomEvents();

        try {
            const savedName = window.localStorage.getItem(STORAGE_NAME_KEY);
            if (savedName) {
                this.els.nameInput.value = savedName.slice(0, 20);
            }
        }
        catch (_) {
            // Ignore storage restrictions
        }

        this._showView('home');

        const urlRoomCode = parseRoomCodeFromUrl();
        if (urlRoomCode) {
            this._setInvitedRoom(urlRoomCode);
        }
    }

    showHome(noticeMessage = '') {
        this.els.root.classList.remove('is-hidden');
        this.els.closeConfirmModal.classList.add('is-hidden');
        this.els.qrModal.classList.add('is-hidden');
        this._clearInvitedRoom();
        this._showView('home');
        if (noticeMessage) {
            this._setAlert(noticeMessage, 'info');
        }
        else {
            this._clearAlert();
        }
    }

    showWaiting(state) {
        this.els.root.classList.remove('is-hidden');
        this._renderWaitingRoom(state);
        this._showView('waiting');

        if (state && state.role === 'host') {
            this.listingStreams.start();
            soundFX.startLobbyMusic();
        }
        else {
            this.listingStreams.stopSpawning();
            soundFX.stopAllMusic();
        }
    }

    hide() {
        this.els.root.classList.add('is-hidden');
        this.els.qrModal.classList.add('is-hidden');
        this.listingStreams.clear();
    }

    _renderShell() {
        const root = document.createElement('div');
        root.className = 'tori-lobby';
        root.innerHTML = `
            <header class="tori-header" data-el="lobbyHeader">
                <div class="tori-header-inner">
                    <button type="button" class="tori-brand" data-el="brandLogo" aria-label="toriPeli Beta - Back to front page">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                        <span class="tori-brand-beta">Beta</span>
                    </button>
                    <div class="tori-header-nav">
                        <span class="tori-nav-pill" data-el="headerStatus">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                                <circle cx="12" cy="7" r="4"></circle>
                            </svg>
                            <span data-el="headerStatusText">Lobby</span>
                        </span>
                        <button type="button" class="tori-header-btn" data-el="muteBtn" aria-label="Toggle sound">🔊</button>
                    </div>
                </div>
            </header>

            <div class="tori-lobby-streams" aria-hidden="true">
                <div class="tori-stream-col tori-stream-col--left" data-el="streamLeft"></div>
                <div class="tori-stream-col tori-stream-col--right" data-el="streamRight"></div>
            </div>

            <main class="tori-main">
                <section class="tori-card" aria-label="toriPeli Beta Lobby">
                    <div class="tori-card-banner">
                        <h1>toriPeli Beta</h1>
                        <p data-el="bannerSubtitle">Guess real Tori prices or fool friends with fake titles</p>
                    </div>

                    <div class="tori-card-body">
                        <div class="tori-alert is-hidden" role="alert" data-el="alert"></div>

                        <!-- HOME VIEW -->
                        <div class="tori-view" data-view="home">
                            <div class="tori-invite-banner is-hidden" data-el="inviteBanner">
                                <div class="tori-invite-banner-meta">
                                    <span class="tori-invite-kicker">Room Invite</span>
                                    <strong class="tori-invite-code" data-el="inviteRoomCode">Room ---</strong>
                                </div>
                                <button type="button" class="tori-back-btn" data-el="cancelInviteBtn">
                                    Cancel
                                </button>
                            </div>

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
                                <p class="tori-helper" data-el="nameHelper">Hosting a room does not need a name. The host does not play.</p>
                            </div>

                            <div class="tori-actions tori-actions--stack" style="margin-top: 18px;">
                                <button type="button" class="tori-btn tori-btn--primary" data-el="openJoinBtn">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                        <circle cx="11" cy="11" r="7"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    <span data-el="openJoinBtnText">Join a Room</span>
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
                                <div class="tori-room-ticket-side">
                                    <div class="tori-ticket-side-row">
                                        <button
                                            type="button"
                                            class="tori-qr-thumb is-hidden"
                                            data-el="ticketQrBtn"
                                            aria-label="Enlarge room QR code"
                                            title="Click to enlarge QR code"
                                        >
                                            <span class="tori-qr-thumb-box" data-el="ticketQrSvg"></span>
                                            <span class="tori-qr-thumb-caption">Scan to join</span>
                                        </button>
                                        <div class="tori-ticket-side-actions">
                                            <div class="tori-ticket-btn-row">
                                                <button type="button" class="tori-copy-btn is-hidden" data-el="copyLinkBtn">
                                                    Copy Link
                                                </button>
                                            </div>
                                            <div class="tori-ticket-avail is-hidden" data-el="roomAvailWrap">
                                                <span class="tori-ticket-avail-count" data-el="roomAvailText"></span>
                                                <span class="tori-ticket-avail-updated">Last updated ${LISTINGS_LAST_UPDATED}</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <!-- Player-Host (VIP) Mobile Tabs: Game | Settings | Give Host -->
                            <div class="tori-vip-tabs is-hidden" role="tablist" aria-label="Host Controls" style="margin-top: 12px;" data-el="vipTabsBar">
                                <button type="button" role="tab" class="tori-vip-tab is-active" data-vip-tab="game" aria-selected="true">
                                    Game
                                </button>
                                <button type="button" role="tab" class="tori-vip-tab" data-vip-tab="settings" aria-selected="false">
                                    Settings
                                </button>
                                <button type="button" role="tab" class="tori-vip-tab" data-vip-tab="give_host" aria-selected="false">
                                    Give Host
                                </button>
                            </div>

                            <!-- Player-Host QR Remote Toggle (shown on Game tab when online) -->
                            <div class="tori-vip-qr-bar is-hidden" style="margin-top: 10px;" data-el="vipQrBar">
                                <button type="button" class="tori-btn tori-btn--secondary tori-vip-qr-btn" data-el="vipQrToggleBtn">
                                    🔍 Enlarge QR on Screen
                                </button>
                            </div>

                            <!-- Player-Host Give Host Tab Panel -->
                            <div class="tori-vip-give-box is-hidden" style="margin-top: 12px;" data-el="vipGiveHostBox">
                                <div class="tori-rounds-head">
                                    <span class="tori-rounds-label">👑 Give Host to Another Player</span>
                                </div>
                                <div class="tori-vip-targets-list" data-el="vipTargetsList"></div>
                                <p class="tori-empty-players is-hidden" data-el="vipNoTargetsMsg">
                                    Waiting for other players to join...
                                </p>
                            </div>

                            <!-- Host-only Game Mode Selector -->
                            <div class="tori-rounds-box tori-mode-box is-hidden" style="margin-top: 14px;" data-el="hostModeBox">
                                <div class="tori-rounds-head">
                                    <span class="tori-rounds-label">Game Mode</span>
                                </div>
                                <div class="tori-mode-grid" data-el="gameModeButtons">
                                    ${GAME_MODES.map((m) => `
                                        <button type="button" class="tori-round-pill tori-mode-pill" data-game-mode="${m.id}">
                                            ${m.label}
                                        </button>
                                    `).join('')}
                                </div>
                                <p class="tori-scoring-desc" data-el="gameModeDesc">${getGameModeMeta(DEFAULT_GAME_MODE).description}</p>
                            </div>

                            <!-- Host-only Round Selector (3, 5, 10) -->
                            <div class="tori-rounds-box is-hidden" style="margin-top: 10px;" data-el="hostRoundsBox">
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

                            <!-- Host-only Scammers' Titles Task Selector (collapsible) -->
                            <div class="tori-categories-box tori-task-box is-hidden" style="margin-top: 10px;" data-el="hostScammersTaskBox">
                                <button type="button" class="tori-cat-toggle-head" data-el="scammersTaskCollapseBtn" aria-expanded="false">
                                    <span class="tori-rounds-label">Task (<span data-el="scammersTaskSummaryText">${getScammersTaskMeta(DEFAULT_SCAMMERS_TASK).label}</span>)</span>
                                    <span class="tori-cat-chevron" data-el="scammersTaskChevron">▾</span>
                                </button>
                                <div class="tori-cat-panel is-hidden" data-el="scammersTaskPanel">
                                    <div class="tori-mode-grid" style="margin-top: 10px;" data-el="scammersTaskButtons">
                                        ${SCAMMERS_TASKS.map((t) => `
                                            <button type="button" class="tori-round-pill tori-mode-pill" data-scammers-task="${t.id}">
                                                ${t.label}
                                            </button>
                                        `).join('')}
                                    </div>
                                    <p class="tori-scoring-desc" data-el="scammersTaskDesc">${getScammersTaskMeta(DEFAULT_SCAMMERS_TASK).description}</p>
                                </div>
                            </div>

                            <!-- Host-only Scoring Mode & Closest Bonus -->
                            <div class="tori-categories-box tori-scoring-box is-hidden" style="margin-top: 10px;" data-el="hostScoringBox">
                                <button type="button" class="tori-cat-toggle-head" data-el="scoringCollapseBtn" aria-expanded="false">
                                    <span class="tori-rounds-label">Scoring (<span data-el="scoringSummaryText">${getScoringModeMeta(DEFAULT_SCORING_MODE).label}</span>)</span>
                                    <span class="tori-cat-chevron" data-el="scoringChevron">▾</span>
                                </button>
                                <div class="tori-cat-panel is-hidden" data-el="scoringPanel">
                                    <div class="tori-scoring-grid" data-el="scoringButtons">
                                        ${SCORING_MODES.map((m) => `
                                            <button type="button" class="tori-round-pill tori-scoring-pill" data-scoring-mode="${m.id}">
                                                ${m.label}
                                            </button>
                                        `).join('')}
                                    </div>
                                    <p class="tori-scoring-desc" data-el="scoringModeDesc">${getScoringModeMeta(DEFAULT_SCORING_MODE).description}</p>
                                    <div class="tori-scoring-divider"></div>
                                    <button
                                        type="button"
                                        class="tori-bonus-toggle"
                                        role="switch"
                                        aria-checked="false"
                                        data-el="closestBonusBtn"
                                    >
                                        <span class="tori-bonus-toggle-text">
                                            <span class="tori-bonus-toggle-title">Closest-guess bonus</span>
                                            <span class="tori-bonus-toggle-sub">+${CLOSEST_BONUS_POINTS} pts to the closest final guess each round</span>
                                        </span>
                                        <span class="tori-switch" aria-hidden="true">
                                            <span class="tori-switch-thumb"></span>
                                        </span>
                                    </button>
                                </div>
                            </div>

                            <!-- Host-only Round Timers (both modes, collapsible) -->
                            <div class="tori-categories-box tori-timers-box is-hidden" style="margin-top: 10px;" data-el="hostTimersBox">
                                <button type="button" class="tori-cat-toggle-head" data-el="timersCollapseBtn" aria-expanded="false">
                                    <span class="tori-rounds-label">Round timers (<span data-el="timersSummaryText">${PHASE_DURATIONS_SEC.part1}s / ${PHASE_DURATIONS_SEC.part2}s / ${PHASE_DURATIONS_SEC.part3}s</span>)</span>
                                    <span class="tori-cat-chevron" data-el="timersChevron">▾</span>
                                </button>
                                <div class="tori-cat-panel is-hidden" data-el="timersPanel">
                                    <div class="tori-timers-list" data-el="timerGroupPrice">
                                        ${TIMER_ROWS_BY_MODE.price.map((row) => renderTimerRowHtml(row)).join('')}
                                    </div>
                                    <div class="tori-timers-list is-hidden" data-el="timerGroupScammers">
                                        ${TIMER_ROWS_BY_MODE.scammers_titles.map((row) => renderTimerRowHtml(row)).join('')}
                                    </div>
                                    <div class="tori-timers-list is-hidden" data-el="timerGroupSpy">
                                        <div class="tori-timer-row">
                                            <span class="tori-timer-row-label">Discussion &amp; Vote Timer</span>
                                            <div class="tori-timer-stepper">
                                                <button
                                                    type="button"
                                                    class="tori-timer-step-btn"
                                                    data-spy-timer-step="-1"
                                                    aria-label="Decrease spyTori timer by 1 minute"
                                                >−1</button>
                                                <div class="tori-timer-input-wrap tori-timer-input-wrap--min">
                                                    <input
                                                        type="text"
                                                        inputmode="numeric"
                                                        pattern="[0-9]*"
                                                        maxlength="2"
                                                        class="tori-timer-input"
                                                        data-el="spyTimerInput"
                                                        value="${DEFAULT_SPY_DURATION_MIN}"
                                                        aria-label="spyTori duration in minutes"
                                                    />
                                                    <span class="tori-timer-unit">min</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    class="tori-timer-step-btn"
                                                    data-spy-timer-step="1"
                                                    aria-label="Increase spyTori timer by 1 minute"
                                                >+1</button>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="tori-cat-footer tori-timers-footer">
                                        <span class="tori-timers-range-hint" data-el="timersRangeHint">${MIN_PHASE_DURATION_SEC}s – ${MAX_PHASE_DURATION_SEC}s</span>
                                        <button type="button" class="tori-cat-all-btn" data-el="timersResetBtn">Reset</button>
                                    </div>
                                </div>
                            </div>

                            <!-- Host-only spyTori Options (collapsible) -->
                            <div class="tori-categories-box tori-spy-options-box is-hidden" style="margin-top: 10px;" data-el="hostSpyOptionsBox">
                                <button type="button" class="tori-cat-toggle-head" data-el="spyOptionsCollapseBtn" aria-expanded="false">
                                    <span class="tori-rounds-label">spyTori options (<span data-el="spyOptionsSummaryText">${SPY_CANDIDATE_COUNT} listings</span>)</span>
                                    <span class="tori-cat-chevron" data-el="spyOptionsChevron">▾</span>
                                </button>
                                <div class="tori-cat-panel is-hidden" data-el="spyOptionsPanel">
                                    <div class="tori-timers-list">
                                        <div class="tori-timer-row">
                                            <span class="tori-timer-row-label">Context listings for Spy</span>
                                            <div class="tori-timer-stepper">
                                                <button
                                                    type="button"
                                                    class="tori-timer-step-btn"
                                                    data-spy-count-step="-5"
                                                    aria-label="Decrease spy context listings by 5"
                                                >−5</button>
                                                <div class="tori-timer-input-wrap">
                                                    <input
                                                        type="text"
                                                        inputmode="numeric"
                                                        pattern="[0-9]*"
                                                        maxlength="3"
                                                        class="tori-timer-input"
                                                        data-el="spyCountInput"
                                                        value="${SPY_CANDIDATE_COUNT}"
                                                        aria-label="Number of context listings for the spy"
                                                    />
                                                </div>
                                                <button
                                                    type="button"
                                                    class="tori-timer-step-btn"
                                                    data-spy-count-step="5"
                                                    aria-label="Increase spy context listings by 5"
                                                >+5</button>
                                            </div>
                                        </div>
                                        <div class="tori-timer-row">
                                            <span class="tori-timer-row-label">Spy listing view</span>
                                            <div class="tori-spy-view-pills" data-el="spyViewButtons">
                                                <button type="button" class="tori-round-pill tori-spy-view-pill is-active" data-spy-view-mode="grid">
                                                    Grid
                                                </button>
                                                <button type="button" class="tori-round-pill tori-spy-view-pill" data-spy-view-mode="swipe">
                                                    Swipe
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="tori-scoring-divider"></div>
                                    <div class="tori-spy-toggles-stack">
                                        <button
                                            type="button"
                                            class="tori-bonus-toggle"
                                            role="switch"
                                            aria-checked="false"
                                            data-el="spyAutoElimBtn"
                                        >
                                            <span class="tori-bonus-toggle-text">
                                                <span class="tori-bonus-toggle-title">Auto cross-out decoys</span>
                                                <span class="tori-bonus-toggle-sub">Fake listings cross out over time as the clock runs down</span>
                                            </span>
                                            <span class="tori-switch" aria-hidden="true">
                                                <span class="tori-switch-thumb"></span>
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            class="tori-bonus-toggle"
                                            role="switch"
                                            aria-checked="false"
                                            data-el="spyMineRevealBtn"
                                        >
                                            <span class="tori-bonus-toggle-text">
                                                <span class="tori-bonus-toggle-title">Mine out picture</span>
                                                <span class="tori-bonus-toggle-sub">Non-spies mine away white blocks to reveal the listing</span>
                                            </span>
                                            <span class="tori-switch" aria-hidden="true">
                                                <span class="tori-switch-thumb"></span>
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            class="tori-bonus-toggle"
                                            role="switch"
                                            aria-checked="false"
                                            data-el="spyAllSpiesBtn"
                                        >
                                            <span class="tori-bonus-toggle-text">
                                                <span class="tori-bonus-toggle-title">Everyone is a Spy (Debug)</span>
                                                <span class="tori-bonus-toggle-sub">Give every player the Spy view for testing</span>
                                            </span>
                                            <span class="tori-switch" aria-hidden="true">
                                                <span class="tori-switch-thumb"></span>
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <!-- Host-only Emoji Rain Toggle (all gamemodes) -->
                            <div class="tori-rounds-box tori-emoji-setting-box is-hidden" style="margin-top: 10px;" data-el="hostEmojiSpamBox">
                                <button
                                    type="button"
                                    class="tori-bonus-toggle is-active"
                                    role="switch"
                                    aria-checked="true"
                                    data-el="emojiSpamBtn"
                                >
                                    <span class="tori-bonus-toggle-text">
                                        <span class="tori-bonus-toggle-title">Emoji spam on TV</span>
                                        <span class="tori-bonus-toggle-sub">Give every player 3 random emojis to drop down the host screen</span>
                                    </span>
                                    <span class="tori-switch" aria-hidden="true">
                                        <span class="tori-switch-thumb"></span>
                                    </span>
                                </button>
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
                                        <button type="button" class="tori-cat-all-btn" data-el="catAllBtn">Select all</button>
                                    </div>
                                </div>
                            </div>

                            <!-- Host-only Price Range -->
                            <div class="tori-categories-box tori-price-box is-hidden" style="margin-top: 10px;" data-el="hostPriceRangeBox">
                                <button type="button" class="tori-cat-toggle-head" data-el="priceCollapseBtn" aria-expanded="false">
                                    <span class="tori-rounds-label">Price range (<span data-el="priceRangeText">${formatEuro(GLOBAL_PRICE_BOUNDS.min)} – ${formatEuro(GLOBAL_PRICE_BOUNDS.max)}</span>)</span>
                                    <span class="tori-cat-chevron" data-el="priceChevron">▾</span>
                                </button>
                                <div class="tori-cat-panel is-hidden" data-el="pricePanel">
                                    <div class="tori-price-inputs">
                                        <label class="tori-price-field">
                                            <span class="tori-price-field-label">Min</span>
                                            <div class="tori-price-input-wrap">
                                                <input
                                                    type="text"
                                                    inputmode="numeric"
                                                    pattern="[0-9]*"
                                                    class="tori-price-input"
                                                    data-el="priceMinInput"
                                                    aria-label="Minimum price in euros"
                                                />
                                                <span class="tori-price-currency">€</span>
                                            </div>
                                        </label>
                                        <span class="tori-price-dash" aria-hidden="true">–</span>
                                        <label class="tori-price-field">
                                            <span class="tori-price-field-label">Max</span>
                                            <div class="tori-price-input-wrap">
                                                <input
                                                    type="text"
                                                    inputmode="numeric"
                                                    pattern="[0-9]*"
                                                    class="tori-price-input"
                                                    data-el="priceMaxInput"
                                                    aria-label="Maximum price in euros"
                                                />
                                                <span class="tori-price-currency">€</span>
                                            </div>
                                        </label>
                                    </div>

                                    <div class="tori-range-slider" data-el="priceSliderWrap">
                                        <div class="tori-range-track">
                                            <div class="tori-range-fill" data-el="priceSliderFill"></div>
                                        </div>
                                        <input
                                            type="range"
                                            min="0"
                                            max="${PRICE_SLIDER_STEPS}"
                                            step="1"
                                            value="0"
                                            class="tori-range-input tori-range-input--min"
                                            data-el="priceMinSlider"
                                            aria-label="Minimum price slider"
                                        />
                                        <input
                                            type="range"
                                            min="0"
                                            max="${PRICE_SLIDER_STEPS}"
                                            step="1"
                                            value="${PRICE_SLIDER_STEPS}"
                                            class="tori-range-input tori-range-input--max"
                                            data-el="priceMaxSlider"
                                            aria-label="Maximum price slider"
                                        />
                                    </div>
                                    <div class="tori-range-bounds">
                                        <span data-el="priceBoundMinText">${formatEuro(GLOBAL_PRICE_BOUNDS.min)}</span>
                                        <span data-el="priceBoundMaxText">${formatEuro(GLOBAL_PRICE_BOUNDS.max)}</span>
                                    </div>

                                    <div class="tori-cat-footer">
                                        <button type="button" class="tori-cat-all-btn" data-el="priceResetBtn">Reset</button>
                                    </div>
                                </div>
                            </div>

                            <!-- Guest read-only rounds summary -->
                            <div class="tori-guest-meta is-hidden" style="margin-top: 14px;" data-el="guestRoundsInfo">
                                <strong data-el="guestRoundsValue">5 rounds</strong>
                            </div>

            <!-- Player List (Host is NOT included) -->
                            <div class="tori-players-box" style="margin-top: 14px;" data-el="playersBox">
                                <div class="tori-players-header">
                                    <h2 class="tori-players-title">Players</h2>
                                    <span class="tori-player-count" data-el="playerCountBadge">0</span>
                                </div>
                                <ul class="tori-player-list" data-el="playerList"></ul>
                                <div class="tori-empty-players is-hidden" data-el="emptyPlayersMsg">
                                    Waiting for players...
                                </div>
                            </div>

                            <!-- Host-only Launch + Close footer -->
                            <div class="tori-waiting-footer">
                                <div class="tori-actions tori-actions--stack is-hidden" data-el="hostControls">
                                    <button type="button" class="tori-btn tori-btn--primary tori-btn--launch" data-el="launchGameBtn">
                                        Launch Game
                                    </button>
                                </div>

                                <!-- Guest-only Waiting Indicator -->
                                <div class="tori-waiting-banner is-hidden" data-el="guestWaitingBanner">
                                    <span class="tori-pulse-dot" aria-hidden="true"></span>
                                    <span>Waiting for host</span>
                                </div>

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

            <!-- Host Enlarged QR Code Modal -->
            <div class="tori-confirm-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="toripeli-lobby-qr-title" data-el="qrModal">
                <div class="tori-confirm-dialog tori-qr-dialog">
                    <h2 id="toripeli-lobby-qr-title">Scan to Join</h2>
                    <div class="tori-qr-modal-code" data-el="qrModalCode">Room ---</div>
                    <div class="tori-qr-modal-frame" data-el="qrModalSvg"></div>
                    <p class="tori-qr-modal-url" data-el="qrModalUrl"></p>
                    <p class="tori-qr-modal-tip is-hidden" data-el="qrModalLocalTip">
                        Using localhost — open via your network IP or deployed URL for phones to scan.
                    </p>
                    <div class="tori-confirm-actions">
                        <button type="button" class="tori-btn tori-btn--secondary" data-el="qrModalCopyLinkBtn">
                            Copy Link
                        </button>
                        <button type="button" class="tori-btn tori-btn--primary" data-el="qrModalCloseBtn">
                            Close
                        </button>
                    </div>
                </div>
            </div>
        `;

        this.mountTarget.appendChild(root);
        this.root = root;
    }

    _cacheElements() {
        const q = (selector) => this.root.querySelector(selector);
        this.els = {
            root: this.root,
            lobbyHeader: q('[data-el="lobbyHeader"]'),
            brandLogo: q('[data-el="brandLogo"]'),
            streamLeft: q('[data-el="streamLeft"]'),
            streamRight: q('[data-el="streamRight"]'),
            card: q('.tori-card'),
            bannerSubtitle: q('[data-el="bannerSubtitle"]'),
            alert: q('[data-el="alert"]'),
            headerStatusText: q('[data-el="headerStatusText"]'),
            muteBtn: q('[data-el="muteBtn"]'),

            viewHome: q('[data-view="home"]'),
            viewJoin: q('[data-view="join"]'),
            viewWaiting: q('[data-view="waiting"]'),

            inviteBanner: q('[data-el="inviteBanner"]'),
            inviteRoomCode: q('[data-el="inviteRoomCode"]'),
            cancelInviteBtn: q('[data-el="cancelInviteBtn"]'),
            nameInput: q('[data-el="nameInput"]'),
            nameHelper: q('[data-el="nameHelper"]'),
            createRoomBtn: q('[data-el="createRoomBtn"]'),
            createRoomBtnText: q('[data-el="createRoomBtnText"]'),
            openJoinBtn: q('[data-el="openJoinBtn"]'),
            openJoinBtnText: q('[data-el="openJoinBtnText"]'),

            joinBackBtn: q('[data-el="joinBackBtn"]'),
            joinForm: q('[data-el="joinForm"]'),
            codeInput: q('[data-el="codeInput"]'),
            joinSubmitBtn: q('[data-el="joinSubmitBtn"]'),
            joinSubmitBtnText: q('[data-el="joinSubmitBtnText"]'),

            roomCodeDisplay: q('[data-el="roomCodeDisplay"]'),
            hostTicketBadge: q('[data-el="hostTicketBadge"]'),
            roomModeDot: q('[data-el="roomModeDot"]'),
            roomModeText: q('[data-el="roomModeText"]'),
            ticketQrBtn: q('[data-el="ticketQrBtn"]'),
            ticketQrSvg: q('[data-el="ticketQrSvg"]'),
            copyLinkBtn: q('[data-el="copyLinkBtn"]'),
            roomAvailWrap: q('[data-el="roomAvailWrap"]'),
            roomAvailText: q('[data-el="roomAvailText"]'),

            vipTabsBar: q('[data-el="vipTabsBar"]'),
            vipTabButtons: Array.from(this.root.querySelectorAll('[data-vip-tab]')),
            vipQrBar: q('[data-el="vipQrBar"]'),
            vipQrToggleBtn: q('[data-el="vipQrToggleBtn"]'),
            vipGiveHostBox: q('[data-el="vipGiveHostBox"]'),
            vipTargetsList: q('[data-el="vipTargetsList"]'),
            vipNoTargetsMsg: q('[data-el="vipNoTargetsMsg"]'),

            hostModeBox: q('[data-el="hostModeBox"]'),
            gameModeButtons: Array.from(this.root.querySelectorAll('[data-game-mode]')),
            gameModeDesc: q('[data-el="gameModeDesc"]'),
            hostScammersTaskBox: q('[data-el="hostScammersTaskBox"]'),
            scammersTaskCollapseBtn: q('[data-el="scammersTaskCollapseBtn"]'),
            scammersTaskSummaryText: q('[data-el="scammersTaskSummaryText"]'),
            scammersTaskChevron: q('[data-el="scammersTaskChevron"]'),
            scammersTaskPanel: q('[data-el="scammersTaskPanel"]'),
            scammersTaskButtons: Array.from(this.root.querySelectorAll('[data-scammers-task]')),
            scammersTaskDesc: q('[data-el="scammersTaskDesc"]'),
            hostRoundsBox: q('[data-el="hostRoundsBox"]'),
            roundsButtons: Array.from(this.root.querySelectorAll('[data-round-count]')),
            hostScoringBox: q('[data-el="hostScoringBox"]'),
            scoringCollapseBtn: q('[data-el="scoringCollapseBtn"]'),
            scoringSummaryText: q('[data-el="scoringSummaryText"]'),
            scoringChevron: q('[data-el="scoringChevron"]'),
            scoringPanel: q('[data-el="scoringPanel"]'),
            scoringButtons: Array.from(this.root.querySelectorAll('[data-scoring-mode]')),
            scoringModeDesc: q('[data-el="scoringModeDesc"]'),
            closestBonusBtn: q('[data-el="closestBonusBtn"]'),
            hostTimersBox: q('[data-el="hostTimersBox"]'),
            timersCollapseBtn: q('[data-el="timersCollapseBtn"]'),
            timersSummaryText: q('[data-el="timersSummaryText"]'),
            timersChevron: q('[data-el="timersChevron"]'),
            timersPanel: q('[data-el="timersPanel"]'),
            timerGroupPrice: q('[data-el="timerGroupPrice"]'),
            timerGroupScammers: q('[data-el="timerGroupScammers"]'),
            timerGroupSpy: q('[data-el="timerGroupSpy"]'),
            spyTimerStepButtons: Array.from(this.root.querySelectorAll('[data-spy-timer-step]')),
            spyTimerInput: q('[data-el="spyTimerInput"]'),
            timersRangeHint: q('[data-el="timersRangeHint"]'),
            timerStepButtons: Array.from(this.root.querySelectorAll('[data-timer-step]')),
            timerInputs: Array.from(this.root.querySelectorAll('[data-timer-input]')),
            timersResetBtn: q('[data-el="timersResetBtn"]'),
            hostSpyOptionsBox: q('[data-el="hostSpyOptionsBox"]'),
            spyOptionsCollapseBtn: q('[data-el="spyOptionsCollapseBtn"]'),
            spyOptionsSummaryText: q('[data-el="spyOptionsSummaryText"]'),
            spyOptionsChevron: q('[data-el="spyOptionsChevron"]'),
            spyOptionsPanel: q('[data-el="spyOptionsPanel"]'),
            spyCountStepButtons: Array.from(this.root.querySelectorAll('[data-spy-count-step]')),
            spyCountInput: q('[data-el="spyCountInput"]'),
            spyViewButtons: Array.from(this.root.querySelectorAll('[data-spy-view-mode]')),
            spyAutoElimBtn: q('[data-el="spyAutoElimBtn"]'),
            spyMineRevealBtn: q('[data-el="spyMineRevealBtn"]'),
            spyAllSpiesBtn: q('[data-el="spyAllSpiesBtn"]'),
            hostEmojiSpamBox: q('[data-el="hostEmojiSpamBox"]'),
            emojiSpamBtn: q('[data-el="emojiSpamBtn"]'),
            hostCategoriesBox: q('[data-el="hostCategoriesBox"]'),
            catCollapseBtn: q('[data-el="catCollapseBtn"]'),
            catCountText: q('[data-el="catCountText"]'),
            catChevron: q('[data-el="catChevron"]'),
            catPanel: q('[data-el="catPanel"]'),
            catButtons: Array.from(this.root.querySelectorAll('[data-category]')),
            catAllBtn: q('[data-el="catAllBtn"]'),
            hostPriceRangeBox: q('[data-el="hostPriceRangeBox"]'),
            priceCollapseBtn: q('[data-el="priceCollapseBtn"]'),
            priceRangeText: q('[data-el="priceRangeText"]'),
            priceChevron: q('[data-el="priceChevron"]'),
            pricePanel: q('[data-el="pricePanel"]'),
            priceMinInput: q('[data-el="priceMinInput"]'),
            priceMaxInput: q('[data-el="priceMaxInput"]'),
            priceSliderFill: q('[data-el="priceSliderFill"]'),
            priceMinSlider: q('[data-el="priceMinSlider"]'),
            priceMaxSlider: q('[data-el="priceMaxSlider"]'),
            priceBoundMinText: q('[data-el="priceBoundMinText"]'),
            priceBoundMaxText: q('[data-el="priceBoundMaxText"]'),
            priceResetBtn: q('[data-el="priceResetBtn"]'),
            guestRoundsInfo: q('[data-el="guestRoundsInfo"]'),
            guestRoundsValue: q('[data-el="guestRoundsValue"]'),

            playersBox: q('[data-el="playersBox"]'),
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
            confirmCloseBtn: q('[data-el="confirmCloseBtn"]'),

            qrModal: q('[data-el="qrModal"]'),
            qrModalCode: q('[data-el="qrModalCode"]'),
            qrModalSvg: q('[data-el="qrModalSvg"]'),
            qrModalUrl: q('[data-el="qrModalUrl"]'),
            qrModalLocalTip: q('[data-el="qrModalLocalTip"]'),
            qrModalCopyLinkBtn: q('[data-el="qrModalCopyLinkBtn"]'),
            qrModalCloseBtn: q('[data-el="qrModalCloseBtn"]')
        };
    }

    _bindDomEvents() {
        this.els.brandLogo.addEventListener('click', () => this._handleGoHome());
        this.els.muteBtn.addEventListener('click', () => {
            const muted = soundFX.toggleMute();
            this.els.muteBtn.textContent = muted ? '🔇' : '🔊';
        });

        this.els.nameInput.addEventListener('input', () => {
            this.els.nameInput.classList.remove('is-invalid');
            this._clearAlert();
            try {
                window.localStorage.setItem(STORAGE_NAME_KEY, this.els.nameInput.value.trim());
            }
            catch (_) {
                // Ignore
            }
        });

        this.els.nameInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && this.invitedRoomCode && this.currentView === 'home') {
                event.preventDefault();
                this._handleJoinInvitedRoom();
            }
        });

        this.els.cancelInviteBtn.addEventListener('click', () => {
            if (this.busy) {
                return;
            }
            this._clearAlert();
            this._clearInvitedRoom();
        });

        this.els.createRoomBtn.addEventListener('click', () => this._handleCreateRoomAsHost());
        this.els.openJoinBtn.addEventListener('click', () => {
            if (this.invitedRoomCode) {
                this._handleJoinInvitedRoom();
                return;
            }
            this._handleOpenJoin();
        });

        this.els.joinBackBtn.addEventListener('click', () => {
            if (this.busy) {
                return;
            }
            this._clearAlert();
            this._showView('home');
        });

        this.els.codeInput.addEventListener('input', () => {
            const digitsOnly = this.els.codeInput.value.replace(/\D/g, '').slice(0, 3);
            if (this.els.codeInput.value !== digitsOnly) {
                this.els.codeInput.value = digitsOnly;
            }
            this.els.codeInput.classList.remove('is-invalid');
            this._clearAlert();
        });

        this.els.joinForm.addEventListener('submit', (event) => {
            event.preventDefault();
            this._handleJoinSubmit();
        });

        for (const btn of this.els.gameModeButtons) {
            btn.addEventListener('click', () => {
                const mode = btn.getAttribute('data-game-mode');
                this.roomManager.setGameMode(mode);
            });
        }

        this.els.scammersTaskCollapseBtn.addEventListener('click', () => {
            const isOpen = !this.els.scammersTaskPanel.classList.contains('is-hidden');
            this.els.scammersTaskPanel.classList.toggle('is-hidden', isOpen);
            this.els.scammersTaskCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.scammersTaskChevron.textContent = isOpen ? '▾' : '▴';
        });

        for (const btn of this.els.scammersTaskButtons) {
            btn.addEventListener('click', () => {
                const task = btn.getAttribute('data-scammers-task');
                this.roomManager.setScammersTask(task);
            });
        }

        for (const btn of this.els.roundsButtons) {
            btn.addEventListener('click', () => {
                const count = Number(btn.getAttribute('data-round-count'));
                this.roomManager.setTotalRounds(count);
            });
        }

        this.els.scoringCollapseBtn.addEventListener('click', () => {
            const isOpen = !this.els.scoringPanel.classList.contains('is-hidden');
            this.els.scoringPanel.classList.toggle('is-hidden', isOpen);
            this.els.scoringCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.scoringChevron.textContent = isOpen ? '▾' : '▴';
        });

        for (const btn of this.els.scoringButtons) {
            btn.addEventListener('click', () => {
                const mode = btn.getAttribute('data-scoring-mode');
                this.roomManager.setScoringMode(mode);
            });
        }

        this.els.closestBonusBtn.addEventListener('click', () => {
            this.roomManager.toggleClosestBonus();
        });

        this.els.timersCollapseBtn.addEventListener('click', () => {
            const isOpen = !this.els.timersPanel.classList.contains('is-hidden');
            this.els.timersPanel.classList.toggle('is-hidden', isOpen);
            this.els.timersCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.timersChevron.textContent = isOpen ? '▾' : '▴';
        });

        for (const btn of this.els.timerStepButtons) {
            btn.addEventListener('click', () => {
                const key = btn.getAttribute('data-timer-key');
                const delta = Number(btn.getAttribute('data-timer-step'));
                const current = this._lastPhaseDurationsSec[key] ?? PHASE_DURATIONS_SEC[key] ?? 20;
                const next = Math.max(MIN_PHASE_DURATION_SEC, Math.min(MAX_PHASE_DURATION_SEC, current + delta));
                this.roomManager.setPhaseDuration(key, next);
            });
        }

        for (const inputEl of this.els.timerInputs) {
            const key = inputEl.getAttribute('data-timer-input');

            inputEl.addEventListener('input', () => {
                const digitsOnly = inputEl.value.replace(/\D/g, '').slice(0, 3);
                if (inputEl.value !== digitsOnly) {
                    inputEl.value = digitsOnly;
                }
                if (digitsOnly === '') {
                    return;
                }
                const parsed = Number.parseInt(digitsOnly, 10);
                if (Number.isFinite(parsed) && parsed >= MIN_PHASE_DURATION_SEC && parsed <= MAX_PHASE_DURATION_SEC) {
                    this.roomManager.setPhaseDuration(key, parsed);
                }
            });

            inputEl.addEventListener('blur', () => {
                const digitsOnly = inputEl.value.replace(/\D/g, '').slice(0, 3);
                const fallback = this._lastPhaseDurationsSec[key] ?? PHASE_DURATIONS_SEC[key] ?? 20;
                if (digitsOnly === '') {
                    inputEl.value = String(fallback);
                    return;
                }
                const parsed = Number.parseInt(digitsOnly, 10);
                const clamped = Number.isFinite(parsed)
                    ? Math.max(MIN_PHASE_DURATION_SEC, Math.min(MAX_PHASE_DURATION_SEC, parsed))
                    : fallback;
                inputEl.value = String(clamped);
                this.roomManager.setPhaseDuration(key, clamped);
            });

            inputEl.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    inputEl.blur();
                }
            });
        }

        this.els.timersResetBtn.addEventListener('click', () => {
            this.roomManager.resetPhaseDurations();
        });

        for (const btn of this.els.spyTimerStepButtons) {
            btn.addEventListener('click', () => {
                const delta = Number(btn.getAttribute('data-spy-timer-step'));
                const current = this._lastSpyDurationMin ?? DEFAULT_SPY_DURATION_MIN;
                const next = Math.max(MIN_SPY_DURATION_MIN, Math.min(MAX_SPY_DURATION_MIN, current + delta));
                this.roomManager.setSpyDurationMin(next);
            });
        }

        this.els.spyTimerInput.addEventListener('input', () => {
            const digitsOnly = this.els.spyTimerInput.value.replace(/\D/g, '').slice(0, 2);
            if (this.els.spyTimerInput.value !== digitsOnly) {
                this.els.spyTimerInput.value = digitsOnly;
            }
            if (digitsOnly === '') {
                return;
            }
            const parsed = Number.parseInt(digitsOnly, 10);
            if (Number.isFinite(parsed) && parsed >= MIN_SPY_DURATION_MIN && parsed <= MAX_SPY_DURATION_MIN) {
                this.roomManager.setSpyDurationMin(parsed);
            }
        });

        this.els.spyTimerInput.addEventListener('blur', () => {
            const digitsOnly = this.els.spyTimerInput.value.replace(/\D/g, '').slice(0, 2);
            const fallback = this._lastSpyDurationMin ?? DEFAULT_SPY_DURATION_MIN;
            if (digitsOnly === '') {
                this.els.spyTimerInput.value = String(fallback);
                return;
            }
            const parsed = Number.parseInt(digitsOnly, 10);
            const clamped = Number.isFinite(parsed)
                ? Math.max(MIN_SPY_DURATION_MIN, Math.min(MAX_SPY_DURATION_MIN, parsed))
                : fallback;
            this.els.spyTimerInput.value = String(clamped);
            this.roomManager.setSpyDurationMin(clamped);
        });

        this.els.spyTimerInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.els.spyTimerInput.blur();
            }
        });

        this.els.spyOptionsCollapseBtn.addEventListener('click', () => {
            const isOpen = !this.els.spyOptionsPanel.classList.contains('is-hidden');
            this.els.spyOptionsPanel.classList.toggle('is-hidden', isOpen);
            this.els.spyOptionsCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.spyOptionsChevron.textContent = isOpen ? '▾' : '▴';
        });

        for (const btn of this.els.spyCountStepButtons) {
            btn.addEventListener('click', () => {
                const delta = Number(btn.getAttribute('data-spy-count-step'));
                const current = this._lastSpyCandidateCount ?? SPY_CANDIDATE_COUNT;
                const next = Math.max(MIN_SPY_CANDIDATE_COUNT, Math.min(MAX_SPY_CANDIDATE_COUNT, current + delta));
                this.roomManager.setSpyCandidateCount(next);
            });
        }

        this.els.spyCountInput.addEventListener('input', () => {
            const digitsOnly = this.els.spyCountInput.value.replace(/\D/g, '').slice(0, 3);
            if (this.els.spyCountInput.value !== digitsOnly) {
                this.els.spyCountInput.value = digitsOnly;
            }
            if (digitsOnly === '') {
                return;
            }
            const parsed = Number.parseInt(digitsOnly, 10);
            if (Number.isFinite(parsed) && parsed >= MIN_SPY_CANDIDATE_COUNT && parsed <= MAX_SPY_CANDIDATE_COUNT) {
                this.roomManager.setSpyCandidateCount(parsed);
            }
        });

        this.els.spyCountInput.addEventListener('blur', () => {
            const digitsOnly = this.els.spyCountInput.value.replace(/\D/g, '').slice(0, 3);
            const fallback = this._lastSpyCandidateCount ?? SPY_CANDIDATE_COUNT;
            if (digitsOnly === '') {
                this.els.spyCountInput.value = String(fallback);
                return;
            }
            const parsed = Number.parseInt(digitsOnly, 10);
            const clamped = Number.isFinite(parsed)
                ? Math.max(MIN_SPY_CANDIDATE_COUNT, Math.min(MAX_SPY_CANDIDATE_COUNT, parsed))
                : fallback;
            this.els.spyCountInput.value = String(clamped);
            this.roomManager.setSpyCandidateCount(clamped);
        });

        this.els.spyCountInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.els.spyCountInput.blur();
            }
        });

        for (const btn of this.els.spyViewButtons) {
            btn.addEventListener('click', () => {
                const mode = btn.getAttribute('data-spy-view-mode');
                if (mode) {
                    this.roomManager.setSpyViewMode(mode);
                }
            });
        }

        this.els.spyAutoElimBtn.addEventListener('click', () => {
            this.roomManager.toggleSpyAutoEliminate();
        });

        this.els.spyMineRevealBtn.addEventListener('click', () => {
            this.roomManager.toggleSpyMineReveal();
        });

        this.els.spyAllSpiesBtn.addEventListener('click', () => {
            this.roomManager.toggleSpyAllSpies();
        });

        this.els.emojiSpamBtn.addEventListener('click', () => {
            this.roomManager.toggleEmojiSpam();
        });

        this.els.catCollapseBtn.addEventListener('click', () => {
            const isOpen = !this.els.catPanel.classList.contains('is-hidden');
            this.els.catPanel.classList.toggle('is-hidden', isOpen);
            this.els.catCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.catChevron.textContent = isOpen ? '▾' : '▴';
        });

        for (const btn of this.els.catButtons) {
            btn.addEventListener('click', () => {
                const category = btn.getAttribute('data-category');
                this.roomManager.toggleCategory(category);
            });
        }

        this.els.catAllBtn.addEventListener('click', () => {
            this.roomManager.setAllCategories(true);
        });

        this.els.priceCollapseBtn.addEventListener('click', () => {
            const isOpen = !this.els.pricePanel.classList.contains('is-hidden');
            this.els.pricePanel.classList.toggle('is-hidden', isOpen);
            this.els.priceCollapseBtn.setAttribute('aria-expanded', String(!isOpen));
            this.els.priceChevron.textContent = isOpen ? '▾' : '▴';
        });

        this.els.priceMinSlider.addEventListener('input', () => {
            const { boundsMin, boundsMax } = this._lastPriceRange;
            const maxStep = Number(this.els.priceMaxSlider.value);
            const step = Math.min(Number(this.els.priceMinSlider.value), maxStep);
            this.els.priceMinSlider.value = String(step);
            const nextMin = step <= 0 ? null : sliderStepToPrice(step, boundsMin, boundsMax);
            this.roomManager.setPriceRange(nextMin, undefined);
        });

        this.els.priceMaxSlider.addEventListener('input', () => {
            const { boundsMin, boundsMax } = this._lastPriceRange;
            const minStep = Number(this.els.priceMinSlider.value);
            const step = Math.max(Number(this.els.priceMaxSlider.value), minStep);
            this.els.priceMaxSlider.value = String(step);
            const nextMax = step >= PRICE_SLIDER_STEPS ? null : sliderStepToPrice(step, boundsMin, boundsMax);
            this.roomManager.setPriceRange(undefined, nextMax);
        });

        const handlePriceInputTyping = (bound) => {
            const inputEl = bound === 'min' ? this.els.priceMinInput : this.els.priceMaxInput;
            const digitsOnly = inputEl.value.replace(/\D/g, '').slice(0, 7);
            if (inputEl.value !== digitsOnly) {
                inputEl.value = digitsOnly;
            }
            if (digitsOnly === '') {
                return;
            }
            const parsed = Number.parseInt(digitsOnly, 10);
            if (!Number.isFinite(parsed)) {
                return;
            }
            if (bound === 'min' && parsed <= this._lastPriceRange.max) {
                this.roomManager.setPriceRange(parsed, undefined);
            }
            else if (bound === 'max' && parsed >= this._lastPriceRange.min) {
                this.roomManager.setPriceRange(undefined, parsed);
            }
        };

        const commitPriceInput = (bound) => {
            const inputEl = bound === 'min' ? this.els.priceMinInput : this.els.priceMaxInput;
            const digitsOnly = inputEl.value.replace(/\D/g, '').slice(0, 7);
            if (digitsOnly === '') {
                if (bound === 'min') {
                    this.roomManager.setPriceRange(null, undefined);
                }
                else {
                    this.roomManager.setPriceRange(undefined, null);
                }
                return;
            }
            const parsed = Number.parseInt(digitsOnly, 10);
            if (!Number.isFinite(parsed)) {
                return;
            }
            if (bound === 'min') {
                this.roomManager.setPriceRange(parsed, undefined);
            }
            else {
                this.roomManager.setPriceRange(undefined, parsed);
            }
        };

        this.els.priceMinInput.addEventListener('input', () => handlePriceInputTyping('min'));
        this.els.priceMaxInput.addEventListener('input', () => handlePriceInputTyping('max'));
        this.els.priceMinInput.addEventListener('blur', () => commitPriceInput('min'));
        this.els.priceMaxInput.addEventListener('blur', () => commitPriceInput('max'));
        this.els.priceMinInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.els.priceMinInput.blur();
            }
        });
        this.els.priceMaxInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.els.priceMaxInput.blur();
            }
        });

        this.els.priceResetBtn.addEventListener('click', () => {
            this.roomManager.resetPriceRange();
        });

        this.els.copyLinkBtn.addEventListener('click', () => this._handleCopyLink(this.els.copyLinkBtn));
        this.els.ticketQrBtn.addEventListener('click', () => this._openQrModal());
        this.els.qrModalCopyLinkBtn.addEventListener('click', () => this._handleCopyLink(this.els.qrModalCopyLinkBtn));
        this.els.qrModalCloseBtn.addEventListener('click', () => {
            this._closeQrModal();
        });
        this.els.qrModal.addEventListener('click', (event) => {
            if (event.target === this.els.qrModal) {
                this._closeQrModal();
            }
        });
        window.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !this.els.qrModal.classList.contains('is-hidden')) {
                this._closeQrModal();
            }
        });

        for (const btn of this.els.vipTabButtons) {
            btn.addEventListener('click', () => {
                const tab = btn.getAttribute('data-vip-tab');
                if (tab) {
                    this._vipTab = tab;
                    if (this._lastWaitingState) {
                        this._renderWaitingRoom(this._lastWaitingState);
                    }
                }
            });
        }

        this.els.vipQrToggleBtn.addEventListener('click', () => {
            this.roomManager.toggleQrModal();
        });

        this.els.vipTargetsList.addEventListener('click', (event) => {
            const btn = event.target.closest('[data-give-host-id]');
            if (!btn) {
                return;
            }
            const targetId = btn.getAttribute('data-give-host-id');
            if (targetId) {
                this._vipTab = 'game';
                this.roomManager.transferHostPlayer(targetId);
            }
        });

        this.els.launchGameBtn.addEventListener('click', () => {
            this.roomManager.launchGame();
        });

        this.els.leaveRoomBtn.addEventListener('click', () => {
            if (this.roomManager.role === 'host') {
                this.els.closeConfirmModal.classList.remove('is-hidden');
                return;
            }
            this.roomManager.leaveRoom(true);
            this._clearAlert();
            this._showView('home');
        });

        this.els.cancelCloseBtn.addEventListener('click', () => {
            this.els.closeConfirmModal.classList.add('is-hidden');
        });

        this.els.closeConfirmModal.addEventListener('click', (event) => {
            if (event.target === this.els.closeConfirmModal) {
                this.els.closeConfirmModal.classList.add('is-hidden');
            }
        });

        this.els.confirmCloseBtn.addEventListener('click', () => {
            this.els.closeConfirmModal.classList.add('is-hidden');
            this.roomManager.leaveRoom(true);
            this._clearAlert();
            this._showView('home');
        });
    }

    _handleGoHome() {
        if (this.busy) {
            return;
        }

        if (this.currentView === 'waiting') {
            if (this.roomManager.role === 'host') {
                this.els.closeConfirmModal.classList.remove('is-hidden');
                return;
            }
            this.roomManager.leaveRoom(true);
        }

        this._clearAlert();
        this._clearInvitedRoom();
        if (this.currentView !== 'home') {
            this._showView('home');
        }
    }

    _setInvitedRoom(code) {
        this.invitedRoomCode = code;
        this.els.inviteRoomCode.textContent = `Room ${code}`;
        this.els.inviteBanner.classList.remove('is-hidden');
        this.els.createRoomBtn.classList.add('is-hidden');
        this.els.nameHelper.textContent = 'Enter your name to join this room directly.';
        this.els.openJoinBtnText.textContent = `Join Room ${code}`;
        this.els.headerStatusText.textContent = `Invite • Room ${code}`;

        if (!this.els.nameInput.value.trim()) {
            this.els.nameInput.focus();
        }
    }

    _clearInvitedRoom() {
        this.invitedRoomCode = null;
        clearRoomCodeFromUrl();
        this.els.inviteBanner.classList.add('is-hidden');
        this.els.createRoomBtn.classList.remove('is-hidden');
        this.els.nameHelper.textContent = 'Hosting a room does not need a name. The host does not play.';
        this.els.openJoinBtnText.textContent = 'Join a Room';
        if (this.currentView === 'home') {
            this.els.headerStatusText.textContent = 'Lobby';
        }
    }

    async _handleJoinInvitedRoom() {
        if (this.busy || !this.invitedRoomCode) {
            return;
        }

        const name = this._getValidatedName();
        if (!name) {
            return;
        }

        const code = this.invitedRoomCode;
        this._clearAlert();
        this._setBusy(true, 'joining', code);

        try {
            await this.roomManager.joinRoom(code, name);
            this._clearInvitedRoom();
        }
        catch (err) {
            this._setAlert(err?.message || `No live room found with code ${code}.`, 'error');
        }
        finally {
            this._setBusy(false);
        }
    }

    _getValidatedName() {
        const name = this.els.nameInput.value.trim();
        if (!name) {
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

    async _handleCreateRoomAsHost() {
        if (this.busy) {
            return;
        }

        this._clearAlert();
        this._setBusy(true, 'creating');

        try {
            await this.roomManager.createRoomAsHost();
        }
        catch (err) {
            this._setAlert(err?.message || 'Could not create a room. Please try again.', 'error');
        }
        finally {
            this._setBusy(false);
        }
    }

    _handleOpenJoin() {
        if (this.busy) {
            return;
        }

        const name = this._getValidatedName();
        if (!name) {
            return;
        }

        this._clearAlert();
        this.els.codeInput.value = '';
        this.els.codeInput.classList.remove('is-invalid');
        this._showView('join');
        this.els.codeInput.focus();
    }

    async _handleJoinSubmit() {
        if (this.busy) {
            return;
        }

        const name = this._getValidatedName();
        if (!name) {
            this._showView('home');
            return;
        }

        const code = this.els.codeInput.value.trim();
        if (!/^\d{3}$/.test(code)) {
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

        try {
            await this.roomManager.joinRoom(code, name);
            this._clearInvitedRoom();
        }
        catch (err) {
            this.els.codeInput.classList.add('is-invalid');
            this._setAlert(err?.message || `No live room found with code ${code}.`, 'error');
            this.els.codeInput.focus();
            this.els.codeInput.select();
        }
        finally {
            this._setBusy(false);
        }
    }

    async _handleCopyLink(buttonEl) {
        const code = this.roomManager.code;
        if (!code || !buttonEl) {
            return;
        }

        const url = buildRoomJoinUrl(code);
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(url);
            }
            buttonEl.textContent = 'Link Copied!';
        }
        catch (_) {
            buttonEl.textContent = `Room ${code}`;
        }

        clearTimeout(this.copyLinkTimer);
        this.copyLinkTimer = setTimeout(() => {
            this.els.copyLinkBtn.textContent = 'Copy Link';
            this.els.qrModalCopyLinkBtn.textContent = 'Copy Link';
        }, 1600);
    }

    async _updateRoomQr(code) {
        if (!code || this._lastQrCode === code) {
            return;
        }

        this._lastQrCode = code;
        try {
            const { svg, joinUrl } = await renderRoomQrSvg(code);
            if (this._lastQrCode !== code) {
                return;
            }
            this._lastQrUrl = joinUrl;
            this.els.ticketQrSvg.innerHTML = svg;
            this.els.qrModalSvg.innerHTML = svg;
            this.els.qrModalCode.textContent = `Room ${code}`;
            this.els.qrModalUrl.textContent = joinUrl;
            this.els.qrModalLocalTip.classList.toggle('is-hidden', !isLocalhostOrigin());
        }
        catch (err) {
            console.error('[LobbyUI] Failed to render QR code:', err);
        }
    }

    _openQrModal() {
        if (!this.roomManager.code) {
            return;
        }
        this._updateRoomQr(this.roomManager.code);
        this.els.qrModal.classList.remove('is-hidden');
        if (this.roomManager.role === 'host') {
            this.roomManager.setQrModalOpen(true);
        }
    }

    _closeQrModal() {
        this.els.qrModal.classList.add('is-hidden');
        if (this.roomManager.role === 'host') {
            this.roomManager.setQrModalOpen(false);
        }
    }

    _getOrCreateStagePosition(playerId) {
        if (this._playerPositions.has(playerId)) {
            return this._playerPositions.get(playerId);
        }

        const existing = Array.from(this._playerPositions.values());
        let best = { x: 14 + Math.random() * 72, y: 28 + Math.random() * 44 };
        let bestMinDist = -1;

        for (let i = 0; i < 20; i += 1) {
            const cand = {
                x: 12 + Math.random() * 76,
                y: 28 + Math.random() * 44
            };
            if (existing.length === 0) {
                best = cand;
                break;
            }
            let minDist = Infinity;
            for (const pt of existing) {
                const dx = cand.x - pt.x;
                const dy = (cand.y - pt.y) * 0.75;
                const dist = Math.hypot(dx, dy);
                if (dist < minDist) minDist = dist;
            }
            if (minDist > bestMinDist) {
                bestMinDist = minDist;
                best = cand;
            }
        }

        this._playerPositions.set(playerId, best);
        return best;
    }

    _renderWaitingRoom(state) {
        this._lastWaitingState = state;
        const isHost = state.role === 'host';
        const isPlayerHost = !isHost && Boolean(state.me?.isHostPlayer);
        const canControl = isHost || isPlayerHost;
        if (!isPlayerHost) {
            this._vipTab = 'game';
        }
        const players = isHost ? (state.players || []) : (state.me ? [state.me] : []);
        const count = isHost ? players.length : (state.playerCount || players.length);

        this.els.card.classList.toggle('tori-card--host-waiting', isHost);
        this.els.roomCodeDisplay.textContent = state.code || '---';
        this.els.hostTicketBadge.classList.toggle('is-hidden', !canControl);
        this.els.hostTicketBadge.textContent = isPlayerHost ? '👑 host' : 'host';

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
            : (isPlayerHost ? `👑 Host • Room ${state.code}` : `Room ${state.code}`);

        // QR code widget is ONLY shown on TV host screen (never on player phone)
        const showQr = isHost && isOnline && Boolean(state.code);
        this.els.ticketQrBtn.classList.toggle('is-hidden', !showQr);
        this.els.copyLinkBtn.classList.toggle('is-hidden', !showQr);
        if (showQr) {
            this._updateRoomQr(state.code);
            this.els.qrModal.classList.toggle('is-hidden', !state.qrModalOpen);
        }
        else {
            this.els.qrModal.classList.add('is-hidden');
        }

        // Player-Host mobile tabs (Game | Settings | Give Host)
        this.els.vipTabsBar.classList.toggle('is-hidden', !isPlayerHost);
        if (isPlayerHost) {
            for (const btn of this.els.vipTabButtons) {
                const active = btn.getAttribute('data-vip-tab') === this._vipTab;
                btn.classList.toggle('is-active', active);
                btn.setAttribute('aria-selected', String(active));
            }
        }

        const showSettingsControls = isHost || (isPlayerHost && this._vipTab === 'settings');
        const showGiveHostTab = isPlayerHost && this._vipTab === 'give_host';
        const showPlayersBox = isHost || !isPlayerHost || this._vipTab === 'game';
        const showVipQrBtn = isPlayerHost && isOnline && (this._vipTab === 'game' || this._vipTab === 'settings');

        this.els.vipQrBar.classList.toggle('is-hidden', !showVipQrBtn);
        if (showVipQrBtn) {
            this.els.vipQrToggleBtn.textContent = state.qrModalOpen
                ? '✕ Shrink QR on Screen'
                : '🔍 Enlarge QR on Screen';
        }

        this.els.vipGiveHostBox.classList.toggle('is-hidden', !showGiveHostTab);
        if (showGiveHostTab) {
            const targets = Array.isArray(state.hostTargets) ? state.hostTargets : [];
            const targetsKey = targets.map((t) => `${t.id}|${t.name}|${t.characterId}`).join(';');
            this.els.vipNoTargetsMsg.classList.toggle('is-hidden', targets.length > 0);
            if (this._lastVipTargetsKey !== targetsKey) {
                this._lastVipTargetsKey = targetsKey;
                this.els.vipTargetsList.innerHTML = '';
                for (const t of targets) {
                    const row = document.createElement('div');
                    row.className = 'tori-vip-target-row';

                    const info = document.createElement('div');
                    info.className = 'tori-vip-target-info';
                    info.appendChild(createQuiplashAvatarElement(t.characterId, { mood: 'idle', size: 'sm' }));

                    const nameEl = document.createElement('span');
                    nameEl.className = 'tori-vip-target-name';
                    nameEl.textContent = t.name;
                    info.appendChild(nameEl);

                    const giveBtn = document.createElement('button');
                    giveBtn.type = 'button';
                    giveBtn.className = 'tori-btn tori-btn--secondary tori-vip-give-btn';
                    giveBtn.setAttribute('data-give-host-id', t.id);
                    giveBtn.textContent = 'Give Host';

                    row.appendChild(info);
                    row.appendChild(giveBtn);
                    this.els.vipTargetsList.appendChild(row);
                }
            }
        }
        else {
            this._lastVipTargetsKey = null;
        }

        const activeGameMode = state.gameMode || DEFAULT_GAME_MODE;
        const activeGameModeMeta = getGameModeMeta(activeGameMode);
        const isScammersMode = activeGameMode === 'scammers_titles';
        const isSpyMode = activeGameMode === 'spy_tori';
        const activeScammersTask = state.scammersTask || DEFAULT_SCAMMERS_TASK;
        const activeScammersTaskMeta = getScammersTaskMeta(activeScammersTask);
        const spyDurationMin = state.spyDurationMin ?? DEFAULT_SPY_DURATION_MIN;
        this._lastSpyDurationMin = spyDurationMin;
        const spyCandidateCount = state.spyCandidateCount ?? SPY_CANDIDATE_COUNT;
        this._lastSpyCandidateCount = spyCandidateCount;
        const spyViewMode = state.spyViewMode === 'swipe' ? 'swipe' : 'grid';
        const spyAutoElim = Boolean(state.spyAutoEliminate);
        const spyMineReveal = Boolean(state.spyMineReveal);
        const spyAllSpies = Boolean(state.spyAllSpies);
        const emojiSpamOn = state.emojiSpamEnabled !== false;

        this.els.bannerSubtitle.textContent = isScammersMode
            ? activeScammersTaskMeta.description
            : activeGameModeMeta.description;
        this.els.roomAvailWrap.classList.toggle('is-hidden', !isHost);
        this.els.hostModeBox.classList.toggle('is-hidden', !showSettingsControls);
        this.els.hostScammersTaskBox.classList.toggle('is-hidden', !showSettingsControls || !isScammersMode);
        this.els.hostRoundsBox.classList.toggle('is-hidden', !showSettingsControls || isSpyMode);
        this.els.hostScoringBox.classList.toggle('is-hidden', !showSettingsControls || isScammersMode || isSpyMode);
        this.els.hostTimersBox.classList.toggle('is-hidden', !showSettingsControls);
        this.els.hostSpyOptionsBox.classList.toggle('is-hidden', !showSettingsControls || !isSpyMode);
        this.els.hostEmojiSpamBox.classList.toggle('is-hidden', !showSettingsControls);
        this.els.hostCategoriesBox.classList.toggle('is-hidden', !showSettingsControls);
        this.els.hostPriceRangeBox.classList.toggle('is-hidden', !showSettingsControls || isScammersMode || isSpyMode);
        this.els.guestRoundsInfo.classList.toggle('is-hidden', isHost || (isPlayerHost && this._vipTab !== 'game'));
        this.els.playersBox.classList.toggle('is-hidden', !showPlayersBox);

        const activeScoringMode = state.scoringMode || DEFAULT_SCORING_MODE;
        const activeScoringMeta = getScoringModeMeta(activeScoringMode);
        const bonusOn = Boolean(state.closestBonus);
        const bonusSuffix = bonusOn ? ` • +${CLOSEST_BONUS_POINTS} Closest Bonus` : '';
        this.els.guestRoundsValue.textContent = isSpyMode
            ? `${activeGameModeMeta.label} • 1 round • ${spyDurationMin} min • ${spyCandidateCount} listings`
            : (isScammersMode
                ? `${activeGameModeMeta.label} • ${activeScammersTaskMeta.shortLabel} • ${state.totalRounds} rounds`
                : `${activeGameModeMeta.label} • ${state.totalRounds} rounds • ${activeScoringMeta.label}${bonusSuffix}`);

        if (canControl) {
            for (const btn of this.els.gameModeButtons) {
                const mode = btn.getAttribute('data-game-mode');
                btn.classList.toggle('is-active', mode === activeGameMode);
            }
            this.els.gameModeDesc.textContent = activeGameModeMeta.description;

            for (const btn of this.els.scammersTaskButtons) {
                const task = btn.getAttribute('data-scammers-task');
                btn.classList.toggle('is-active', task === activeScammersTask);
            }
            this.els.scammersTaskSummaryText.textContent = activeScammersTaskMeta.label;
            this.els.scammersTaskDesc.textContent = activeScammersTaskMeta.description;

            const selectedRounds = state.selectedRoundCount || state.totalRounds;
            for (const btn of this.els.roundsButtons) {
                const n = Number(btn.getAttribute('data-round-count'));
                btn.classList.toggle('is-active', n === selectedRounds);
            }

            for (const btn of this.els.scoringButtons) {
                const mode = btn.getAttribute('data-scoring-mode');
                btn.classList.toggle('is-active', mode === activeScoringMode);
            }
            this.els.scoringSummaryText.textContent = bonusOn
                ? `${activeScoringMeta.label} • +${CLOSEST_BONUS_POINTS} bonus`
                : activeScoringMeta.label;
            this.els.scoringModeDesc.textContent = activeScoringMeta.description;
            this.els.closestBonusBtn.classList.toggle('is-active', bonusOn);
            this.els.closestBonusBtn.setAttribute('aria-checked', String(bonusOn));

            const durations = {
                ...PHASE_DURATIONS_SEC,
                ...(state.phaseDurationsSec || {})
            };
            this._lastPhaseDurationsSec = durations;

            this.els.timerGroupPrice.classList.toggle('is-hidden', isScammersMode || isSpyMode);
            this.els.timerGroupScammers.classList.toggle('is-hidden', !isScammersMode);
            this.els.timerGroupSpy.classList.toggle('is-hidden', !isSpyMode);
            this.els.timersRangeHint.textContent = isSpyMode
                ? `${MIN_SPY_DURATION_MIN} min – ${MAX_SPY_DURATION_MIN} min`
                : `${MIN_PHASE_DURATION_SEC}s – ${MAX_PHASE_DURATION_SEC}s`;
            this.els.timersSummaryText.textContent = isSpyMode
                ? `${spyDurationMin} min`
                : (isScammersMode
                    ? `${durations.write}s / ${durations.vote}s`
                    : `${durations.part1}s / ${durations.part2}s / ${durations.part3}s`);

            if (document.activeElement !== this.els.spyTimerInput) {
                this.els.spyTimerInput.value = String(spyDurationMin);
            }
            for (const btn of this.els.spyTimerStepButtons) {
                const delta = Number(btn.getAttribute('data-spy-timer-step'));
                btn.disabled = delta < 0
                    ? spyDurationMin <= MIN_SPY_DURATION_MIN
                    : spyDurationMin >= MAX_SPY_DURATION_MIN;
            }

            const spySummaryParts = [`${spyCandidateCount} listings`, spyViewMode === 'swipe' ? 'swipe' : 'grid'];
            if (spyAutoElim) spySummaryParts.push('auto cross-out');
            if (spyMineReveal) spySummaryParts.push('mine photo');
            if (spyAllSpies) spySummaryParts.push('all spies');
            this.els.spyOptionsSummaryText.textContent = spySummaryParts.join(' • ');
            for (const btn of this.els.spyViewButtons) {
                btn.classList.toggle('is-active', btn.getAttribute('data-spy-view-mode') === spyViewMode);
            }
            if (document.activeElement !== this.els.spyCountInput) {
                this.els.spyCountInput.value = String(spyCandidateCount);
            }
            for (const btn of this.els.spyCountStepButtons) {
                const delta = Number(btn.getAttribute('data-spy-count-step'));
                btn.disabled = delta < 0
                    ? spyCandidateCount <= MIN_SPY_CANDIDATE_COUNT
                    : spyCandidateCount >= MAX_SPY_CANDIDATE_COUNT;
            }
            this.els.spyAutoElimBtn.classList.toggle('is-active', spyAutoElim);
            this.els.spyAutoElimBtn.setAttribute('aria-checked', String(spyAutoElim));
            this.els.spyMineRevealBtn.classList.toggle('is-active', spyMineReveal);
            this.els.spyMineRevealBtn.setAttribute('aria-checked', String(spyMineReveal));
            this.els.spyAllSpiesBtn.classList.toggle('is-active', spyAllSpies);
            this.els.spyAllSpiesBtn.setAttribute('aria-checked', String(spyAllSpies));

            this.els.emojiSpamBtn.classList.toggle('is-active', emojiSpamOn);
            this.els.emojiSpamBtn.setAttribute('aria-checked', String(emojiSpamOn));

            for (const inputEl of this.els.timerInputs) {
                const key = inputEl.getAttribute('data-timer-input');
                if (document.activeElement !== inputEl) {
                    inputEl.value = String(durations[key] ?? PHASE_DURATIONS_SEC[key] ?? 20);
                }
            }
            for (const btn of this.els.timerStepButtons) {
                const key = btn.getAttribute('data-timer-key');
                const delta = Number(btn.getAttribute('data-timer-step'));
                const val = durations[key] ?? PHASE_DURATIONS_SEC[key] ?? 20;
                btn.disabled = delta < 0
                    ? val <= MIN_PHASE_DURATION_SEC
                    : val >= MAX_PHASE_DURATION_SEC;
            }

            const selectedCats = new Set(state.selectedCategories || ALL_CATEGORIES);
            this.els.catCountText.textContent = `${selectedCats.size}/${ALL_CATEGORIES.length}`;
            for (const btn of this.els.catButtons) {
                const cat = btn.getAttribute('data-category');
                const active = selectedCats.has(cat);
                btn.classList.toggle('is-active', active);
                const check = btn.querySelector('.tori-cat-check');
                if (check) {
                    check.textContent = active ? '✓' : '';
                }
            }

            const priceRange = state.priceRange || {
                min: GLOBAL_PRICE_BOUNDS.min,
                max: GLOBAL_PRICE_BOUNDS.max,
                boundsMin: GLOBAL_PRICE_BOUNDS.min,
                boundsMax: GLOBAL_PRICE_BOUNDS.max,
                isCustom: false
            };
            this._lastPriceRange = priceRange;

            this.els.priceRangeText.textContent = `${formatEuro(priceRange.min)} – ${formatEuro(priceRange.max)}`;
            this.els.priceBoundMinText.textContent = formatEuro(priceRange.boundsMin);
            this.els.priceBoundMaxText.textContent = formatEuro(priceRange.boundsMax);

            if (document.activeElement !== this.els.priceMinInput) {
                this.els.priceMinInput.value = String(priceRange.min);
            }
            if (document.activeElement !== this.els.priceMaxInput) {
                this.els.priceMaxInput.value = String(priceRange.max);
            }

            const singlePrice = priceRange.boundsMax <= priceRange.boundsMin;
            this.els.priceMinSlider.disabled = singlePrice;
            this.els.priceMaxSlider.disabled = singlePrice;

            const minStep = singlePrice
                ? 0
                : priceToSliderStep(priceRange.min, priceRange.boundsMin, priceRange.boundsMax);
            const maxStep = singlePrice
                ? PRICE_SLIDER_STEPS
                : priceToSliderStep(priceRange.max, priceRange.boundsMin, priceRange.boundsMax);

            this.els.priceMinSlider.value = String(minStep);
            this.els.priceMaxSlider.value = String(maxStep);
            this.els.priceMinSlider.style.zIndex = minStep > PRICE_SLIDER_STEPS - 100 ? '4' : '2';

            const leftPct = (minStep / PRICE_SLIDER_STEPS) * 100;
            const rightPct = (maxStep / PRICE_SLIDER_STEPS) * 100;
            this.els.priceSliderFill.style.left = `${leftPct}%`;
            this.els.priceSliderFill.style.width = `${Math.max(0, rightPct - leftPct)}%`;

            const avail = state.availableListingCount ?? 0;
            const availWord = avail === 1 ? 'listing' : 'listings';
            this.els.roomAvailText.textContent = `${avail} unused ${availWord}`;
            this.els.launchGameBtn.disabled = avail === 0;
        }

        // Host sees large scattered arena of all players; Players see ONLY their own figure & name
        this.els.playersHeader.classList.toggle('is-hidden', !isHost);
        this.els.playerList.innerHTML = '';

        if (isHost) {
            this.els.playerList.className = players.length > 0 ? 'tori-stage-arena' : 'tori-stage-arena is-hidden';
            this.els.emptyPlayersMsg.classList.toggle('is-hidden', players.length > 0);

            const currentIds = new Set();
            let anyNewJoined = false;

            for (const player of players) {
                currentIds.add(player.id);
                const isNew = !this._seenLobbyPlayerIds.has(player.id);
                if (isNew) {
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
                nameSpan.textContent = player.isHostPlayer ? `👑 ${player.name}` : player.name;

                li.appendChild(avatar);
                li.appendChild(nameSpan);
                this.els.playerList.appendChild(li);
            }

            // Prune positions for players who left
            for (const existingId of this._playerPositions.keys()) {
                if (!currentIds.has(existingId)) {
                    this._playerPositions.delete(existingId);
                }
            }

            this._seenLobbyPlayerIds = currentIds;
            if (anyNewJoined) {
                soundFX.playJoin();
            }
        }
        else {
            this.els.playerList.className = 'tori-solo-stage';
            this.els.emptyPlayersMsg.classList.add('is-hidden');

            const me = state.me;
            if (me) {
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
                nameSpan.textContent = me.isHostPlayer ? `👑 ${me.name}` : me.name;

                li.appendChild(avatar);
                li.appendChild(nameSpan);
                this.els.playerList.appendChild(li);
                this._seenLobbyPlayerIds = new Set([me.id]);
            }
        }

        // Launch Game button is shown for TV host AND Player-Host (on Game & Settings tabs)
        const showLaunchBtn = isHost || (isPlayerHost && this._vipTab !== 'give_host');
        this.els.hostControls.classList.toggle('is-hidden', !showLaunchBtn);
        this.els.guestWaitingBanner.classList.toggle('is-hidden', canControl);
        this.els.leaveRoomBtn.textContent = isHost ? 'Close Room' : 'Leave Room';
    }

    _showView(viewName) {
        this.currentView = viewName;
        this.els.viewHome.classList.toggle('is-hidden', viewName !== 'home');
        this.els.viewJoin.classList.toggle('is-hidden', viewName !== 'join');
        this.els.viewWaiting.classList.toggle('is-hidden', viewName !== 'waiting');
        this.els.muteBtn.textContent = soundFX.isMuted() ? '🔇' : '🔊';

        if (viewName === 'home' || viewName === 'join') {
            this.listingStreams.start();
            soundFX.startLobbyMusic();
        }

        if (viewName === 'home') {
            this.els.card.classList.remove('tori-card--host-waiting');
            this.els.bannerSubtitle.textContent = 'Guess real Tori prices or fool friends with fake titles';
            this._playerPositions.clear();
            this._seenLobbyPlayerIds.clear();
            this.els.headerStatusText.textContent = 'Lobby';
        }
        else if (viewName === 'join') {
            this.els.card.classList.remove('tori-card--host-waiting');
            this.els.bannerSubtitle.textContent = 'Guess real Tori prices or fool friends with fake titles';
            const currentName = this.els.nameInput.value.trim();
            this.els.headerStatusText.textContent = currentName || 'Join Room';
        }
    }

    _setBusy(busy, mode = '', code = '') {
        this.busy = busy;
        this.els.createRoomBtn.disabled = busy;
        this.els.openJoinBtn.disabled = busy;
        this.els.joinSubmitBtn.disabled = busy;
        this.els.joinBackBtn.disabled = busy;

        if (busy && mode === 'creating') {
            this.els.createRoomBtnText.textContent = 'Creating Room...';
        }
        else {
            this.els.createRoomBtnText.textContent = 'Create a room as a host';
        }

        if (busy && mode === 'joining') {
            this.els.joinSubmitBtnText.textContent = `Joining Room ${code}...`;
            if (this.invitedRoomCode) {
                this.els.openJoinBtnText.textContent = `Joining Room ${code}...`;
            }
        }
        else {
            this.els.joinSubmitBtnText.textContent = 'Join Room';
            this.els.openJoinBtnText.textContent = this.invitedRoomCode
                ? `Join Room ${this.invitedRoomCode}`
                : 'Join a Room';
        }
        this.els.cancelInviteBtn.disabled = busy;
    }

    _setAlert(message, type = 'error') {
        this.els.alert.textContent = message;
        this.els.alert.className = `tori-alert tori-alert--${type}`;
    }

    _clearAlert() {
        this.els.alert.textContent = '';
        this.els.alert.className = 'tori-alert is-hidden';
    }
}
