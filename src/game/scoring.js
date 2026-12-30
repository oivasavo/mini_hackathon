export const PART_MAX_POINTS = {
    part1: 50,
    part2: 75,
    part3: 25
};

export const CLOSEST_BONUS_POINTS = 25;

export const CLOSEST_RANK_MULTIPLIERS = Object.freeze([1, 0.75, 0.5]);

export const SCORING_MODES = Object.freeze([
    {
        id: 'linear',
        label: 'Linear',
        description: 'Classic percentage decay (0 pts at 200%+)'
    },
    {
        id: 'gaussian',
        label: 'Gaussian',
        description: 'Symmetric bell curve (200% = 50%, forgiving near target)'
    },
    {
        id: 'ratio',
        label: 'Ratio',
        description: 'Symmetric power r^1.5 (200% = 50%, 400% = 25%)'
    },
    {
        id: 'closest',
        label: 'Closest Wins',
        description: 'Closest per clue: 1st 100%, 2nd 75%, 3rd 50% (ties share)'
    }
]);

export const DEFAULT_SCORING_MODE = 'gaussian';

const VALID_SCORING_MODE_IDS = new Set(SCORING_MODES.map((m) => m.id));

export function isValidScoringMode (mode)
{
    return VALID_SCORING_MODE_IDS.has(mode);
}

export function getScoringModeMeta (mode)
{
    return SCORING_MODES.find((m) => m.id === mode) || SCORING_MODES[0];
}

/**
 * Symmetric logarithmic error: |log2(guess / actualPrice)|.
 * 200% and 50% both equal 1; 400% and 25% equal 2; 800% and 12.5% equal 3.
 */
export function calculateLogError (guess, actualPrice)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess) || guess < 0)
    {
        return null;
    }
    if (!Number.isFinite(actualPrice) || actualPrice <= 0)
    {
        return null;
    }
    if (guess === actualPrice)
    {
        return 0;
    }
    if (guess === 0)
    {
        return Infinity;
    }
    return Math.abs(Math.log2(guess / actualPrice));
}

/**
 * Calculates raw floating-point score for a single part under absolute modes:
 *  - 'linear':   maxPoints * e^(-5 * (d / 100)), 0 if d >= 99
 *  - 'gaussian': maxPoints * e^(-(e_log / 1.2)^2)
 *  - 'ratio':    maxPoints * (min(g, a) / max(g, a))^1.5
 */
export function calculatePartRawPoints (
    guess,
    actualPrice,
    maxPoints = PART_MAX_POINTS.part1,
    scoringMode = DEFAULT_SCORING_MODE
)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess) || guess < 0)
    {
        return 0;
    }

    if (!Number.isFinite(actualPrice) || actualPrice <= 0 || !Number.isFinite(maxPoints) || maxPoints <= 0)
    {
        return 0;
    }

    if (guess === actualPrice)
    {
        return maxPoints;
    }

    if (scoringMode === 'linear')
    {
        const d = (Math.abs(guess - actualPrice) / actualPrice) * 100;
        if (d >= 99)
        {
            return 0;
        }
        return maxPoints * Math.exp(-5 * (d / 100));
    }

    if (guess === 0)
    {
        return 0;
    }

    if (scoringMode === 'ratio')
    {
        const ratio = Math.min(guess, actualPrice) / Math.max(guess, actualPrice);
        return maxPoints * Math.pow(ratio, 1.5);
    }

    // Default: 'gaussian' (symmetric log-Gaussian with sigma = 1.2)
    const logErr = Math.abs(Math.log2(guess / actualPrice));
    const sigma = 1.2;
    return maxPoints * Math.exp(-Math.pow(logErr / sigma, 2));
}

export function calculateBasePoints (
    guess,
    actualPrice,
    maxPoints = PART_MAX_POINTS.part1,
    scoringMode = DEFAULT_SCORING_MODE
)
{
    return Math.round(calculatePartRawPoints(guess, actualPrice, maxPoints, scoringMode));
}

export function calculatePercentOff (guess, actualPrice)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess) || !actualPrice)
    {
        return null;
    }
    return Number(((Math.abs(guess - actualPrice) / actualPrice) * 100).toFixed(1));
}

function formatRatioFactor (factor)
{
    if (!Number.isFinite(factor))
    {
        return '∞';
    }
    if (factor >= 10)
    {
        return String(Math.round(factor));
    }
    if (factor >= 2)
    {
        return String(Number(factor.toFixed(1)));
    }
    return String(Number(factor.toFixed(2)));
}

/**
 * Formats a human-readable accuracy label tailored to the active scoring mode.
 *  - Symmetric modes ('gaussian', 'ratio'): "Exact!", "2× high", "2× low"
 *  - 'closest': "Exact!", "15 € high", "15 € low"
 *  - 'linear':  "Exact!", "25% off"
 */
export function formatAccuracyLabel (guess, actualPrice, scoringMode = DEFAULT_SCORING_MODE)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess) || !Number.isFinite(actualPrice) || actualPrice <= 0)
    {
        return '';
    }

    if (guess === actualPrice)
    {
        return 'Exact!';
    }

    if (scoringMode === 'closest')
    {
        const diff = Math.round(Math.abs(guess - actualPrice));
        const dir = guess > actualPrice ? 'high' : 'low';
        return `${diff.toLocaleString('fi-FI')} € ${dir}`;
    }

    if (scoringMode === 'linear')
    {
        const pct = calculatePercentOff(guess, actualPrice);
        return `${pct}% off`;
    }

    // Symmetric ratio framing ('gaussian' & 'ratio')
    if (guess <= 0)
    {
        return '0 € (too low)';
    }

    if (guess > actualPrice)
    {
        return `${formatRatioFactor(guess / actualPrice)}× high`;
    }
    return `${formatRatioFactor(actualPrice / guess)}× low`;
}

/**
 * Distance metric used for comparing closeness across players in a round:
 *  - 'linear' & 'closest': linear euro distance |guess - actualPrice|
 *  - 'gaussian' & 'ratio': symmetric log distance |log2(guess / actualPrice)|
 */
export function calculateClosenessDistance (guess, actualPrice, scoringMode = DEFAULT_SCORING_MODE)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess) || guess < 0)
    {
        return null;
    }
    if (!Number.isFinite(actualPrice) || actualPrice <= 0)
    {
        return null;
    }

    if (scoringMode === 'linear' || scoringMode === 'closest')
    {
        return Math.abs(guess - actualPrice);
    }

    return calculateLogError(guess, actualPrice);
}

/**
 * Calculates scores for a single player's round under absolute modes.
 */
export function calculateRoundScore (roundGuesses, actualPrice, scoringMode = DEFAULT_SCORING_MODE)
{
    const p1Raw = calculatePartRawPoints(roundGuesses.part1, actualPrice, PART_MAX_POINTS.part1, scoringMode);
    const p2Raw = calculatePartRawPoints(roundGuesses.part2, actualPrice, PART_MAX_POINTS.part2, scoringMode);
    const p3Raw = calculatePartRawPoints(roundGuesses.part3, actualPrice, PART_MAX_POINTS.part3, scoringMode);

    const part1Points = Math.round(p1Raw);
    const part2Points = Math.round(p2Raw);
    const part3Points = Math.round(p3Raw);
    const totalPoints = Math.round(p1Raw + p2Raw + p3Raw);

    const finalGuess = roundGuesses.part3 ?? roundGuesses.part2 ?? roundGuesses.part1 ?? null;
    const percentOff = calculatePercentOff(finalGuess, actualPrice);
    const logError = calculateLogError(finalGuess, actualPrice);
    const accuracyLabel = formatAccuracyLabel(finalGuess, actualPrice, scoringMode);

    return {
        finalGuess,
        percentOff,
        logError,
        accuracyLabel,
        part1Points,
        part2Points,
        part3Points,
        closestBonusPoints: 0,
        isClosestWinner: false,
        totalPoints
    };
}

/**
 * Scores all players for a round together so relative modes ('closest') and
 * the optional Closest-Guess Bonus (+25 pts) can evaluate ties across players.
 *
 * @param {Array<{ id: string, currentRound: object }>} players
 * @param {number} actualPrice
 * @param {{ scoringMode?: string, closestBonus?: boolean }} options
 * @returns {Map<string, object>} Map from player.id -> score breakdown
 */
export function calculateAllPlayerRoundScores (
    players,
    actualPrice,
    { scoringMode = DEFAULT_SCORING_MODE, closestBonus = false } = {}
)
{
    const EPSILON = 1e-9;
    const results = new Map();

    if (scoringMode === 'closest')
    {
        const parts = [
            { key: 'part1', maxPoints: PART_MAX_POINTS.part1 },
            { key: 'part2', maxPoints: PART_MAX_POINTS.part2 },
            { key: 'part3', maxPoints: PART_MAX_POINTS.part3 }
        ];

        // Collect all valid linear distances per part for 1st (100%), 2nd (75%), 3rd (50%) ranking
        const distancesByPart = {};
        for (const { key } of parts)
        {
            const validDistances = [];
            for (const p of players)
            {
                const g = p.currentRound?.[key];
                if (g !== null && g !== undefined && Number.isFinite(g) && g >= 0)
                {
                    validDistances.push(Math.abs(g - actualPrice));
                }
            }
            distancesByPart[key] = validDistances;
        }

        for (const p of players)
        {
            const cr = p.currentRound || {};
            const partRaw = (key, maxPts) =>
            {
                const g = cr[key];
                if (g === null || g === undefined || !Number.isFinite(g) || g < 0)
                {
                    return 0;
                }
                const dist = Math.abs(g - actualPrice);
                // Competition rank: number of players strictly closer than this player (ties share rank)
                let strictlyCloser = 0;
                for (const otherDist of distancesByPart[key])
                {
                    if (otherDist < dist - EPSILON)
                    {
                        strictlyCloser += 1;
                    }
                }
                const mult = CLOSEST_RANK_MULTIPLIERS[strictlyCloser] || 0;
                return maxPts * mult;
            };

            const p1Raw = partRaw('part1', PART_MAX_POINTS.part1);
            const p2Raw = partRaw('part2', PART_MAX_POINTS.part2);
            const p3Raw = partRaw('part3', PART_MAX_POINTS.part3);

            const part1Points = Math.round(p1Raw);
            const part2Points = Math.round(p2Raw);
            const part3Points = Math.round(p3Raw);
            const totalPoints = Math.round(p1Raw + p2Raw + p3Raw);
            const finalGuess = cr.part3 ?? cr.part2 ?? cr.part1 ?? null;

            results.set(p.id, {
                finalGuess,
                percentOff: calculatePercentOff(finalGuess, actualPrice),
                logError: calculateLogError(finalGuess, actualPrice),
                accuracyLabel: formatAccuracyLabel(finalGuess, actualPrice, scoringMode),
                part1Points,
                part2Points,
                part3Points,
                closestBonusPoints: 0,
                isClosestWinner: false,
                totalPoints
            });
        }
    }
    else
    {
        for (const p of players)
        {
            results.set(p.id, calculateRoundScore(p.currentRound || {}, actualPrice, scoringMode));
        }
    }

    if (closestBonus)
    {
        let bestDist = Infinity;
        let hasFiniteDist = false;
        const distances = new Map();

        for (const p of players)
        {
            const entry = results.get(p.id);
            const dist = calculateClosenessDistance(entry?.finalGuess, actualPrice, scoringMode);
            distances.set(p.id, dist);
            if (dist !== null && Number.isFinite(dist))
            {
                hasFiniteDist = true;
                if (dist < bestDist)
                {
                    bestDist = dist;
                }
            }
        }

        // Fallback to linear distance if everyone guessed 0 in a log mode
        if (!hasFiniteDist)
        {
            for (const p of players)
            {
                const entry = results.get(p.id);
                const g = entry?.finalGuess;
                if (g !== null && g !== undefined && Number.isFinite(g) && g >= 0)
                {
                    const dist = Math.abs(g - actualPrice);
                    distances.set(p.id, dist);
                    if (dist < bestDist)
                    {
                        bestDist = dist;
                    }
                }
            }
        }

        if (Number.isFinite(bestDist))
        {
            for (const p of players)
            {
                const dist = distances.get(p.id);
                if (dist !== null && Number.isFinite(dist) && Math.abs(dist - bestDist) <= EPSILON)
                {
                    const entry = results.get(p.id);
                    entry.closestBonusPoints = CLOSEST_BONUS_POINTS;
                    entry.isClosestWinner = true;
                    entry.totalPoints += CLOSEST_BONUS_POINTS;
                }
            }
        }
    }

    return results;
}
