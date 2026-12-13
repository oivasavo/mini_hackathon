export const PART_MAX_POINTS = {
    part1: 100,
    part2: 75,
    part3: 25
};

export const KEEP_MULTIPLIER = 1.5;

/**
 * Exponential price-guessing score curve:
 *   points = maxPoints * e^(-5 * (d / 100))
 * where d is the +/- percentage difference from actualPrice.
 *
 * Boundary rules:
 *  - Exact match (d === 0) -> maxPoints
 *  - ~100% off (1% of actualPrice -> d = 99%, or >= 200% of actualPrice -> d >= 100%) -> 0
 */
export function calculatePartRawPoints (guess, actualPrice, maxPoints = PART_MAX_POINTS.part1)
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

    const d = (Math.abs(guess - actualPrice) / actualPrice) * 100;

    // 1% of actualPrice is d = 99%; 200% of actualPrice is d = 100%
    if (d >= 99)
    {
        return 0;
    }

    return maxPoints * Math.exp(-5 * (d / 100));
}

export function calculateBasePoints (guess, actualPrice, maxPoints = PART_MAX_POINTS.part1)
{
    return Math.round(calculatePartRawPoints(guess, actualPrice, maxPoints));
}

export function calculatePercentOff (guess, actualPrice)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess) || !actualPrice)
    {
        return null;
    }
    return Number(((Math.abs(guess - actualPrice) / actualPrice) * 100).toFixed(1));
}

/**
 * Calculates total round score across the 3 parts:
 *  - Part 1 max_points = 100
 *  - Part 2 max_points = keptPart2 ? 1.5 * 75 : 75
 *  - Part 3 max_points = keptPart3 ? 1.5 * 25 : 25
 */
export function calculateRoundScore (roundGuesses, actualPrice)
{
    const p1Max = PART_MAX_POINTS.part1;
    const p2Max = PART_MAX_POINTS.part2 * (roundGuesses.keptPart2 ? KEEP_MULTIPLIER : 1);
    const p3Max = PART_MAX_POINTS.part3 * (roundGuesses.keptPart3 ? KEEP_MULTIPLIER : 1);

    const p1Raw = calculatePartRawPoints(roundGuesses.part1, actualPrice, p1Max);
    const p2Raw = calculatePartRawPoints(roundGuesses.part2, actualPrice, p2Max);
    const p3Raw = calculatePartRawPoints(roundGuesses.part3, actualPrice, p3Max);

    const part1Points = Math.round(p1Raw);
    const part2Points = Math.round(p2Raw);
    const part3Points = Math.round(p3Raw);
    const totalPoints = Math.round(p1Raw + p2Raw + p3Raw);

    const finalGuess = roundGuesses.part3 ?? roundGuesses.part2 ?? roundGuesses.part1 ?? null;
    const percentOff = calculatePercentOff(finalGuess, actualPrice);

    return {
        finalGuess,
        percentOff,
        part1Points,
        part2Points,
        part3Points,
        totalPoints
    };
}
