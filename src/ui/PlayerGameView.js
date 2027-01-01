import './game.css';
import './quiplash.css';
import { getCharacter, QUIPLASH_SPRITESHEET, renderQuiplashAvatarHtml } from '../data/characters';
import { PART_MAX_POINTS, formatAccuracyLabel } from '../game/scoring';
import { SCAMMERS_MAX_TITLE_LENGTH, SCAMMERS_POINTS } from '../game/scammersTitles';
import { soundFX } from '../audio/SoundFX';
import { setListingImage } from './listingImage';

const SPY_MINE_COLS = 4;
const SPY_MINE_ROWS = 4;
const SPY_MINE_TOTAL = SPY_MINE_COLS * SPY_MINE_ROWS;
const EMOJI_SPAM_COOLDOWN_MS = 120;

const PLAYER_PHASE_TITLES = {
    part1: 'Title',
    part2: 'Image',
    part3: 'Description',
    write: 'Write a Title',
    vote: 'Pick the Real Title',
    spy_play: 'Find the Spy'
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

export class PlayerGameView
{
    constructor (mountTarget, roomManager, options = {})
    {
        this.mountTarget = typeof mountTarget === 'string'
            ? document.getElementById(mountTarget)
            : mountTarget;
        this.roomManager = roomManager;
        this.onLeaveRoom = options.onLeaveRoom || (() => {});

        this._lastPhaseKey = null;
        this._lastSoundPhaseKey = null;
        this._lastAnimatedPhaseKey = null;
        this._lastSavedStampKey = null;
        this._lastResultsAnimKey = null;
        this._lastVoteRenderKey = null;
        this._selectedVoteChoiceId = null;
        this._lastSpyVoteRenderKey = null;
        this._selectedSpyTargetId = null;
        this._spySecretHidden = false;
        this._lastSpyListingsKey = null;
        this._lastSpyAutoElimKey = null;
        this._spyCandidates = [];
        this._spyEliminatedIds = new Set();
        this._spyAutoEliminatedIds = new Set();
        this._spySearchQuery = '';
        this._spyInspectingId = null;
        this._spyGuessArmed = false;
        this._spyViewMode = 'grid';
        this._spyShowCrossedOnly = false;
        this._spySwipeIndex = 0;
        this._spySwipeDrag = null;
        this._spySwipeAnimating = false;
        this._spyMineRoundKey = null;
        this._spyMinedBlocks = new Set();
        this._isMiningPointerDown = false;
        this._lastEmojiBarKey = null;
        this._lastEmojiSentAt = 0;
        this._lastPlayerSpyOutcomeKey = null;
        this._rankedVoteOrder = [];
        this._rankedChoicesSignature = null;
        this._isFunniestVote = false;
        this._isVoteLocked = false;
        this._isVotePaused = false;
        this._dragState = null;
        this._vipTab = 'game'; // 'game' | 'settings' | 'give_host'
        this._lastState = null;
        this._lastVipTargetsKey = null;
        this._noticeTimer = null;
        this._rafId = null;
        this._timerSync = null;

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
        this.els.guessingBody.classList.remove('is-vote-phase');
        this.els.guessingBody.classList.remove('is-spy-phase');
        this.els.safetyQuipModal.classList.add('is-hidden');
        this.els.spyGuessModal.classList.add('is-hidden');
        this._lastPhaseKey = null;
        this._lastSoundPhaseKey = null;
        this._lastAnimatedPhaseKey = null;
        this._lastSavedStampKey = null;
        this._lastResultsAnimKey = null;
        this._lastVoteRenderKey = null;
        this._selectedVoteChoiceId = null;
        this._lastSpyVoteRenderKey = null;
        this._selectedSpyTargetId = null;
        this._spySecretHidden = false;
        this._lastSpyListingsKey = null;
        this._lastSpyAutoElimKey = null;
        this._spyCandidates = [];
        this._spyEliminatedIds.clear();
        this._spyAutoEliminatedIds.clear();
        this._spySearchQuery = '';
        this._spyInspectingId = null;
        this._spyGuessArmed = false;
        this._spyViewMode = 'grid';
        this._spyShowCrossedOnly = false;
        this._spySwipeIndex = 0;
        this._spySwipeDrag = null;
        this._spySwipeAnimating = false;
        this._spyMineRoundKey = null;
        this._spyMinedBlocks.clear();
        this._isMiningPointerDown = false;
        this._lastEmojiBarKey = null;
        this._lastPlayerSpyOutcomeKey = null;
        this._rankedVoteOrder = [];
        this._rankedChoicesSignature = null;
        this._vipTab = 'game';
        this._lastState = null;
        this._lastVipTargetsKey = null;
        this._cancelDragState();
        this._stopSmoothTimer();
    }

    showNotice (message)
    {
        if (!message)
        {
            return;
        }
        this.els.noticeBanner.textContent = message;
        this.els.noticeBanner.classList.remove('is-hidden');
        clearTimeout(this._noticeTimer);
        this._noticeTimer = setTimeout(() =>
        {
            this.els.noticeBanner.classList.add('is-hidden');
        }, 5000);
    }

    render (state)
    {
        if (!state || state.role !== 'player' || !state.me)
        {
            return;
        }

        this.show();
        soundFX.stopAllMusic();
        this._lastState = state;

        const me = state.me;
        const isPlayerHost = Boolean(me.isHostPlayer);
        if (!isPlayerHost)
        {
            this._vipTab = 'game';
        }

        this.els.playerName.textContent = isPlayerHost ? `👑 ${me.name}` : me.name;
        this.els.playerPoints.textContent = state.gameMode === 'spy_tori'
            ? 'spyTori'
            : `${me.totalPoints} pts`;
        this.els.muteBtn.textContent = soundFX.isMuted() ? '🔇' : '🔊';

        const soundPhaseKey = `${state.currentRound}-${state.phase}-${state.nextPhase || ''}`;
        if (this._lastSoundPhaseKey !== soundPhaseKey)
        {
            this._lastSoundPhaseKey = soundPhaseKey;
            if (state.phase !== 'write')
            {
                this.els.safetyQuipModal.classList.add('is-hidden');
            }
            if (state.phase !== 'spy_play')
            {
                this._closeSpyGuessModal();
            }
            if (state.phase === 'countdown')
            {
                soundFX.playTransition();
            }
            else if (state.phase === 'round_results')
            {
                soundFX.playRoundResults();
            }
        }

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
        const isTimedPhase = isGuessing || isCountdown || isResults;

        // Player-Host quick pause button right in the header (pause at any point!)
        this.els.playerPauseBtn.classList.toggle('is-hidden', !(isPlayerHost && isTimedPhase));
        this.els.playerPauseBtn.textContent = state.paused ? '▶ Resume' : '⏸ Pause';
        this.els.playerPauseBtn.classList.toggle('is-paused', Boolean(state.paused));

        // Player-Host 3-tab mobile bar: Game | Settings | Give Host
        this.els.vipTabsBar.classList.toggle('is-hidden', !isPlayerHost);
        if (isPlayerHost)
        {
            for (const btn of this.els.vipTabButtons)
            {
                const active = btn.getAttribute('data-vip-tab') === this._vipTab;
                btn.classList.toggle('is-active', active);
                btn.setAttribute('aria-selected', String(active));
            }
            this._renderVipPanels(state, { isGuessing, isCountdown, isResults, isGameOver, isTimedPhase });
        }
        else
        {
            this.els.vipSettingsView.classList.add('is-hidden');
            this.els.vipGiveHostView.classList.add('is-hidden');
            this._lastVipTargetsKey = null;
        }

        const showGameTab = !isPlayerHost || this._vipTab === 'game';

        // Update player's live animated Quiplash mascot & mood without restarting animations
        let myMood = 'idle';
        if (isGuessing && (me.hasGuessed || (state.phase === 'vote' && me.isExactPart1)))
        {
            myMood = 'happy';
        }
        else if (isResults && me.lastRoundResult)
        {
            myMood = me.lastRoundResult.pointsEarned > 0 ? 'happy' : 'sad';
        }
        else if (isGameOver)
        {
            if (state.gameMode === 'spy_tori' && me.lastRoundResult)
            {
                myMood = me.lastRoundResult.won ? 'happy' : 'sad';
            }
            else
            {
                myMood = me.totalPoints > 0 ? 'happy' : 'idle';
            }
        }
        this._syncPlayerCharacter(me.characterId, myMood);

        this.els.activeView.classList.toggle('is-hidden', !showGameTab || !(isGuessing || isCountdown));
        this.els.resultsView.classList.toggle('is-hidden', !showGameTab || !isResults);
        this.els.gameOverView.classList.toggle('is-hidden', !showGameTab || !isGameOver);

        // Emoji Spam Bar (shown across ALL gamemodes & in-game phases when enabled by host)
        const myEmojis = Array.isArray(me.emojis) ? me.emojis : [];
        const showEmojiBar = showGameTab && Boolean(state.emojiSpamEnabled) && myEmojis.length > 0;
        this.els.emojiSpamBar.classList.toggle('is-hidden', !showEmojiBar);
        if (showEmojiBar)
        {
            const emojiKey = myEmojis.join('|');
            if (this._lastEmojiBarKey !== emojiKey)
            {
                this._lastEmojiBarKey = emojiKey;
                this.els.emojiSpamButtons.innerHTML = myEmojis.map((em) => `
                    <button type="button" class="tori-emoji-btn" data-emoji-val="${escapeHtml(em)}" aria-label="Drop ${escapeHtml(em)} on TV">
                        ${escapeHtml(em)}
                    </button>
                `).join('');
            }
        }

        if (isGuessing || isCountdown)
        {
            this._renderTimedPhase(state, me);
        }
        else if (isResults)
        {
            this._stopSmoothTimer();
            this._lastPhaseKey = null;
            this._renderRoundResults(state, me);
        }
        else if (isGameOver)
        {
            this._stopSmoothTimer();
            this._lastPhaseKey = null;
            this._renderGameOver(state, me);
        }
    }

    _renderShell ()
    {
        const root = document.createElement('div');
        root.className = 'tori-game-shell tori-player-shell is-hidden';
        root.innerHTML = `
            <header class="tori-header">
                <div class="tori-header-inner">
                    <button type="button" class="tori-brand" data-el="brandLogo" aria-label="toriPeli Beta - Back to front page">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                        <span class="tori-brand-beta">Beta</span>
                    </button>
                    <div class="tori-header-nav">
                        <span class="tori-nav-pill tori-nav-pill--char">
                            <span class="qp-char qp-char--xs qp-mood-idle" data-el="headerChar" style="--qp-row: 0;" aria-hidden="true">
                                <span class="qp-sprite" style="background-image: url('${QUIPLASH_SPRITESHEET}');"></span>
                            </span>
                            <span data-el="playerName">Player</span>
                            <strong>•</strong>
                            <strong data-el="playerPoints">0 pts</strong>
                        </span>
                        <button type="button" class="tori-header-btn is-hidden" data-el="playerPauseBtn">⏸ Pause</button>
                        <button type="button" class="tori-header-btn" data-el="muteBtn" aria-label="Toggle sound">🔊</button>
                        <button type="button" class="tori-header-btn" data-el="leaveBtn">Leave</button>
                    </div>
                </div>
            </header>

            <main class="tori-player-main">
                <div class="tori-player-card">
                    <div class="tori-notice-toast is-hidden" data-el="noticeBanner"></div>

                    <!-- Player-Host (VIP) Mobile Tabs: Game | Settings | Give Host -->
                    <div class="tori-vip-tabs is-hidden" role="tablist" aria-label="Host Controls" style="margin-bottom: 14px;" data-el="vipTabsBar">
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

                    <!-- Player-Host Settings / Live Controls Tab -->
                    <div class="tori-player-section is-hidden" data-el="vipSettingsView">
                        <div class="tori-vip-panel-head">
                            <h3>👑 Host Controls</h3>
                            <span class="tori-vip-status-pill" data-el="vipPhasePill">In Game</span>
                        </div>
                        <div class="tori-vip-controls-stack">
                            <button type="button" class="tori-btn tori-btn--secondary" data-el="vipPauseBtn">
                                ⏸ Pause Game
                            </button>
                            <button type="button" class="tori-btn tori-btn--secondary" data-el="vipSkipBtn">
                                Skip Phase →
                            </button>
                            <button type="button" class="tori-btn tori-btn--secondary tori-spy-guessed-btn is-hidden" data-el="vipSpyGuessedBtn">
                                🕵️ Spy Guessed the Item
                            </button>
                            <button type="button" class="tori-btn tori-btn--primary is-hidden" data-el="vipNextRoundBtn">
                                Next Round →
                            </button>
                            <button type="button" class="tori-btn tori-btn--primary is-hidden" data-el="vipPlayAgainBtn">
                                ▶ Play Again
                            </button>
                            <button type="button" class="tori-btn tori-btn--secondary is-hidden" data-el="vipQrToggleBtn">
                                🔍 Enlarge QR on Screen
                            </button>
                            <button type="button" class="tori-btn tori-btn--ghost" data-el="vipReturnLobbyBtn">
                                ← Return to Lobby & Settings
                            </button>
                        </div>
                    </div>

                    <!-- Player-Host Give Host Tab -->
                    <div class="tori-player-section is-hidden" data-el="vipGiveHostView">
                        <div class="tori-vip-panel-head">
                            <h3>👑 Give Host Title</h3>
                        </div>
                        <p class="tori-helper" style="margin-bottom: 12px;">Pick another player to hand over all host controls.</p>
                        <div class="tori-vip-targets-list" data-el="vipTargetsList"></div>
                        <p class="tori-empty-players is-hidden" data-el="vipNoTargetsMsg">
                            No other connected players right now.
                        </p>
                    </div>

                    <!-- TIMED GUESSING VIEW & 3-2-1 COUNTDOWN -->
                    <div class="tori-player-section is-hidden" data-el="activeView">
                        <div class="tori-paused-banner is-hidden" data-el="pausedBanner">
                            ⏸ Paused
                        </div>

                        <!-- Countdown / Next Hint Banner -->
                        <div class="tori-countdown-overlay tori-countdown-overlay--sm is-hidden" data-el="countdownBox">
                            <span class="tori-countdown-kicker is-hidden" data-el="countdownRound">Round 1/5</span>
                            <span class="tori-countdown-label" data-el="countdownLabel">Title</span>
                            <span class="tori-countdown-num" data-el="countdownNum">2</span>
                        </div>

                        <div data-el="guessingBody">
                            <div class="tori-player-round-bar">
                                <div>
                                    <div class="tori-player-phase-title">
                                        <span data-el="roundText">1/5</span> • <span data-el="phaseTitle">Text</span>
                                    </div>
                                    <div class="tori-player-max-pts" data-el="maxPointsText">Max ${PART_MAX_POINTS.part1} pts</div>
                                </div>
                                <div class="tori-timer-value tori-timer-value--sm" data-el="timerValue">20s</div>
                            </div>

                            <div class="tori-timer-track">
                                <div class="tori-timer-fill" data-el="timerFill"></div>
                            </div>

                            <!-- spyTori First Guesser Banner -->
                            <div class="tori-spy-first-banner is-hidden" data-el="spyFirstBanner"></div>

                            <!-- spyTori Privacy Toggle & Role Banner -->
                            <div class="tori-spy-secret-bar is-hidden" data-el="spySecretBar">
                                <span class="tori-spy-role-pill" data-el="spyRolePill">🔍 Secret Item</span>
                                <button type="button" class="tori-spy-hide-btn" data-el="spyToggleHideBtn">
                                    🙈 Hide
                                </button>
                            </div>

                            <div class="tori-spy-hidden-shield is-hidden" data-el="spyHiddenShield">
                                <span>🔒 Screen hidden from peeks</span>
                                <button type="button" class="tori-btn tori-btn--secondary tori-spy-unhide-btn" data-el="spyUnhideBtn">
                                    👁 Show Secret
                                </button>
                            </div>

                            <div class="tori-spy-card is-hidden" data-el="spyRoleCard">
                                <div class="tori-spy-card-badge">🕵️ YOU ARE THE SPY</div>
                                <div class="tori-spy-card-cat-wrap">
                                    <span class="tori-spy-card-cat-label">Category:</span>
                                    <span class="tori-cat-tag" data-el="spyCardCategory">Category</span>
                                </div>
                                <p class="tori-spy-card-tip" data-el="spyCardTip">
                                    Tap any picture below to view its title &amp; bio, cross off decoys, or guess it — a wrong guess loses!
                                </p>
                            </div>

                            <!-- spyTori Listing Reference & Guess Browser (Spy only: Grid or Tinder Swipe) -->
                            <div class="tori-spy-listings-stage is-hidden" data-el="spyListingsStage">
                                <div class="tori-spy-listings-head">
                                    <span class="tori-spy-vote-title" data-el="spyListingsHeading">Possible Listings</span>
                                    <div class="tori-spy-head-right">
                                        <button type="button" class="tori-spy-filter-btn" data-el="spyCrossedFilterBtn">
                                            ✕ Crossed (0)
                                        </button>
                                        <span class="tori-player-count" data-el="spyListingsCount">30 left</span>
                                    </div>
                                </div>
                                <div class="tori-spy-listings-grid" data-el="spyListingsGrid"></div>
                                <div class="tori-spy-swipe-stage is-hidden" data-el="spySwipeStage">
                                    <div class="tori-spy-swipe-deck" data-el="spySwipeDeck"></div>
                                    <div class="tori-spy-swipe-controls" data-el="spySwipeControls">
                                        <button type="button" class="tori-btn tori-spy-swipe-btn tori-spy-swipe-btn--left" data-el="spySwipeLeftBtn">
                                            ✕ Cross Out
                                        </button>
                                        <button type="button" class="tori-btn tori-spy-swipe-btn tori-spy-swipe-btn--info" data-el="spySwipeInfoBtn">
                                            ℹ Info / Guess
                                        </button>
                                        <button type="button" class="tori-btn tori-spy-swipe-btn tori-spy-swipe-btn--right" data-el="spySwipeRightBtn">
                                            Keep →
                                        </button>
                                    </div>
                                </div>
                            </div>

                            <!-- Compact Listing Clue -->
                            <div class="tori-player-clue" data-el="playerClueBox">
                                <div class="tori-player-clue-meta is-hidden" data-el="clueCategoryWrap">
                                    <span class="tori-cat-tag" data-el="clueCategory">Category</span>
                                </div>
                                <div class="tori-mine-prompt is-hidden" data-el="minePrompt">
                                    ⛏ Tap the white blocks to mine out the photo!
                                </div>
                                <div class="tori-player-clue-headline" data-el="clueHeadline">Headline</div>
                                <div class="tori-mine-img-wrap" data-el="clueImageWrap">
                                    <img class="tori-player-clue-img is-hidden" alt="Listing photo" data-el="clueImage" />
                                    <div class="tori-mine-grid is-hidden" data-el="mineGrid"></div>
                                </div>
                                <p class="tori-player-clue-desc is-hidden" data-el="clueDescription"></p>
                            </div>

                            <!-- spyTori Live Voting Panel -->
                            <div class="tori-spy-vote-stage is-hidden" data-el="spyVoteStage">
                                <div class="tori-spy-vote-head">
                                    <span class="tori-spy-vote-title">Vote Out the Spy</span>
                                    <span class="tori-player-count" data-el="spyVoteProgress">0 / 0</span>
                                </div>
                                <div class="tori-spy-vote-list" data-el="spyVoteList"></div>
                                <button type="button" class="tori-btn tori-btn--primary tori-btn--launch" data-el="spyLockVoteBtn" disabled>
                                    Lock In Vote
                                </button>
                                <div class="tori-spy-locked-wrap is-hidden" data-el="spyLockedWrap">
                                    <div class="tori-saved-box">
                                        <span class="tori-saved-check">✓</span>
                                        <div data-el="spyLockedText">Vote locked in!</div>
                                    </div>
                                    <button type="button" class="tori-btn tori-btn--ghost tori-spy-unlock-btn" data-el="spyUnlockVoteBtn">
                                        Change Vote
                                    </button>
                                </div>
                            </div>

                            <!-- Saved Guess Confirmation -->
                            <div class="tori-saved-box is-hidden" data-el="savedBox">
                                <span class="tori-saved-check">✓</span>
                                <div data-el="savedText">Saved 0 €</div>
                            </div>

                            <!-- Whole-Euro Guess Form (Price Guess mode) -->
                            <form class="tori-guess-form" data-el="guessForm" novalidate>
                                <div class="tori-euro-input-wrap">
                                    <input
                                        id="toripeli-price-input"
                                        class="tori-input tori-input--euro"
                                        type="text"
                                        inputmode="numeric"
                                        pattern="[0-9]*"
                                        autocomplete="off"
                                        placeholder="Price"
                                        data-el="priceInput"
                                    />
                                    <span class="tori-euro-suffix">€</span>
                                </div>
                                <div class="tori-alert tori-alert--error is-hidden" data-el="inputError"></div>
                                <button type="submit" class="tori-btn tori-btn--primary tori-btn--launch" data-el="submitGuessBtn">
                                    <span data-el="submitGuessLabel">Guess</span>
                                </button>
                            </form>

                            <!-- Scammers' Titles Part 1: Title Input Form -->
                            <form class="tori-guess-form is-hidden" data-el="titleForm" novalidate>
                                <div class="tori-title-input-wrap">
                                    <input
                                        id="toripeli-title-input"
                                        class="tori-input tori-input--title"
                                        type="text"
                                        maxlength="${SCAMMERS_MAX_TITLE_LENGTH}"
                                        autocomplete="off"
                                        placeholder="Guess the real title or write a convincing fake..."
                                        data-el="titleInput"
                                    />
                                </div>
                                <div class="tori-alert tori-alert--error is-hidden" data-el="titleInputError"></div>
                                <button type="submit" class="tori-btn tori-btn--primary tori-btn--launch" data-el="submitTitleBtn">
                                    <span data-el="submitTitleLabel">Submit Title</span>
                                </button>
                                <button type="button" class="tori-btn tori-btn--safety is-hidden" data-el="safetyQuipBtn">
                                    ⚡ SafetyQuip
                                </button>
                            </form>

                            <!-- Scammers' Titles Part 2: Pick & Lock In Vote -->
                            <div class="tori-vote-stage is-hidden" data-el="voteStage">
                                <div class="tori-exact-sitout is-hidden" data-el="exactSitOutBox">
                                    <div class="tori-exact-sitout-icon">🎯</div>
                                    <h3>You nailed the title!</h3>
                                    <div class="tori-exact-sitout-pts">+${SCAMMERS_POINTS.exactGuess} pts</div>
                                    <p>Sit back while the other players try to spot the real title.</p>
                                    <div class="tori-waiting-banner" style="margin-top: 12px;">
                                        <span class="tori-pulse-dot" aria-hidden="true"></span>
                                        <span>Waiting for votes</span>
                                    </div>
                                </div>

                                <div class="tori-vote-picker is-hidden" data-el="votePickerBox">
                                    <div class="tori-vote-prompt" data-el="votePrompt">Tap the real Tori listing title, then lock it in:</div>
                                    <div class="tori-vote-list" data-el="voteChoicesList"></div>
                                    <button type="button" class="tori-btn tori-btn--primary tori-btn--launch" data-el="lockVoteBtn" disabled>
                                        Lock In Vote
                                    </button>
                                    <div class="tori-saved-box is-hidden" data-el="voteLockedBanner">
                                        <span class="tori-saved-check">✓</span>
                                        <div data-el="voteLockedText">Vote locked in!</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- PERSONAL ROUND RESULTS (Own points & guesses ONLY) -->
                    <div class="tori-player-section is-hidden" data-el="resultsView">
                        <div class="tori-personal-reveal">
                            <div class="tori-personal-avatar">
                                <span class="qp-char qp-char--lg qp-mood-idle" data-el="resultsChar" style="--qp-row: 0;" aria-hidden="true">
                                    <span class="qp-sprite" style="background-image: url('${QUIPLASH_SPRITESHEET}');"></span>
                                </span>
                            </div>
                            <span class="tori-personal-kicker" data-el="resRoundLabel">1/3</span>
                            <div class="tori-personal-actual" data-el="resActualWrap">
                                <span data-el="resActualPrefix">Price:</span> <strong data-el="resActualPrice">0 €</strong>
                            </div>
                            <div class="tori-personal-accuracy is-hidden" data-el="resAccuracyLabel"></div>
                            <div class="tori-personal-points-earned" data-el="resPointsEarned">+0 pts</div>
                            <div class="tori-personal-bonus-pill is-hidden" data-el="resClosestBonus"></div>
                        </div>

                        <div class="tori-own-guesses-card">
                            <div class="tori-own-guesses-grid" data-el="ownGuessesGrid"></div>
                            <div class="tori-scammers-personal-breakdown is-hidden" data-el="scammersResultBreakdown"></div>
                        </div>

                        <div class="tori-own-total-bar">
                            <span>Total</span>
                            <strong data-el="resTotalPoints">0 pts</strong>
                        </div>

                        <div class="tori-waiting-banner">
                            <span class="tori-pulse-dot" aria-hidden="true"></span>
                            <span data-el="resWaitingText">Waiting for next round</span>
                        </div>
                    </div>

                    <!-- PERSONAL GAME OVER (Own score & guesses ONLY) -->
                    <div class="tori-player-section is-hidden" data-el="gameOverView">
                        <div class="tori-personal-reveal" data-el="standardGameOverHeader">
                            <div class="tori-personal-avatar">
                                <span class="qp-char qp-char--xl qp-mood-happy" data-el="gameOverChar" style="--qp-row: 0;" aria-hidden="true">
                                    <span class="qp-sprite" style="background-image: url('${QUIPLASH_SPRITESHEET}');"></span>
                                </span>
                            </div>
                            <span class="tori-personal-kicker" data-el="finalKicker">Final</span>
                            <div class="tori-personal-points-earned" data-el="finalMyPoints">0 pts</div>
                        </div>

                        <div class="tori-own-guesses-card" data-el="myHistoryCard">
                            <div class="tori-history-list" data-el="myHistoryList"></div>
                        </div>

                        <div class="tori-player-spy-outcome is-hidden" data-el="playerSpyOutcome"></div>

                        <div class="tori-waiting-banner">
                            <span class="tori-pulse-dot" aria-hidden="true"></span>
                            <span>Waiting for host</span>
                        </div>
                    </div>

                    <!-- Emoji Spam Bar (all gamemodes, toggled by host) -->
                    <div class="tori-emoji-bar is-hidden" data-el="emojiSpamBar">
                        <span class="tori-emoji-bar-label">Drop on TV</span>
                        <div class="tori-emoji-bar-btns" data-el="emojiSpamButtons"></div>
                    </div>
                </div>
            </main>

            <!-- SafetyQuip Confirmation Modal -->
            <div class="tori-confirm-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="toripeli-safetyquip-title" data-el="safetyQuipModal">
                <div class="tori-confirm-dialog">
                    <h2 id="toripeli-safetyquip-title">⚡ Use SafetyQuip?</h2>
                    <p>This will submit an automatic title from the listing, <strong>lock in your answer</strong>, and award <strong>half points</strong>.</p>
                    <div class="tori-confirm-actions">
                        <button type="button" class="tori-btn tori-btn--ghost" data-el="cancelSafetyQuipBtn">
                            Cancel
                        </button>
                        <button type="button" class="tori-btn tori-btn--safety" data-el="confirmSafetyQuipBtn">
                            ⚡ Lock In
                        </button>
                    </div>
                </div>
            </div>

            <!-- spyTori Listing Inspect & Guess Modal (Spy only) -->
            <div class="tori-confirm-backdrop is-hidden" role="dialog" aria-modal="true" aria-labelledby="toripeli-spy-guess-title" data-el="spyGuessModal">
                <div class="tori-confirm-dialog tori-spy-guess-dialog">
                    <div class="tori-spy-guess-modal-top">
                        <span class="tori-cat-tag" data-el="spyGuessModalCat">Category</span>
                        <button type="button" class="tori-spy-modal-close" data-el="spyGuessModalCloseBtn" aria-label="Close">✕</button>
                    </div>
                    <h2 id="toripeli-spy-guess-title" class="tori-spy-guess-modal-title" data-el="spyGuessModalTitle">Listing</h2>
                    <img class="tori-spy-guess-modal-img is-hidden" alt="Listing photo" data-el="spyGuessModalImg" />
                    <p class="tori-spy-guess-modal-desc" data-el="spyGuessModalDesc"></p>
                    <div class="tori-spy-guess-modal-actions">
                        <button type="button" class="tori-btn tori-btn--ghost" data-el="spyGuessElimBtn">
                            ✕ Cross Out
                        </button>
                        <button type="button" class="tori-btn tori-btn--primary" data-el="spyGuessSubmitBtn">
                            🎯 Guess This Item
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
        const q = (s) => this.root.querySelector(s);
        this.els = {
            brandLogo: q('[data-el="brandLogo"]'),
            headerChar: q('[data-el="headerChar"]'),
            resultsChar: q('[data-el="resultsChar"]'),
            gameOverChar: q('[data-el="gameOverChar"]'),
            playerName: q('[data-el="playerName"]'),
            playerPoints: q('[data-el="playerPoints"]'),
            playerPauseBtn: q('[data-el="playerPauseBtn"]'),
            muteBtn: q('[data-el="muteBtn"]'),
            leaveBtn: q('[data-el="leaveBtn"]'),
            noticeBanner: q('[data-el="noticeBanner"]'),

            vipTabsBar: q('[data-el="vipTabsBar"]'),
            vipTabButtons: Array.from(this.root.querySelectorAll('[data-vip-tab]')),
            vipSettingsView: q('[data-el="vipSettingsView"]'),
            vipPhasePill: q('[data-el="vipPhasePill"]'),
            vipPauseBtn: q('[data-el="vipPauseBtn"]'),
            vipSkipBtn: q('[data-el="vipSkipBtn"]'),
            vipSpyGuessedBtn: q('[data-el="vipSpyGuessedBtn"]'),
            vipNextRoundBtn: q('[data-el="vipNextRoundBtn"]'),
            vipPlayAgainBtn: q('[data-el="vipPlayAgainBtn"]'),
            vipQrToggleBtn: q('[data-el="vipQrToggleBtn"]'),
            vipReturnLobbyBtn: q('[data-el="vipReturnLobbyBtn"]'),
            vipGiveHostView: q('[data-el="vipGiveHostView"]'),
            vipTargetsList: q('[data-el="vipTargetsList"]'),
            vipNoTargetsMsg: q('[data-el="vipNoTargetsMsg"]'),

            safetyQuipModal: q('[data-el="safetyQuipModal"]'),
            cancelSafetyQuipBtn: q('[data-el="cancelSafetyQuipBtn"]'),
            confirmSafetyQuipBtn: q('[data-el="confirmSafetyQuipBtn"]'),

            activeView: q('[data-el="activeView"]'),
            pausedBanner: q('[data-el="pausedBanner"]'),
            countdownBox: q('[data-el="countdownBox"]'),
            countdownRound: q('[data-el="countdownRound"]'),
            countdownLabel: q('[data-el="countdownLabel"]'),
            countdownNum: q('[data-el="countdownNum"]'),
            guessingBody: q('[data-el="guessingBody"]'),

            roundText: q('[data-el="roundText"]'),
            phaseTitle: q('[data-el="phaseTitle"]'),
            maxPointsText: q('[data-el="maxPointsText"]'),
            timerValue: q('[data-el="timerValue"]'),
            timerFill: q('[data-el="timerFill"]'),

            spyFirstBanner: q('[data-el="spyFirstBanner"]'),
            spySecretBar: q('[data-el="spySecretBar"]'),
            spyRolePill: q('[data-el="spyRolePill"]'),
            spyToggleHideBtn: q('[data-el="spyToggleHideBtn"]'),
            spyHiddenShield: q('[data-el="spyHiddenShield"]'),
            spyUnhideBtn: q('[data-el="spyUnhideBtn"]'),
            spyRoleCard: q('[data-el="spyRoleCard"]'),
            spyCardCategory: q('[data-el="spyCardCategory"]'),
            spyCardTip: q('[data-el="spyCardTip"]'),
            spyListingsStage: q('[data-el="spyListingsStage"]'),
            spyListingsHeading: q('[data-el="spyListingsHeading"]'),
            spyCrossedFilterBtn: q('[data-el="spyCrossedFilterBtn"]'),
            spyListingsCount: q('[data-el="spyListingsCount"]'),
            spyListingsGrid: q('[data-el="spyListingsGrid"]'),
            spySwipeStage: q('[data-el="spySwipeStage"]'),
            spySwipeDeck: q('[data-el="spySwipeDeck"]'),
            spySwipeControls: q('[data-el="spySwipeControls"]'),
            spySwipeLeftBtn: q('[data-el="spySwipeLeftBtn"]'),
            spySwipeInfoBtn: q('[data-el="spySwipeInfoBtn"]'),
            spySwipeRightBtn: q('[data-el="spySwipeRightBtn"]'),
            spyGuessModal: q('[data-el="spyGuessModal"]'),
            spyGuessModalCat: q('[data-el="spyGuessModalCat"]'),
            spyGuessModalCloseBtn: q('[data-el="spyGuessModalCloseBtn"]'),
            spyGuessModalTitle: q('[data-el="spyGuessModalTitle"]'),
            spyGuessModalImg: q('[data-el="spyGuessModalImg"]'),
            spyGuessModalDesc: q('[data-el="spyGuessModalDesc"]'),
            spyGuessElimBtn: q('[data-el="spyGuessElimBtn"]'),
            spyGuessSubmitBtn: q('[data-el="spyGuessSubmitBtn"]'),
            playerClueBox: q('[data-el="playerClueBox"]'),
            minePrompt: q('[data-el="minePrompt"]'),
            clueImageWrap: q('[data-el="clueImageWrap"]'),
            mineGrid: q('[data-el="mineGrid"]'),
            emojiSpamBar: q('[data-el="emojiSpamBar"]'),
            emojiSpamButtons: q('[data-el="emojiSpamButtons"]'),
            spyVoteStage: q('[data-el="spyVoteStage"]'),
            spyVoteProgress: q('[data-el="spyVoteProgress"]'),
            spyVoteList: q('[data-el="spyVoteList"]'),
            spyLockVoteBtn: q('[data-el="spyLockVoteBtn"]'),
            spyLockedWrap: q('[data-el="spyLockedWrap"]'),
            spyLockedText: q('[data-el="spyLockedText"]'),
            spyUnlockVoteBtn: q('[data-el="spyUnlockVoteBtn"]'),

            clueCategoryWrap: q('[data-el="clueCategoryWrap"]'),
            clueCategory: q('[data-el="clueCategory"]'),
            clueHeadline: q('[data-el="clueHeadline"]'),
            clueImage: q('[data-el="clueImage"]'),
            clueDescription: q('[data-el="clueDescription"]'),

            savedBox: q('[data-el="savedBox"]'),
            savedText: q('[data-el="savedText"]'),

            guessForm: q('[data-el="guessForm"]'),
            priceInput: q('[data-el="priceInput"]'),
            inputError: q('[data-el="inputError"]'),
            submitGuessBtn: q('[data-el="submitGuessBtn"]'),
            submitGuessLabel: q('[data-el="submitGuessLabel"]'),

            titleForm: q('[data-el="titleForm"]'),
            titleInput: q('[data-el="titleInput"]'),
            titleInputError: q('[data-el="titleInputError"]'),
            submitTitleBtn: q('[data-el="submitTitleBtn"]'),
            submitTitleLabel: q('[data-el="submitTitleLabel"]'),
            safetyQuipBtn: q('[data-el="safetyQuipBtn"]'),

            voteStage: q('[data-el="voteStage"]'),
            exactSitOutBox: q('[data-el="exactSitOutBox"]'),
            votePickerBox: q('[data-el="votePickerBox"]'),
            votePrompt: q('[data-el="votePrompt"]'),
            voteChoicesList: q('[data-el="voteChoicesList"]'),
            lockVoteBtn: q('[data-el="lockVoteBtn"]'),
            voteLockedBanner: q('[data-el="voteLockedBanner"]'),
            voteLockedText: q('[data-el="voteLockedText"]'),

            resultsView: q('[data-el="resultsView"]'),
            resRoundLabel: q('[data-el="resRoundLabel"]'),
            resActualPrefix: q('[data-el="resActualPrefix"]'),
            resActualPrice: q('[data-el="resActualPrice"]'),
            resAccuracyLabel: q('[data-el="resAccuracyLabel"]'),
            resPointsEarned: q('[data-el="resPointsEarned"]'),
            resClosestBonus: q('[data-el="resClosestBonus"]'),
            ownGuessesGrid: q('[data-el="ownGuessesGrid"]'),
            scammersResultBreakdown: q('[data-el="scammersResultBreakdown"]'),
            resTotalPoints: q('[data-el="resTotalPoints"]'),
            resWaitingText: q('[data-el="resWaitingText"]'),

            gameOverView: q('[data-el="gameOverView"]'),
            standardGameOverHeader: q('[data-el="standardGameOverHeader"]'),
            finalKicker: q('[data-el="finalKicker"]'),
            finalMyPoints: q('[data-el="finalMyPoints"]'),
            myHistoryCard: q('[data-el="myHistoryCard"]'),
            myHistoryList: q('[data-el="myHistoryList"]'),
            playerSpyOutcome: q('[data-el="playerSpyOutcome"]')
        };
    }

    _bindEvents ()
    {
        this.els.brandLogo.addEventListener('click', () =>
        {
            this.roomManager.leaveRoom(true);
            this.onLeaveRoom();
        });

        this.els.muteBtn.addEventListener('click', () =>
        {
            const muted = soundFX.toggleMute();
            this.els.muteBtn.textContent = muted ? '🔇' : '🔊';
        });

        this.els.leaveBtn.addEventListener('click', () =>
        {
            this.roomManager.leaveRoom(true);
            this.onLeaveRoom();
        });

        this.els.priceInput.addEventListener('input', () =>
        {
            const digitsOnly = this.els.priceInput.value.replace(/\D/g, '').slice(0, 7);
            if (this.els.priceInput.value !== digitsOnly)
            {
                this.els.priceInput.value = digitsOnly;
            }
            this.els.inputError.classList.add('is-hidden');
            // Sync draft to host so unsubmitted text saves on timeout ONLY if no guess was submitted yet
            this.roomManager.setDraftGuess(digitsOnly);
        });

        this.els.guessForm.addEventListener('submit', (event) =>
        {
            event.preventDefault();
            const raw = this.els.priceInput.value.trim();
            if (!/^\d+$/.test(raw))
            {
                this.els.inputError.textContent = 'Whole euros only (no cents).';
                this.els.inputError.classList.remove('is-hidden');
                this.els.priceInput.focus();
                return;
            }
            this.els.inputError.classList.add('is-hidden');
            this.els.priceInput.value = '';
            soundFX.playGuess();
            this.roomManager.submitGuess(Number.parseInt(raw, 10));
        });

        this.els.titleInput.addEventListener('input', () =>
        {
            this.els.titleInputError.classList.add('is-hidden');
            // Sync draft title to host so unsubmitted text auto-saves on timeout
            this.roomManager.setDraftTitle(this.els.titleInput.value);
        });

        this.els.titleForm.addEventListener('submit', (event) =>
        {
            event.preventDefault();
            const raw = this.els.titleInput.value.replace(/\s+/g, ' ').trim();
            if (!raw)
            {
                this.els.titleInputError.textContent = 'Please enter a title first.';
                this.els.titleInputError.classList.remove('is-hidden');
                this.els.titleInput.focus();
                return;
            }
            this.els.titleInputError.classList.add('is-hidden');
            this.els.titleInput.value = '';
            soundFX.playGuess();
            this.roomManager.submitTitle(raw);
        });

        this.els.playerPauseBtn.addEventListener('click', () =>
        {
            this.roomManager.togglePause();
        });

        for (const btn of this.els.vipTabButtons)
        {
            btn.addEventListener('click', () =>
            {
                const tab = btn.getAttribute('data-vip-tab');
                if (tab)
                {
                    this._vipTab = tab;
                    if (this._lastState)
                    {
                        this.render(this._lastState);
                    }
                }
            });
        }

        this.els.vipPauseBtn.addEventListener('click', () =>
        {
            this.roomManager.togglePause();
        });

        this.els.vipSkipBtn.addEventListener('click', () =>
        {
            this._vipTab = 'game';
            this.roomManager.skipCurrentPhase();
        });

        this.els.vipSpyGuessedBtn.addEventListener('click', () =>
        {
            this._vipTab = 'game';
            this.roomManager.declareSpyGuessed();
        });

        this.els.spyToggleHideBtn.addEventListener('click', () =>
        {
            this._spySecretHidden = !this._spySecretHidden;
            if (this._lastState)
            {
                this.render(this._lastState);
            }
        });

        this.els.spyUnhideBtn.addEventListener('click', () =>
        {
            this._spySecretHidden = false;
            if (this._lastState)
            {
                this.render(this._lastState);
            }
        });

        this.els.spyVoteList.addEventListener('click', (event) =>
        {
            const btn = event.target.closest('[data-spy-target-id]');
            if (!btn || btn.disabled)
            {
                return;
            }
            const targetId = btn.getAttribute('data-spy-target-id');
            if (!targetId)
            {
                return;
            }
            this._selectedSpyTargetId = targetId;
            for (const item of this.els.spyVoteList.querySelectorAll('[data-spy-target-id]'))
            {
                const sel = item.getAttribute('data-spy-target-id') === targetId;
                item.classList.toggle('is-selected', sel);
                const mark = item.querySelector('.tori-vote-option-mark');
                if (mark) mark.textContent = sel ? '✓' : '';
            }
            this.els.spyLockVoteBtn.disabled = false;
            this.roomManager.setSpySuspect(targetId);
        });

        this.els.spyLockVoteBtn.addEventListener('click', () =>
        {
            if (this.els.spyLockVoteBtn.disabled || !this._selectedSpyTargetId)
            {
                return;
            }
            soundFX.playGuess();
            this.roomManager.lockSpyVote(this._selectedSpyTargetId);
        });

        this.els.spyUnlockVoteBtn.addEventListener('click', () =>
        {
            this.roomManager.unlockSpyVote();
        });

        this.els.mineGrid.addEventListener('pointerdown', (event) =>
        {
            const tile = event.target.closest('[data-mine-idx]');
            if (!tile)
            {
                return;
            }
            event.preventDefault();
            this._isMiningPointerDown = true;
            this._mineBlockAtTile(tile);
        });

        this.els.mineGrid.addEventListener('pointermove', (event) =>
        {
            if (!this._isMiningPointerDown)
            {
                return;
            }
            const el = document.elementFromPoint(event.clientX, event.clientY);
            const tile = el?.closest ? el.closest('[data-mine-idx]') : null;
            if (tile)
            {
                this._mineBlockAtTile(tile);
            }
        });

        const endMiningDrag = () =>
        {
            this._isMiningPointerDown = false;
        };
        window.addEventListener('pointerup', endMiningDrag);
        window.addEventListener('pointercancel', endMiningDrag);

        this.els.emojiSpamButtons.addEventListener('pointerdown', (event) =>
        {
            const btn = event.target.closest('[data-emoji-val]');
            if (!btn)
            {
                return;
            }
            event.preventDefault();
            const now = performance.now();
            if (now - this._lastEmojiSentAt < EMOJI_SPAM_COOLDOWN_MS)
            {
                return;
            }
            this._lastEmojiSentAt = now;
            const emoji = btn.getAttribute('data-emoji-val');
            if (!emoji)
            {
                return;
            }
            replayImpactAnimation(btn, 'tori-anim-emoji-tap');
            this.roomManager.sendEmojiSpam(emoji);
        });

        this.els.spyCrossedFilterBtn.addEventListener('click', () =>
        {
            this._spyShowCrossedOnly = !this._spyShowCrossedOnly;
            this._spySwipeIndex = 0;
            this._renderSpyBrowser();
        });

        this.els.spySwipeDeck.addEventListener('pointerdown', (event) => this._handleSwipePointerDown(event));
        this.els.spySwipeDeck.addEventListener('pointermove', (event) => this._handleSwipePointerMove(event));
        this.els.spySwipeDeck.addEventListener('pointerup', (event) => this._handleSwipePointerEnd(event));
        this.els.spySwipeDeck.addEventListener('pointercancel', (event) => this._handleSwipePointerEnd(event));

        this.els.spySwipeDeck.addEventListener('click', (event) =>
        {
            const switchBtn = event.target.closest('[data-spy-switch-filter]');
            if (switchBtn)
            {
                this._spyShowCrossedOnly = !this._spyShowCrossedOnly;
                this._spySwipeIndex = 0;
                this._renderSpyBrowser();
            }
        });

        this.els.spySwipeLeftBtn.addEventListener('click', () =>
        {
            if (this._spySwipeAnimating) return;
            if (this._spyShowCrossedOnly)
            {
                const deck = this._getSpySwipeDeck();
                if (deck.length > 0)
                {
                    this._spySwipeIndex = (this._spySwipeIndex - 1 + deck.length) % deck.length;
                    this._renderSpySwipeDeck();
                }
                return;
            }
            this._triggerSwipeButtonAction('left');
        });

        this.els.spySwipeInfoBtn.addEventListener('click', () =>
        {
            const deck = this._getSpySwipeDeck();
            if (deck.length === 0) return;
            const current = deck[this._spySwipeIndex % deck.length];
            if (current)
            {
                this._openSpyGuessModal(current.id);
            }
        });

        this.els.spySwipeRightBtn.addEventListener('click', () =>
        {
            if (this._spySwipeAnimating) return;
            this._triggerSwipeButtonAction('right');
        });

        this.els.spyListingsGrid.addEventListener('click', (event) =>
        {
            const elimQuickBtn = event.target.closest('[data-spy-elim-id]');
            if (elimQuickBtn)
            {
                event.stopPropagation();
                const id = elimQuickBtn.getAttribute('data-spy-elim-id');
                if (id)
                {
                    this._toggleSpyEliminated(id);
                }
                return;
            }
            const card = event.target.closest('[data-spy-listing-id]');
            if (!card)
            {
                return;
            }
            const id = card.getAttribute('data-spy-listing-id');
            if (id)
            {
                this._openSpyGuessModal(id);
            }
        });

        this.els.spyGuessModalCloseBtn.addEventListener('click', () =>
        {
            this._closeSpyGuessModal();
        });

        this.els.spyGuessModal.addEventListener('click', (event) =>
        {
            if (event.target === this.els.spyGuessModal)
            {
                this._closeSpyGuessModal();
            }
        });

        this.els.spyGuessElimBtn.addEventListener('click', () =>
        {
            if (!this._spyInspectingId)
            {
                return;
            }
            this._toggleSpyEliminated(this._spyInspectingId);
            this._syncSpyGuessModalButtons();
        });

        this.els.spyGuessSubmitBtn.addEventListener('click', () =>
        {
            if (this.els.spyGuessSubmitBtn.disabled || !this._spyInspectingId)
            {
                return;
            }
            if (!this._spyGuessArmed)
            {
                this._spyGuessArmed = true;
                this._syncSpyGuessModalButtons();
                return;
            }
            const chosenId = this._spyInspectingId;
            this._closeSpyGuessModal();
            soundFX.playGuess();
            this.roomManager.submitSpyGuess(chosenId);
        });

        this.els.vipNextRoundBtn.addEventListener('click', () =>
        {
            this._vipTab = 'game';
            this.roomManager.nextRound();
        });

        this.els.vipPlayAgainBtn.addEventListener('click', () =>
        {
            this._vipTab = 'game';
            this.roomManager.launchGame();
        });

        this.els.vipQrToggleBtn.addEventListener('click', () =>
        {
            this.roomManager.toggleQrModal();
        });

        this.els.vipReturnLobbyBtn.addEventListener('click', () =>
        {
            this._vipTab = 'game';
            this.roomManager.returnToLobby();
        });

        this.els.vipTargetsList.addEventListener('click', (event) =>
        {
            const btn = event.target.closest('[data-give-host-id]');
            if (!btn)
            {
                return;
            }
            const targetId = btn.getAttribute('data-give-host-id');
            if (targetId)
            {
                this._vipTab = 'game';
                this.roomManager.transferHostPlayer(targetId);
            }
        });

        this.els.safetyQuipBtn.addEventListener('click', () =>
        {
            if (this.els.safetyQuipBtn.disabled)
            {
                return;
            }
            this.els.safetyQuipModal.classList.remove('is-hidden');
        });

        this.els.cancelSafetyQuipBtn.addEventListener('click', () =>
        {
            this.els.safetyQuipModal.classList.add('is-hidden');
        });

        this.els.safetyQuipModal.addEventListener('click', (event) =>
        {
            if (event.target === this.els.safetyQuipModal)
            {
                this.els.safetyQuipModal.classList.add('is-hidden');
            }
        });

        this.els.confirmSafetyQuipBtn.addEventListener('click', () =>
        {
            this.els.safetyQuipModal.classList.add('is-hidden');
            this.els.titleInputError.classList.add('is-hidden');
            this.els.titleInput.value = '';
            soundFX.playGuess();
            this.roomManager.submitSafetyQuip();
        });

        this.els.voteChoicesList.addEventListener('click', (event) =>
        {
            // Ranked funniest mode: ▲ / ▼ nudge buttons
            const moveBtn = event.target.closest('[data-rank-move]');
            if (moveBtn && this._isFunniestVote && !this._isVoteLocked && !this._isVotePaused)
            {
                const card = moveBtn.closest('[data-rank-card]');
                const choiceId = card?.getAttribute('data-rank-card');
                const delta = Number(moveBtn.getAttribute('data-rank-move'));
                if (choiceId && (delta === -1 || delta === 1))
                {
                    this._nudgeRankChoice(choiceId, delta);
                }
                return;
            }

            // Single-pick mode ('real_title')
            const btn = event.target.closest('[data-choice-id]');
            if (!btn || btn.disabled)
            {
                return;
            }
            const choiceId = btn.getAttribute('data-choice-id');
            if (!choiceId)
            {
                return;
            }
            this._selectedVoteChoiceId = choiceId;
            for (const item of this.els.voteChoicesList.querySelectorAll('[data-choice-id]'))
            {
                item.classList.toggle('is-selected', item.getAttribute('data-choice-id') === choiceId);
            }
            this.els.lockVoteBtn.disabled = false;
            this.roomManager.setDraftVote(choiceId);
        });

        // Pointer Events drag-to-rank for Funniest Title mode (mobile & desktop)
        this.els.voteChoicesList.addEventListener('pointerdown', (event) => this._handleRankPointerDown(event));
        this.els.voteChoicesList.addEventListener('pointermove', (event) => this._handleRankPointerMove(event));
        this.els.voteChoicesList.addEventListener('pointerup', (event) => this._handleRankPointerEnd(event));
        this.els.voteChoicesList.addEventListener('pointercancel', (event) => this._handleRankPointerEnd(event));

        this.els.lockVoteBtn.addEventListener('click', () =>
        {
            if (this.els.lockVoteBtn.disabled)
            {
                return;
            }
            if (this._isFunniestVote)
            {
                if (this._rankedVoteOrder.length === 0)
                {
                    return;
                }
                this._cancelDragState();
                soundFX.playGuess();
                this.roomManager.lockVoteOrder([...this._rankedVoteOrder]);
                return;
            }
            if (!this._selectedVoteChoiceId)
            {
                return;
            }
            soundFX.playGuess();
            this.roomManager.lockVote(this._selectedVoteChoiceId);
        });
    }

    _nudgeRankChoice (choiceId, delta)
    {
        const idx = this._rankedVoteOrder.indexOf(choiceId);
        const targetIdx = idx + delta;
        if (idx === -1 || targetIdx < 0 || targetIdx >= this._rankedVoteOrder.length)
        {
            return;
        }
        [this._rankedVoteOrder[idx], this._rankedVoteOrder[targetIdx]] = [
            this._rankedVoteOrder[targetIdx],
            this._rankedVoteOrder[idx]
        ];
        const cards = Array.from(this.els.voteChoicesList.querySelectorAll('[data-rank-card]'));
        const cardA = cards[idx];
        const cardB = cards[targetIdx];
        if (cardA && cardB)
        {
            if (delta < 0)
            {
                this.els.voteChoicesList.insertBefore(cardA, cardB);
            }
            else
            {
                this.els.voteChoicesList.insertBefore(cardB, cardA);
            }
        }
        this._refreshRankCardBadges();
        this.roomManager.setDraftVoteOrder([...this._rankedVoteOrder]);
    }

    _handleRankPointerDown (event)
    {
        if (!this._isFunniestVote || this._isVoteLocked || this._isVotePaused)
        {
            return;
        }
        if (event.button !== 0 && event.pointerType === 'mouse')
        {
            return;
        }
        if (event.target.closest('[data-rank-move]'))
        {
            return;
        }
        const card = event.target.closest('[data-rank-card]');
        if (!card)
        {
            return;
        }

        try
        {
            card.setPointerCapture(event.pointerId);
        }
        catch (_)
        {
            // Ignore capture errors
        }

        this._dragState = {
            pointerId: event.pointerId,
            card,
            originY: event.clientY,
            dragging: false,
            changed: false
        };
    }

    _handleRankPointerMove (event)
    {
        const ds = this._dragState;
        if (!ds || event.pointerId !== ds.pointerId)
        {
            return;
        }

        let dy = event.clientY - ds.originY;
        if (!ds.dragging)
        {
            if (Math.abs(dy) < 4)
            {
                return;
            }
            ds.dragging = true;
            ds.card.classList.add('is-dragging');
        }

        event.preventDefault();
        ds.card.style.transform = `translateY(${dy}px)`;

        const draggedRect = ds.card.getBoundingClientRect();
        const draggedMidY = draggedRect.top + (draggedRect.height / 2);

        const prev = ds.card.previousElementSibling;
        if (prev && prev.hasAttribute('data-rank-card'))
        {
            const prevRect = prev.getBoundingClientRect();
            const prevMidY = prevRect.top + (prevRect.height / 2);
            if (draggedMidY < prevMidY)
            {
                const beforeTop = ds.card.offsetTop;
                this.els.voteChoicesList.insertBefore(ds.card, prev);
                const afterTop = ds.card.offsetTop;
                ds.originY += (afterTop - beforeTop);
                dy = event.clientY - ds.originY;
                ds.card.style.transform = `translateY(${dy}px)`;
                this._syncOrderFromDom();
                this._refreshRankCardBadges();
                ds.changed = true;
                return;
            }
        }

        const next = ds.card.nextElementSibling;
        if (next && next.hasAttribute('data-rank-card'))
        {
            const nextRect = next.getBoundingClientRect();
            const nextMidY = nextRect.top + (nextRect.height / 2);
            if (draggedMidY > nextMidY)
            {
                const beforeTop = ds.card.offsetTop;
                this.els.voteChoicesList.insertBefore(next, ds.card);
                const afterTop = ds.card.offsetTop;
                ds.originY += (afterTop - beforeTop);
                dy = event.clientY - ds.originY;
                ds.card.style.transform = `translateY(${dy}px)`;
                this._syncOrderFromDom();
                this._refreshRankCardBadges();
                ds.changed = true;
            }
        }
    }

    _handleRankPointerEnd (event)
    {
        const ds = this._dragState;
        if (!ds || event.pointerId !== ds.pointerId)
        {
            return;
        }

        const didChange = ds.changed;
        try
        {
            if (ds.card.hasPointerCapture && ds.card.hasPointerCapture(ds.pointerId))
            {
                ds.card.releasePointerCapture(ds.pointerId);
            }
        }
        catch (_)
        {
            // Ignore
        }

        ds.card.classList.remove('is-dragging');
        ds.card.style.transform = '';
        this._dragState = null;

        if (didChange)
        {
            this._syncOrderFromDom();
            this.roomManager.setDraftVoteOrder([...this._rankedVoteOrder]);
        }
    }

    _cancelDragState ()
    {
        if (!this._dragState)
        {
            return;
        }
        this._dragState.card.classList.remove('is-dragging');
        this._dragState.card.style.transform = '';
        this._dragState = null;
    }

    _syncOrderFromDom ()
    {
        this._rankedVoteOrder = Array.from(this.els.voteChoicesList.querySelectorAll('[data-rank-card]'))
            .map((el) => el.getAttribute('data-rank-card'))
            .filter(Boolean);
    }

    _refreshRankCardBadges ()
    {
        const cards = Array.from(this.els.voteChoicesList.querySelectorAll('[data-rank-card]'));
        const total = cards.length;
        const lockedOrPaused = this._isVoteLocked || this._isVotePaused;

        cards.forEach((card, idx) =>
        {
            card.classList.toggle('is-locked', this._isVoteLocked);
            const badge = card.querySelector('[data-rank-badge]');
            if (badge)
            {
                badge.textContent = idx === 0
                    ? '#1 Best'
                    : (idx === total - 1 && total > 1 ? `#${idx + 1} Worst` : `#${idx + 1}`);
                badge.classList.toggle('is-best', idx === 0);
                badge.classList.toggle('is-worst', idx === total - 1 && total > 1);
            }
            const upBtn = card.querySelector('[data-rank-move="-1"]');
            const downBtn = card.querySelector('[data-rank-move="1"]');
            if (upBtn) upBtn.disabled = lockedOrPaused || idx === 0;
            if (downBtn) downBtn.disabled = lockedOrPaused || idx === total - 1;
        });
    }

    _syncPlayerCharacter (characterId, mood)
    {
        const char = getCharacter(characterId);
        const delayMs = -(char.row * 270);
        const targets = [
            { el: this.els.headerChar, size: 'xs' },
            { el: this.els.resultsChar, size: 'lg' },
            { el: this.els.gameOverChar, size: 'xl' }
        ];

        for (const { el, size } of targets)
        {
            if (!el) continue;
            const expectedClass = `qp-char qp-char--${size} qp-mood-${mood}`;
            if (el.className !== expectedClass)
            {
                el.className = expectedClass;
            }
            el.style.setProperty('--qp-row', String(char.row));
            el.style.setProperty('--qp-delay', `${delayMs}ms`);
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

    _renderTimedPhase (state, me)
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
            this._lastSavedStampKey = null;
        }

        if (state.phase === 'countdown')
        {
            this._stopSmoothTimer();
            this._lastVoteRenderKey = null;
            this._selectedVoteChoiceId = null;
            this._lastSpyVoteRenderKey = null;
            this._selectedSpyTargetId = null;
            this._spySecretHidden = false;
            this._lastSpyListingsKey = null;
            this._lastSpyAutoElimKey = null;
            this._spyCandidates = [];
            this._spyEliminatedIds.clear();
            this._spyAutoEliminatedIds.clear();
            this._spySearchQuery = '';
            this._spyShowCrossedOnly = false;
            this._spySwipeIndex = 0;
            this._spySwipeDrag = null;
            this._spySwipeAnimating = false;
            this._spyMineRoundKey = null;
            this._spyMinedBlocks.clear();
            this._closeSpyGuessModal();
            this.els.countdownBox.classList.remove('is-hidden');
            this.els.guessingBody.classList.add('is-hidden');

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
                // Between parts of one round: NO timer number, just huge phase name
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
            return;
        }

        this.els.countdownBox.classList.add('is-hidden');
        this.els.guessingBody.classList.remove('is-hidden');
        this.els.guessingBody.classList.toggle('is-vote-phase', state.phase === 'vote');
        this.els.guessingBody.classList.toggle('is-spy-phase', state.phase === 'spy_play');

        if (isNewVisualPhase)
        {
            replayImpactAnimation(this.els.guessingBody.querySelector('.tori-player-clue'), 'tori-anim-pop');
        }

        const phaseKey = `${state.currentRound}-${state.phase}`;
        if (this._lastPhaseKey !== phaseKey)
        {
            this._lastPhaseKey = phaseKey;
            this._lastVoteRenderKey = null;
            this._selectedVoteChoiceId = null;
            this._lastSpyVoteRenderKey = null;
            this._selectedSpyTargetId = null;
            this._spySecretHidden = false;
            this._rankedVoteOrder = [];
            this._rankedChoicesSignature = null;
            this._cancelDragState();
            this.els.priceInput.value = '';
            this.els.inputError.classList.add('is-hidden');
            this.els.titleInput.value = '';
            this.els.titleInputError.classList.add('is-hidden');
        }

        this.els.roundText.textContent = isSpyTori ? 'spyTori' : `${state.currentRound}/${state.totalRounds}`;
        if (isFunniest)
        {
            this.els.phaseTitle.textContent = state.phase === 'write'
                ? 'Write the Funniest Title'
                : 'Rank Best to Worst';
        }
        else
        {
            this.els.phaseTitle.textContent = PLAYER_PHASE_TITLES[state.phase] || '';
        }

        const sec = Math.max(0, state.timeRemainingSec ?? 0);
        this.els.timerValue.textContent = isSpyTori ? formatTimerClock(sec) : `${sec}s`;
        this.els.timerValue.classList.toggle('is-urgent', sec <= (isSpyTori ? 15 : 5) && !state.paused);

        this._startSmoothTimer(state.timeRemainingMs, state.phaseDurationMs, state.paused);

        const listing = state.listing || {};
        const cr = me.currentRound || {};
        const disabled = Boolean(state.paused);

        // Reset spyTori elements when NOT in spy_play
        if (state.phase !== 'spy_play')
        {
            this.els.spyFirstBanner.classList.add('is-hidden');
            this.els.spySecretBar.classList.add('is-hidden');
            this.els.spyHiddenShield.classList.add('is-hidden');
            this.els.spyRoleCard.classList.add('is-hidden');
            this.els.spyListingsStage.classList.add('is-hidden');
            this.els.spyVoteStage.classList.add('is-hidden');
            this.els.minePrompt.classList.add('is-hidden');
            this.els.mineGrid.classList.add('is-hidden');
            this.els.playerClueBox.classList.remove('is-hidden');
            this._closeSpyGuessModal();
        }

        if (state.phase === 'spy_play')
        {
            this.els.guessForm.classList.add('is-hidden');
            this.els.titleForm.classList.add('is-hidden');
            this.els.voteStage.classList.add('is-hidden');
            this.els.savedBox.classList.add('is-hidden');

            const isSpy = Boolean(me.isSpy);
            const lockedCount = state.spyLockedCount ?? 0;
            const eligibleCount = state.spyEligibleCount ?? 0;
            this.els.maxPointsText.textContent = `Votes locked: ${lockedCount}/${eligibleCount}`;

            // Randomized First Guesser Banner
            const firstPlayer = state.spyFirstPlayer;
            if (firstPlayer)
            {
                const isMeFirst = firstPlayer.id === me.id;
                this.els.spyFirstBanner.textContent = isMeFirst
                    ? '🎤 You go first! Ask the first question.'
                    : `🎤 First guesser: ${firstPlayer.name}`;
                this.els.spyFirstBanner.classList.toggle('is-me-first', isMeFirst);
                this.els.spyFirstBanner.classList.remove('is-hidden');
            }
            else
            {
                this.els.spyFirstBanner.classList.add('is-hidden');
            }

            // Privacy bar (identical button for Spy & Non-Spy)
            this.els.spySecretBar.classList.remove('is-hidden');
            this.els.spyRolePill.textContent = this._spySecretHidden
                ? '🔒 Secret Hidden'
                : (isSpy ? '🕵️ You are the Spy' : '🔍 You know the listing');
            this.els.spyRolePill.className = this._spySecretHidden
                ? 'tori-spy-role-pill'
                : (isSpy ? 'tori-spy-role-pill is-spy' : 'tori-spy-role-pill is-innocent');
            this.els.spyToggleHideBtn.textContent = this._spySecretHidden ? '👁 Show' : '🙈 Hide';

            this.els.spyHiddenShield.classList.toggle('is-hidden', !this._spySecretHidden);

            if (this._spySecretHidden)
            {
                this.els.spyRoleCard.classList.add('is-hidden');
                this.els.spyListingsStage.classList.add('is-hidden');
                this.els.playerClueBox.classList.add('is-hidden');
                this._closeSpyGuessModal();
            }
            else if (isSpy)
            {
                this.els.spyRoleCard.classList.remove('is-hidden');
                this.els.spyCardCategory.textContent = listing.category || 'Unknown';
                this.els.playerClueBox.classList.add('is-hidden');
                this.els.minePrompt.classList.add('is-hidden');
                this.els.mineGrid.classList.add('is-hidden');

                const candidates = Array.isArray(state.spyCandidateListings) ? state.spyCandidateListings : [];
                const autoElimList = Array.isArray(state.spyAutoEliminatedIds) ? state.spyAutoEliminatedIds : [];
                const viewMode = state.spyViewMode === 'swipe' ? 'swipe' : 'grid';
                this.els.spyCardTip.textContent = viewMode === 'swipe'
                    ? `Swipe right to keep, swipe left to cross out — loops infinitely. Tap a picture for title, bio & to guess!`
                    : `1 of the ${candidates.length} pictures below is the secret item. Tap a picture for title & bio, or to guess it — wrong guess loses!`;
                this.els.spyListingsStage.classList.toggle('is-hidden', candidates.length === 0);

                if (candidates.length > 0)
                {
                    const listingsKey = candidates.map((c) => c.id).join(',');
                    const autoElimKey = autoElimList.join(',');
                    const viewModeChanged = this._spyViewMode !== viewMode;
                    this._spyViewMode = viewMode;

                    if (this._lastSpyListingsKey !== listingsKey)
                    {
                        this._lastSpyListingsKey = listingsKey;
                        this._lastSpyAutoElimKey = autoElimKey;
                        this._spyCandidates = candidates;
                        this._spyEliminatedIds.clear();
                        this._spyAutoEliminatedIds = new Set(autoElimList);
                        this._spyShowCrossedOnly = false;
                        this._spySwipeIndex = 0;
                        this._spySwipeDrag = null;
                        this._spySwipeAnimating = false;
                        this._renderSpyBrowser();
                    }
                    else if (viewModeChanged)
                    {
                        this._renderSpyBrowser();
                    }
                    else if (this._lastSpyAutoElimKey !== autoElimKey)
                    {
                        this._lastSpyAutoElimKey = autoElimKey;
                        this._spyAutoEliminatedIds = new Set(autoElimList);
                        if (this._spyViewMode === 'swipe')
                        {
                            if (!this._spySwipeDrag && !this._spySwipeAnimating)
                            {
                                this._renderSpyBrowser();
                            }
                        }
                        else if (this._spyShowCrossedOnly)
                        {
                            this._renderSpyBrowser();
                        }
                        else
                        {
                            this._syncSpyListingsElimClasses();
                        }
                    }
                }
                if (this._spyInspectingId)
                {
                    this._syncSpyGuessModalButtons();
                }
            }
            else
            {
                this.els.spyRoleCard.classList.add('is-hidden');
                this.els.spyListingsStage.classList.add('is-hidden');
                this.els.playerClueBox.classList.remove('is-hidden');

                if (listing.category)
                {
                    this.els.clueCategory.textContent = listing.category;
                    this.els.clueCategoryWrap.classList.remove('is-hidden');
                }
                else
                {
                    this.els.clueCategoryWrap.classList.add('is-hidden');
                }

                setListingImage(this.els.clueImage, null, listing.image);

                const mineActive = Boolean(state.spyMineReveal) && Boolean(listing.image);
                if (mineActive)
                {
                    const mineKey = `${state.currentRound}-${listing.id || ''}`;
                    if (this._spyMineRoundKey !== mineKey)
                    {
                        this._spyMineRoundKey = mineKey;
                        this._spyMinedBlocks.clear();
                        this._buildMineGridDom();
                    }
                }

                const remainingBlocks = mineActive ? Math.max(0, SPY_MINE_TOTAL - this._spyMinedBlocks.size) : 0;
                const isLockedByMine = mineActive && remainingBlocks > 0;

                this.els.mineGrid.classList.toggle('is-hidden', !isLockedByMine);
                this.els.minePrompt.classList.toggle('is-hidden', !isLockedByMine);
                if (isLockedByMine)
                {
                    this.els.minePrompt.textContent = `⛏ Mine out the white blocks to reveal the listing (${remainingBlocks} left)`;
                }

                if (!isLockedByMine && listing.headline)
                {
                    this.els.clueHeadline.textContent = listing.headline;
                    this.els.clueHeadline.classList.remove('is-hidden');
                }
                else
                {
                    this.els.clueHeadline.classList.add('is-hidden');
                }

                if (!isLockedByMine && listing.description)
                {
                    this.els.clueDescription.textContent = listing.description;
                    this.els.clueDescription.classList.remove('is-hidden');
                }
                else
                {
                    this.els.clueDescription.classList.add('is-hidden');
                }
            }

            // Live Suspect Voting Panel
            this.els.spyVoteStage.classList.remove('is-hidden');
            this.els.spyVoteProgress.textContent = `${lockedCount} / ${eligibleCount}`;

            const targets = Array.isArray(state.spyVoteTargets) ? state.spyVoteTargets : [];
            const isLocked = Boolean(cr.spyVoteLocked);
            const serverTargetId = cr.spyVoteTargetId || null;

            if (isLocked || (!this._selectedSpyTargetId && serverTargetId))
            {
                this._selectedSpyTargetId = serverTargetId;
            }
            if (this._selectedSpyTargetId && !targets.some((t) => t.id === this._selectedSpyTargetId))
            {
                this._selectedSpyTargetId = serverTargetId;
            }
            const activeTargetId = this._selectedSpyTargetId;

            if (targets.length === 0)
            {
                this.els.spyVoteList.innerHTML = '<p class="tori-empty-players">Waiting for other players...</p>';
                this.els.spyLockVoteBtn.classList.add('is-hidden');
                this.els.spyLockedWrap.classList.add('is-hidden');
                return;
            }

            const spyVoteKey = `${disabled}|${isLocked}|${activeTargetId || ''}|${targets.map((t) => `${t.id}:${t.name}:${t.characterId}:${t.connected}`).join('|')}`;
            if (this._lastSpyVoteRenderKey !== spyVoteKey)
            {
                this._lastSpyVoteRenderKey = spyVoteKey;
                this.els.spyVoteList.innerHTML = targets.map((t) =>
                {
                    const isSelected = t.id === activeTargetId;
                    const cls = `tori-vote-option tori-spy-target-btn ${isSelected ? 'is-selected' : ''} ${isLocked && isSelected ? 'is-locked' : ''} ${!t.connected ? 'is-offline' : ''}`;
                    return `
                        <button
                            type="button"
                            class="${cls}"
                            data-spy-target-id="${escapeHtml(t.id)}"
                            ${(disabled || isLocked) ? 'disabled' : ''}
                        >
                            <span class="tori-spy-target-info">
                                ${renderQuiplashAvatarHtml(t.characterId, { mood: 'idle', size: 'xs' })}
                                <span class="tori-vote-option-text">${escapeHtml(t.name)}${!t.connected ? ' (offline)' : ''}</span>
                            </span>
                            <span class="tori-vote-option-mark" aria-hidden="true">${isSelected ? '✓' : ''}</span>
                        </button>
                    `;
                }).join('');
            }

            this.els.spyLockVoteBtn.classList.toggle('is-hidden', isLocked);
            this.els.spyLockVoteBtn.disabled = disabled || isLocked || !activeTargetId;
            this.els.spyLockedWrap.classList.toggle('is-hidden', !isLocked);
            this.els.spyUnlockVoteBtn.disabled = disabled;

            if (isLocked)
            {
                const lockedTarget = targets.find((t) => t.id === activeTargetId);
                this.els.spyLockedText.textContent = lockedTarget
                    ? `Voted for ${lockedTarget.name} — waiting (${lockedCount}/${eligibleCount})`
                    : `Vote locked in (${lockedCount}/${eligibleCount})`;
                const stampKey = `spy-lock:${activeTargetId}`;
                if (this._lastSavedStampKey !== stampKey)
                {
                    this._lastSavedStampKey = stampKey;
                    replayImpactAnimation(this.els.spyLockedWrap, 'tori-anim-stamp');
                }
            }
            return;
        }

        if (isScammers && listing.category)
        {
            this.els.clueCategory.textContent = listing.category;
            this.els.clueCategoryWrap.classList.remove('is-hidden');
        }
        else
        {
            this.els.clueCategoryWrap.classList.add('is-hidden');
        }

        if (listing.headline)
        {
            this.els.clueHeadline.textContent = listing.headline;
            this.els.clueHeadline.classList.remove('is-hidden');
        }
        else
        {
            this.els.clueHeadline.classList.add('is-hidden');
        }

        setListingImage(this.els.clueImage, null, listing.image);

        if (listing.description)
        {
            this.els.clueDescription.textContent = listing.description;
            this.els.clueDescription.classList.remove('is-hidden');
        }
        else
        {
            this.els.clueDescription.classList.add('is-hidden');
        }

        if (state.phase === 'write')
        {
            this.els.guessForm.classList.add('is-hidden');
            this.els.voteStage.classList.add('is-hidden');

            this.els.maxPointsText.textContent = isFunniest
                ? 'Rank Best → Worst'
                : `+${SCAMMERS_POINTS.exactGuess} exact • +${SCAMMERS_POINTS.fooledPlayer}/bluff`;

            const isLockedTitle = Boolean(cr.titleLocked);
            if (isLockedTitle)
            {
                this.els.titleForm.classList.add('is-hidden');
                this.els.safetyQuipModal.classList.add('is-hidden');
                const stampKey = `write-locked:${cr.titleText}`;
                this.els.savedBox.classList.remove('is-hidden');
                this.els.savedText.textContent = cr.usedSafetyQuip
                    ? `⚡ Locked in (SafetyQuip): “${cr.titleText}”`
                    : `Locked in: “${cr.titleText}”`;
                if (this._lastSavedStampKey !== stampKey)
                {
                    this._lastSavedStampKey = stampKey;
                    replayImpactAnimation(this.els.savedBox, 'tori-anim-stamp');
                }
                return;
            }

            this.els.titleForm.classList.remove('is-hidden');
            this.els.titleInput.placeholder = isFunniest
                ? 'Write the funniest title for this listing...'
                : 'Guess the real title or write a convincing fake...';
            this.els.titleInput.disabled = disabled;
            this.els.submitTitleBtn.disabled = disabled;
            this.els.safetyQuipBtn.classList.toggle('is-hidden', !isFunniest);
            this.els.safetyQuipBtn.disabled = disabled;

            if (cr.titleSubmitted && cr.titleText)
            {
                const stampKey = `write:${cr.titleText}`;
                this.els.savedBox.classList.remove('is-hidden');
                this.els.savedText.textContent = `Saved: “${cr.titleText}”`;
                this.els.submitTitleLabel.textContent = 'Update Title';
                if (this._lastSavedStampKey !== stampKey)
                {
                    this._lastSavedStampKey = stampKey;
                    replayImpactAnimation(this.els.savedBox, 'tori-anim-stamp');
                }
            }
            else
            {
                this.els.savedBox.classList.add('is-hidden');
                this.els.submitTitleLabel.textContent = 'Submit Title';
            }
            return;
        }

        if (state.phase === 'vote')
        {
            this.els.guessForm.classList.add('is-hidden');
            this.els.titleForm.classList.add('is-hidden');
            this.els.savedBox.classList.add('is-hidden');
            this.els.voteStage.classList.remove('is-hidden');
            this.els.voteChoicesList.classList.toggle('tori-vote-list--ranked', isFunniest);

            this._isFunniestVote = isFunniest;
            this._isVotePaused = disabled;

            this.els.maxPointsText.textContent = isFunniest
                ? 'Drag Best (top) → Worst (bottom)'
                : `+${SCAMMERS_POINTS.correctVote} real • +${SCAMMERS_POINTS.fooledPlayer}/bluff`;

            if (!isFunniest && me.isExactPart1)
            {
                this.els.exactSitOutBox.classList.remove('is-hidden');
                this.els.votePickerBox.classList.add('is-hidden');
                return;
            }

            this.els.exactSitOutBox.classList.add('is-hidden');
            this.els.votePickerBox.classList.remove('is-hidden');

            const choices = Array.isArray(state.voteChoices) ? state.voteChoices : [];
            if (choices.length === 0)
            {
                this.els.votePrompt.textContent = 'No other titles to vote on — waiting for other players!';
                this.els.voteChoicesList.innerHTML = '';
                this.els.lockVoteBtn.classList.add('is-hidden');
                this.els.voteLockedBanner.classList.add('is-hidden');
                return;
            }

            const isLocked = Boolean(cr.voteLocked);
            this._isVoteLocked = isLocked;

            if (isFunniest)
            {
                this.els.votePrompt.textContent = isLocked
                    ? 'Your ranking (best to worst):'
                    : 'Drag from best (top) to worst (bottom), then lock in:';

                const signature = [...choices].map((c) => `${c.id}:${c.text}`).sort().join('|');
                const shouldBuildDom = !this._dragState && (
                    this._rankedChoicesSignature !== signature
                    || this._rankedVoteOrder.length !== choices.length
                    || (isLocked && this._lastVoteRenderKey !== `locked:${(cr.voteOrder || []).join(',')}`)
                );

                if (shouldBuildDom)
                {
                    this._rankedChoicesSignature = signature;
                    const byId = new Map(choices.map((c) => [c.id, c]));
                    let ordered;
                    if (isLocked && Array.isArray(cr.voteOrder) && cr.voteOrder.length > 0)
                    {
                        ordered = cr.voteOrder.map((id) => byId.get(id)).filter(Boolean);
                        for (const c of choices)
                        {
                            if (!ordered.some((o) => o.id === c.id)) ordered.push(c);
                        }
                        this._lastVoteRenderKey = `locked:${ordered.map((c) => c.id).join(',')}`;
                    }
                    else
                    {
                        ordered = choices;
                        this._lastVoteRenderKey = `ranked:${signature}`;
                    }

                    this._rankedVoteOrder = ordered.map((c) => c.id);
                    this.els.voteChoicesList.innerHTML = ordered.map((c) => `
                        <div class="tori-rank-vote-card ${isLocked ? 'is-locked' : ''}" data-rank-card="${escapeHtml(c.id)}">
                            <span class="tori-rank-drag-handle" aria-hidden="true">⋮⋮</span>
                            <span class="tori-rank-pos-badge" data-rank-badge>#1</span>
                            <span class="tori-rank-card-text">${escapeHtml(c.text)}</span>
                            <div class="tori-rank-nudge-group">
                                <button type="button" class="tori-rank-nudge-btn" data-rank-move="-1" aria-label="Move up">▲</button>
                                <button type="button" class="tori-rank-nudge-btn" data-rank-move="1" aria-label="Move down">▼</button>
                            </div>
                        </div>
                    `).join('');
                }

                if (!this._dragState)
                {
                    this._refreshRankCardBadges();
                }

                this.els.lockVoteBtn.textContent = 'Lock In Ranking';
                this.els.lockVoteBtn.classList.toggle('is-hidden', isLocked);
                this.els.lockVoteBtn.disabled = disabled || isLocked || this._rankedVoteOrder.length === 0;
                this.els.voteLockedBanner.classList.toggle('is-hidden', !isLocked);
                if (isLocked)
                {
                    this.els.voteLockedText.textContent = 'Ranking locked in — waiting for others!';
                    if (this._lastSavedStampKey !== 'vote-ranked-locked')
                    {
                        this._lastSavedStampKey = 'vote-ranked-locked';
                        replayImpactAnimation(this.els.voteLockedBanner, 'tori-anim-stamp');
                    }
                }
                return;
            }

            // Single-pick mode ('real_title')
            this.els.votePrompt.textContent = 'Tap the real Tori listing title, then lock it in:';
            const serverSelected = cr.voteChoiceId || cr.draftVoteChoiceId || null;
            if (isLocked || (!this._selectedVoteChoiceId && serverSelected))
            {
                this._selectedVoteChoiceId = serverSelected;
            }
            const activeSelectedId = this._selectedVoteChoiceId;

            const voteRenderKey = `${disabled}|${isLocked}|${activeSelectedId || ''}|${choices.map((c) => `${c.id}:${c.text}`).join('|')}`;
            if (this._lastVoteRenderKey !== voteRenderKey)
            {
                this._lastVoteRenderKey = voteRenderKey;
                this.els.voteChoicesList.innerHTML = choices.map((c) =>
                {
                    const isSelected = c.id === activeSelectedId;
                    const cls = `tori-vote-option ${isSelected ? 'is-selected' : ''} ${isLocked && isSelected ? 'is-locked' : ''}`;
                    return `
                        <button
                            type="button"
                            class="${cls}"
                            data-choice-id="${escapeHtml(c.id)}"
                            ${(disabled || isLocked) ? 'disabled' : ''}
                        >
                            <span class="tori-vote-option-text">${escapeHtml(c.text)}</span>
                            <span class="tori-vote-option-mark" aria-hidden="true">${isSelected ? '✓' : ''}</span>
                        </button>
                    `;
                }).join('');
            }

            this.els.lockVoteBtn.textContent = 'Lock In Vote';
            this.els.lockVoteBtn.classList.toggle('is-hidden', isLocked);
            this.els.lockVoteBtn.disabled = disabled || isLocked || !activeSelectedId;
            this.els.voteLockedBanner.classList.toggle('is-hidden', !isLocked);
            if (isLocked)
            {
                const lockedChoice = choices.find((c) => c.id === activeSelectedId);
                this.els.voteLockedText.textContent = lockedChoice
                    ? `Locked in: “${lockedChoice.text}”`
                    : 'Vote locked in!';
            }
            return;
        }

        // Price Guess mode (part1, part2, part3)
        this.els.guessForm.classList.remove('is-hidden');
        this.els.titleForm.classList.add('is-hidden');
        this.els.voteStage.classList.add('is-hidden');

        this.els.priceInput.disabled = disabled;
        this.els.submitGuessBtn.disabled = disabled;

        const baseMax = PART_MAX_POINTS[state.phase] || PART_MAX_POINTS.part1;
        this.els.maxPointsText.textContent = `Max ${baseMax} pts`;

        // Saved guess confirmation: ONLY "Saved XXX €"
        let savedVal = null;
        if (state.phase === 'part1' && cr.part1Submitted)
        {
            savedVal = cr.part1;
        }
        else if (state.phase === 'part2' && cr.part2Submitted)
        {
            savedVal = cr.part2;
        }
        else if (state.phase === 'part3' && cr.part3Submitted)
        {
            savedVal = cr.part3;
        }

        if (savedVal !== null)
        {
            const stampKey = `price:${state.phase}:${savedVal}`;
            this.els.savedBox.classList.remove('is-hidden');
            this.els.savedText.textContent = `Saved ${savedVal} €`;
            this.els.submitGuessLabel.textContent = 'Update';
            if (this._lastSavedStampKey !== stampKey)
            {
                this._lastSavedStampKey = stampKey;
                replayImpactAnimation(this.els.savedBox, 'tori-anim-stamp');
            }
        }
        else
        {
            this.els.savedBox.classList.add('is-hidden');
            this.els.submitGuessLabel.textContent = 'Guess';
        }
    }

    _buildMineGridDom ()
    {
        const tiles = [];
        for (let i = 0; i < SPY_MINE_TOTAL; i += 1)
        {
            tiles.push(`<div class="tori-mine-tile" data-mine-idx="${i}"></div>`);
        }
        this.els.mineGrid.innerHTML = tiles.join('');
    }

    _mineBlockAtTile (tile)
    {
        const idx = Number(tile.getAttribute('data-mine-idx'));
        if (!Number.isInteger(idx) || this._spyMinedBlocks.has(idx))
        {
            return;
        }
        this._spyMinedBlocks.add(idx);
        tile.classList.add('is-mined');

        const remaining = Math.max(0, SPY_MINE_TOTAL - this._spyMinedBlocks.size);
        if (remaining > 0)
        {
            soundFX.playTick(false);
            this.els.minePrompt.textContent = `⛏ Mine out the white blocks to reveal the listing (${remaining} left)`;
        }
        else
        {
            soundFX.playGuess();
            this._isMiningPointerDown = false;
            if (this._lastState)
            {
                this.render(this._lastState);
                replayImpactAnimation(this.els.clueHeadline, 'tori-anim-pop');
            }
        }
    }

    _isSpyCandidateCrossed (listingId)
    {
        return this._spyEliminatedIds.has(listingId) || this._spyAutoEliminatedIds.has(listingId);
    }

    _getSpySwipeDeck ()
    {
        const candidates = this._spyCandidates || [];
        if (this._spyShowCrossedOnly)
        {
            return candidates.filter((c) => this._isSpyCandidateCrossed(c.id));
        }
        return candidates.filter((c) => !this._isSpyCandidateCrossed(c.id));
    }

    _updateSpyHeaderCounters ()
    {
        const candidates = this._spyCandidates || [];
        let crossedCount = 0;
        for (const c of candidates)
        {
            if (this._isSpyCandidateCrossed(c.id))
            {
                crossedCount += 1;
            }
        }
        const remainingCount = Math.max(0, candidates.length - crossedCount);
        this.els.spyListingsCount.textContent = `${remainingCount} / ${candidates.length} left`;
        this.els.spyListingsHeading.textContent = this._spyShowCrossedOnly
            ? 'Crossed Out Only'
            : 'Possible Listings';
        this.els.spyCrossedFilterBtn.classList.toggle('is-active', this._spyShowCrossedOnly);
        this.els.spyCrossedFilterBtn.textContent = this._spyShowCrossedOnly
            ? `✕ Crossed (${crossedCount}) ✓`
            : `✕ Crossed (${crossedCount})`;
    }

    _renderSpyBrowser ()
    {
        const isSwipe = this._spyViewMode === 'swipe';
        this.els.spyListingsGrid.classList.toggle('is-hidden', isSwipe);
        this.els.spySwipeStage.classList.toggle('is-hidden', !isSwipe);
        this._updateSpyHeaderCounters();

        if (isSwipe)
        {
            this._renderSpySwipeDeck();
        }
        else
        {
            this._renderSpyListingsGrid();
        }
    }

    _toggleSpyEliminated (listingId)
    {
        if (this._spyAutoEliminatedIds.has(listingId))
        {
            return;
        }
        if (this._spyEliminatedIds.has(listingId))
        {
            this._spyEliminatedIds.delete(listingId);
        }
        else
        {
            this._spyEliminatedIds.add(listingId);
        }

        if (this._spyViewMode === 'swipe' || this._spyShowCrossedOnly)
        {
            this._renderSpyBrowser();
        }
        else
        {
            this._syncSpyListingsElimClasses();
        }
    }

    _syncSpyListingsElimClasses ()
    {
        this._updateSpyHeaderCounters();

        for (const card of this.els.spyListingsGrid.querySelectorAll('[data-spy-listing-id]'))
        {
            const id = card.getAttribute('data-spy-listing-id');
            const isAuto = this._spyAutoEliminatedIds.has(id);
            const isManual = this._spyEliminatedIds.has(id);
            const eliminated = isAuto || isManual;
            card.classList.toggle('is-eliminated', eliminated);
            card.classList.toggle('is-auto-eliminated', isAuto);

            const btn = card.querySelector('[data-spy-elim-id]');
            if (btn)
            {
                if (isAuto)
                {
                    btn.textContent = '✕';
                    btn.disabled = true;
                    btn.title = 'Automatically crossed out (confirmed fake)';
                }
                else
                {
                    btn.disabled = false;
                    btn.textContent = isManual ? '↩' : '✕';
                    btn.title = isManual ? 'Restore' : 'Cross out';
                }
            }
        }
    }

    _renderSpyListingsGrid ()
    {
        const candidates = this._spyCandidates || [];
        const visible = this._spyShowCrossedOnly
            ? candidates.filter((c) => this._isSpyCandidateCrossed(c.id))
            : candidates;

        if (visible.length === 0)
        {
            this.els.spyListingsGrid.innerHTML = this._spyShowCrossedOnly
                ? '<p class="tori-empty-players" style="grid-column: 1 / -1;">No crossed-out listings yet.</p>'
                : '';
            this._updateSpyHeaderCounters();
            return;
        }

        this.els.spyListingsGrid.innerHTML = visible.map((c) =>
        {
            const isAuto = this._spyAutoEliminatedIds.has(c.id);
            const isManual = this._spyEliminatedIds.has(c.id);
            const eliminated = isAuto || isManual;
            const imgHtml = c.image
                ? `<img class="tori-spy-cand-img" src="${escapeHtml(c.image)}" alt="Possible listing" loading="lazy" />`
                : '';
            return `
                <div class="tori-spy-cand-card ${eliminated ? 'is-eliminated' : ''} ${isAuto ? 'is-auto-eliminated' : ''}" data-spy-listing-id="${escapeHtml(c.id)}" role="button" tabindex="0">
                    <button
                        type="button"
                        class="tori-spy-cand-elim-btn"
                        data-spy-elim-id="${escapeHtml(c.id)}"
                        aria-label="${isAuto ? 'Auto crossed out decoy' : (isManual ? 'Restore listing' : 'Cross out listing')}"
                        ${isAuto ? 'disabled' : ''}
                    >${isAuto ? '✕' : (isManual ? '↩' : '✕')}</button>
                    <div class="tori-spy-cand-thumb">${imgHtml}</div>
                    <span class="tori-spy-cand-cross-mark" aria-hidden="true">✕</span>
                </div>
            `;
        }).join('');

        this._syncSpyListingsElimClasses();
    }

    _renderSpySwipeDeck ()
    {
        this._updateSpyHeaderCounters();
        const deck = this._getSpySwipeDeck();
        const hasCards = deck.length > 0;
        this.els.spySwipeControls.classList.toggle('is-hidden', !hasCards);

        if (!hasCards)
        {
            this._spySwipeIndex = 0;
            const msg = this._spyShowCrossedOnly
                ? 'No crossed-out listings yet.'
                : 'All listings are crossed out!';
            const btnText = this._spyShowCrossedOnly
                ? 'Back to Active Listings'
                : 'Show Crossed Out Only';
            this.els.spySwipeDeck.innerHTML = `
                <div class="tori-spy-swipe-empty">
                    <p>${msg}</p>
                    <button type="button" class="tori-btn tori-btn--secondary" data-spy-switch-filter="1">${btnText}</button>
                </div>
            `;
            return;
        }

        const idx = ((this._spySwipeIndex % deck.length) + deck.length) % deck.length;
        this._spySwipeIndex = idx;
        const current = deck[idx];
        const next = deck.length > 1 ? deck[(idx + 1) % deck.length] : null;
        const isCurrentAuto = this._spyAutoEliminatedIds.has(current.id);

        const leftStampText = this._spyShowCrossedOnly ? 'NEXT →' : '✕ CROSS OUT';
        const rightStampText = this._spyShowCrossedOnly
            ? (isCurrentAuto ? 'NEXT →' : '↩ RESTORE')
            : 'KEEP →';

        const nextCardHtml = next
            ? `
                <div class="tori-spy-swipe-card tori-spy-swipe-card--back" aria-hidden="true">
                    <div class="tori-spy-swipe-img-wrap">
                        ${next.image ? `<img class="tori-spy-swipe-img" src="${escapeHtml(next.image)}" alt="" draggable="false" />` : ''}
                    </div>
                </div>
            `
            : '';

        const statusBadgeHtml = this._spyShowCrossedOnly
            ? `<span class="tori-spy-swipe-tag ${isCurrentAuto ? 'is-auto' : ''}">${isCurrentAuto ? '✕ Auto Fake' : '✕ Crossed Out'}</span>`
            : '';

        this.els.spySwipeDeck.innerHTML = `
            ${nextCardHtml}
            <div class="tori-spy-swipe-card tori-spy-swipe-card--top ${this._spyShowCrossedOnly ? 'is-crossed-card' : ''}" data-swipe-top-id="${escapeHtml(current.id)}">
                <div class="tori-spy-swipe-meta">
                    <span class="tori-spy-swipe-pos">${idx + 1} / ${deck.length}</span>
                    ${statusBadgeHtml}
                </div>
                <div class="tori-spy-swipe-img-wrap">
                    ${current.image ? `<img class="tori-spy-swipe-img" src="${escapeHtml(current.image)}" alt="Possible listing" draggable="false" />` : ''}
                </div>
                <div class="tori-spy-swipe-tap-hint">Tap photo for title, bio &amp; guess</div>
                <div class="tori-spy-swipe-stamp tori-spy-swipe-stamp--left" data-el="swipeStampLeft">${leftStampText}</div>
                <div class="tori-spy-swipe-stamp tori-spy-swipe-stamp--right" data-el="swipeStampRight">${rightStampText}</div>
            </div>
        `;

        // Update action bar labels for Active vs Crossed-Out-Only mode
        if (this._spyShowCrossedOnly)
        {
            this.els.spySwipeLeftBtn.textContent = '← Prev';
            this.els.spySwipeRightBtn.textContent = isCurrentAuto ? 'Next →' : '↩ Restore';
        }
        else
        {
            this.els.spySwipeLeftBtn.textContent = '✕ Cross Out';
            this.els.spySwipeRightBtn.textContent = 'Keep →';
        }
    }

    _handleSwipePointerDown (event)
    {
        if (this._spyViewMode !== 'swipe' || this._spySwipeAnimating)
        {
            return;
        }
        if (event.button !== 0 && event.pointerType === 'mouse')
        {
            return;
        }
        const card = event.target.closest('[data-swipe-top-id]');
        if (!card)
        {
            return;
        }

        try
        {
            card.setPointerCapture(event.pointerId);
        }
        catch (_)
        {
            // Ignore capture errors
        }

        this._spySwipeDrag = {
            pointerId: event.pointerId,
            card,
            listingId: card.getAttribute('data-swipe-top-id'),
            startX: event.clientX,
            startY: event.clientY,
            dx: 0,
            dy: 0,
            dragging: false,
            moved: false
        };
        card.classList.add('is-dragging');
    }

    _handleSwipePointerMove (event)
    {
        const drag = this._spySwipeDrag;
        if (!drag || event.pointerId !== drag.pointerId)
        {
            return;
        }

        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        drag.dx = dx;
        drag.dy = dy;

        if (!drag.moved && Math.hypot(dx, dy) > 8)
        {
            drag.moved = true;
        }

        if (!drag.dragging)
        {
            if (Math.abs(dx) < 6)
            {
                return;
            }
            if (Math.abs(dx) < Math.abs(dy) * 0.7)
            {
                return;
            }
            drag.dragging = true;
        }

        event.preventDefault();
        const rot = Math.max(-22, Math.min(22, dx * 0.065));
        drag.card.style.transform = `translate3d(${dx}px, ${dy * 0.16}px, 0) rotate(${rot}deg)`;

        const leftStamp = drag.card.querySelector('[data-el="swipeStampLeft"]');
        const rightStamp = drag.card.querySelector('[data-el="swipeStampRight"]');
        const progress = Math.min(1, Math.max(0, (Math.abs(dx) - 18) / 72));
        if (leftStamp) leftStamp.style.opacity = dx < 0 ? String(progress) : '0';
        if (rightStamp) rightStamp.style.opacity = dx > 0 ? String(progress) : '0';
    }

    _handleSwipePointerEnd (event)
    {
        const drag = this._spySwipeDrag;
        if (!drag || event.pointerId !== drag.pointerId)
        {
            return;
        }

        this._spySwipeDrag = null;
        try
        {
            if (drag.card.hasPointerCapture && drag.card.hasPointerCapture(drag.pointerId))
            {
                drag.card.releasePointerCapture(drag.pointerId);
            }
        }
        catch (_)
        {
            // Ignore
        }

        drag.card.classList.remove('is-dragging');

        // Clean tap -> inspect full title, bio & guess modal
        if (!drag.moved)
        {
            drag.card.style.transform = '';
            if (drag.listingId)
            {
                this._openSpyGuessModal(drag.listingId);
            }
            return;
        }

        const THRESHOLD = 75;
        if (drag.dx <= -THRESHOLD)
        {
            this._animateSwipeOut(drag.card, 'left', drag.listingId);
            return;
        }
        if (drag.dx >= THRESHOLD)
        {
            this._animateSwipeOut(drag.card, 'right', drag.listingId);
            return;
        }

        // Snap back to center
        drag.card.style.transform = '';
        const leftStamp = drag.card.querySelector('[data-el="swipeStampLeft"]');
        const rightStamp = drag.card.querySelector('[data-el="swipeStampRight"]');
        if (leftStamp) leftStamp.style.opacity = '0';
        if (rightStamp) rightStamp.style.opacity = '0';
    }

    _triggerSwipeButtonAction (direction)
    {
        const card = this.els.spySwipeDeck.querySelector('[data-swipe-top-id]');
        if (!card) return;
        const listingId = card.getAttribute('data-swipe-top-id');
        if (!listingId) return;
        const stamp = card.querySelector(direction === 'left' ? '[data-el="swipeStampLeft"]' : '[data-el="swipeStampRight"]');
        if (stamp) stamp.style.opacity = '1';
        this._animateSwipeOut(card, direction, listingId);
    }

    _animateSwipeOut (card, direction, listingId)
    {
        if (this._spySwipeAnimating)
        {
            return;
        }
        this._spySwipeAnimating = true;
        const tx = direction === 'left' ? -420 : 420;
        const rot = direction === 'left' ? -20 : 20;
        card.classList.add('is-flying');
        card.style.transform = `translate3d(${tx}px, 18px, 0) rotate(${rot}deg)`;
        card.style.opacity = '0';

        setTimeout(() =>
        {
            this._spySwipeAnimating = false;
            this._commitSwipeAction(direction, listingId);
        }, 190);
    }

    _commitSwipeAction (direction, listingId)
    {
        const deckBefore = this._getSpySwipeDeck();
        if (deckBefore.length === 0)
        {
            this._renderSpySwipeDeck();
            return;
        }

        if (!this._spyShowCrossedOnly)
        {
            if (direction === 'left')
            {
                // Cross out item (stays in place so next item shifts into current index, looping seamlessly)
                if (!this._spyAutoEliminatedIds.has(listingId))
                {
                    this._spyEliminatedIds.add(listingId);
                }
                const deckAfter = this._getSpySwipeDeck();
                if (deckAfter.length > 0)
                {
                    this._spySwipeIndex = this._spySwipeIndex % deckAfter.length;
                }
                else
                {
                    this._spySwipeIndex = 0;
                }
            }
            else
            {
                // Keep item -> advance infinitely through active deck
                this._spySwipeIndex = (this._spySwipeIndex + 1) % deckBefore.length;
            }
        }
        else
        {
            const isAuto = this._spyAutoEliminatedIds.has(listingId);
            if (direction === 'right' && !isAuto)
            {
                // Restore manually crossed-out item back to active deck
                this._spyEliminatedIds.delete(listingId);
                const deckAfter = this._getSpySwipeDeck();
                if (deckAfter.length > 0)
                {
                    this._spySwipeIndex = this._spySwipeIndex % deckAfter.length;
                }
                else
                {
                    this._spySwipeIndex = 0;
                }
            }
            else
            {
                // Advance infinitely through crossed-out deck
                this._spySwipeIndex = (this._spySwipeIndex + 1) % deckBefore.length;
            }
        }

        this._renderSpySwipeDeck();
    }

    _openSpyGuessModal (listingId)
    {
        const item = (this._spyCandidates || []).find((c) => c.id === listingId);
        if (!item)
        {
            return;
        }
        this._spyInspectingId = item.id;
        this._spyGuessArmed = false;

        this.els.spyGuessModalCat.textContent = item.category || 'Tori Listing';
        this.els.spyGuessModalTitle.textContent = item.headline || '';
        setListingImage(this.els.spyGuessModalImg, null, item.image);
        this.els.spyGuessModalDesc.textContent = item.description || 'No description available.';
        this._syncSpyGuessModalButtons();
        this.els.spyGuessModal.classList.remove('is-hidden');
    }

    _closeSpyGuessModal ()
    {
        this._spyInspectingId = null;
        this._spyGuessArmed = false;
        if (this.els?.spyGuessModal)
        {
            this.els.spyGuessModal.classList.add('is-hidden');
        }
    }

    _syncSpyGuessModalButtons ()
    {
        if (!this._spyInspectingId)
        {
            return;
        }
        const isAuto = this._spyAutoEliminatedIds.has(this._spyInspectingId);
        const isManual = this._spyEliminatedIds.has(this._spyInspectingId);

        this.els.spyGuessElimBtn.disabled = isAuto;
        this.els.spyGuessElimBtn.textContent = isAuto
            ? '✕ Fake (Auto)'
            : (isManual ? '↩ Restore' : '✕ Cross Out');

        const paused = Boolean(this._lastState?.paused);
        this.els.spyGuessSubmitBtn.disabled = paused || isAuto;
        this.els.spyGuessSubmitBtn.classList.toggle('is-armed', !isAuto && this._spyGuessArmed);
        this.els.spyGuessSubmitBtn.textContent = isAuto
            ? 'Confirmed Decoy'
            : (this._spyGuessArmed
                ? '⚠ Tap Again to Confirm Guess'
                : '🎯 Guess This Item');
    }

    _renderVipPanels (state, { isGuessing, isCountdown, isResults, isGameOver, isTimedPhase })
    {
        const showSettings = this._vipTab === 'settings';
        const showGiveHost = this._vipTab === 'give_host';
        this.els.vipSettingsView.classList.toggle('is-hidden', !showSettings);
        this.els.vipGiveHostView.classList.toggle('is-hidden', !showGiveHost);

        if (showSettings)
        {
            const isSpyMode = state.gameMode === 'spy_tori';
            const isSpyPlay = state.phase === 'spy_play';
            const statusText = state.paused
                ? '⏸ Paused'
                : (isGameOver
                    ? (isSpyMode ? 'Spy Reveal' : 'Final Scoreboard')
                    : (isSpyMode ? 'spyTori' : `Round ${state.currentRound}/${state.totalRounds}`));
            this.els.vipPhasePill.textContent = statusText;

            this.els.vipPauseBtn.classList.toggle('is-hidden', !isTimedPhase);
            this.els.vipPauseBtn.textContent = state.paused ? '▶ Resume Game' : '⏸ Pause Game';

            this.els.vipSkipBtn.classList.toggle('is-hidden', !(isGuessing || isCountdown));
            this.els.vipSkipBtn.textContent = isSpyPlay ? 'Tally Votes Now →' : 'Skip Phase →';

            this.els.vipSpyGuessedBtn.classList.toggle('is-hidden', !isSpyPlay);

            this.els.vipNextRoundBtn.classList.toggle('is-hidden', !isResults);
            if (isResults)
            {
                this.els.vipNextRoundBtn.textContent = state.currentRound >= state.totalRounds
                    ? 'Final Scoreboard →'
                    : 'Next Round →';
            }

            this.els.vipPlayAgainBtn.classList.toggle('is-hidden', !isGameOver);
            if (isGameOver)
            {
                const avail = state.availableListingCount ?? 0;
                this.els.vipPlayAgainBtn.disabled = avail === 0;
                this.els.vipPlayAgainBtn.textContent = avail === 0 ? 'No Unused Listings Left' : '▶ Play Again';
            }

            const isOnline = state.mode === 'online';
            this.els.vipQrToggleBtn.classList.toggle('is-hidden', !isOnline);
            if (isOnline)
            {
                this.els.vipQrToggleBtn.textContent = state.qrModalOpen
                    ? '✕ Shrink QR on Screen'
                    : '🔍 Enlarge QR on Screen';
            }
        }

        if (showGiveHost)
        {
            const targets = Array.isArray(state.hostTargets) ? state.hostTargets : [];
            const targetsKey = targets.map((t) => `${t.id}|${t.name}|${t.characterId}`).join(';');
            this.els.vipNoTargetsMsg.classList.toggle('is-hidden', targets.length > 0);
            if (this._lastVipTargetsKey !== targetsKey)
            {
                this._lastVipTargetsKey = targetsKey;
                this.els.vipTargetsList.innerHTML = targets.map((t) => `
                    <div class="tori-vip-target-row">
                        <div class="tori-vip-target-info">
                            ${renderQuiplashAvatarHtml(t.characterId, { mood: 'idle', size: 'sm' })}
                            <span class="tori-vip-target-name">${escapeHtml(t.name)}</span>
                        </div>
                        <button type="button" class="tori-btn tori-btn--secondary tori-vip-give-btn" data-give-host-id="${escapeHtml(t.id)}">
                            Give Host
                        </button>
                    </div>
                `).join('');
            }
        }
        else
        {
            this._lastVipTargetsKey = null;
        }
    }

    _renderRoundResults (state, me)
    {
        const res = me.lastRoundResult;
        const isScammers = state.gameMode === 'scammers_titles' || res?.gameMode === 'scammers_titles';
        this.els.resRoundLabel.textContent = `${state.currentRound}/${state.totalRounds}`;
        this.els.resTotalPoints.textContent = `${me.totalPoints} pts`;

        const resAnimKey = `res-${state.currentRound}`;
        if (this._lastResultsAnimKey !== resAnimKey)
        {
            this._lastResultsAnimKey = resAnimKey;
            replayImpactAnimation(this.els.resPointsEarned, 'tori-anim-score-pop');
        }

        const autoSec = Math.max(0, state.timeRemainingSec ?? 0);
        this.els.resWaitingText.textContent = state.paused
            ? 'Waiting for next round (Paused)'
            : `Waiting for next round (${autoSec}s)`;

        if (isScammers)
        {
            this.els.ownGuessesGrid.classList.add('is-hidden');
            this.els.scammersResultBreakdown.classList.remove('is-hidden');
            this.els.resActualPrefix.textContent = 'Real title:';
            this.els.resActualPrice.textContent = res?.headline || state.listing?.headline || '—';
            this.els.resAccuracyLabel.classList.add('is-hidden');
            this.els.resClosestBonus.classList.add('is-hidden');

            if (!res)
            {
                this.els.resPointsEarned.textContent = '+0 pts';
                this.els.scammersResultBreakdown.innerHTML = '<div class="tori-scammers-res-row"><span>Joined mid-round</span></div>';
                return;
            }

            const isFunniest = state.scammersTask === 'funniest' || res.scammersTask === 'funniest';
            this.els.resPointsEarned.textContent = `+${res.pointsEarned} pts`;

            let part1Detail = 'No title submitted';
            let part1Pts = 0;
            if (isFunniest)
            {
                if (res.submittedTitle)
                {
                    const quipTag = res.usedSafetyQuip ? ' • ⚡ SafetyQuip (½ pts)' : '';
                    if (res.rankedPlacement != null)
                    {
                        const tieTag = res.rankedIsTied ? ' (tie)' : '';
                        const avgTag = res.rankedAvgRank != null
                            ? ` • Avg #${Number(res.rankedAvgRank).toFixed(1)}`
                            : '';
                        part1Detail = `“${escapeHtml(res.submittedTitle)}” — Ranked #${res.rankedPlacement}${tieTag} of ${res.rankedTotalChoices}${avgTag}${quipTag}`;
                    }
                    else
                    {
                        part1Detail = `“${escapeHtml(res.submittedTitle)}” — No votes${quipTag}`;
                    }
                    part1Pts = res.bluffPoints;
                }
            }
            else if (res.isExactGuess)
            {
                part1Detail = `🎯 “${escapeHtml(res.submittedTitle)}” — Correct enough!`;
                part1Pts = res.exactPoints;
            }
            else if (res.submittedTitle)
            {
                const fooledNames = res.fooledVoterNames || [];
                part1Detail = fooledNames.length > 0
                    ? `“${escapeHtml(res.submittedTitle)}” — Fooled ${escapeHtml(fooledNames.join(', '))}`
                    : `“${escapeHtml(res.submittedTitle)}” — Fooled nobody`;
                part1Pts = res.bluffPoints;
            }

            let part2Detail = 'No vote submitted';
            let part2Pts = 0;
            if (isFunniest)
            {
                if (res.votedTitle)
                {
                    const authors = (res.votedAuthorNames || []).join(' & ');
                    part2Detail = `Top pick (#1): “${escapeHtml(res.votedTitle)}” by ${escapeHtml(authors || 'another player')}`;
                }
            }
            else if (res.isExactGuess)
            {
                part2Detail = 'Sat out Part 2 (already guessed right!)';
            }
            else if (res.votedTitle)
            {
                if (res.votedIsReal)
                {
                    part2Detail = `✓ Picked the real title!`;
                    part2Pts = res.votePoints;
                }
                else
                {
                    const authors = (res.votedAuthorNames || []).join(' & ');
                    part2Detail = `Picked “${escapeHtml(res.votedTitle)}” — fooled by ${escapeHtml(authors || 'another player')}`;
                }
            }

            this.els.scammersResultBreakdown.innerHTML = `
                <div class="tori-scammers-res-row">
                    <div>
                        <div class="tori-scammers-res-label">Part 1 • Your Title</div>
                        <div class="tori-scammers-res-detail">${part1Detail}</div>
                    </div>
                    <span class="tori-own-guess-pts ${part1Pts > 0 ? '' : 'is-zero'}">+${part1Pts} pts</span>
                </div>
                <div class="tori-scammers-res-row">
                    <div>
                        <div class="tori-scammers-res-label">Part 2 • Your Vote</div>
                        <div class="tori-scammers-res-detail">${part2Detail}</div>
                    </div>
                    <span class="tori-own-guess-pts ${part2Pts > 0 ? '' : 'is-zero'}">+${part2Pts} pts</span>
                </div>
            `;
            return;
        }

        this.els.ownGuessesGrid.classList.remove('is-hidden');
        this.els.scammersResultBreakdown.classList.add('is-hidden');
        this.els.resActualPrefix.textContent = 'Price:';

        if (!res)
        {
            this.els.resActualPrice.textContent = state.listing?.price != null ? `${state.listing.price} €` : '—';
            this.els.resAccuracyLabel.classList.add('is-hidden');
            this.els.resPointsEarned.textContent = '+0 pts';
            this.els.resClosestBonus.classList.add('is-hidden');
            this.els.ownGuessesGrid.innerHTML = '<div class="tori-own-guess-cell"><span>—</span></div>';
            return;
        }

        this.els.resActualPrice.textContent = `${res.actualPrice} €`;
        const accuracyText = res.accuracyLabel || formatAccuracyLabel(res.finalGuess, res.actualPrice, res.scoringMode || state.scoringMode);
        if (accuracyText)
        {
            this.els.resAccuracyLabel.textContent = `Final guess: ${accuracyText}`;
            this.els.resAccuracyLabel.classList.remove('is-hidden');
        }
        else
        {
            this.els.resAccuracyLabel.classList.add('is-hidden');
        }

        this.els.resPointsEarned.textContent = `+${res.pointsEarned} pts`;

        if (res.closestBonusPoints > 0)
        {
            this.els.resClosestBonus.textContent = `🏆 Closest guess bonus +${res.closestBonusPoints} pts`;
            this.els.resClosestBonus.classList.remove('is-hidden');
        }
        else
        {
            this.els.resClosestBonus.classList.add('is-hidden');
        }

        const fmt = (v) => (v !== null && v !== undefined ? `${v} €` : '—');
        const fmtPts = (pts) => (Number.isFinite(pts) ? pts : 0);
        const p1Pts = fmtPts(res.part1Points);
        const p2Pts = fmtPts(res.part2Points);
        const p3Pts = fmtPts(res.part3Points);

        this.els.ownGuessesGrid.innerHTML = `
            <div class="tori-own-guess-cell">
                <span class="tori-own-guess-label">Title</span>
                <strong class="tori-own-guess-val">${fmt(res.part1)}</strong>
                <span class="tori-own-guess-pts ${p1Pts > 0 ? '' : 'is-zero'}">+${p1Pts} pts</span>
            </div>
            <div class="tori-own-guess-cell">
                <span class="tori-own-guess-label">Image</span>
                <strong class="tori-own-guess-val">${fmt(res.part2)}</strong>
                <span class="tori-own-guess-pts ${p2Pts > 0 ? '' : 'is-zero'}">+${p2Pts} pts</span>
            </div>
            <div class="tori-own-guess-cell">
                <span class="tori-own-guess-label">Description</span>
                <strong class="tori-own-guess-val">${fmt(res.part3)}</strong>
                <span class="tori-own-guess-pts ${p3Pts > 0 ? '' : 'is-zero'}">+${p3Pts} pts</span>
            </div>
        `;
    }

    _renderGameOver (state, me)
    {
        const isSpyTori = state.gameMode === 'spy_tori';
        this.els.myHistoryCard.classList.toggle('is-hidden', isSpyTori);
        this.els.playerSpyOutcome.classList.toggle('is-hidden', !isSpyTori);

        if (isSpyTori)
        {
            const outcome = state.spyOutcome;
            const res = me.lastRoundResult;
            const isSpy = Boolean(me.isSpy || res?.isSpy);
            const won = res ? Boolean(res.won) : (outcome ? ((outcome.winner === 'spy') === isSpy) : false);

            this.els.finalKicker.textContent = isSpy ? '🕵️ You were the Spy' : '🔍 You knew the listing';
            this.els.finalMyPoints.textContent = won ? '🎉 You Won!' : '💀 You Lost!';
            this.els.finalMyPoints.classList.toggle('is-spy-win-text', won);
            this.els.finalMyPoints.classList.toggle('is-spy-loss-text', !won);

            const key = outcome
                ? `${outcome.winner}|${outcome.reason}|${outcome.spyPlayer?.id || ''}|${outcome.votedOutPlayer?.id || ''}|${isSpy}|${won}`
                : 'none';
            if (this._lastPlayerSpyOutcomeKey !== key)
            {
                this._lastPlayerSpyOutcomeKey = key;
                if (!outcome)
                {
                    this.els.playerSpyOutcome.innerHTML = '';
                }
                else
                {
                    const reasonText = getSpyReasonText(outcome);
                    const spy = outcome.spyPlayer;
                    const listing = outcome.listing || {};
                    const imgHtml = listing.image
                        ? `<img class="tori-spy-reveal-img tori-spy-reveal-img--sm" src="${escapeHtml(listing.image)}" alt="Secret listing photo" />`
                        : '';
                    const priceHtml = listing.price != null
                        ? `<span class="tori-spy-reveal-price">${listing.price} €</span>`
                        : '';
                    const descHtml = listing.description
                        ? `<p class="tori-spy-reveal-desc">${escapeHtml(listing.description)}</p>`
                        : '';

                    this.els.playerSpyOutcome.innerHTML = `
                        <div class="tori-player-spy-reason">${escapeHtml(reasonText)}</div>
                        <div class="tori-player-spy-who">
                            <span>${outcome.allSpies ? 'Mode:' : 'The Spy was:'}</span>
                            <strong>🕵️ ${escapeHtml(outcome.allSpies ? 'Everyone (All Spies Debug)' : (spy ? spy.name : 'Unknown'))}</strong>
                        </div>
                        <div class="tori-spy-listing-box tori-spy-listing-box--compact">
                            <div class="tori-spy-listing-box-head">
                                <span class="tori-cat-tag">${escapeHtml(listing.category || 'Tori Listing')}</span>
                                ${priceHtml}
                            </div>
                            <div class="tori-spy-reveal-headline tori-spy-reveal-headline--sm">${escapeHtml(listing.headline || '')}</div>
                            ${imgHtml}
                            ${descHtml}
                        </div>
                    `;
                }
            }
            return;
        }

        this.els.finalKicker.textContent = 'Final';
        this.els.finalMyPoints.classList.remove('is-spy-win-text', 'is-spy-loss-text');
        this.els.finalMyPoints.textContent = `${me.totalPoints} pts`;
        const history = me.history || [];

        if (history.length === 0)
        {
            this.els.myHistoryList.innerHTML = '<p class="tori-empty-players">No rounds played</p>';
            return;
        }

        const fmt = (v) => (v !== null && v !== undefined ? `${v} €` : '—');
        this.els.myHistoryList.innerHTML = history.map((h) =>
        {
            if (h.gameMode === 'scammers_titles')
            {
                const summaryParts = [];
                if (h.scammersTask === 'funniest')
                {
                    if (h.submittedTitle)
                    {
                        if (h.rankedPlacement != null)
                        {
                            const avgPart = h.rankedAvgRank != null ? ` (Avg #${Number(h.rankedAvgRank).toFixed(1)})` : '';
                            summaryParts.push(`Ranked #${h.rankedPlacement}/${h.rankedTotalChoices}${avgPart}`);
                        }
                        else
                        {
                            summaryParts.push('No votes');
                        }
                    }
                    else
                    {
                        summaryParts.push('No submission');
                    }
                }
                else if (h.isExactGuess)
                {
                    summaryParts.push(`🎯 Exact hit (+${h.exactPoints})`);
                }
                else
                {
                    if (h.submittedTitle)
                    {
                        summaryParts.push(`Fooled ${h.fooledCount || 0}`);
                    }
                    summaryParts.push(h.votedIsReal ? 'Picked real (+100)' : (h.votedTitle ? 'Fooled' : 'No vote'));
                }
                return `
                    <div class="tori-history-row">
                        <div>
                            <div class="tori-history-title">${h.roundNumber}. ${escapeHtml(h.headline)}</div>
                            <div class="tori-history-sub">${escapeHtml(summaryParts.join(' • '))}</div>
                        </div>
                        <span class="tori-history-pts">+${h.pointsEarned}</span>
                    </div>
                `;
            }

            const acc = h.accuracyLabel ? ` • ${escapeHtml(h.accuracyLabel)}` : '';
            const trophy = h.closestBonusPoints > 0 ? ' 🏆' : '';
            return `
                <div class="tori-history-row">
                    <div>
                        <div class="tori-history-title">${h.roundNumber}. ${escapeHtml(h.headline)}</div>
                        <div class="tori-history-sub">
                            ${fmt(h.part1)} → ${fmt(h.part2)} → ${fmt(h.part3)} • ${h.actualPrice} €${acc}
                        </div>
                    </div>
                    <span class="tori-history-pts">+${h.pointsEarned}${trophy}</span>
                </div>
            `;
        }).join('');
    }
}
