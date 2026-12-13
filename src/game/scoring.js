/**
 * GeoGuessr-style aggressive price-guessing score curve.
 *
 * Anchor points (per part):
 *  - <= 1% off  -> 100 pts
 *  - 5% off     -> 90 pts
 *  - 10% off    -> 50 pts
 *  - > 50% off  -> 0 pts
 */
export function calculateBasePoints (guess, actualPrice)
{
    if (guess === null || guess === undefined || !Number.isFinite(guess))
    {
        return 0;
    }

    if (!Number.isFinite(actualPrice) || actualPrice <= 0)
    {
        return 0;
    }

    const percentOff = (Math.abs(guess - actualPrice) / actualPrice) * 100;

    if (percentOff > 50)
    {
        return 0;
    }

    if (percentOff <= 1)
    {
        return 100;
    }

    if (percentOff <= 5)
    {
        const t = (percentOff - 1) / 4;
        return Math.round(100 - 10 * Math.pow(t, 1.5));
    }

    if (percentOff <= 10)
    {
        const t = (percentOff - 5) / 5;
        return Math.round(90 - 40 * t);
    }

    const remaining = (50 - percentOff) / 40;
    return Math.round(50 * Math.pow(remaining, 2.2));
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
 * Per-part non-cumulative 1.5x keep scoring:
 *   total = part1_pts * 1
 *         + part2_pts * (keptPart2 ? 1.5 : 1)
 *         + part3_pts * (keptPart3 ? 1.5 : 1)
 *
 * Examples:
 *  - 100e, 100e (kept), 125e (changed) -> p1*1 + p2*1.5 + p3*1
 *  - 100e, 100e (kept), 100e (kept)    -> p1*1 + p2*1.5 + p3*1.5
 */
export function calculateRoundScore (roundGuesses, actualPrice)
{
    const p1Base = calculateBasePoints(roundGuesses.part1, actualPrice);
    const p2Base = calculateBasePoints(roundGuesses.part2, actualPrice);
    const p3Base = calculateBasePoints(roundGuesses.part3, actualPrice);

    const p1Mult = 1;
    const p2Mult = roundGuesses.keptPart2 ? 1.5 : 1;
    const p3Mult = roundGuesses.keptPart3 ? 1.5 : 1;

    const part1Points = Math.round(p1Base * p1Mult);
    const part2Points = Math.round(p2Base * p2Mult);
    const part3Points = Math.round(p3Base * p3Mult);
    const totalPoints = part1Points + part2Points + part3Points;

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
