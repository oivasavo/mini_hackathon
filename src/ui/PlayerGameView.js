import './game.css';
import './quiplash.css';
import { getCharacter, QUIPLASH_SPRITESHEET } from '../data/characters';
import { PART_MAX_POINTS, formatAccuracyLabel } from '../game/scoring';
import { soundFX } from '../audio/SoundFX';
import { setListingImage } from './listingImage';

const PLAYER_PHASE_TITLES = {
    part1: 'Title',
    part2: 'Image',
    part3: 'Description'
};

function escapeHtml (str)
{
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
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
        this._lastPhaseKey = null;
        this._lastSoundPhaseKey = null;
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

        const isGuessing = state.phase === 'part1' || state.phase === 'part2' || state.phase === 'part3';
        const isCountdown = state.phase === 'countdown';
        const isResults = state.phase === 'round_results';
        const isGameOver = state.phase === 'game_over';

        // Update player's live animated Quiplash mascot & mood without restarting animations
        let myMood = 'idle';
        if (isGuessing && me.hasGuessed)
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
                                <div class="tori-player-clue-headline" data-el="clueHeadline">Headline</div>
                                <img class="tori-player-clue-img is-hidden" alt="Listing photo" data-el="clueImage" />
                                <p class="tori-player-clue-desc is-hidden" data-el="clueDescription"></p>
                            </div>

                            <!-- Saved Guess Confirmation -->
                            <div class="tori-saved-box is-hidden" data-el="savedBox">
                                <span class="tori-saved-check">✓</span>
                                <div data-el="savedText">Saved 0 €</div>
                            </div>

                            <!-- Whole-Euro Guess Form (No cents) -->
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
                            <div class="tori-personal-actual">
                                Price: <strong data-el="resActualPrice">0 €</strong>
                            </div>
                            <div class="tori-personal-accuracy is-hidden" data-el="resAccuracyLabel"></div>
                            <div class="tori-personal-points-earned" data-el="resPointsEarned">+0 pts</div>
                            <div class="tori-personal-bonus-pill is-hidden" data-el="resClosestBonus"></div>
                        </div>

                        <div class="tori-own-guesses-card">
                            <div class="tori-own-guesses-grid" data-el="ownGuessesGrid"></div>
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

            resultsView: q('[data-el="resultsView"]'),
            resRoundLabel: q('[data-el="resRoundLabel"]'),
            resActualPrice: q('[data-el="resActualPrice"]'),
            resAccuracyLabel: q('[data-el="resAccuracyLabel"]'),
            resPointsEarned: q('[data-el="resPointsEarned"]'),
            resClosestBonus: q('[data-el="resClosestBonus"]'),
            ownGuessesGrid: q('[data-el="ownGuessesGrid"]'),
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

        if (state.phase === 'countdown')
        {
            this._stopSmoothTimer();
            this.els.countdownBox.classList.remove('is-hidden');
            this.els.guessingBody.classList.add('is-hidden');

            if (state.nextPhase === 'part1')
            {
                // Same timerless hint banner as Image / Description
                this.els.countdownRound.textContent = `Round ${state.currentRound}/${state.totalRounds}`;
                this.els.countdownRound.classList.remove('is-hidden');
                this.els.countdownLabel.textContent = 'Title';
                this.els.countdownLabel.classList.add('tori-countdown-label--hero');
                this.els.countdownNum.classList.add('is-hidden');
            }
            else
            {
                // Between parts of one round: NO timer number, just huge hint name
                const nextLabel = state.nextPhase === 'part3' ? 'Description' : 'Image';
                this.els.countdownRound.classList.add('is-hidden');
                this.els.countdownLabel.textContent = nextLabel;
                this.els.countdownLabel.classList.add('tori-countdown-label--hero');
                this.els.countdownNum.classList.add('is-hidden');
            }
            return;
        }

        this.els.countdownBox.classList.add('is-hidden');
        this.els.guessingBody.classList.remove('is-hidden');

        const phaseKey = `${state.currentRound}-${state.phase}`;
        if (this._lastPhaseKey !== phaseKey)
        {
            this._lastPhaseKey = phaseKey;
            this.els.priceInput.value = '';
            this.els.inputError.classList.add('is-hidden');
        }

        this.els.roundText.textContent = `${state.currentRound}/${state.totalRounds}`;
        this.els.phaseTitle.textContent = PLAYER_PHASE_TITLES[state.phase] || '';

        const sec = Math.max(0, state.timeRemainingSec ?? 0);
        this.els.timerValue.textContent = `${sec}s`;
        this.els.timerValue.classList.toggle('is-urgent', sec <= 5 && !state.paused);

        this._startSmoothTimer(state.timeRemainingMs, state.phaseDurationMs, state.paused);

        const listing = state.listing || {};
        this.els.clueHeadline.textContent = listing.headline || '';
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
            this.els.savedBox.classList.remove('is-hidden');
            this.els.savedText.textContent = `Saved ${savedVal} €`;
            this.els.submitGuessLabel.textContent = 'Update';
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
        this.els.resRoundLabel.textContent = `${state.currentRound}/${state.totalRounds}`;
        this.els.resTotalPoints.textContent = `${me.totalPoints} pts`;

        const autoSec = Math.max(0, state.timeRemainingSec ?? 0);
        this.els.resWaitingText.textContent = state.paused
            ? 'Waiting for next round (Paused)'
            : `Waiting for next round (${autoSec}s)`;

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
