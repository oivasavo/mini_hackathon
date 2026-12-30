import { getCharacterColor, renderQuiplashAvatarHtml } from '../data/characters';

const PLAYER_PALETTE = [
    '#e6323b',
    '#2563eb',
    '#7c3aed',
    '#d97706',
    '#0d9488',
    '#db2777',
    '#4f46e5',
    '#ea580c',
    '#0891b2',
    '#65a30d'
];

function escapeHtml (str)
{
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function niceCeiling (value)
{
    if (value <= 10)
    {
        return 10;
    }
    const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
    const normalized = value / magnitude;
    let step;
    if (normalized <= 1.2) step = 1.2;
    else if (normalized <= 1.5) step = 1.5;
    else if (normalized <= 2) step = 2;
    else if (normalized <= 2.5) step = 2.5;
    else if (normalized <= 3) step = 3;
    else if (normalized <= 4) step = 4;
    else if (normalized <= 5) step = 5;
    else if (normalized <= 6) step = 6;
    else if (normalized <= 8) step = 8;
    else step = 10;
    return Math.ceil(step * magnitude);
}

/**
 * Large, high-visibility SVG graph of all players' guesses across
 * Text (Part 1), Image (Part 2), and Description (Part 3) + Right Answer line.
 */
export function renderRoundGuessGraph (container, roundSummary)
{
    if (!container || !roundSummary)
    {
        return;
    }

    const results = roundSummary.results || [];
    const actualPrice = Number(roundSummary.actualPrice || 0);

    const allValues = [actualPrice];
    for (const r of results)
    {
        if (r.part1 !== null && r.part1 !== undefined) allValues.push(r.part1);
        if (r.part2 !== null && r.part2 !== undefined) allValues.push(r.part2);
        if (r.part3 !== null && r.part3 !== undefined) allValues.push(r.part3);
    }

    const rawMax = Math.max(...allValues, 10);
    const yMax = niceCeiling(rawMax * 1.16);
    const yMin = 0;

    const width = 980;
    const height = 470;
    const padLeft = 96;
    const padRight = 46;
    const padTop = 38;
    const padBottom = 56;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const partXs = [
        padLeft + plotW * 0.14,
        padLeft + plotW * 0.50,
        padLeft + plotW * 0.86
    ];

    const yFor = (val) =>
    {
        const clamped = Math.max(yMin, Math.min(yMax, val));
        const ratio = (clamped - yMin) / (yMax - yMin || 1);
        return padTop + plotH * (1 - ratio);
    };

    // Horizontal grid lines & Y-axis labels
    const tickCount = 4;
    let gridSvg = '';
    for (let i = 0; i <= tickCount; i += 1)
    {
        const val = Math.round((yMax / tickCount) * i);
        const y = yFor(val);
        gridSvg += `
            <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="#f0dfe1" stroke-width="1.5" />
            <text x="${padLeft - 14}" y="${y + 6}" text-anchor="end" font-size="17" font-weight="700" fill="#5c6670">${val} €</text>
        `;
    }

    // Vertical part guides & X-axis labels
    const partLabels = ['Title', 'Image', 'Description'];
    let xGuidesSvg = '';
    partXs.forEach((x, idx) =>
    {
        xGuidesSvg += `
            <line x1="${x}" y1="${padTop}" x2="${x}" y2="${padTop + plotH}" stroke="#f5e3e5" stroke-width="2" stroke-dasharray="6 6" />
            <text x="${x}" y="${height - 16}" text-anchor="middle" font-size="19" font-weight="900" fill="#1f2429">${partLabels[idx]}</text>
        `;
    });

    // Actual Price green dashed reference line
    const actualY = yFor(actualPrice);
    const labelY = Math.max(6, actualY - 34);
    const actualLineSvg = `
        <line x1="${padLeft}" y1="${actualY}" x2="${width - padRight}" y2="${actualY}"
              stroke="#15803d" stroke-width="4" stroke-dasharray="10 7" />
        <rect x="${width - padRight - 186}" y="${labelY}" width="184" height="28" rx="14" fill="#15803d" />
        <text x="${width - padRight - 94}" y="${labelY + 19}" text-anchor="middle"
              font-size="15" font-weight="900" fill="#ffffff">Answer: ${actualPrice} €</text>
    `;

    // Player polylines & points
    let seriesSvg = '';
    const count = results.length;

    results.forEach((row, index) =>
    {
        const color = row.characterId
            ? getCharacterColor(row.characterId)
            : PLAYER_PALETTE[index % PLAYER_PALETTE.length];
        const jitter = count > 1 ? ((index - (count - 1) / 2) * Math.min(11, 36 / count)) : 0;

        const pts = [];
        const rawVals = [row.part1, row.part2, row.part3];
        rawVals.forEach((val, pIdx) =>
        {
            if (val !== null && val !== undefined)
            {
                pts.push({
                    x: partXs[pIdx] + jitter,
                    y: yFor(val),
                    val
                });
            }
        });

        if (pts.length >= 2)
        {
            const poly = pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
            seriesSvg += `<polyline points="${poly}" fill="none" stroke="${color}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.92" />`;
        }

        for (const pt of pts)
        {
            seriesSvg += `
                <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="8.5" fill="${color}" stroke="#ffffff" stroke-width="2.5" />
            `;
        }
    });

    const legendItems = results.map((row, index) =>
    {
        const color = row.characterId
            ? getCharacterColor(row.characterId)
            : PLAYER_PALETTE[index % PLAYER_PALETTE.length];
        const mood = row.pointsEarned >= 75 ? 'happy' : (row.pointsEarned === 0 ? 'sad' : 'idle');
        const avatarHtml = renderQuiplashAvatarHtml(row.characterId, { mood, size: 'xs' });
        const fmt = (v) => (v !== null && v !== undefined ? `${v}€` : '—');
        const accHtml = row.accuracyLabel
            ? `<span class="tori-legend-path">(${escapeHtml(row.accuracyLabel)})</span>`
            : '';
        const bonusHtml = row.closestBonusPoints > 0
            ? `<span class="tori-closest-badge">🏆 +${row.closestBonusPoints}</span>`
            : '';
        return `
            <div class="tori-chart-legend-item">
                ${avatarHtml}
                <span class="tori-legend-swatch" style="background: ${color};"></span>
                <span class="tori-legend-name">${escapeHtml(row.name)}</span>
                <span class="tori-legend-path">${fmt(row.part1)} → ${fmt(row.part2)} → ${fmt(row.part3)}</span>
                ${accHtml}
                ${bonusHtml}
                <span class="tori-legend-pts">+${row.pointsEarned}</span>
            </div>
        `;
    }).join('');

    const emptyNotice = results.length === 0
        ? '<p class="tori-empty-players">No guesses this round.</p>'
        : '';

    container.innerHTML = `
        <div class="tori-chart-wrap">
            <svg class="tori-chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Player guesses graph">
                <rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" rx="10" fill="#fffafa" />
                ${gridSvg}
                ${xGuidesSvg}
                ${actualLineSvg}
                ${seriesSvg}
            </svg>
        </div>
        ${emptyNotice}
        <div class="tori-chart-legend">${legendItems}</div>
    `;
}

/**
 * Cumulative points progress graph across rounds for the Final Scoreboard tab.
 * Shows each player's total points trajectory from Start (0) through each round,
 * with interactive player highlight to inspect per-round +delta point changes.
 */
export function renderPointProgressGraph (container, pointProgress)
{
    if (!container)
    {
        return;
    }

    const totalRounds = Number(pointProgress?.totalRounds || 0);
    const series = Array.isArray(pointProgress?.series) ? pointProgress.series : [];

    if (series.length === 0 || totalRounds <= 0)
    {
        container.innerHTML = '<p class="tori-empty-players">No player progress data yet.</p>';
        return;
    }

    let maxPts = 0;
    for (const player of series)
    {
        for (const pt of (player.points || []))
        {
            if (pt.total > maxPts)
            {
                maxPts = pt.total;
            }
        }
    }

    const yMax = niceCeiling(Math.max(maxPts * 1.15, 100));
    const yMin = 0;

    const width = 980;
    const height = 470;
    const padLeft = 88;
    const padRight = 108;
    const padTop = 42;
    const padBottom = 56;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const xForRound = (roundIdx) => padLeft + (plotW * roundIdx) / totalRounds;
    const yForPts = (val) =>
    {
        const clamped = Math.max(yMin, Math.min(yMax, val));
        const ratio = (clamped - yMin) / (yMax - yMin || 1);
        return padTop + plotH * (1 - ratio);
    };

    // Horizontal gridlines & Y-axis labels
    const tickCount = 4;
    let gridSvg = '';
    for (let i = 0; i <= tickCount; i += 1)
    {
        const val = Math.round((yMax / tickCount) * i);
        const y = yForPts(val);
        gridSvg += `
            <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="#f0dfe1" stroke-width="1.5" />
            <text x="${padLeft - 12}" y="${y + 6}" text-anchor="end" font-size="16" font-weight="700" fill="#5c6670">${val} pts</text>
        `;
    }

    // Vertical round guides & X-axis labels
    let xGuidesSvg = '';
    for (let r = 0; r <= totalRounds; r += 1)
    {
        const x = xForRound(r);
        const label = r === 0 ? 'Start' : `R${r}`;
        if (r > 0)
        {
            xGuidesSvg += `<line x1="${x}" y1="${padTop}" x2="${x}" y2="${padTop + plotH}" stroke="#f5e3e5" stroke-width="1.8" stroke-dasharray="6 6" />`;
        }
        xGuidesSvg += `<text x="${x}" y="${height - 16}" text-anchor="middle" font-size="17" font-weight="900" fill="#1f2429">${label}</text>`;
    }

    // Compute collision-free Y positions for right-hand final score labels
    const endLabels = series.map((player, index) =>
    {
        const lastPt = (player.points && player.points.length > 0)
            ? player.points[player.points.length - 1]
            : { total: player.totalPoints || 0 };
        return {
            index,
            id: player.id,
            y: yForPts(lastPt.total),
            total: lastPt.total
        };
    }).sort((a, b) => a.y - b.y);

    const minLabelGap = Math.max(15, Math.min(22, Math.floor(plotH / Math.max(1, endLabels.length))));
    for (let i = 1; i < endLabels.length; i += 1)
    {
        if (endLabels[i].y - endLabels[i - 1].y < minLabelGap)
        {
            endLabels[i].y = endLabels[i - 1].y + minLabelGap;
        }
    }
    const maxLabelY = padTop + plotH - 4;
    if (endLabels.length > 0 && endLabels[endLabels.length - 1].y > maxLabelY)
    {
        const shift = endLabels[endLabels.length - 1].y - maxLabelY;
        for (const item of endLabels)
        {
            item.y -= shift;
        }
        for (let i = 0; i < endLabels.length; i += 1)
        {
            const minAllowed = padTop + 10 + i * minLabelGap;
            if (endLabels[i].y < minAllowed)
            {
                endLabels[i].y = minAllowed;
            }
        }
    }
    const endLabelYById = new Map(endLabels.map((l) => [l.id, l.y]));

    // Group players sharing identical scores at a round so overlapping lines get a tiny visible separation
    const overlapOffsetByKey = new Map();
    for (let r = 1; r <= totalRounds; r += 1)
    {
        const byScore = new Map();
        for (const player of series)
        {
            const pt = (player.points || []).find((entry) => entry.round === r);
            if (!pt) continue;
            const key = String(pt.total);
            if (!byScore.has(key)) byScore.set(key, []);
            byScore.get(key).push(player.id);
        }
        for (const ids of byScore.values())
        {
            if (ids.length <= 1) continue;
            const step = Math.min(3.5, 14 / ids.length);
            ids.forEach((id, i) =>
            {
                const offset = (i - (ids.length - 1) / 2) * step;
                overlapOffsetByKey.set(`${id}:${r}`, offset);
            });
        }
    }

    const showDeltaAlways = series.length <= 2;

    // Render lower-ranked players first so #1 leader sits cleanly on top
    const drawOrder = series.map((player, index) => ({ player, index })).reverse();
    let seriesSvg = '';

    for (const { player, index } of drawOrder)
    {
        const color = player.characterId
            ? getCharacterColor(player.characterId)
            : PLAYER_PALETTE[index % PLAYER_PALETTE.length];
        const pts = (player.points || []).map((pt) =>
        {
            const yOffset = pt.round > 0 ? (overlapOffsetByKey.get(`${player.id}:${pt.round}`) || 0) : 0;
            return {
                round: pt.round,
                total: pt.total,
                delta: pt.delta,
                x: xForRound(pt.round),
                y: Math.max(padTop + 4, Math.min(padTop + plotH - 4, yForPts(pt.total) + yOffset))
            };
        });

        const poly = pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
        const endY = endLabelYById.get(player.id) ?? (pts[pts.length - 1]?.y ?? padTop);
        const endX = xForRound(totalRounds) + 12;

        const dotsSvg = pts.map((pt) =>
        {
            const tip = pt.round === 0
                ? `${player.name} • Start: 0 pts`
                : `${player.name} • Round ${pt.round}: ${pt.total} pts (+${pt.delta})`;
            const deltaText = pt.round > 0
                ? `<text class="tori-progress-delta-label ${showDeltaAlways ? 'is-always' : ''}" x="${pt.x.toFixed(1)}" y="${Math.max(padTop + 14, pt.y - 13).toFixed(1)}" text-anchor="middle" font-size="14" font-weight="900" fill="${color}">+${pt.delta}</text>`
                : '';
            return `
                <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${pt.round === 0 ? '5.5' : '7.5'}" fill="${color}" stroke="#ffffff" stroke-width="2.4">
                    <title>${escapeHtml(tip)}</title>
                </circle>
                ${deltaText}
            `;
        }).join('');

        seriesSvg += `
            <g class="tori-progress-series" data-player-id="${escapeHtml(player.id)}">
                <polyline points="${poly}" fill="none" stroke="${color}" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round" />
                ${dotsSvg}
                <text class="tori-progress-end-label" x="${endX.toFixed(1)}" y="${(endY + 5).toFixed(1)}" font-size="15" font-weight="900" fill="${color}">${player.totalPoints} pts</text>
            </g>
        `;
    }

    const legendItems = series.map((player, index) =>
    {
        const color = player.characterId
            ? getCharacterColor(player.characterId)
            : PLAYER_PALETTE[index % PLAYER_PALETTE.length];
        const mood = index === 0 ? 'happy' : 'idle';
        const avatarHtml = renderQuiplashAvatarHtml(player.characterId, { mood, size: 'xs' });
        const deltas = (player.points || [])
            .filter((pt) => pt.round > 0)
            .map((pt) => `+${pt.delta}`)
            .join(' → ');

        return `
            <button type="button" class="tori-chart-legend-item tori-progress-legend-btn" data-player-id="${escapeHtml(player.id)}" aria-pressed="false">
                ${avatarHtml}
                <span class="tori-legend-swatch" style="background: ${color};"></span>
                <span class="tori-legend-name">${escapeHtml(player.name)}</span>
                <span class="tori-legend-path">${deltas}</span>
                <span class="tori-legend-pts">${player.totalPoints} pts</span>
            </button>
        `;
    }).join('');

    const hintHtml = series.length > 1
        ? '<p class="tori-progress-hint">Tap a player below to highlight their round-by-round point changes.</p>'
        : '';

    container.innerHTML = `
        <div class="tori-chart-wrap">
            <svg class="tori-chart-svg tori-progress-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Player points progress graph across rounds">
                <rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" rx="10" fill="#fffafa" />
                ${gridSvg}
                ${xGuidesSvg}
                ${seriesSvg}
            </svg>
        </div>
        ${hintHtml}
        <div class="tori-chart-legend">${legendItems}</div>
    `;

    // Interactive highlight on click/tap
    let focusedPlayerId = null;
    const svgEl = container.querySelector('.tori-progress-svg');
    const seriesEls = Array.from(container.querySelectorAll('.tori-progress-series'));
    const legendBtns = Array.from(container.querySelectorAll('.tori-progress-legend-btn'));

    const applyFocus = (playerId) =>
    {
        focusedPlayerId = focusedPlayerId === playerId ? null : playerId;
        for (const g of seriesEls)
        {
            const id = g.getAttribute('data-player-id');
            const isMatch = focusedPlayerId !== null && id === focusedPlayerId;
            const isDim = focusedPlayerId !== null && id !== focusedPlayerId;
            g.classList.toggle('is-focused', isMatch);
            g.classList.toggle('is-dimmed', isDim);
            if (isMatch && svgEl)
            {
                svgEl.appendChild(g);
            }
        }
        for (const btn of legendBtns)
        {
            const id = btn.getAttribute('data-player-id');
            const isMatch = focusedPlayerId !== null && id === focusedPlayerId;
            const isDim = focusedPlayerId !== null && id !== focusedPlayerId;
            btn.classList.toggle('is-focused', isMatch);
            btn.classList.toggle('is-dimmed', isDim);
            btn.setAttribute('aria-pressed', String(isMatch));
        }
    };

    for (const btn of legendBtns)
    {
        btn.addEventListener('click', () =>
        {
            applyFocus(btn.getAttribute('data-player-id'));
        });
    }
}
