import { renderPointProgressGraph, renderRoundGuessGraph } from './RoundChart';
import { renderQuiplashAvatarHtml } from '../data/characters';
import { PART_MAX_POINTS } from '../game/scoring';
import { SCAMMERS_POINTS } from '../game/scammersTitles';
import { soundFX } from '../audio/SoundFX';
import { buildRoomJoinUrl, isLocalhostOrigin, renderRoomQrSvg } from './roomInvite';
import { setListingImage } from './listingImage';

const PHASE_LABELS = {
    part1: { step: 1, title: 'Title' },
    part2: { step: 2, title: 'Image' },
    part3: { step: 3, title: 'Description' },
    write: { step: 1, title: 'Write a Title' },
    vote: { step: 2, title: 'Pick the Real Title' },
    spy_play: { step: 1, title: 'spyTori • Find the Spy' }
};

function formatTimerClock (sec)
{
    const safe = Math.max(0, Math.floor(Number(sec) || 0));
    const mins = Math.floor(safe / 60);
    const rem = safe % 60;
    return `${mins}:${String(rem).padStart(2, '0')}`;
}

function getSpyReasonText (outcome)
{
    if (!outcome) return '';
    const spyName = outcome.spyPlayer?.name || 'The Spy';
    const votedName = outcome.votedOutPlayer?.name || 'an innocent player';
    switch (outcome.reason)
    {
        case 'spy_caught':
            return `${spyName} was voted out and caught!`;
        case 'wrong_vote':
            return `${votedName} was voted out — wrong person!`;
        case 'tie':
        {
            const tied = (outcome.tiedPlayers || []).map((p) => p.name).join(' & ');
            return tied
                ? `Vote tied (${tied}) — ${spyName} escaped!`
                : `The vote ended in a tie — ${spyName} escaped!`;
        }
        case 'timeout':
            return `Time ran out — ${spyName} escaped!`;
        case 'spy_guessed':
            return outcome.spyGuessedListing?.headline
                ? `${spyName} correctly guessed “${outcome.spyGuessedListing.headline}”!`
                : `${spyName} guessed the Tori listing!`;
        case 'spy_wrong_guess':
            return outcome.spyGuessedListing?.headline
                ? `${spyName} guessed “${outcome.spyGuessedListing.headline}” — wrong listing!`
                : `${spyName} guessed the wrong listing!`;
        case 'no_votes':
            return `No votes were cast — ${spyName} escaped!`;
        default:
            return '';
    }
}

function escapeHtml (str)
{
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function replayImpactAnimation (el, className)
{
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
}

export class HostGameView
{
    constructor (mountTarget, roomManager, options = {})
    {
        this.mountTarget = typeof mountTarget === 'string'
            ? document.getElementById(mountTarget)
            : mountTarget;
        this.roomManager = roomManager;
        this.onCloseRoom = options.onCloseRoom || (() => {});

        this._lastSummaryRound = null;
        this._lastProgressKey = null;
        this._lastSpyOutcomeKey = null;
        this._lastSpyFirstKey = null;
        this._gameOverTab = 'standings'; // 'standings' | 'progress'
        this._lastHostPlayersKey = null;
        this._lastHostVoteChoicesKey = null;
        this._lastSoundPhaseKey = null;
        this._lastAnimatedPhaseKey = null;
        this._prevGuessedPlayerIds = new Set();
        this._lastGuessedCount = 0;
        this._lastTickSec = null;
        this._rafId = null;
        this._timerSync = null;
        this._lastQrCode = null;
        this._qrCopyTimer = null;
        this._currentMode = null;

        this._renderShell();
        this._cacheElements();
        this._bindEvents();
    }

    show ()
    {
        this.root.classList.remove('is-hidden');
    }

    hide ()
    {
        this.root.classList.add('is-hidden');
        this.els.closeConfirmModal.classList.add('is-hidden');
        this.els.qrModal.classList.add('is-hidden');
        this._lastSummaryRound = null;
        this._lastProgressKey = null;
        this._lastSpyOutcomeKey = null;
        this._lastSpyFirstKey = null;
        this._setGameOverTab('standings');
        this._lastHostPlayersKey = null;
        this._lastHostVoteChoicesKey = null;
        this._lastSoundPhaseKey = null;
        this._lastAnimatedPhaseKey = null;
        this._prevGuessedPlayerIds.clear();
        this._lastGuessedCount = 0;
        this._lastTickSec = null;
        if (this.els.emojiRainLayer)
        {
            this.els.emojiRainLayer.innerHTML = '';
        }
        soundFX.stopVictoryMusic();
        this._stopSmoothTimer();
    }

    spawnFallingEmoji (emoji)
    {
        if (!emoji || !this.els?.emojiRainLayer || this.root.classList.contains('is-hidden'))
        {
            return;
        }

        const layer = this.els.emojiRainLayer;
        // Cap simultaneous falling emojis so intense spamming stays 60fps
        while (layer.childElementCount >= 80 && layer.firstElementChild)
        {
            layer.firstElementChild.remove();
        }

        const drop = document.createElement('span');
        drop.className = 'tori-emoji-drop';
        drop.textContent = emoji;

        const leftPct = 4 + Math.random() * 90;
        const sizePx = Math.round(38 + Math.random() * 26);
        const durationMs = Math.round(2200 + Math.random() * 1600);
        const driftPx = Math.round((Math.random() - 0.5) * 90);
        const spinDeg = Math.round((Math.random() - 0.5) * 520);

        drop.style.left = `${leftPct.toFixed(1)}%`;
        drop.style.fontSize = `${sizePx}px`;
        drop.style.setProperty('--emoji-dur', `${durationMs}ms`);
        drop.style.setProperty('--emoji-drift', `${driftPx}px`);
        drop.style.setProperty('--emoji-spin', `${spinDeg}deg`);

        const cleanup = () =>
        {
            if (drop.parentNode)
            {
                drop.remove();
            }
        };
        drop.addEventListener('animationend', cleanup, { once: true });
        setTimeout(cleanup, durationMs + 400);

        layer.appendChild(drop);
    }

    render (state)
    {
        if (!state || state.role !== 'host')
        {
            return;
        }

        this.show();

        this._currentMode = state.mode;
        this.els.roomCode.textContent = state.code || '---';
        const canShowQr = state.mode === 'online' && Boolean(state.code);
        this.els.qrRoomBtn.disabled = !canShowQr;
        this.els.qrRoomBtn.classList.toggle('is-qr-enabled', canShowQr);
        if (!canShowQr)
        {
            this.els.qrModal.classList.add('is-hidden');
        }
        else if (state.qrModalOpen)
        {
            this._openQrModal(false);
        }
        else
        {
            this.els.qrModal.classList.add('is-hidden');
        }
        this.els.roundBadge.textContent = state.phase === 'game_over'
            ? 'Final'
            : (state.gameMode === 'spy_tori'
                ? 'spyTori'
                : `${state.currentRound}/${state.totalRounds}`);

        const isGuessing = (
            state.phase === 'part1'
            || state.phase === 'part2'
            || state.phase === 'part3'
            || state.phase === 'write'
            || state.phase === 'vote'
            || state.phase === 'spy_play'
        );
        const isCountdown = state.phase === 'countdown';
        const isResults = state.phase === 'round_results';
        const isGameOver = state.phase === 'game_over';

        this.els.pauseBtn.classList.toggle('is-hidden', !(isGuessing || isCountdown || isResults));
        this.els.pauseBtn.textContent = state.paused ? '▶ Resume' : '⏸ Pause';
        this.els.pauseBtn.classList.toggle('is-paused', Boolean(state.paused));
        this.els.muteBtn.textContent = soundFX.isMuted() ? '🔇' : '🔊';

        this._triggerHostSounds(state);

        this.els.activeStage.classList.toggle('is-hidden', !(isGuessing || isCountdown));
        this.els.resultsStage.classList.toggle('is-hidden', !isResults);
        this.els.gameOverStage.classList.toggle('is-hidden', !isGameOver);

        if (isGuessing || isCountdown)
        {
            this._lastSummaryRound = null;
            this._lastProgressKey = null;
            this._lastSpyOutcomeKey = null;
            this._setGameOverTab('standings');
            this._renderTimedPhase(state);
        }
        else if (isResults)
        {
            this._stopSmoothTimer();
            this._lastProgressKey = null;
            this._setGameOverTab('standings');
            this._renderRoundResults(state);
        }
        else if (isGameOver)
        {
            this._stopSmoothTimer();
            this._lastSummaryRound = null;
            this._renderGameOver(state);
        }
    }

    _renderShell ()
    {
        const root = document.createElement('div');
        root.className = 'tori-game-shell tori-host-shell is-hidden';
        root.innerHTML = `
            <header class="tori-header">
                <div class="tori-header-inner tori-header-inner--wide">
                    <button type="button" class="tori-brand" data-el="brandLogo" aria-label="toriPeli Beta Host - Back to front page">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                        <span class="tori-brand-beta">Beta</span>
                        <span class="tori-host-chip">HOST</span>
                    </button>
                    <div class="tori-header-nav">
                        <button type="button" class="tori-nav-pill tori-nav-pill--qr" data-el="qrRoomBtn" aria-label="Show room QR code" title="Show QR code to join">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <rect x="3" y="3" width="7" height="7" rx="1"></rect>
                                <rect x="14" y="3" width="7" height="7" rx="1"></rect>
                                <rect x="3" y="14" width="7" height="7" rx="1"></rect>
                                <path d="M14 14h3v3h-3z"></path>
                                <path d="M20 14v3h-3"></path>
                                <path d="M14 20h6"></path>
                            </svg>
                            <span>Room <strong data-el="roomCode">---</strong></span>
                        </button>
                        <span class="tori-nav-pill" data-el="roundBadge">1/5</span>
                        <button type="button" class="tori-header-btn" data-el="muteBtn" aria-label="Toggle sound">🔊</button>
                        <button type="button" class="tori-header-btn" data-el="pauseBtn">⏸ Pause</button>
                        <button type="button" class="tori-header-btn tori-header-btn--danger" data-el="closeRoomBtn">Close</button>
                    </div>
                </div>
            </header>

            <main class="tori-host-main">
                <!-- ACTIVE TIMED ROUND (Parts 1, 2, 3 & 3-2-1 Countdown) -->
                <div class="tori-host-grid is-hidden" data-el="activeStage">
                    <section class="tori-panel tori-listing-panel">
                        <div class="tori-paused-banner is-hidden" data-el="pausedBanner">
                            ⏸ PAUSED
                        </div>

                        <!-- Countdown / Next Hint Banner -->
                        <div class="tori-countdown-overlay is-hidden" data-el="countdownBox">
                            <span class="tori-countdown-kicker is-hidden" data-el="countdownRound">Round 1/5</span>
                            <span class="tori-countdown-label" data-el="countdownLabel">Title</span>
                            <span class="tori-countdown-num" data-el="countdownNum">2</span>
                        </div>

                        <div data-el="activeListingWrap">
                            <div class="tori-phase-bar">
                                <div class="tori-phase-title-group">
                                    <span class="tori-phase-kicker" data-el="phaseTitle">Text</span>
                                    <span class="tori-max-pts-pill" data-el="maxPointsText">Max ${PART_MAX_POINTS.part1} pts</span>
                                </div>
                                <div class="tori-timer-box">
                                    <span class="tori-timer-value" data-el="timerValue">20s</span>
                                    <button type="button" class="tori-skip-btn" data-el="skipPhaseBtn">Skip →</button>
                                </div>
                            </div>

                            <div class="tori-timer-track">
                                <div class="tori-timer-fill" data-el="timerFill"></div>
                            </div>

                            <div class="tori-steps-row" data-el="phaseSteps">
                                <span class="tori-step-pill" data-step="1">Title • ${PART_MAX_POINTS.part1} pts</span>
                                <span class="tori-step-pill" data-step="2">Image • ${PART_MAX_POINTS.part2} pts</span>
                                <span class="tori-step-pill" data-step="3">Description • ${PART_MAX_POINTS.part3} pts</span>
                            </div>

                            <div class="tori-steps-row tori-steps-row--two is-hidden" data-el="scammersSteps">
                                <span class="tori-step-pill" data-scammers-step="1">1. Write Title • +${SCAMMERS_POINTS.exactGuess} exact</span>
                                <span class="tori-step-pill" data-scammers-step="2">2. Pick Real • +${SCAMMERS_POINTS.correctVote} / +${SCAMMERS_POINTS.fooledPlayer} bluff</span>
                            </div>

                            <article class="tori-listing-card">
                                <div class="tori-listing-meta is-hidden" data-el="listingCategoryWrap">
                                    <span class="tori-cat-tag" data-el="listingCategory">Category</span>
                                </div>

                                <h1 class="tori-listing-headline" data-el="listingHeadline">Headline</h1>

                                <div class="tori-listing-media is-hidden" data-el="listingImageWrap">
                                    <img class="tori-listing-img" alt="Listing photo" data-el="listingImage" />
                                </div>

                                <div class="tori-listing-desc-box is-hidden" data-el="listingDescWrap">
                                    <p class="tori-listing-desc" data-el="listingDescription"></p>
                                </div>

                                <div class="tori-host-choices is-hidden" data-el="hostVoteChoicesWrap">
                                    <div class="tori-host-choices-head" data-el="hostVoteChoicesHead">Which title is real?</div>
                                    <div class="tori-host-choices-grid" data-el="hostVoteChoicesGrid"></div>
                                </div>

                                <!-- spyTori Host TV Board (only shows Category + Big Timer + First Guesser + Spy Guessed button) -->
                                <div class="tori-spy-host-board is-hidden" data-el="hostSpyBoard">
                                    <span class="tori-spy-host-kicker">Item Category</span>
                                    <div class="tori-spy-host-category" data-el="hostSpyCategory">Category</div>
                                    <div class="tori-spy-host-clock" data-el="hostSpyClock">5:00</div>
                                    <div class="tori-spy-first-pill is-hidden" data-el="hostSpyFirstPill"></div>
                                    <p class="tori-spy-host-hint">
                                        Everyone except the Spy sees the listing on their phone. Ask questions, spot the Spy, and lock in your votes!
                                    </p>
                                    <div class="tori-spy-host-actions">
                                        <button type="button" class="tori-btn tori-btn--secondary tori-spy-guessed-btn" data-el="hostSpyGuessedBtn">
                                            🕵️ Spy Guessed the Item
                                        </button>
                                    </div>
                                </div>
                            </article>
                        </div>
                    </section>

                    <aside class="tori-panel tori-sidebar-panel">
                        <div class="tori-sidebar-head">
                            <h2 data-el="sidebarTitle">Players</h2>
                            <span class="tori-player-count" data-el="guessedProgress">0 / 0</span>
                        </div>
                        <ul class="tori-rank-list" data-el="hostPlayerList"></ul>
                        <div class="tori-empty-players is-hidden" data-el="hostEmptyPlayers">
                            No players yet
                        </div>
                    </aside>
                </div>

                <!-- ROUND RESULTS (Single-screen: Price + Graph left, Narrow Ranking right) -->
                <div class="tori-results-screen is-hidden" data-el="resultsStage">
                    <section class="tori-panel tori-results-left">
                        <div class="tori-results-top-row">
                            <div class="tori-reveal-left">
                                <img class="tori-reveal-thumb" alt="Listing thumbnail" data-el="resultThumb" />
                                <div class="tori-reveal-text">
                                    <div class="tori-reveal-kicker" data-el="resultRoundLabel">1/3</div>
                                    <h1 class="tori-reveal-headline" data-el="resultHeadline">Listing Headline</h1>
                                </div>
                            </div>
                            <div class="tori-reveal-price-box" data-el="resultPriceBox">
                                <span class="tori-reveal-price-label">Price</span>
                                <span class="tori-reveal-price" data-el="resultActualPrice">0 €</span>
                            </div>
                        </div>
                        <div class="tori-results-graph-area" data-el="roundChartContainer"></div>
                        <div class="tori-scammers-reveal-area is-hidden" data-el="scammersRevealContainer"></div>
                    </section>

                    <aside class="tori-panel tori-results-right">
                        <div class="tori-score-table-wrap tori-results-rank-scroll" data-el="roundScoreboard"></div>
                        <button type="button" class="tori-btn tori-btn--primary tori-btn--launch tori-results-next-btn" data-el="nextRoundBtn">
                            Next Round →
                        </button>
                    </aside>
                </div>

                <!-- FINAL GAME OVER STANDINGS (Scoreboard left + Best/Worst boxes right) -->
                <div class="tori-gameover-layout is-hidden" data-el="gameOverStage">
                    <div class="tori-gameover-grid" data-el="gameOverGrid">
                        <section class="tori-panel tori-gameover-card">
                            <div class="tori-gameover-banner" data-el="gameOverBanner">
                                <h1>Final Scoreboard</h1>
                                <div class="tori-gameover-tabs" role="tablist" aria-label="Final scoreboard views">
                                    <button type="button" role="tab" class="tori-gameover-tab is-active" data-el="tabStandingsBtn" aria-selected="true">
                                        Standings
                                    </button>
                                    <button type="button" role="tab" class="tori-gameover-tab" data-el="tabProgressBtn" aria-selected="false">
                                        Progress Graph
                                    </button>
                                </div>
                            </div>
                            <div class="tori-gameover-tab-panel" data-el="standingsTabPanel">
                                <div class="tori-podium" data-el="finalPodium"></div>
                                <div class="tori-score-table-wrap" data-el="finalScoreboard"></div>
                            </div>
                            <div class="tori-gameover-tab-panel is-hidden" data-el="progressTabPanel">
                                <div class="tori-progress-chart-area" data-el="finalProgressChart"></div>
                            </div>
                            <div class="tori-spy-outcome is-hidden" data-el="hostSpyOutcome"></div>
                            <div class="tori-gameover-actions">
                                <button type="button" class="tori-btn tori-btn--primary" data-el="playAgainBtn">
                                    Play Again
                                </button>
                                <button type="button" class="tori-btn tori-btn--secondary" data-el="backToWaitingBtn">
                                    Waiting Area
                                </button>
                            </div>
                        </section>

                        <aside class="tori-gameover-side is-hidden" data-el="finalHighlights"></aside>
                    </div>
                </div>
            </main>

            <!-- Close Room Confirmation Modal -->
            <div class="tori-confirm-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="toripeli-close-title" data-el="closeConfirmModal">
                <div class="tori-confirm-dialog">
                    <h2 id="toripeli-close-title">Close this game?</h2>
                    <p>This will end the room for all connected players.</p>
                    <div class="tori-confirm-actions">
                        <button type="button" class="tori-btn tori-btn--ghost" data-el="cancelCloseBtn">
                            Cancel
                        </button>
                        <button type="button" class="tori-btn tori-btn--primary" data-el="confirmCloseBtn">
                            Close Game
                        </button>
                    </div>
                </div>
            </div>

            <!-- Mid-Game QR Invite Modal -->
            <div class="tori-confirm-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="toripeli-host-qr-title" data-el="qrModal">
                <div class="tori-confirm-dialog tori-qr-dialog">
                    <h2 id="toripeli-host-qr-title">Scan to Join</h2>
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

            <!-- Falling Emoji Spam Overlay (all gamemodes) -->
            <div class="tori-emoji-rain-layer" aria-hidden="true" data-el="emojiRainLayer"></div>
        `;

        this.mountTarget.appendChild(root);
        this.root = root;
    }

    _cacheElements ()
    {
        const q = (s) => this.root.querySelector(s);
        this.els = {
            brandLogo: q('[data-el="brandLogo"]'),
            qrRoomBtn: q('[data-el="qrRoomBtn"]'),
            roomCode: q('[data-el="roomCode"]'),
            roundBadge: q('[data-el="roundBadge"]'),
            muteBtn: q('[data-el="muteBtn"]'),
            pauseBtn: q('[data-el="pauseBtn"]'),
            closeRoomBtn: q('[data-el="closeRoomBtn"]'),

            activeStage: q('[data-el="activeStage"]'),
            pausedBanner: q('[data-el="pausedBanner"]'),
            countdownBox: q('[data-el="countdownBox"]'),
            countdownRound: q('[data-el="countdownRound"]'),
            countdownLabel: q('[data-el="countdownLabel"]'),
            countdownNum: q('[data-el="countdownNum"]'),
            activeListingWrap: q('[data-el="activeListingWrap"]'),

            phaseTitle: q('[data-el="phaseTitle"]'),
            maxPointsText: q('[data-el="maxPointsText"]'),
            timerValue: q('[data-el="timerValue"]'),
            timerFill: q('[data-el="timerFill"]'),
            skipPhaseBtn: q('[data-el="skipPhaseBtn"]'),
            phaseStepsWrap: q('[data-el="phaseSteps"]'),
            phaseSteps: Array.from(this.root.querySelectorAll('[data-step]')),
            scammersStepsWrap: q('[data-el="scammersSteps"]'),
            scammersSteps: Array.from(this.root.querySelectorAll('[data-scammers-step]')),

            listingCategoryWrap: q('[data-el="listingCategoryWrap"]'),
            listingCategory: q('[data-el="listingCategory"]'),
            listingHeadline: q('[data-el="listingHeadline"]'),
            listingImageWrap: q('[data-el="listingImageWrap"]'),
            listingImage: q('[data-el="listingImage"]'),
            listingDescWrap: q('[data-el="listingDescWrap"]'),
            listingDescription: q('[data-el="listingDescription"]'),
            hostVoteChoicesWrap: q('[data-el="hostVoteChoicesWrap"]'),
            hostVoteChoicesHead: q('[data-el="hostVoteChoicesHead"]'),
            hostVoteChoicesGrid: q('[data-el="hostVoteChoicesGrid"]'),

            hostSpyBoard: q('[data-el="hostSpyBoard"]'),
            hostSpyCategory: q('[data-el="hostSpyCategory"]'),
            hostSpyClock: q('[data-el="hostSpyClock"]'),
            hostSpyFirstPill: q('[data-el="hostSpyFirstPill"]'),
            hostSpyGuessedBtn: q('[data-el="hostSpyGuessedBtn"]'),
            emojiRainLayer: q('[data-el="emojiRainLayer"]'),

            sidebarTitle: q('[data-el="sidebarTitle"]'),
            guessedProgress: q('[data-el="guessedProgress"]'),
            hostPlayerList: q('[data-el="hostPlayerList"]'),
            hostEmptyPlayers: q('[data-el="hostEmptyPlayers"]'),

            resultsStage: q('[data-el="resultsStage"]'),
            resultThumb: q('[data-el="resultThumb"]'),
            resultRoundLabel: q('[data-el="resultRoundLabel"]'),
            resultHeadline: q('[data-el="resultHeadline"]'),
            resultPriceBox: q('[data-el="resultPriceBox"]'),
            resultActualPrice: q('[data-el="resultActualPrice"]'),
            roundChartContainer: q('[data-el="roundChartContainer"]'),
            scammersRevealContainer: q('[data-el="scammersRevealContainer"]'),
            roundScoreboard: q('[data-el="roundScoreboard"]'),
            nextRoundBtn: q('[data-el="nextRoundBtn"]'),

            gameOverStage: q('[data-el="gameOverStage"]'),
            gameOverGrid: q('[data-el="gameOverGrid"]'),
            gameOverBanner: q('[data-el="gameOverBanner"]'),
            tabStandingsBtn: q('[data-el="tabStandingsBtn"]'),
            tabProgressBtn: q('[data-el="tabProgressBtn"]'),
            standingsTabPanel: q('[data-el="standingsTabPanel"]'),
            progressTabPanel: q('[data-el="progressTabPanel"]'),
            hostSpyOutcome: q('[data-el="hostSpyOutcome"]'),
            finalProgressChart: q('[data-el="finalProgressChart"]'),
            finalPodium: q('[data-el="finalPodium"]'),
            finalHighlights: q('[data-el="finalHighlights"]'),
            finalScoreboard: q('[data-el="finalScoreboard"]'),
            playAgainBtn: q('[data-el="playAgainBtn"]'),
            backToWaitingBtn: q('[data-el="backToWaitingBtn"]'),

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

    _bindEvents ()
    {
        this.els.brandLogo.addEventListener('click', () =>
        {
            this.els.closeConfirmModal.classList.remove('is-hidden');
        });
        this.els.qrRoomBtn.addEventListener('click', () => this._openQrModal(true));
        this.els.qrModalCopyLinkBtn.addEventListener('click', () => this._handleCopyInviteLink());
        this.els.qrModalCloseBtn.addEventListener('click', () =>
        {
            this._closeQrModal();
        });
        this.els.qrModal.addEventListener('click', (event) =>
        {
            if (event.target === this.els.qrModal)
            {
                this._closeQrModal();
            }
        });
        window.addEventListener('keydown', (event) =>
        {
            if (event.key === 'Escape' && !this.els.qrModal.classList.contains('is-hidden'))
            {
                this._closeQrModal();
            }
        });
        this.els.muteBtn.addEventListener('click', () =>
        {
            const muted = soundFX.toggleMute();
            this.els.muteBtn.textContent = muted ? '🔇' : '🔊';
        });
        this.els.pauseBtn.addEventListener('click', () => this.roomManager.togglePause());
        this.els.skipPhaseBtn.addEventListener('click', () => this.roomManager.skipCurrentPhase());
        this.els.hostSpyGuessedBtn.addEventListener('click', () => this.roomManager.declareSpyGuessed());
        this.els.nextRoundBtn.addEventListener('click', () => this.roomManager.nextRound());
        this.els.tabStandingsBtn.addEventListener('click', () => this._setGameOverTab('standings'));
        this.els.tabProgressBtn.addEventListener('click', () => this._setGameOverTab('progress'));
        this.els.playAgainBtn.addEventListener('click', () => this.roomManager.launchGame());
        this.els.backToWaitingBtn.addEventListener('click', () => this.roomManager.returnToLobby());
        this.els.closeRoomBtn.addEventListener('click', () =>
        {
            this.els.closeConfirmModal.classList.remove('is-hidden');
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
            this.els.qrModal.classList.add('is-hidden');
            this.roomManager.leaveRoom(true);
            this.onCloseRoom();
        });
    }

    async _openQrModal (syncState = true)
    {
        const code = this.roomManager.code;
        if (!code || this._currentMode !== 'online')
        {
            return;
        }

        if (this._lastQrCode !== code)
        {
            this._lastQrCode = code;
            try
            {
                const { svg, joinUrl } = await renderRoomQrSvg(code);
                if (this._lastQrCode !== code)
                {
                    return;
                }
                this.els.qrModalSvg.innerHTML = svg;
                this.els.qrModalCode.textContent = `Room ${code}`;
                this.els.qrModalUrl.textContent = joinUrl;
                this.els.qrModalLocalTip.classList.toggle('is-hidden', !isLocalhostOrigin());
            }
            catch (err)
            {
                console.error('[HostGameView] Failed to render QR code:', err);
                return;
            }
        }

        this.els.qrModal.classList.remove('is-hidden');
        if (syncState)
        {
            this.roomManager.setQrModalOpen(true);
        }
    }

    _closeQrModal ()
    {
        this.els.qrModal.classList.add('is-hidden');
        this.roomManager.setQrModalOpen(false);
    }

    async _handleCopyInviteLink ()
    {
        const code = this.roomManager.code;
        if (!code)
        {
            return;
        }

        const url = buildRoomJoinUrl(code);
        try
        {
            if (navigator.clipboard && navigator.clipboard.writeText)
            {
                await navigator.clipboard.writeText(url);
            }
            this.els.qrModalCopyLinkBtn.textContent = 'Link Copied!';
        }
        catch (_)
        {
            this.els.qrModalCopyLinkBtn.textContent = `Room ${code}`;
        }

        clearTimeout(this._qrCopyTimer);
        this._qrCopyTimer = setTimeout(() =>
        {
            this.els.qrModalCopyLinkBtn.textContent = 'Copy Link';
        }, 1600);
    }

    _triggerHostSounds (state)
    {
        const phaseKey = `${state.currentRound}-${state.phase}-${state.nextPhase || ''}`;
        const phaseChanged = this._lastSoundPhaseKey !== phaseKey;

        if (state.phase !== 'game_over')
        {
            soundFX.startGameMusic();
        }
        else
        {
            soundFX.startVictoryMusic();
        }

        if (phaseChanged)
        {
            this._lastSoundPhaseKey = phaseKey;
            this._lastGuessedCount = state.guessedCount || 0;
            this._lastTickSec = state.timeRemainingSec ?? null;

            if (state.phase === 'countdown')
            {
                soundFX.playTransition();
            }
            else if (state.phase === 'round_results')
            {
                soundFX.playRoundResults();
            }
            else if (state.phase === 'game_over')
            {
                soundFX.startVictoryMusic();
            }
            return;
        }

        const isGuessing = (
            state.phase === 'part1'
            || state.phase === 'part2'
            || state.phase === 'part3'
            || state.phase === 'write'
            || state.phase === 'vote'
            || state.phase === 'spy_play'
        );
        if (isGuessing)
        {
            const currentGuessed = state.guessedCount || 0;
            if (currentGuessed > this._lastGuessedCount)
            {
                soundFX.playGuess();
            }
            this._lastGuessedCount = currentGuessed;

            if (!state.paused)
            {
                const sec = state.timeRemainingSec ?? 0;
                if (sec !== this._lastTickSec && sec > 0 && sec <= 3)
                {
                    soundFX.playTick(true);
                }
                this._lastTickSec = sec;
            }
        }
        else if (state.phase === 'countdown' && (state.nextPhase === 'part1' || state.nextPhase === 'write' || state.nextPhase === 'spy_play') && !state.paused)
        {
            const sec = state.timeRemainingSec ?? 0;
            if (sec !== this._lastTickSec && sec > 0)
            {
                soundFX.playTick(false);
            }
            this._lastTickSec = sec;
        }
    }

    _startSmoothTimer (timeRemainingMs, phaseDurationMs, paused)
    {
        this._timerSync = {
            remainingMs: Math.max(0, timeRemainingMs ?? 0),
            durationMs: Math.max(1, phaseDurationMs || 1),
            syncedAt: performance.now(),
            paused: Boolean(paused)
        };

        const updateBar = () =>
        {
            if (!this._timerSync)
            {
                return;
            }
            const { remainingMs, durationMs, syncedAt, paused: isPaused } = this._timerSync;
            const currentMs = isPaused
                ? remainingMs
                : Math.max(0, remainingMs - (performance.now() - syncedAt));
            const pct = Math.max(0, Math.min(100, (currentMs / durationMs) * 100));
            this.els.timerFill.style.width = `${pct}%`;

            if (!isPaused && currentMs > 0)
            {
                this._rafId = requestAnimationFrame(updateBar);
            }
            else
            {
                this._rafId = null;
            }
        };

        if (this._rafId)
        {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        updateBar();
    }

    _stopSmoothTimer ()
    {
        if (this._rafId)
        {
            cancelAnimationFrame(this._rafId);
            this._rafId = null;
        }
        this._timerSync = null;
    }

    _renderTimedPhase (state)
    {
        this.els.pausedBanner.classList.toggle('is-hidden', !state.paused);

        const isScammers = state.gameMode === 'scammers_titles';
        const isSpyTori = state.gameMode === 'spy_tori';
        const isFunniest = isScammers && state.scammersTask === 'funniest';
        const animPhaseKey = `${state.currentRound}-${state.phase}-${state.nextPhase || ''}`;
        const isNewVisualPhase = this._lastAnimatedPhaseKey !== animPhaseKey;
        if (isNewVisualPhase)
        {
            this._lastAnimatedPhaseKey = animPhaseKey;
            this._prevGuessedPlayerIds.clear();
        }

        if (state.phase === 'countdown')
        {
            this._stopSmoothTimer();
            this._lastHostVoteChoicesKey = null;
            this.els.countdownBox.classList.remove('is-hidden');
            this.els.activeListingWrap.classList.add('is-hidden');

            if (state.nextPhase === 'spy_play')
            {
                this.els.countdownRound.textContent = 'spyTori';
                this.els.countdownRound.classList.remove('is-hidden');
                this.els.countdownLabel.textContent = 'Find the Spy!';
                this.els.countdownLabel.classList.add('tori-countdown-label--hero');
                this.els.countdownNum.classList.add('is-hidden');
            }
            else if (state.nextPhase === 'part1' || state.nextPhase === 'write')
            {
                // Same timerless hint banner as Image / Description
                this.els.countdownRound.textContent = `Round ${state.currentRound}/${state.totalRounds}`;
                this.els.countdownRound.classList.remove('is-hidden');
                this.els.countdownLabel.textContent = state.nextPhase === 'write'
                    ? (isFunniest ? 'Write the Funniest Title' : 'Write a Title')
                    : 'Title';
                this.els.countdownLabel.classList.add('tori-countdown-label--hero');
                this.els.countdownNum.classList.add('is-hidden');
            }
            else
            {
                // Between parts of a round: NO timer number, just huge next phase name
                let nextLabel = 'Image';
                if (state.nextPhase === 'part3') nextLabel = 'Description';
                else if (state.nextPhase === 'vote') nextLabel = isFunniest ? 'Rank Best to Worst' : 'Pick the Real Title';
                this.els.countdownRound.classList.add('is-hidden');
                this.els.countdownLabel.textContent = nextLabel;
                this.els.countdownLabel.classList.add('tori-countdown-label--hero');
                this.els.countdownNum.classList.add('is-hidden');
            }

            if (isNewVisualPhase)
            {
                replayImpactAnimation(this.els.countdownBox, 'tori-anim-slam');
            }
        }
        else
        {
            this.els.countdownBox.classList.add('is-hidden');
            this.els.activeListingWrap.classList.remove('is-hidden');

            if (isNewVisualPhase)
            {
                replayImpactAnimation(this.els.activeListingWrap.querySelector('.tori-listing-card'), 'tori-anim-pop');
            }

            const meta = PHASE_LABELS[state.phase] || PHASE_LABELS.part1;
            if (isSpyTori)
            {
                this.els.phaseTitle.textContent = 'spyTori • Find the Spy';
                this.els.maxPointsText.textContent = state.spyAllSpies
                    ? 'Everyone is a Spy (Debug)'
                    : '1 Spy Among Players';
                this.els.skipPhaseBtn.textContent = 'Tally Votes →';
            }
            else if (isFunniest)
            {
                this.els.phaseTitle.textContent = state.phase === 'write'
                    ? 'Write the Funniest Title'
                    : 'Rank Best to Worst';
                const maxRankedPts = Math.max(0, (Math.max(1, state.playerCount || 1) - 1) * SCAMMERS_POINTS.fooledPlayer);
                this.els.maxPointsText.textContent = maxRankedPts > 0
                    ? `Best +${maxRankedPts} pts → Worst 0`
                    : 'Rank Best → Worst';
                this.els.skipPhaseBtn.textContent = 'Skip →';
            }
            else if (isScammers)
            {
                this.els.phaseTitle.textContent = meta.title;
                this.els.maxPointsText.textContent = state.phase === 'write'
                    ? `+${SCAMMERS_POINTS.exactGuess} exact • +${SCAMMERS_POINTS.fooledPlayer}/bluff`
                    : `+${SCAMMERS_POINTS.correctVote} real • +${SCAMMERS_POINTS.fooledPlayer}/bluff`;
                this.els.skipPhaseBtn.textContent = 'Skip →';
            }
            else
            {
                this.els.phaseTitle.textContent = meta.title;
                const baseMax = PART_MAX_POINTS[state.phase] || PART_MAX_POINTS.part1;
                this.els.maxPointsText.textContent = `Max ${baseMax} pts`;
                this.els.skipPhaseBtn.textContent = 'Skip →';
            }

            const sec = Math.max(0, state.timeRemainingSec ?? 0);
            const clockStr = formatTimerClock(sec);
            this.els.timerValue.textContent = isSpyTori ? clockStr : `${sec}s`;
            this.els.timerValue.classList.toggle('is-urgent', sec <= (isSpyTori ? 15 : 5) && !state.paused);

            this._startSmoothTimer(state.timeRemainingMs, state.phaseDurationMs, state.paused);

            this.els.phaseStepsWrap.classList.toggle('is-hidden', isScammers || isSpyTori);
            this.els.scammersStepsWrap.classList.toggle('is-hidden', !isScammers);

            if (isScammers)
            {
                for (const stepEl of this.els.scammersSteps)
                {
                    const stepNum = Number(stepEl.getAttribute('data-scammers-step'));
                    if (stepNum === 1)
                    {
                        stepEl.textContent = isFunniest
                            ? '1. Write Funniest Title'
                            : `1. Write Title • +${SCAMMERS_POINTS.exactGuess} exact`;
                    }
                    else if (stepNum === 2)
                    {
                        stepEl.textContent = isFunniest
                            ? '2. Rank Best → Worst'
                            : `2. Pick Real • +${SCAMMERS_POINTS.correctVote} / +${SCAMMERS_POINTS.fooledPlayer} bluff`;
                    }
                    stepEl.classList.toggle('is-active', stepNum === meta.step);
                    stepEl.classList.toggle('is-done', stepNum < meta.step);
                }
            }
            else if (!isSpyTori)
            {
                for (const stepEl of this.els.phaseSteps)
                {
                    const stepNum = Number(stepEl.getAttribute('data-step'));
                    stepEl.classList.toggle('is-active', stepNum === meta.step);
                    stepEl.classList.toggle('is-done', stepNum < meta.step);
                }
            }

            const listing = state.listing || {};
            this.els.hostSpyBoard.classList.toggle('is-hidden', !isSpyTori);
            if (isSpyTori)
            {
                this.els.listingCategoryWrap.classList.add('is-hidden');
                this.els.listingHeadline.classList.add('is-hidden');
                setListingImage(this.els.listingImage, this.els.listingImageWrap, null);
                this.els.listingDescWrap.classList.add('is-hidden');
                this.els.hostVoteChoicesWrap.classList.add('is-hidden');
                this._lastHostVoteChoicesKey = null;

                this.els.hostSpyCategory.textContent = listing.category || 'Unknown Category';
                this.els.hostSpyClock.textContent = clockStr;
                this.els.hostSpyClock.classList.toggle('is-urgent', sec <= 15 && !state.paused);

                const firstPlayer = state.spyFirstPlayer;
                if (firstPlayer)
                {
                    this.els.hostSpyFirstPill.classList.remove('is-hidden');
                    const firstKey = `${firstPlayer.id}|${firstPlayer.name}|${firstPlayer.characterId}`;
                    if (this._lastSpyFirstKey !== firstKey)
                    {
                        this._lastSpyFirstKey = firstKey;
                        this.els.hostSpyFirstPill.innerHTML = `
                            <span class="tori-spy-first-label">🎤 First guesser:</span>
                            ${renderQuiplashAvatarHtml(firstPlayer.characterId, { mood: 'happy', size: 'xs' })}
                            <strong>${escapeHtml(firstPlayer.name)}</strong>
                        `;
                    }
                }
                else
                {
                    this.els.hostSpyFirstPill.classList.add('is-hidden');
                    this._lastSpyFirstKey = null;
                }
            }
            else
            {
                if (isScammers && listing.category)
                {
                    this.els.listingCategory.textContent = listing.category;
                    this.els.listingCategoryWrap.classList.remove('is-hidden');
                }
                else
                {
                    this.els.listingCategoryWrap.classList.add('is-hidden');
                }

                if (listing.headline)
                {
                    this.els.listingHeadline.textContent = listing.headline;
                    this.els.listingHeadline.classList.remove('is-hidden');
                }
                else
                {
                    this.els.listingHeadline.classList.add('is-hidden');
                }

                setListingImage(this.els.listingImage, this.els.listingImageWrap, listing.image);

                if (listing.description)
                {
                    this.els.listingDescription.textContent = listing.description;
                    this.els.listingDescWrap.classList.remove('is-hidden');
                }
                else
                {
                    this.els.listingDescWrap.classList.add('is-hidden');
                }

                const voteChoices = (state.phase === 'vote' && Array.isArray(state.voteChoices)) ? state.voteChoices : null;
                if (voteChoices && voteChoices.length > 0)
                {
                    this.els.hostVoteChoicesHead.textContent = isFunniest
                        ? 'Rank from best to worst on your phone!'
                        : 'Which title is real?';
                    this.els.hostVoteChoicesWrap.classList.remove('is-hidden');
                    const choicesKey = voteChoices.map((c) => `${c.id}:${c.text}`).join('|');
                    if (this._lastHostVoteChoicesKey !== choicesKey)
                    {
                        this._lastHostVoteChoicesKey = choicesKey;
                        this.els.hostVoteChoicesGrid.innerHTML = voteChoices.map((c, idx) => `
                            <div class="tori-host-choice-card tori-anim-card-in" style="--stagger-i: ${idx};">
                                <span class="tori-host-choice-num">${idx + 1}</span>
                                <span class="tori-host-choice-text">${escapeHtml(c.text)}</span>
                            </div>
                        `).join('');
                    }
                }
                else
                {
                    this.els.hostVoteChoicesWrap.classList.add('is-hidden');
                    this._lastHostVoteChoicesKey = null;
                }
            }
        }

        // Players & live guessed status (only re-render DOM when list state changes so Quiplash animations never stutter)
        const players = state.players || [];
        const denom = (state.phase === 'vote' || state.phase === 'spy_play')
            ? (state.eligibleCount ?? state.connectedCount ?? 0)
            : (state.connectedCount || 0);
        this.els.sidebarTitle.textContent = isSpyTori ? 'Votes Locked' : 'Players';
        this.els.guessedProgress.textContent = `${state.guessedCount || 0} / ${denom}`;
        this.els.hostEmptyPlayers.classList.toggle('is-hidden', players.length > 0);

        const listKey = `${state.gameMode}|${state.phase}|` + players
            .map((p) => `${p.id}|${p.rank}|${p.name}|${p.characterId}|${p.totalPoints}|${p.hasGuessed}|${p.isExactPart1}|${p.isHostPlayer}|${p.connected}`)
            .join(';');

        if (this._lastHostPlayersKey !== listKey)
        {
            this._lastHostPlayersKey = listKey;
            const newlyGuessed = new Set();
            for (const p of players)
            {
                const isDone = p.hasGuessed || (state.phase === 'vote' && p.isExactPart1);
                if (isDone && !this._prevGuessedPlayerIds.has(p.id))
                {
                    newlyGuessed.add(p.id);
                    this._prevGuessedPlayerIds.add(p.id);
                }
            }

            this.els.hostPlayerList.innerHTML = players.map((p) =>
            {
                const isExactSitOut = state.phase === 'vote' && p.isExactPart1;
                let statusClass = 'tori-guess-pill';
                let statusText = '...';
                let mood = 'idle';

                if (!p.connected)
                {
                    statusClass = 'tori-guess-pill tori-guess-pill--offline';
                    statusText = 'offline';
                    mood = 'sad';
                }
                else if (isExactSitOut)
                {
                    statusClass = 'tori-guess-pill tori-guess-pill--exact';
                    statusText = `★ +${SCAMMERS_POINTS.exactGuess}`;
                    mood = 'happy';
                }
                else if (p.hasGuessed)
                {
                    statusClass = 'tori-guess-pill tori-guess-pill--done';
                    statusText = isSpyTori ? '✓ Voted' : '✓';
                    mood = 'happy';
                }

                const avatarHtml = renderQuiplashAvatarHtml(p.characterId, { mood, size: 'sm' });
                const hitClass = newlyGuessed.has(p.id) ? 'tori-anim-check-hit' : '';

                if (isSpyTori)
                {
                    return `
                        <li class="tori-rank-item ${p.hasGuessed ? 'is-guessed' : ''} ${!p.connected ? 'is-offline' : ''} ${hitClass}">
                            ${avatarHtml}
                            <div class="tori-rank-info">
                                <span class="tori-rank-name">${p.isHostPlayer ? '👑 ' : ''}${escapeHtml(p.name)}</span>
                                <span class="tori-rank-pts">${p.hasGuessed ? 'Vote locked' : 'Deciding...'}</span>
                            </div>
                            <span class="${statusClass}">${statusText}</span>
                        </li>
                    `;
                }

                return `
                    <li class="tori-rank-item ${p.hasGuessed || isExactSitOut ? 'is-guessed' : ''} ${!p.connected ? 'is-offline' : ''} ${hitClass}">
                        <span class="tori-rank-num">#${p.rank}</span>
                        ${avatarHtml}
                        <div class="tori-rank-info">
                            <span class="tori-rank-name">${p.isHostPlayer ? '👑 ' : ''}${escapeHtml(p.name)}</span>
                            <span class="tori-rank-pts">${p.totalPoints} pts</span>
                        </div>
                        <span class="${statusClass}">${statusText}</span>
                    </li>
                `;
            }).join('');
        }
    }

    _renderRoundResults (state)
    {
        const summary = state.roundSummary;
        if (!summary)
        {
            return;
        }

        const isScammers = summary.gameMode === 'scammers_titles';
        const listing = summary.listing || {};
        this.els.resultRoundLabel.textContent = isScammers && listing.category
            ? `${summary.roundNumber}/${summary.totalRounds} • ${listing.category}`
            : `${summary.roundNumber}/${summary.totalRounds}`;
        this.els.resultHeadline.textContent = listing.headline || '';
        this.els.resultPriceBox.classList.toggle('is-hidden', isScammers);
        if (!isScammers)
        {
            this.els.resultActualPrice.textContent = `${summary.actualPrice} €`;
        }

        setListingImage(this.els.resultThumb, null, listing.image);

        const autoSec = Math.max(0, state.timeRemainingSec ?? 0);
        const timerTag = state.paused ? ' (Paused)' : ` (${autoSec}s)`;
        this.els.nextRoundBtn.textContent = summary.roundNumber >= summary.totalRounds
            ? `Final Scoreboard${timerTag} →`
            : `Next Round${timerTag} →`;

        this.els.roundChartContainer.classList.toggle('is-hidden', isScammers);
        this.els.scammersRevealContainer.classList.toggle('is-hidden', !isScammers);

        const summaryKey = `${summary.gameMode || 'price'}-${summary.roundNumber}-${(summary.results || []).length}`;
        if (this._lastSummaryRound !== summaryKey)
        {
            this._lastSummaryRound = summaryKey;
            if (isScammers)
            {
                this._renderScammersReveal(summary);
            }
            else
            {
                replayImpactAnimation(this.els.resultPriceBox, 'tori-anim-price-slam');
                renderRoundGuessGraph(this.els.roundChartContainer, summary);
            }
        }

        const rows = summary.results || [];
        if (rows.length === 0)
        {
            this.els.roundScoreboard.innerHTML = '<p class="tori-empty-players">No players</p>';
            return;
        }

        this.els.roundScoreboard.innerHTML = `
            <table class="tori-score-table tori-score-table--compact">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Player</th>
                        <th>+</th>
                        <th>Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map((r, i) =>
                    {
                        const mood = r.pointsEarned >= 75 ? 'happy' : (r.pointsEarned === 0 ? 'sad' : 'idle');
                        const avatarHtml = renderQuiplashAvatarHtml(r.characterId, { mood, size: 'xs' });
                        let bonusTag = '';
                        if (r.closestBonusPoints > 0)
                        {
                            bonusTag = ` <span class="tori-closest-badge" title="Closest-guess bonus +${r.closestBonusPoints} pts">🏆</span>`;
                        }
                        else if (r.isExactGuess)
                        {
                            bonusTag = ` <span class="tori-closest-badge" title="Correct title in Part 1 (+${SCAMMERS_POINTS.exactGuess} pts)">🎯</span>`;
                        }
                        return `
                            <tr class="${!r.connected ? 'is-offline' : ''}">
                                <td class="tori-td-rank">${r.rank ?? (i + 1)}</td>
                                <td class="tori-td-name">
                                    <span class="tori-td-player-cell">${avatarHtml}<span>${escapeHtml(r.name)}</span></span>
                                </td>
                                <td class="tori-td-delta">+${r.pointsEarned}${bonusTag}</td>
                                <td class="tori-td-total">${r.totalPoints}</td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
        `;
    }

    _renderScammersReveal (summary)
    {
        const isFunniest = summary.scammersTask === 'funniest';
        const exactGuessers = summary.exactGuessers || [];
        const choices = summary.revealedChoices || [];
        const parts = [];

        if (!isFunniest && exactGuessers.length > 0)
        {
            parts.push(`
                <div class="tori-scammers-exact-banner">
                    <div class="tori-scammers-exact-head">🎯 Guessed it in Part 1 (+${SCAMMERS_POINTS.exactGuess} pts)</div>
                    <div class="tori-scammers-exact-list">
                        ${exactGuessers.map((eg) => `
                            <span class="tori-scammers-chip tori-scammers-chip--exact">
                                ${renderQuiplashAvatarHtml(eg.characterId, { mood: 'happy', size: 'xs' })}
                                <strong>${escapeHtml(eg.name)}</strong>
                                <span class="tori-scammers-chip-quote">“${escapeHtml(eg.guessText)}”</span>
                            </span>
                        `).join('')}
                    </div>
                </div>
            `);
        }

        if (isFunniest)
        {
            parts.push(`
                <div class="tori-scammers-ranked-list">
                    ${choices.map((c, idx) =>
                    {
                        const placement = c.placement ?? (idx + 1);
                        const authorsHtml = c.authors.map((a) => escapeHtml(a.name)).join(' & ');
                        const avgText = c.avgRank != null
                            ? `Avg #${Number(c.avgRank).toFixed(1)}`
                            : 'No votes';
                        const topPickHtml = c.voters && c.voters.length > 0
                            ? `<span class="tori-ranked-top-label">#1 pick:</span>` + c.voters.map((v) => `
                                <span class="tori-scammers-chip tori-scammers-chip--real">
                                    ${renderQuiplashAvatarHtml(v.characterId, { mood: 'happy', size: 'xs' })}
                                    <span>${escapeHtml(v.name)}</span>
                                </span>
                            `).join('')
                            : '';
                        const safetyBadge = c.isSafetyQuip
                            ? `<span class="tori-safetyquip-badge" title="SafetyQuip earns half points">⚡ SafetyQuip (½ pts)</span>`
                            : '';
                        const ptsTag = c.bluffPointsEach > 0
                            ? `<span class="tori-reveal-pts-tag tori-reveal-pts-tag--bluff">+${c.bluffPointsEach} pts${c.authors.length > 1 ? ' each' : ''}</span>`
                            : `<span class="tori-reveal-pts-tag tori-reveal-pts-tag--zero">+0 pts</span>`;
                        const cardClass = c.isTopVoted
                            ? 'tori-reveal-card tori-reveal-card--winner'
                            : 'tori-reveal-card tori-reveal-card--fake';
                        const badgeClass = c.isTopVoted
                            ? 'tori-reveal-badge tori-reveal-badge--winner'
                            : 'tori-reveal-badge tori-reveal-badge--fake';
                        const tieTag = c.isTiedPlacement ? ' (TIE)' : '';
                        const badgeText = c.isTopVoted
                            ? `🏆 #${placement}${tieTag} BEST • by ${authorsHtml}`
                            : `#${placement}${tieTag} • by ${authorsHtml}`;

                        return `
                            <div class="${cardClass} tori-anim-card-in" style="--stagger-i: ${idx};">
                                <div class="tori-reveal-card-top">
                                    <div class="tori-reveal-card-badges">
                                        <span class="${badgeClass}">${badgeText}</span>
                                        ${safetyBadge}
                                    </div>
                                    ${ptsTag}
                                </div>
                                <div class="tori-reveal-card-title">${escapeHtml(c.text)}</div>
                                <div class="tori-reveal-card-voters">
                                    <span class="tori-ranked-avg-pill">${avgText}</span>
                                    ${topPickHtml}
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>
            `);
            this.els.scammersRevealContainer.innerHTML = parts.join('');
            return;
        }

        parts.push(`
            <div class="tori-scammers-reveal-grid">
                ${choices.map((c, idx) =>
                {
                    const votersHtml = c.voters.length > 0
                        ? c.voters.map((v) => `
                            <span class="tori-scammers-chip ${c.isReal ? 'tori-scammers-chip--real' : 'tori-scammers-chip--fooled'}">
                                ${renderQuiplashAvatarHtml(v.characterId, { mood: c.isReal ? 'happy' : 'sad', size: 'xs' })}
                                <span>${escapeHtml(v.name)}</span>
                            </span>
                        `).join('')
                        : `<span class="tori-scammers-empty-voters">${c.isReal ? 'Nobody picked the real title' : 'Fooled nobody'}</span>`;

                    if (c.isReal)
                    {
                        return `
                            <div class="tori-reveal-card tori-reveal-card--real tori-anim-card-in" style="--stagger-i: ${idx};">
                                <div class="tori-reveal-card-top">
                                    <span class="tori-reveal-badge tori-reveal-badge--real">✓ REAL TITLE</span>
                                    <span class="tori-reveal-pts-tag">+${SCAMMERS_POINTS.correctVote} pts each</span>
                                </div>
                                <div class="tori-reveal-card-title">${escapeHtml(c.text)}</div>
                                <div class="tori-reveal-card-voters">${votersHtml}</div>
                            </div>
                        `;
                    }

                    const authorsHtml = c.authors.map((a) => escapeHtml(a.name)).join(' & ');
                    const ptsTag = c.bluffPointsEach > 0
                        ? `<span class="tori-reveal-pts-tag tori-reveal-pts-tag--bluff">+${c.bluffPointsEach} pts${c.authors.length > 1 ? ' each' : ''}</span>`
                        : `<span class="tori-reveal-pts-tag tori-reveal-pts-tag--zero">+0 pts</span>`;

                    return `
                        <div class="tori-reveal-card tori-reveal-card--fake tori-anim-card-in" style="--stagger-i: ${idx};">
                            <div class="tori-reveal-card-top">
                                <span class="tori-reveal-badge tori-reveal-badge--fake">FAKE • by ${authorsHtml}</span>
                                ${ptsTag}
                            </div>
                            <div class="tori-reveal-card-title">${escapeHtml(c.text)}</div>
                            <div class="tori-reveal-card-voters">${votersHtml}</div>
                        </div>
                    `;
                }).join('')}
            </div>
        `);

        this.els.scammersRevealContainer.innerHTML = parts.join('');
    }

    _setGameOverTab (tabName)
    {
        this._gameOverTab = tabName === 'progress' ? 'progress' : 'standings';
        const showProgress = this._gameOverTab === 'progress';
        this.els.tabStandingsBtn.classList.toggle('is-active', !showProgress);
        this.els.tabStandingsBtn.setAttribute('aria-selected', String(!showProgress));
        this.els.tabProgressBtn.classList.toggle('is-active', showProgress);
        this.els.tabProgressBtn.setAttribute('aria-selected', String(showProgress));
        this.els.standingsTabPanel.classList.toggle('is-hidden', showProgress);
        this.els.progressTabPanel.classList.toggle('is-hidden', !showProgress);
    }

    _renderGameOver (state)
    {
        const isSpyTori = state.gameMode === 'spy_tori';
        this.els.gameOverBanner.classList.toggle('is-hidden', isSpyTori);
        this.els.hostSpyOutcome.classList.toggle('is-hidden', !isSpyTori);
        this.els.gameOverGrid.classList.toggle('tori-gameover-grid--single', isSpyTori);

        if (isSpyTori)
        {
            this.els.standingsTabPanel.classList.add('is-hidden');
            this.els.progressTabPanel.classList.add('is-hidden');
            this.els.finalHighlights.classList.add('is-hidden');
            this.els.finalHighlights.innerHTML = '';

            this._renderHostSpyOutcome(state.spyOutcome);

            const avail = state.availableListingCount ?? 0;
            this.els.playAgainBtn.disabled = avail === 0;
            this.els.playAgainBtn.textContent = avail === 0 ? 'No Unused Listings Left' : 'Play Again';
            return;
        }

        // Ensure standard scoreboard panels respect active tab
        const showProgress = this._gameOverTab === 'progress';
        this.els.standingsTabPanel.classList.toggle('is-hidden', showProgress);
        this.els.progressTabPanel.classList.toggle('is-hidden', !showProgress);

        const players = state.players || [];

        const progress = state.pointProgress || null;
        const progressKey = progress
            ? `${progress.totalRounds}|${(progress.series || []).map((s) => `${s.id}:${s.totalPoints}`).join(';')}`
            : 'none';
        if (this._lastProgressKey !== progressKey)
        {
            this._lastProgressKey = progressKey;
            renderPointProgressGraph(this.els.finalProgressChart, progress);
        }

        const podiumPlayers = players.filter((p) => (p.rank ?? 99) <= 3);
        const firstPlaceWinners = podiumPlayers.filter((p) => p.rank === 1);
        const isFirstPlaceTie = firstPlaceWinners.length > 1;
        const medalByRank = { 1: '🥇', 2: '🥈', 3: '🥉' };

        const tieBannerHtml = isFirstPlaceTie
            ? `<div class="tori-podium-tie-banner tori-anim-slam">🤝 It’s a Tie for 1st Place! (${firstPlaceWinners.map((w) => escapeHtml(w.name)).join(' & ')})</div>`
            : '';

        this.els.finalPodium.innerHTML = podiumPlayers.length > 0
            ? tieBannerHtml + podiumPlayers.map((p, idx) =>
            {
                const rank = p.rank || 1;
                const mood = rank <= 2 ? 'happy' : 'idle';
                const avatarHtml = renderQuiplashAvatarHtml(p.characterId, { mood, size: 'xl', popIn: true });
                const tiePill = p.isTied
                    ? `<span class="tori-tie-badge">TIE #${rank}</span>`
                    : '';
                return `
                    <div class="tori-podium-card tori-podium-card--${rank} tori-anim-podium-rise" style="--stagger-i: ${idx};">
                        <span class="tori-podium-medal">${medalByRank[rank] || `#${rank}`}</span>
                        ${tiePill}
                        <div class="tori-podium-avatar">${avatarHtml}</div>
                        <span class="tori-podium-name">${escapeHtml(p.name)}</span>
                        <span class="tori-podium-pts">${p.totalPoints} pts</span>
                    </div>
                `;
            }).join('')
            : '<p class="tori-empty-players">No players</p>';

        const highlights = state.highlights || {};
        if (highlights.gameMode === 'scammers_titles')
        {
            const isFunniest = highlights.scammersTask === 'funniest';
            const bestBluff = highlights.bestBluff;
            const sharpest = highlights.sharpestGuesser;
            const crowdFavorite = highlights.crowdFavorite;
            if (bestBluff || sharpest || crowdFavorite)
            {
                this.els.finalHighlights.classList.remove('is-hidden');
                const cards = [];
                if (bestBluff)
                {
                    const charHtml = renderQuiplashAvatarHtml(bestBluff.characterId, { mood: 'happy', size: 'lg' });
                    const imgHtml = bestBluff.image
                        ? `<img class="tori-highlight-thumb" src="${escapeHtml(bestBluff.image)}" alt="" />`
                        : '';
                    const fooledWord = bestBluff.fooledCount === 1 ? 'player' : 'players';
                    const tagText = isFunniest ? '😂 Funniest Title' : '🎭 Master Scammer';
                    const statText = isFunniest
                        ? (bestBluff.rankedAvgRank != null
                            ? `Ranked #${bestBluff.rankedPlacement || 1} (Avg #${Number(bestBluff.rankedAvgRank).toFixed(1)}) • +${bestBluff.bluffPoints} pts`
                            : `+${bestBluff.bluffPoints} pts`)
                        : `Fooled ${bestBluff.fooledCount} ${fooledWord} (+${bestBluff.bluffPoints} pts)`;
                    cards.push(`
                        <section class="tori-panel tori-highlight-panel tori-highlight-panel--best">
                            <span class="tori-highlight-tag">${tagText}</span>
                            <div class="tori-highlight-listing">
                                ${imgHtml}
                                <div class="tori-highlight-title">Real: ${escapeHtml(bestBluff.headline)}</div>
                            </div>
                            <div class="tori-highlight-hero">
                                ${charHtml}
                                <div class="tori-highlight-player">${escapeHtml(bestBluff.playerName)}</div>
                            </div>
                            <div class="tori-highlight-quote">“${escapeHtml(bestBluff.fakeTitle)}”</div>
                            <div class="tori-highlight-off">${statText}</div>
                        </section>
                    `);
                }
                if (isFunniest && crowdFavorite)
                {
                    const charHtml = renderQuiplashAvatarHtml(crowdFavorite.characterId, { mood: 'happy', size: 'lg' });
                    const wins = crowdFavorite.firstPlaceCount || 0;
                    const statBig = wins > 0
                        ? `<strong>${wins}</strong><span class="tori-highlight-actual">#1 ${wins === 1 ? 'win' : 'wins'}</span>`
                        : `<strong>${crowdFavorite.totalVotes}</strong><span class="tori-highlight-actual">#1 ${crowdFavorite.totalVotes === 1 ? 'pick' : 'picks'}</span>`;
                    cards.push(`
                        <section class="tori-panel tori-highlight-panel tori-highlight-panel--detective">
                            <span class="tori-highlight-tag">👑 Crowd Favorite</span>
                            <div class="tori-highlight-hero">
                                ${charHtml}
                                <div class="tori-highlight-player">${escapeHtml(crowdFavorite.playerName)}</div>
                            </div>
                            <div class="tori-highlight-big-stat">
                                ${statBig}
                            </div>
                            <div class="tori-highlight-off">${crowdFavorite.totalPoints} total pts</div>
                        </section>
                    `);
                }
                else if (!isFunniest && sharpest)
                {
                    const charHtml = renderQuiplashAvatarHtml(sharpest.characterId, { mood: 'happy', size: 'lg' });
                    const detailParts = [];
                    if (sharpest.exactCount > 0) detailParts.push(`${sharpest.exactCount} exact`);
                    if (sharpest.voteCorrectCount > 0) detailParts.push(`${sharpest.voteCorrectCount} real picks`);
                    cards.push(`
                        <section class="tori-panel tori-highlight-panel tori-highlight-panel--detective">
                            <span class="tori-highlight-tag">🎯 Title Detective</span>
                            <div class="tori-highlight-hero">
                                ${charHtml}
                                <div class="tori-highlight-player">${escapeHtml(sharpest.playerName)}</div>
                            </div>
                            <div class="tori-highlight-big-stat">
                                <strong>${sharpest.correctTotal}</strong>
                                <span class="tori-highlight-actual">correct</span>
                            </div>
                            <div class="tori-highlight-off">${detailParts.join(' • ')}</div>
                        </section>
                    `);
                }
                this.els.finalHighlights.innerHTML = cards.join('');
            }
            else
            {
                this.els.finalHighlights.classList.add('is-hidden');
                this.els.finalHighlights.innerHTML = '';
            }
        }
        else
        {
            const best = highlights.bestAnswer;
            const worst = highlights.worstAnswer;

            if (best || worst)
            {
                this.els.finalHighlights.classList.remove('is-hidden');
                const cards = [];
                if (best)
                {
                    const bestChar = renderQuiplashAvatarHtml(best.characterId, { mood: 'happy', size: 'lg' });
                    const bestImg = best.image
                        ? `<img class="tori-highlight-thumb" src="${escapeHtml(best.image)}" alt="" />`
                        : '';
                    cards.push(`
                        <section class="tori-panel tori-highlight-panel tori-highlight-panel--best">
                            <span class="tori-highlight-tag">🎯 Best Answer</span>
                            <div class="tori-highlight-listing">
                                ${bestImg}
                                <div class="tori-highlight-title">${escapeHtml(best.headline)}</div>
                            </div>
                            <div class="tori-highlight-hero">
                                ${bestChar}
                                <div class="tori-highlight-player">${escapeHtml(best.playerName)}</div>
                            </div>
                            <div class="tori-highlight-big-stat">
                                <strong>${best.guess} €</strong>
                                <span class="tori-highlight-actual">/ ${best.actualPrice} €</span>
                            </div>
                            <div class="tori-highlight-off">${escapeHtml(best.accuracyLabel || `${best.percentOff}% off`)}</div>
                        </section>
                    `);
                }
                if (worst)
                {
                    const worstChar = renderQuiplashAvatarHtml(worst.characterId, { mood: 'sad', size: 'lg' });
                    const worstImg = worst.image
                        ? `<img class="tori-highlight-thumb" src="${escapeHtml(worst.image)}" alt="" />`
                        : '';
                    cards.push(`
                        <section class="tori-panel tori-highlight-panel tori-highlight-panel--worst">
                            <span class="tori-highlight-tag">💀 Worst Answer</span>
                            <div class="tori-highlight-listing">
                                ${worstImg}
                                <div class="tori-highlight-title">${escapeHtml(worst.headline)}</div>
                            </div>
                            <div class="tori-highlight-hero">
                                ${worstChar}
                                <div class="tori-highlight-player">${escapeHtml(worst.playerName)}</div>
                            </div>
                            <div class="tori-highlight-big-stat">
                                <strong>${worst.guess} €</strong>
                                <span class="tori-highlight-actual">/ ${worst.actualPrice} €</span>
                            </div>
                            <div class="tori-highlight-off">${escapeHtml(worst.accuracyLabel || `${worst.percentOff}% off`)}</div>
                        </section>
                    `);
                }
                this.els.finalHighlights.innerHTML = cards.join('');
            }
            else
            {
                this.els.finalHighlights.classList.add('is-hidden');
                this.els.finalHighlights.innerHTML = '';
            }
        }

        const avail = state.availableListingCount ?? 0;
        this.els.playAgainBtn.disabled = avail === 0;
        this.els.playAgainBtn.textContent = avail === 0 ? 'No Unused Listings Left' : 'Play Again';

        const remainingPlayers = players.filter((p) => (p.rank ?? 99) > 3);
        this.els.finalScoreboard.innerHTML = remainingPlayers.length > 0
            ? `
                <table class="tori-score-table tori-score-table--lg">
                    <thead>
                        <tr>
                            <th>#</th>
                            <th>Player</th>
                            <th>Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${remainingPlayers.map((p) =>
                        {
                            const avatarHtml = renderQuiplashAvatarHtml(p.characterId, { mood: 'idle', size: 'sm' });
                            const rankText = p.isTied ? `${p.rank} (tie)` : `${p.rank}`;
                            return `
                                <tr>
                                    <td class="tori-td-rank">${rankText}</td>
                                    <td class="tori-td-name"><span class="tori-td-player-cell">${avatarHtml}<span>${escapeHtml(p.name)}</span></span></td>
                                    <td class="tori-td-total">${p.totalPoints} pts</td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            `
            : '';
    }

    _renderHostSpyOutcome (outcome)
    {
        if (!outcome)
        {
            this.els.hostSpyOutcome.innerHTML = '';
            return;
        }

        const key = `${outcome.winner}|${outcome.reason}|${outcome.spyPlayer?.id || ''}|${outcome.votedOutPlayer?.id || ''}|${outcome.spyGuessedListing?.id || ''}|${(outcome.votes || []).length}`;
        if (this._lastSpyOutcomeKey === key)
        {
            return;
        }
        this._lastSpyOutcomeKey = key;

        const playersWon = outcome.winner === 'players';
        const bannerTitle = playersWon ? '🎉 Players Win!' : '🕵️ The Spy Wins!';
        const reasonText = getSpyReasonText(outcome);

        const spy = outcome.spyPlayer;
        const spyMood = playersWon ? 'sad' : 'happy';
        const spyAvatarHtml = spy
            ? renderQuiplashAvatarHtml(spy.characterId, { mood: spyMood, size: 'xl', popIn: true })
            : '';

        const wrongVotedHtml = (outcome.reason === 'wrong_vote' && outcome.votedOutPlayer)
            ? `
                <div class="tori-spy-wrong-pill">
                    <span>Voted out (Innocent):</span>
                    ${renderQuiplashAvatarHtml(outcome.votedOutPlayer.characterId, { mood: 'sad', size: 'xs' })}
                    <strong>${escapeHtml(outcome.votedOutPlayer.name)}</strong>
                </div>
            `
            : ((outcome.reason === 'spy_wrong_guess' && outcome.spyGuessedListing)
                ? `
                    <div class="tori-spy-wrong-pill">
                        <span>Spy guessed wrongly:</span>
                        <strong>“${escapeHtml(outcome.spyGuessedListing.headline)}”</strong>
                    </div>
                `
                : '');

        const voteCounts = (outcome.voteCounts || []).filter((entry) => entry.count > 0);
        const votesHtml = voteCounts.length > 0
            ? voteCounts.map((entry) => `
                <div class="tori-spy-tally-row ${entry.isSpy ? 'is-spy' : ''}">
                    <div class="tori-spy-tally-target">
                        ${renderQuiplashAvatarHtml(entry.characterId, { mood: entry.isSpy ? spyMood : 'idle', size: 'xs' })}
                        <strong>${escapeHtml(entry.name)}</strong>
                        ${entry.isSpy ? '<span class="tori-spy-mini-badge">SPY</span>' : ''}
                        <span class="tori-spy-tally-count">${entry.count} ${entry.count === 1 ? 'vote' : 'votes'}</span>
                    </div>
                    <div class="tori-spy-tally-voters">
                        ${entry.voters.map((v) => `<span class="tori-spy-voter-chip">${escapeHtml(v.name)}</span>`).join('')}
                    </div>
                </div>
            `).join('')
            : '<p class="tori-empty-players" style="padding: 8px 0;">No votes were cast</p>';

        const listing = outcome.listing || {};
        const imgHtml = listing.image
            ? `<img class="tori-spy-reveal-img" src="${escapeHtml(listing.image)}" alt="Secret listing photo" />`
            : '';
        const priceHtml = listing.price != null
            ? `<span class="tori-spy-reveal-price">${listing.price} €</span>`
            : '';
        const descHtml = listing.description
            ? `<p class="tori-spy-reveal-desc">${escapeHtml(listing.description)}</p>`
            : '';

        this.els.hostSpyOutcome.innerHTML = `
            <div class="tori-spy-outcome-banner ${playersWon ? 'is-players-win' : 'is-spy-win'} tori-anim-slam">
                <h1>${bannerTitle}</h1>
                <p>${escapeHtml(reasonText)}</p>
            </div>
            <div class="tori-spy-outcome-grid">
                <div class="tori-spy-outcome-col">
                    <div class="tori-spy-reveal-box">
                        <span class="tori-spy-box-kicker">${outcome.allSpies ? 'All Spies (Debug)' : 'The Spy Was'}</span>
                        <div class="tori-spy-hero">
                            ${spyAvatarHtml}
                            <div class="tori-spy-hero-name">${escapeHtml(outcome.allSpies ? 'Everyone!' : (spy ? spy.name : 'Unknown'))}</div>
                        </div>
                        ${wrongVotedHtml}
                    </div>
                    <div class="tori-spy-votes-box">
                        <span class="tori-spy-box-kicker">Votes</span>
                        <div class="tori-spy-tally-list">${votesHtml}</div>
                    </div>
                </div>
                <div class="tori-spy-listing-box">
                    <div class="tori-spy-listing-box-head">
                        <span class="tori-cat-tag">${escapeHtml(listing.category || 'Tori Listing')}</span>
                        ${priceHtml}
                    </div>
                    <h2 class="tori-spy-reveal-headline">${escapeHtml(listing.headline || '')}</h2>
                    ${imgHtml}
                    ${descHtml}
                </div>
            </div>
        `;
    }
}
