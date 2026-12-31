import './game.css';
import './quiplash.css';
import { getCharacter, QUIPLASH_SPRITESHEET } from '../data/characters';
import { PART_MAX_POINTS, formatAccuracyLabel } from '../game/scoring';
import { SCAMMERS_MAX_TITLE_LENGTH, SCAMMERS_POINTS } from '../game/scammersTitles';
import { soundFX } from '../audio/SoundFX';
import { setListingImage } from './listingImage';

const PLAYER_PHASE_TITLES = {
    part1: 'Title',
    part2: 'Image',
    part3: 'Description',
    write: 'Write a Title',
    vote: 'Pick the Real Title'
};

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
        this._rankedVoteOrder = [];
        this._rankedChoicesSignature = null;
        this._isFunniestVote = false;
        this._isVoteLocked = false;
        this._isVotePaused = false;
        this._dragState = null;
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
        this._lastPhaseKey = null;
        this._lastSoundPhaseKey = null;
        this._lastAnimatedPhaseKey = null;
        this._lastSavedStampKey = null;
        this._lastResultsAnimKey = null;
        this._lastVoteRenderKey = null;
        this._selectedVoteChoiceId = null;
        this._rankedVoteOrder = [];
        this._rankedChoicesSignature = null;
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

        const me = state.me;
        this.els.playerName.textContent = me.name;
        this.els.playerPoints.textContent = `${me.totalPoints} pts`;
        this.els.muteBtn.textContent = soundFX.isMuted() ? '🔇' : '🔊';

        const soundPhaseKey = `${state.currentRound}-${state.phase}-${state.nextPhase || ''}`;
        if (this._lastSoundPhaseKey !== soundPhaseKey)
        {
            this._lastSoundPhaseKey = soundPhaseKey;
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
        );
        const isCountdown = state.phase === 'countdown';
        const isResults = state.phase === 'round_results';
        const isGameOver = state.phase === 'game_over';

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
            myMood = me.totalPoints > 0 ? 'happy' : 'idle';
        }
        this._syncPlayerCharacter(me.characterId, myMood);

        this.els.activeView.classList.toggle('is-hidden', !(isGuessing || isCountdown));
        this.els.resultsView.classList.toggle('is-hidden', !isResults);
        this.els.gameOverView.classList.toggle('is-hidden', !isGameOver);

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
                        <button type="button" class="tori-header-btn" data-el="muteBtn" aria-label="Toggle sound">🔊</button>
                        <button type="button" class="tori-header-btn" data-el="leaveBtn">Leave</button>
                    </div>
                </div>
            </header>

            <main class="tori-player-main">
                <div class="tori-player-card">
                    <div class="tori-notice-toast is-hidden" data-el="noticeBanner"></div>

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

                            <!-- Compact Listing Clue -->
                            <div class="tori-player-clue">
                                <div class="tori-player-clue-meta is-hidden" data-el="clueCategoryWrap">
                                    <span class="tori-cat-tag" data-el="clueCategory">Category</span>
                                </div>
                                <div class="tori-player-clue-headline" data-el="clueHeadline">Headline</div>
                                <img class="tori-player-clue-img is-hidden" alt="Listing photo" data-el="clueImage" />
                                <p class="tori-player-clue-desc is-hidden" data-el="clueDescription"></p>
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
                        <div class="tori-personal-reveal">
                            <div class="tori-personal-avatar">
                                <span class="qp-char qp-char--xl qp-mood-happy" data-el="gameOverChar" style="--qp-row: 0;" aria-hidden="true">
                                    <span class="qp-sprite" style="background-image: url('${QUIPLASH_SPRITESHEET}');"></span>
                                </span>
                            </div>
                            <span class="tori-personal-kicker">Final</span>
                            <div class="tori-personal-points-earned" data-el="finalMyPoints">0 pts</div>
                        </div>

                        <div class="tori-own-guesses-card">
                            <div class="tori-history-list" data-el="myHistoryList"></div>
                        </div>

                        <div class="tori-waiting-banner">
                            <span class="tori-pulse-dot" aria-hidden="true"></span>
                            <span>Waiting for host</span>
                        </div>
                    </div>
                </div>
            </main>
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
            muteBtn: q('[data-el="muteBtn"]'),
            leaveBtn: q('[data-el="leaveBtn"]'),
            noticeBanner: q('[data-el="noticeBanner"]'),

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
            finalMyPoints: q('[data-el="finalMyPoints"]'),
            myHistoryList: q('[data-el="myHistoryList"]')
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

        this.els.safetyQuipBtn.addEventListener('click', () =>
        {
            if (this.els.safetyQuipBtn.disabled)
            {
                return;
            }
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
            this.els.countdownBox.classList.remove('is-hidden');
            this.els.guessingBody.classList.add('is-hidden');

            if (state.nextPhase === 'part1' || state.nextPhase === 'write')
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
            this._rankedVoteOrder = [];
            this._rankedChoicesSignature = null;
            this._cancelDragState();
            this.els.priceInput.value = '';
            this.els.inputError.classList.add('is-hidden');
            this.els.titleInput.value = '';
            this.els.titleInputError.classList.add('is-hidden');
        }

        this.els.roundText.textContent = `${state.currentRound}/${state.totalRounds}`;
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
        this.els.timerValue.textContent = `${sec}s`;
        this.els.timerValue.classList.toggle('is-urgent', sec <= 5 && !state.paused);

        this._startSmoothTimer(state.timeRemainingMs, state.phaseDurationMs, state.paused);

        const listing = state.listing || {};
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

        const cr = me.currentRound || {};
        const disabled = Boolean(state.paused);

        if (state.phase === 'write')
        {
            this.els.guessForm.classList.add('is-hidden');
            this.els.voteStage.classList.add('is-hidden');
            this.els.titleForm.classList.remove('is-hidden');

            this.els.maxPointsText.textContent = isFunniest
                ? 'Rank Best → Worst'
                : `+${SCAMMERS_POINTS.exactGuess} exact • +${SCAMMERS_POINTS.fooledPlayer}/bluff`;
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

    _renderGameOver (_state, me)
    {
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
