import { renderRoundGuessGraph } from './RoundChart';

const PHASE_LABELS = {
    part1: { step: 1, title: 'Text' },
    part2: { step: 2, title: 'Image' },
    part3: { step: 3, title: 'Description' }
};

function escapeHtml (str)
{
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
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
        this._lastSummaryRound = null;
        this._stopSmoothTimer();
    }

    render (state)
    {
        if (!state || state.role !== 'host')
        {
            return;
        }

        this.show();

        this.els.roomCode.textContent = state.code || '---';
        this.els.roundBadge.textContent = state.phase === 'game_over'
            ? 'Final'
            : `${state.currentRound}/${state.totalRounds}`;

        const isGuessing = state.phase === 'part1' || state.phase === 'part2' || state.phase === 'part3';
        const isCountdown = state.phase === 'countdown';
        const isResults = state.phase === 'round_results';
        const isGameOver = state.phase === 'game_over';

        this.els.pauseBtn.classList.toggle('is-hidden', !(isGuessing || isCountdown));
        this.els.pauseBtn.textContent = state.paused ? '▶ Resume' : '⏸ Pause';
        this.els.pauseBtn.classList.toggle('is-paused', Boolean(state.paused));

        this.els.activeStage.classList.toggle('is-hidden', !(isGuessing || isCountdown));
        this.els.resultsStage.classList.toggle('is-hidden', !isResults);
        this.els.gameOverStage.classList.toggle('is-hidden', !isGameOver);

        if (isGuessing || isCountdown)
        {
            this._lastSummaryRound = null;
            this._renderTimedPhase(state);
        }
        else if (isResults)
        {
            this._stopSmoothTimer();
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
                    <div class="tori-brand" aria-label="ToriPeli Host">
                        <span class="tori-brand-tori">tori</span>
                        <span class="tori-brand-peli">Peli</span>
                        <span class="tori-host-chip">HOST</span>
                    </div>
                    <div class="tori-header-nav">
                        <span class="tori-nav-pill">Room <strong data-el="roomCode">---</strong></span>
                        <span class="tori-nav-pill" data-el="roundBadge">1/5</span>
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

                        <!-- 3-2-1 Countdown Banner between hints -->
                        <div class="tori-countdown-overlay is-hidden" data-el="countdownBox">
                            <span class="tori-countdown-label" data-el="countdownLabel">Next: Image</span>
                            <span class="tori-countdown-num" data-el="countdownNum">3</span>
                        </div>

                        <div data-el="activeListingWrap">
                            <div class="tori-phase-bar">
                                <span class="tori-phase-kicker" data-el="phaseTitle">Text</span>
                                <div class="tori-timer-box">
                                    <span class="tori-timer-value" data-el="timerValue">15s</span>
                                    <button type="button" class="tori-skip-btn" data-el="skipPhaseBtn">Skip →</button>
                                </div>
                            </div>

                            <div class="tori-timer-track">
                                <div class="tori-timer-fill" data-el="timerFill"></div>
                            </div>

                            <div class="tori-steps-row" data-el="phaseSteps">
                                <span class="tori-step-pill" data-step="1">Text</span>
                                <span class="tori-step-pill" data-step="2">Image</span>
                                <span class="tori-step-pill" data-step="3">Description</span>
                            </div>

                            <article class="tori-listing-card">
                                <h1 class="tori-listing-headline" data-el="listingHeadline">Headline</h1>

                                <div class="tori-listing-media is-hidden" data-el="listingImageWrap">
                                    <img class="tori-listing-img" alt="Listing photo" data-el="listingImage" />
                                </div>

                                <div class="tori-listing-desc-box is-hidden" data-el="listingDescWrap">
                                    <p class="tori-listing-desc" data-el="listingDescription"></p>
                                </div>
                            </article>
                        </div>
                    </section>

                    <aside class="tori-panel tori-sidebar-panel">
                        <div class="tori-sidebar-head">
                            <h2>Players</h2>
                            <span class="tori-player-count" data-el="guessedProgress">0 / 0</span>
                        </div>
                        <ul class="tori-rank-list" data-el="hostPlayerList"></ul>
                        <div class="tori-empty-players is-hidden" data-el="hostEmptyPlayers">
                            No players yet
                        </div>
                    </aside>
                </div>

                <!-- ROUND RESULTS (Large Graph + Scoreboard) -->
                <div class="tori-results-layout is-hidden" data-el="resultsStage">
                    <section class="tori-panel tori-reveal-banner">
                        <div class="tori-reveal-left">
                            <img class="tori-reveal-thumb" alt="Listing thumbnail" data-el="resultThumb" />
                            <div>
                                <div class="tori-reveal-kicker" data-el="resultRoundLabel">1/3</div>
                                <h1 class="tori-reveal-headline" data-el="resultHeadline">Listing Headline</h1>
                            </div>
                        </div>
                        <div class="tori-reveal-price-box">
                            <span class="tori-reveal-price-label">Price</span>
                            <span class="tori-reveal-price" data-el="resultActualPrice">0 €</span>
                        </div>
                    </section>

                    <section class="tori-panel tori-graph-panel">
                        <div data-el="roundChartContainer"></div>
                    </section>

                    <section class="tori-panel tori-scoreboard-panel">
                        <div class="tori-score-table-wrap" data-el="roundScoreboard"></div>
                    </section>

                    <div class="tori-results-footer">
                        <button type="button" class="tori-btn tori-btn--primary tori-btn--launch" data-el="nextRoundBtn">
                            Next Round →
                        </button>
                    </div>
                </div>

                <!-- FINAL GAME OVER STANDINGS -->
                <div class="tori-gameover-layout is-hidden" data-el="gameOverStage">
                    <section class="tori-panel tori-gameover-card">
                        <div class="tori-gameover-banner">
                            <h1>Final Scoreboard</h1>
                        </div>
                        <div class="tori-podium" data-el="finalPodium"></div>
                        <div class="tori-score-table-wrap" data-el="finalScoreboard"></div>
                        <div class="tori-gameover-actions">
                            <button type="button" class="tori-btn tori-btn--primary" data-el="playAgainBtn">
                                Play Again
                            </button>
                            <button type="button" class="tori-btn tori-btn--secondary" data-el="backToWaitingBtn">
                                Waiting Area
                            </button>
                        </div>
                    </section>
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
            roomCode: q('[data-el="roomCode"]'),
            roundBadge: q('[data-el="roundBadge"]'),
            pauseBtn: q('[data-el="pauseBtn"]'),
            closeRoomBtn: q('[data-el="closeRoomBtn"]'),

            activeStage: q('[data-el="activeStage"]'),
            pausedBanner: q('[data-el="pausedBanner"]'),
            countdownBox: q('[data-el="countdownBox"]'),
            countdownLabel: q('[data-el="countdownLabel"]'),
            countdownNum: q('[data-el="countdownNum"]'),
            activeListingWrap: q('[data-el="activeListingWrap"]'),

            phaseTitle: q('[data-el="phaseTitle"]'),
            timerValue: q('[data-el="timerValue"]'),
            timerFill: q('[data-el="timerFill"]'),
            skipPhaseBtn: q('[data-el="skipPhaseBtn"]'),
            phaseSteps: Array.from(this.root.querySelectorAll('[data-step]')),

            listingHeadline: q('[data-el="listingHeadline"]'),
            listingImageWrap: q('[data-el="listingImageWrap"]'),
            listingImage: q('[data-el="listingImage"]'),
            listingDescWrap: q('[data-el="listingDescWrap"]'),
            listingDescription: q('[data-el="listingDescription"]'),

            guessedProgress: q('[data-el="guessedProgress"]'),
            hostPlayerList: q('[data-el="hostPlayerList"]'),
            hostEmptyPlayers: q('[data-el="hostEmptyPlayers"]'),

            resultsStage: q('[data-el="resultsStage"]'),
            resultThumb: q('[data-el="resultThumb"]'),
            resultRoundLabel: q('[data-el="resultRoundLabel"]'),
            resultHeadline: q('[data-el="resultHeadline"]'),
            resultActualPrice: q('[data-el="resultActualPrice"]'),
            roundChartContainer: q('[data-el="roundChartContainer"]'),
            roundScoreboard: q('[data-el="roundScoreboard"]'),
            nextRoundBtn: q('[data-el="nextRoundBtn"]'),

            gameOverStage: q('[data-el="gameOverStage"]'),
            finalPodium: q('[data-el="finalPodium"]'),
            finalScoreboard: q('[data-el="finalScoreboard"]'),
            playAgainBtn: q('[data-el="playAgainBtn"]'),
            backToWaitingBtn: q('[data-el="backToWaitingBtn"]')
        };
    }

    _bindEvents ()
    {
        this.els.pauseBtn.addEventListener('click', () => this.roomManager.togglePause());
        this.els.skipPhaseBtn.addEventListener('click', () => this.roomManager.skipCurrentPhase());
        this.els.nextRoundBtn.addEventListener('click', () => this.roomManager.nextRound());
        this.els.playAgainBtn.addEventListener('click', () => this.roomManager.launchGame());
        this.els.backToWaitingBtn.addEventListener('click', () => this.roomManager.returnToLobby());
        this.els.closeRoomBtn.addEventListener('click', () =>
        {
            this.roomManager.leaveRoom(true);
            this.onCloseRoom();
        });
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

        if (state.phase === 'countdown')
        {
            this._stopSmoothTimer();
            this.els.countdownBox.classList.remove('is-hidden');
            this.els.activeListingWrap.classList.add('is-hidden');

            const nextLabel = state.nextPhase === 'part3' ? 'Description' : 'Image';
            this.els.countdownLabel.textContent = `Next: ${nextLabel}`;
            this.els.countdownNum.textContent = String(Math.max(1, state.timeRemainingSec || 1));
        }
        else
        {
            this.els.countdownBox.classList.add('is-hidden');
            this.els.activeListingWrap.classList.remove('is-hidden');

            const meta = PHASE_LABELS[state.phase] || PHASE_LABELS.part1;
            this.els.phaseTitle.textContent = meta.title;

            const sec = Math.max(0, state.timeRemainingSec ?? 0);
            this.els.timerValue.textContent = `${sec}s`;
            this.els.timerValue.classList.toggle('is-urgent', sec <= 5 && !state.paused);

            this._startSmoothTimer(state.timeRemainingMs, state.phaseDurationMs, state.paused);

            for (const stepEl of this.els.phaseSteps)
            {
                const stepNum = Number(stepEl.getAttribute('data-step'));
                stepEl.classList.toggle('is-active', stepNum === meta.step);
                stepEl.classList.toggle('is-done', stepNum < meta.step);
            }

            const listing = state.listing || {};
            this.els.listingHeadline.textContent = listing.headline || '';

            if (listing.image)
            {
                if (this.els.listingImage.getAttribute('src') !== listing.image)
                {
                    this.els.listingImage.src = listing.image;
                }
                this.els.listingImageWrap.classList.remove('is-hidden');
            }
            else
            {
                this.els.listingImageWrap.classList.add('is-hidden');
            }

            if (listing.description)
            {
                this.els.listingDescription.textContent = listing.description;
                this.els.listingDescWrap.classList.remove('is-hidden');
            }
            else
            {
                this.els.listingDescWrap.classList.add('is-hidden');
            }
        }

        // Players & live guessed status
        const players = state.players || [];
        this.els.guessedProgress.textContent = `${state.guessedCount || 0} / ${state.connectedCount || 0}`;
        this.els.hostEmptyPlayers.classList.toggle('is-hidden', players.length > 0);

        this.els.hostPlayerList.innerHTML = players.map((p) =>
        {
            const statusClass = !p.connected
                ? 'tori-guess-pill tori-guess-pill--offline'
                : (p.hasGuessed ? 'tori-guess-pill tori-guess-pill--done' : 'tori-guess-pill');
            const statusText = !p.connected
                ? 'offline'
                : (p.hasGuessed ? '✓' : '...');

            return `
                <li class="tori-rank-item ${p.hasGuessed ? 'is-guessed' : ''} ${!p.connected ? 'is-offline' : ''}">
                    <span class="tori-rank-num">#${p.rank}</span>
                    <div class="tori-rank-info">
                        <span class="tori-rank-name">${escapeHtml(p.name)}</span>
                        <span class="tori-rank-pts">${p.totalPoints} pts</span>
                    </div>
                    <span class="${statusClass}">${statusText}</span>
                </li>
            `;
        }).join('');
    }

    _renderRoundResults (state)
    {
        const summary = state.roundSummary;
        if (!summary)
        {
            return;
        }

        const listing = summary.listing || {};
        this.els.resultRoundLabel.textContent = `${summary.roundNumber}/${summary.totalRounds}`;
        this.els.resultHeadline.textContent = listing.headline || '';
        this.els.resultActualPrice.textContent = `${summary.actualPrice} €`;

        if (listing.image)
        {
            this.els.resultThumb.src = listing.image;
            this.els.resultThumb.classList.remove('is-hidden');
        }
        else
        {
            this.els.resultThumb.classList.add('is-hidden');
        }

        this.els.nextRoundBtn.textContent = summary.roundNumber >= summary.totalRounds
            ? 'Final Scoreboard →'
            : 'Next Round →';

        const summaryKey = `${summary.roundNumber}-${(summary.results || []).length}`;
        if (this._lastSummaryRound !== summaryKey)
        {
            this._lastSummaryRound = summaryKey;
            renderRoundGuessGraph(this.els.roundChartContainer, summary);
        }

        const rows = summary.results || [];
        if (rows.length === 0)
        {
            this.els.roundScoreboard.innerHTML = '<p class="tori-empty-players">No players</p>';
            return;
        }

        this.els.roundScoreboard.innerHTML = `
            <table class="tori-score-table tori-score-table--lg">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Player</th>
                        <th>Round</th>
                        <th>Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map((r, i) => `
                        <tr class="${!r.connected ? 'is-offline' : ''}">
                            <td class="tori-td-rank">${i + 1}</td>
                            <td class="tori-td-name">${escapeHtml(r.name)}</td>
                            <td class="tori-td-delta">+${r.pointsEarned}</td>
                            <td class="tori-td-total">${r.totalPoints} pts</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    }

    _renderGameOver (state)
    {
        const players = state.players || [];

        const top3 = players.slice(0, 3);
        const medals = ['🥇', '🥈', '🥉'];
        this.els.finalPodium.innerHTML = top3.length > 0
            ? top3.map((p, i) => `
                <div class="tori-podium-card tori-podium-card--${i + 1}">
                    <span class="tori-podium-medal">${medals[i]}</span>
                    <span class="tori-podium-name">${escapeHtml(p.name)}</span>
                    <span class="tori-podium-pts">${p.totalPoints} pts</span>
                </div>
            `).join('')
            : '<p class="tori-empty-players">No players</p>';

        this.els.finalScoreboard.innerHTML = players.length > 0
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
                        ${players.map((p) => `
                            <tr>
                                <td class="tori-td-rank">${p.rank}</td>
                                <td class="tori-td-name">${escapeHtml(p.name)}</td>
                                <td class="tori-td-total">${p.totalPoints} pts</td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            `
            : '';
    }
}
