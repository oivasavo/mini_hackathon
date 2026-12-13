import { renderRoundGuessGraph } from './RoundChart';

const PHASE_META = {
    part1: { step: 1, title: 'Part 1 of 3 — Headline Only', subtitle: 'Players guess the price from the headline alone (no cents).' },
    part2: { step: 2, title: 'Part 2 of 3 — Photo Revealed', subtitle: 'Keep Part 1 guess for a 1.5× multiplier, or enter a new guess.' },
    part3: { step: 3, title: 'Part 3 of 3 — Description Revealed', subtitle: 'Keep previous guess for another 1.5× multiplier, or submit a final guess.' }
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
            ? `Final Results (${state.totalRounds} rounds)`
            : `Round ${state.currentRound} / ${state.totalRounds}`;

        const isTimed = state.phase === 'part1' || state.phase === 'part2' || state.phase === 'part3';
        const isResults = state.phase === 'round_results';
        const isGameOver = state.phase === 'game_over';

        this.els.pauseBtn.classList.toggle('is-hidden', !isTimed);
        this.els.pauseBtn.textContent = state.paused ? '▶ Resume' : '⏸ Pause';
        this.els.pauseBtn.classList.toggle('is-paused', Boolean(state.paused));

        this.els.activeStage.classList.toggle('is-hidden', !isTimed);
        this.els.resultsStage.classList.toggle('is-hidden', !isResults);
        this.els.gameOverStage.classList.toggle('is-hidden', !isGameOver);

        if (isTimed)
        {
            this._lastSummaryRound = null;
            this._renderTimedPhase(state);
        }
        else if (isResults)
        {
            this._renderRoundResults(state);
        }
        else if (isGameOver)
        {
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
                        <span class="tori-nav-pill" data-el="roundBadge">Round 1 / 5</span>
                        <button type="button" class="tori-header-btn" data-el="pauseBtn">⏸ Pause</button>
                        <button type="button" class="tori-header-btn tori-header-btn--danger" data-el="closeRoomBtn">Close Room</button>
                    </div>
                </div>
            </header>

            <main class="tori-host-main">
                <!-- ACTIVE TIMED ROUND (Parts 1, 2, 3) -->
                <div class="tori-host-grid is-hidden" data-el="activeStage">
                    <section class="tori-panel tori-listing-panel">
                        <div class="tori-paused-banner is-hidden" data-el="pausedBanner">
                            ⏸ GAME PAUSED — Countdown stopped and player inputs locked
                        </div>

                        <div class="tori-phase-bar">
                            <div class="tori-phase-copy">
                                <span class="tori-phase-kicker" data-el="phaseTitle">Part 1 of 3</span>
                                <p class="tori-phase-sub" data-el="phaseSubtitle"></p>
                            </div>
                            <div class="tori-timer-box">
                                <span class="tori-timer-value" data-el="timerValue">15s</span>
                                <button type="button" class="tori-skip-btn" data-el="skipPhaseBtn">Skip Part →</button>
                            </div>
                        </div>

                        <div class="tori-timer-track">
                            <div class="tori-timer-fill" data-el="timerFill"></div>
                        </div>

                        <div class="tori-steps-row" data-el="phaseSteps">
                            <span class="tori-step-pill" data-step="1">1. Headline (15s)</span>
                            <span class="tori-step-pill" data-step="2">2. + Image (20s)</span>
                            <span class="tori-step-pill" data-step="3">3. + Description (45s)</span>
                        </div>

                        <article class="tori-listing-card">
                            <div class="tori-listing-meta">
                                <span class="tori-cat-tag" data-el="listingCategory">Category</span>
                                <span class="tori-loc-tag" data-el="listingLocation">Location</span>
                            </div>

                            <h1 class="tori-listing-headline" data-el="listingHeadline">Headline</h1>

                            <div class="tori-listing-media" data-el="listingImageWrap">
                                <img class="tori-listing-img is-hidden" alt="Listing photo" data-el="listingImage" />
                                <div class="tori-locked-clue" data-el="imageLocked">
                                    Photo reveals in Part 2...
                                </div>
                            </div>

                            <div class="tori-listing-desc-box">
                                <div class="tori-desc-label">Listing Description</div>
                                <p class="tori-listing-desc is-hidden" data-el="listingDescription"></p>
                                <div class="tori-locked-clue tori-locked-clue--sm" data-el="descLocked">
                                    Description reveals in Part 3...
                                </div>
                            </div>
                        </article>
                    </section>

                    <aside class="tori-panel tori-sidebar-panel">
                        <div class="tori-sidebar-head">
                            <h2>Players &amp; Rankings</h2>
                            <span class="tori-player-count" data-el="guessedProgress">0 / 0 guessed</span>
                        </div>
                        <p class="tori-sidebar-note">Late joiners can still enter room <strong data-el="sidebarRoomCode">---</strong> mid-game.</p>
                        <ul class="tori-rank-list" data-el="hostPlayerList"></ul>
                        <div class="tori-empty-players is-hidden" data-el="hostEmptyPlayers">
                            No players in this room yet.
                        </div>
                    </aside>
                </div>

                <!-- ROUND RESULTS (Graph + Points Distributed + Scoreboard) -->
                <div class="tori-results-layout is-hidden" data-el="resultsStage">
                    <section class="tori-panel tori-reveal-banner">
                        <div class="tori-reveal-left">
                            <img class="tori-reveal-thumb" alt="Listing thumbnail" data-el="resultThumb" />
                            <div>
                                <div class="tori-reveal-kicker" data-el="resultRoundLabel">Round 1 Complete</div>
                                <h1 class="tori-reveal-headline" data-el="resultHeadline">Listing Headline</h1>
                            </div>
                        </div>
                        <div class="tori-reveal-price-box">
                            <span class="tori-reveal-price-label">Actual Price</span>
                            <span class="tori-reveal-price" data-el="resultActualPrice">0 €</span>
                        </div>
                    </section>

                    <div class="tori-results-columns">
                        <section class="tori-panel">
                            <div class="tori-panel-head">
                                <h2>Guesses Across Parts 1, 2 &amp; 3</h2>
                                <span class="tori-panel-hint">Compared to right answer</span>
                            </div>
                            <div data-el="roundChartContainer"></div>
                        </section>

                        <section class="tori-panel">
                            <div class="tori-panel-head">
                                <h2>Total Scoreboard</h2>
                                <span class="tori-panel-hint">Points distributed</span>
                            </div>
                            <div class="tori-score-table-wrap" data-el="roundScoreboard"></div>
                        </section>
                    </div>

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
                            <span class="tori-gameover-kicker">Match Finished</span>
                            <h1>Final Scoreboard</h1>
                        </div>
                        <div class="tori-podium" data-el="finalPodium"></div>
                        <div class="tori-score-table-wrap" data-el="finalScoreboard"></div>
                        <div class="tori-gameover-actions">
                            <button type="button" class="tori-btn tori-btn--primary" data-el="playAgainBtn">
                                Play Again
                            </button>
                            <button type="button" class="tori-btn tori-btn--secondary" data-el="backToWaitingBtn">
                                Back to Waiting Area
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
            phaseTitle: q('[data-el="phaseTitle"]'),
            phaseSubtitle: q('[data-el="phaseSubtitle"]'),
            timerValue: q('[data-el="timerValue"]'),
            timerFill: q('[data-el="timerFill"]'),
            skipPhaseBtn: q('[data-el="skipPhaseBtn"]'),
            phaseSteps: Array.from(this.root.querySelectorAll('[data-step]')),

            listingCategory: q('[data-el="listingCategory"]'),
            listingLocation: q('[data-el="listingLocation"]'),
            listingHeadline: q('[data-el="listingHeadline"]'),
            listingImage: q('[data-el="listingImage"]'),
            imageLocked: q('[data-el="imageLocked"]'),
            listingDescription: q('[data-el="listingDescription"]'),
            descLocked: q('[data-el="descLocked"]'),

            guessedProgress: q('[data-el="guessedProgress"]'),
            sidebarRoomCode: q('[data-el="sidebarRoomCode"]'),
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

    _renderTimedPhase (state)
    {
        const meta = PHASE_META[state.phase] || PHASE_META.part1;
        this.els.pausedBanner.classList.toggle('is-hidden', !state.paused);
        this.els.phaseTitle.textContent = meta.title;
        this.els.phaseSubtitle.textContent = meta.subtitle;

        const sec = Math.max(0, state.timeRemainingSec ?? 0);
        const total = Math.max(1, state.phaseDurationSec || 1);
        const pct = Math.max(0, Math.min(100, (sec / total) * 100));

        this.els.timerValue.textContent = `${sec}s`;
        this.els.timerValue.classList.toggle('is-urgent', sec <= 5 && !state.paused);
        this.els.timerFill.style.width = `${pct}%`;

        for (const stepEl of this.els.phaseSteps)
        {
            const stepNum = Number(stepEl.getAttribute('data-step'));
            stepEl.classList.toggle('is-active', stepNum === meta.step);
            stepEl.classList.toggle('is-done', stepNum < meta.step);
        }

        const listing = state.listing || {};
        this.els.listingCategory.textContent = listing.category || 'Tori';
        this.els.listingLocation.textContent = listing.location || 'Finland';
        this.els.listingHeadline.textContent = listing.headline || '';

        if (listing.image)
        {
            if (this.els.listingImage.getAttribute('src') !== listing.image)
            {
                this.els.listingImage.src = listing.image;
            }
            this.els.listingImage.classList.remove('is-hidden');
            this.els.imageLocked.classList.add('is-hidden');
        }
        else
        {
            this.els.listingImage.classList.add('is-hidden');
            this.els.imageLocked.classList.remove('is-hidden');
        }

        if (listing.description)
        {
            this.els.listingDescription.textContent = listing.description;
            this.els.listingDescription.classList.remove('is-hidden');
            this.els.descLocked.classList.add('is-hidden');
        }
        else
        {
            this.els.listingDescription.classList.add('is-hidden');
            this.els.descLocked.classList.remove('is-hidden');
        }

        // Players & live guessed status
        const players = state.players || [];
        this.els.sidebarRoomCode.textContent = state.code || '---';
        this.els.guessedProgress.textContent = `${state.guessedCount || 0} / ${state.connectedCount || 0} guessed`;
        this.els.hostEmptyPlayers.classList.toggle('is-hidden', players.length > 0);

        this.els.hostPlayerList.innerHTML = players.map((p) =>
        {
            const statusClass = !p.connected
                ? 'tori-guess-pill tori-guess-pill--offline'
                : (p.hasGuessed ? 'tori-guess-pill tori-guess-pill--done' : 'tori-guess-pill');
            const statusText = !p.connected
                ? 'offline'
                : (p.hasGuessed ? '✓ Guessed' : 'Thinking...');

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
        this.els.resultRoundLabel.textContent = `Round ${summary.roundNumber} of ${summary.totalRounds} Complete`;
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
            ? 'Show Final Scoreboard →'
            : `Start Round ${summary.roundNumber + 1} →`;

        // Render SVG guess graph once per round results view (or if player count changes)
        const summaryKey = `${summary.roundNumber}-${(summary.results || []).length}`;
        if (this._lastSummaryRound !== summaryKey)
        {
            this._lastSummaryRound = summaryKey;
            renderRoundGuessGraph(this.els.roundChartContainer, summary);
        }

        // Render total scoreboard + round points distributed
        const rows = summary.results || [];
        if (rows.length === 0)
        {
            this.els.roundScoreboard.innerHTML = '<p class="tori-empty-players">No players in this round.</p>';
            return;
        }

        const fmtGuess = (v) => (v !== null && v !== undefined ? `${v} €` : '—');
        const fmtErr = (e) => (e !== null && e !== undefined ? `${e}% off` : 'No guess');

        this.els.roundScoreboard.innerHTML = `
            <table class="tori-score-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Player</th>
                        <th>Final Guess</th>
                        <th>Round</th>
                        <th>Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map((r, i) => `
                        <tr class="${!r.connected ? 'is-offline' : ''}">
                            <td class="tori-td-rank">${i + 1}</td>
                            <td>
                                <div class="tori-td-name">${escapeHtml(r.name)}</div>
                                <div class="tori-td-sub">${fmtErr(r.percentOff)}${r.multiplier > 1 ? ` • ×${r.multiplier}` : ''}</div>
                            </td>
                            <td>${fmtGuess(r.finalGuess)}</td>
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
            : '<p class="tori-empty-players">No players finished this match.</p>';

        this.els.finalScoreboard.innerHTML = players.length > 0
            ? `
                <table class="tori-score-table">
                    <thead>
                        <tr>
                            <th>Rank</th>
                            <th>Player</th>
                            <th>Total Points</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${players.map((p) => `
                            <tr>
                                <td class="tori-td-rank">#${p.rank}</td>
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
