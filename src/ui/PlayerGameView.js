import './game.css';

const PLAYER_PHASE_TITLES = {
    part1: 'Part 1 of 3 — Headline (15s)',
    part2: 'Part 2 of 3 — Photo Added (20s)',
    part3: 'Part 3 of 3 — Description Added (45s)'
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
        this._noticeTimer = null;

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
        }, 6000);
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
        this.els.roomCode.textContent = state.code || '---';

        const isTimed = state.phase === 'part1' || state.phase === 'part2' || state.phase === 'part3';
        const isResults = state.phase === 'round_results';
        const isGameOver = state.phase === 'game_over';

        this.els.activeView.classList.toggle('is-hidden', !isTimed);
        this.els.resultsView.classList.toggle('is-hidden', !isResults);
        this.els.gameOverView.classList.toggle('is-hidden', !isGameOver);

        if (isTimed)
        {
            this._renderTimedPhase(state, me);
        }
        else if (isResults)
        {
            this._lastPhaseKey = null;
            this._renderRoundResults(state, me);
        }
        else if (isGameOver)
        {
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
                    <div class="tori-brand" aria-label="ToriPeli">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                    </div>
                    <div class="tori-header-nav">
                        <span class="tori-nav-pill">
                            <span data-el="playerName">Player</span>
                            <strong>•</strong>
                            <strong data-el="playerPoints">0 pts</strong>
                        </span>
                        <button type="button" class="tori-header-btn" data-el="leaveBtn">Leave</button>
                    </div>
                </div>
            </header>

            <main class="tori-player-main">
                <div class="tori-player-card">
                    <div class="tori-notice-toast is-hidden" data-el="noticeBanner"></div>

                    <!-- TIMED GUESSING VIEW -->
                    <div class="tori-player-section is-hidden" data-el="activeView">
                        <div class="tori-paused-banner is-hidden" data-el="pausedBanner">
                            ⏸ Game Paused by Host
                        </div>

                        <div class="tori-player-round-bar">
                            <div>
                                <div class="tori-player-round-kicker">
                                    Room <span data-el="roomCode">---</span> • Round <span data-el="roundText">1 / 5</span>
                                </div>
                                <div class="tori-player-phase-title" data-el="phaseTitle">Part 1 of 3</div>
                            </div>
                            <div class="tori-timer-value tori-timer-value--sm" data-el="timerValue">15s</div>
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
                            <div data-el="savedText">Guess saved</div>
                        </div>

                        <!-- Keep Previous Guess Option (Part 2 & Part 3) -->
                        <div class="tori-keep-box is-hidden" data-el="keepBox">
                            <div class="tori-keep-info">
                                Previous guess: <strong data-el="prevGuessValue">0 €</strong>
                            </div>
                            <button type="button" class="tori-btn tori-btn--keep" data-el="keepBtn">
                                <span data-el="keepBtnLabel">Keep Guess (1.5× multiplier)</span>
                            </button>
                            <div class="tori-or-divider"><span>or enter a new guess</span></div>
                        </div>

                        <!-- Whole-Euro Guess Form (No cents) -->
                        <form class="tori-guess-form" data-el="guessForm" novalidate>
                            <label class="tori-label" for="toripeli-price-input">
                                <span data-el="inputLabel">Your price guess (whole euros, no cents)</span>
                            </label>
                            <div class="tori-euro-input-wrap">
                                <input
                                    id="toripeli-price-input"
                                    class="tori-input tori-input--euro"
                                    type="text"
                                    inputmode="numeric"
                                    pattern="[0-9]*"
                                    autocomplete="off"
                                    placeholder="e.g. 150"
                                    data-el="priceInput"
                                />
                                <span class="tori-euro-suffix">€</span>
                            </div>
                            <div class="tori-alert tori-alert--error is-hidden" data-el="inputError"></div>
                            <button type="submit" class="tori-btn tori-btn--primary tori-btn--launch" data-el="submitGuessBtn">
                                <span data-el="submitGuessLabel">Submit Guess</span>
                            </button>
                        </form>
                    </div>

                    <!-- PERSONAL ROUND RESULTS (Own points & guesses ONLY) -->
                    <div class="tori-player-section is-hidden" data-el="resultsView">
                        <div class="tori-personal-reveal">
                            <span class="tori-personal-kicker" data-el="resRoundLabel">Round 1 Result</span>
                            <div class="tori-personal-actual">
                                Actual Price: <strong data-el="resActualPrice">0 €</strong>
                            </div>
                            <div class="tori-personal-points-earned" data-el="resPointsEarned">+0 pts</div>
                            <div class="tori-personal-breakdown" data-el="resBreakdown"></div>
                        </div>

                        <div class="tori-own-guesses-card">
                            <h3>Your Guesses This Round</h3>
                            <div class="tori-own-guesses-grid" data-el="ownGuessesGrid"></div>
                        </div>

                        <div class="tori-own-total-bar">
                            <span>Your Total Points</span>
                            <strong data-el="resTotalPoints">0 pts</strong>
                        </div>

                        <div class="tori-waiting-banner">
                            <span class="tori-pulse-dot" aria-hidden="true"></span>
                            <span>Check the host screen for the graph &amp; scoreboard. Waiting for next round...</span>
                        </div>
                    </div>

                    <!-- PERSONAL GAME OVER (Own score & guesses ONLY) -->
                    <div class="tori-player-section is-hidden" data-el="gameOverView">
                        <div class="tori-personal-reveal">
                            <span class="tori-personal-kicker">Match Finished</span>
                            <h2 style="margin: 6px 0 4px;">Your Final Score</h2>
                            <div class="tori-personal-points-earned" data-el="finalMyPoints">0 pts</div>
                        </div>

                        <div class="tori-own-guesses-card">
                            <h3>Your Round Summary</h3>
                            <div class="tori-history-list" data-el="myHistoryList"></div>
                        </div>

                        <div class="tori-waiting-banner">
                            <span class="tori-pulse-dot" aria-hidden="true"></span>
                            <span>Waiting for host to play again or return to lobby...</span>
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
            playerName: q('[data-el="playerName"]'),
            playerPoints: q('[data-el="playerPoints"]'),
            leaveBtn: q('[data-el="leaveBtn"]'),
            noticeBanner: q('[data-el="noticeBanner"]'),

            activeView: q('[data-el="activeView"]'),
            pausedBanner: q('[data-el="pausedBanner"]'),
            roomCode: q('[data-el="roomCode"]'),
            roundText: q('[data-el="roundText"]'),
            phaseTitle: q('[data-el="phaseTitle"]'),
            timerValue: q('[data-el="timerValue"]'),
            timerFill: q('[data-el="timerFill"]'),

            clueHeadline: q('[data-el="clueHeadline"]'),
            clueImage: q('[data-el="clueImage"]'),
            clueDescription: q('[data-el="clueDescription"]'),

            savedBox: q('[data-el="savedBox"]'),
            savedText: q('[data-el="savedText"]'),

            keepBox: q('[data-el="keepBox"]'),
            prevGuessValue: q('[data-el="prevGuessValue"]'),
            keepBtn: q('[data-el="keepBtn"]'),
            keepBtnLabel: q('[data-el="keepBtnLabel"]'),

            guessForm: q('[data-el="guessForm"]'),
            inputLabel: q('[data-el="inputLabel"]'),
            priceInput: q('[data-el="priceInput"]'),
            inputError: q('[data-el="inputError"]'),
            submitGuessBtn: q('[data-el="submitGuessBtn"]'),
            submitGuessLabel: q('[data-el="submitGuessLabel"]'),

            resultsView: q('[data-el="resultsView"]'),
            resRoundLabel: q('[data-el="resRoundLabel"]'),
            resActualPrice: q('[data-el="resActualPrice"]'),
            resPointsEarned: q('[data-el="resPointsEarned"]'),
            resBreakdown: q('[data-el="resBreakdown"]'),
            ownGuessesGrid: q('[data-el="ownGuessesGrid"]'),
            resTotalPoints: q('[data-el="resTotalPoints"]'),

            gameOverView: q('[data-el="gameOverView"]'),
            finalMyPoints: q('[data-el="finalMyPoints"]'),
            myHistoryList: q('[data-el="myHistoryList"]')
        };
    }

    _bindEvents ()
    {
        this.els.leaveBtn.addEventListener('click', () =>
        {
            this.roomManager.leaveRoom(true);
            this.onLeaveRoom();
        });

        // Whole euros only — strip decimals, commas, letters, minus signs
        this.els.priceInput.addEventListener('input', () =>
        {
            const digitsOnly = this.els.priceInput.value.replace(/\D/g, '').slice(0, 7);
            if (this.els.priceInput.value !== digitsOnly)
            {
                this.els.priceInput.value = digitsOnly;
            }
            this.els.inputError.classList.add('is-hidden');
        });

        this.els.keepBtn.addEventListener('click', () =>
        {
            this.els.inputError.classList.add('is-hidden');
            this.roomManager.keepGuess();
        });

        this.els.guessForm.addEventListener('submit', (event) =>
        {
            event.preventDefault();
            const raw = this.els.priceInput.value.trim();
            if (!/^\d+$/.test(raw))
            {
                this.els.inputError.textContent = 'Enter a whole euro price (numbers only, no cents).';
                this.els.inputError.classList.remove('is-hidden');
                this.els.priceInput.focus();
                return;
            }
            this.els.inputError.classList.add('is-hidden');
            this.roomManager.submitGuess(Number.parseInt(raw, 10));
        });
    }

    _renderTimedPhase (state, me)
    {
        const phaseKey = `${state.currentRound}-${state.phase}`;
        if (this._lastPhaseKey !== phaseKey)
        {
            this._lastPhaseKey = phaseKey;
            this.els.priceInput.value = '';
            this.els.inputError.classList.add('is-hidden');
        }

        this.els.pausedBanner.classList.toggle('is-hidden', !state.paused);
        this.els.roundText.textContent = `${state.currentRound} / ${state.totalRounds}`;
        this.els.phaseTitle.textContent = PLAYER_PHASE_TITLES[state.phase] || '';

        const sec = Math.max(0, state.timeRemainingSec ?? 0);
        const total = Math.max(1, state.phaseDurationSec || 1);
        const pct = Math.max(0, Math.min(100, (sec / total) * 100));

        this.els.timerValue.textContent = `${sec}s`;
        this.els.timerValue.classList.toggle('is-urgent', sec <= 5 && !state.paused);
        this.els.timerFill.style.width = `${pct}%`;

        // Listing clue visible so far
        const listing = state.listing || {};
        this.els.clueHeadline.textContent = listing.headline || '';

        if (listing.image)
        {
            if (this.els.clueImage.getAttribute('src') !== listing.image)
            {
                this.els.clueImage.src = listing.image;
            }
            this.els.clueImage.classList.remove('is-hidden');
        }
        else
        {
            this.els.clueImage.classList.add('is-hidden');
        }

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
        this.els.keepBtn.disabled = disabled;

        // Show Keep button in Part 2 & Part 3 when a previous guess exists
        let prevGuess = null;
        let nextMultiplierLabel = '1.5×';
        if (state.phase === 'part2' && cr.part1 !== null && cr.part1 !== undefined)
        {
            prevGuess = cr.part1;
            nextMultiplierLabel = '1.5×';
        }
        else if (state.phase === 'part3')
        {
            const candidate = cr.part2 ?? cr.part1;
            if (candidate !== null && candidate !== undefined)
            {
                prevGuess = candidate;
                nextMultiplierLabel = cr.keptPart2 ? '2.25× total (1.5× + 1.5×)' : '1.5×';
            }
        }

        if (prevGuess !== null)
        {
            this.els.keepBox.classList.remove('is-hidden');
            this.els.prevGuessValue.textContent = `${prevGuess} €`;
            this.els.keepBtnLabel.textContent = `Keep ${prevGuess} € (${nextMultiplierLabel})`;
        }
        else
        {
            this.els.keepBox.classList.add('is-hidden');
        }

        // Current saved guess status
        let savedVal = null;
        let keptNow = false;
        if (state.phase === 'part1' && cr.part1Submitted)
        {
            savedVal = cr.part1;
        }
        else if (state.phase === 'part2' && cr.part2Submitted)
        {
            savedVal = cr.part2;
            keptNow = Boolean(cr.keptPart2);
        }
        else if (state.phase === 'part3' && cr.part3Submitted)
        {
            savedVal = cr.part3;
            keptNow = Boolean(cr.keptPart3);
        }

        if (savedVal !== null)
        {
            this.els.savedBox.classList.remove('is-hidden');
            const multTag = keptNow
                ? (state.phase === 'part3' && cr.keptPart2 ? ' • Kept (2.25× multiplier!)' : ' • Kept (1.5× multiplier!)')
                : '';
            this.els.savedText.textContent = `Saved: ${savedVal} €${multTag} — you can still update until time runs out.`;
            this.els.submitGuessLabel.textContent = 'Update Guess';
        }
        else
        {
            this.els.savedBox.classList.add('is-hidden');
            this.els.submitGuessLabel.textContent = prevGuess !== null ? 'Submit New Guess' : 'Submit Guess';
        }
    }

    _renderRoundResults (state, me)
    {
        const res = me.lastRoundResult;
        this.els.resRoundLabel.textContent = `Round ${state.currentRound} of ${state.totalRounds} Result`;
        this.els.resTotalPoints.textContent = `${me.totalPoints} pts`;

        if (!res)
        {
            this.els.resActualPrice.textContent = state.listing?.price != null ? `${state.listing.price} €` : '—';
            this.els.resPointsEarned.textContent = '+0 pts';
            this.els.resBreakdown.textContent = 'You joined after this round finished.';
            this.els.ownGuessesGrid.innerHTML = '<div class="tori-own-guess-cell"><span>No guesses submitted</span></div>';
            return;
        }

        this.els.resActualPrice.textContent = `${res.actualPrice} €`;
        this.els.resPointsEarned.textContent = `+${res.pointsEarned} pts`;

        if (res.finalGuess === null)
        {
            this.els.resBreakdown.textContent = 'No guess submitted this round.';
        }
        else
        {
            const multPart = res.multiplier > 1 ? ` × ${res.multiplier} keep bonus` : '';
            this.els.resBreakdown.textContent = `Final guess ${res.finalGuess} € (${res.percentOff}% off) • Base ${res.basePoints} pts${multPart}`;
        }

        const fmt = (v) => (v !== null && v !== undefined ? `${v} €` : '—');
        this.els.ownGuessesGrid.innerHTML = `
            <div class="tori-own-guess-cell">
                <span class="tori-own-guess-label">Part 1 (Headline)</span>
                <strong class="tori-own-guess-val">${fmt(res.part1)}</strong>
            </div>
            <div class="tori-own-guess-cell">
                <span class="tori-own-guess-label">Part 2 (+ Image)</span>
                <strong class="tori-own-guess-val">${fmt(res.part2)}${res.keptPart2 ? ' <em>(kept)</em>' : ''}</strong>
            </div>
            <div class="tori-own-guess-cell">
                <span class="tori-own-guess-label">Part 3 (+ Desc)</span>
                <strong class="tori-own-guess-val">${fmt(res.part3)}${res.keptPart3 ? ' <em>(kept)</em>' : ''}</strong>
            </div>
        `;
    }

    _renderGameOver (_state, me)
    {
        this.els.finalMyPoints.textContent = `${me.totalPoints} pts`;
        const history = me.history || [];

        if (history.length === 0)
        {
            this.els.myHistoryList.innerHTML = '<p class="tori-empty-players">No rounds played.</p>';
            return;
        }

        const fmt = (v) => (v !== null && v !== undefined ? `${v} €` : '—');
        this.els.myHistoryList.innerHTML = history.map((h) => `
            <div class="tori-history-row">
                <div>
                    <div class="tori-history-title">Round ${h.roundNumber}: ${escapeHtml(h.headline)}</div>
                    <div class="tori-history-sub">
                        Your guesses: ${fmt(h.part1)} → ${fmt(h.part2)} → ${fmt(h.part3)} • Actual: ${h.actualPrice} €
                    </div>
                </div>
                <span class="tori-history-pts">+${h.pointsEarned} pts</span>
            </div>
        `).join('');
    }
}
