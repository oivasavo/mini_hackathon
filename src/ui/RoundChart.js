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
 * Renders a responsive SVG graph of all players' guesses across
 * Part 1 (Headline), Part 2 (+Image), Part 3 (+Description)
 * alongside the Actual Listing Price reference line.
 */
export function renderRoundGuessGraph (container, roundSummary)
{
    if (!container || !roundSummary)
    {
        return;
    }

    const results = roundSummary.results || [];
    const actualPrice = Number(roundSummary.actualPrice || 0);

    // Gather all numeric values to scale Y-axis cleanly
    const allValues = [actualPrice];
    for (const r of results)
    {
        if (r.part1 !== null && r.part1 !== undefined) allValues.push(r.part1);
        if (r.part2 !== null && r.part2 !== undefined) allValues.push(r.part2);
        if (r.part3 !== null && r.part3 !== undefined) allValues.push(r.part3);
    }

    const rawMax = Math.max(...allValues, 10);
    const yMax = niceCeiling(rawMax * 1.15);
    const yMin = 0;

    const width = 760;
    const height = 320;
    const padLeft = 74;
    const padRight = 36;
    const padTop = 30;
    const padBottom = 48;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const partXs = [
        padLeft + plotW * 0.12,
        padLeft + plotW * 0.50,
        padLeft + plotW * 0.88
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
            <line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="#f0dfe1" stroke-width="1.2" />
            <text x="${padLeft - 12}" y="${y + 5}" text-anchor="end" font-size="13" font-weight="600" fill="#5c6670">${val} €</text>
        `;
    }

    // Vertical part guides & X-axis labels
    const partLabels = [
        ['Part 1', 'Headline'],
        ['Part 2', '+ Image'],
        ['Part 3', '+ Description']
    ];
    let xGuidesSvg = '';
    partXs.forEach((x, idx) =>
    {
        xGuidesSvg += `
            <line x1="${x}" y1="${padTop}" x2="${x}" y2="${padTop + plotH}" stroke="#f6e9ea" stroke-width="1.5" stroke-dasharray="4 4" />
            <text x="${x}" y="${height - 22}" text-anchor="middle" font-size="13" font-weight="800" fill="#1f2429">${partLabels[idx][0]}</text>
            <text x="${x}" y="${height - 6}" text-anchor="middle" font-size="11" font-weight="600" fill="#6b7280">${partLabels[idx][1]}</text>
        `;
    });

    // Actual Price green dashed reference line
    const actualY = yFor(actualPrice);
    const actualLineSvg = `
        <line x1="${padLeft}" y1="${actualY}" x2="${width - padRight}" y2="${actualY}"
              stroke="#15803d" stroke-width="3" stroke-dasharray="8 6" />
        <rect x="${width - padRight - 168}" y="${Math.max(4, actualY - 26)}" width="166" height="22" rx="11" fill="#15803d" />
        <text x="${width - padRight - 85}" y="${Math.max(19, actualY - 11)}" text-anchor="middle"
              font-size="12" font-weight="800" fill="#ffffff">Right Answer: ${actualPrice} €</text>
    `;

    // Player polylines & points
    let seriesSvg = '';
    const count = results.length;

    results.forEach((row, index) =>
    {
        const color = PLAYER_PALETTE[index % PLAYER_PALETTE.length];
        // Tiny horizontal offset when multiple players exist so overlapping guesses stay visible
        const jitter = count > 1 ? ((index - (count - 1) / 2) * Math.min(8, 28 / count)) : 0;

        const pts = [];
        const rawVals = [row.part1, row.part2, row.part3];
        rawVals.forEach((val, pIdx) =>
        {
            if (val !== null && val !== undefined)
            {
                pts.push({
                    x: partXs[pIdx] + jitter,
                    y: yFor(val),
                    val,
                    part: pIdx + 1
                });
            }
        });

        if (pts.length >= 2)
        {
            const poly = pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
            seriesSvg += `<polyline points="${poly}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity="0.9" />`;
        }

        for (const pt of pts)
        {
            seriesSvg += `
                <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="6" fill="${color}" stroke="#ffffff" stroke-width="2" />
                <text x="${pt.x.toFixed(1)}" y="${(pt.y - 10).toFixed(1)}" text-anchor="middle"
                      font-size="11" font-weight="800" fill="${color}">${pt.val}€</text>
            `;
        }
    });

    // Legend below SVG
    const legendItems = results.map((row, index) =>
    {
        const color = PLAYER_PALETTE[index % PLAYER_PALETTE.length];
        const fmt = (v) => (v !== null && v !== undefined ? `${v}€` : '—');
        const mult = row.multiplier > 1 ? ` <span class="tori-mult-tag">×${row.multiplier}</span>` : '';
        return `
            <div class="tori-chart-legend-item">
                <span class="tori-legend-swatch" style="background: ${color};"></span>
                <span class="tori-legend-name">${escapeHtml(row.name)}</span>
                <span class="tori-legend-path">${fmt(row.part1)} → ${fmt(row.part2)} → ${fmt(row.part3)}</span>
                ${mult}
                <span class="tori-legend-pts">+${row.pointsEarned} pts</span>
            </div>
        `;
    }).join('');

    const emptyNotice = results.length === 0
        ? '<p class="tori-empty-players">No players submitted guesses this round.</p>'
        : '';

    container.innerHTML = `
        <div class="tori-chart-wrap">
            <svg class="tori-chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Player guesses across Parts 1, 2, and 3 compared to actual price">
                <rect x="${padLeft}" y="${padTop}" width="${plotW}" height="${plotH}" rx="8" fill="#fffafa" />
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
