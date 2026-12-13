/**
 * GeoGuessr-style aggressive price-guessing score curve.
 *
 * Anchor points:
 *  - <= 1% off  -> 100 pts (maximum base score)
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
        // Smooth aggressive curve from 100 pts (at 1%) down to 90 pts (at 5%)
        const t = (percentOff - 1) / 4;
        return Math.round(100 - 10 * Math.pow(t, 1.5));
    }

    if (percentOff <= 10)
    {
        // Steep drop from 90 pts (at 5%) down to 50 pts (at 10%)
        const t = (percentOff - 5) / 5;
        return Math.round(90 - 40 * t);
    }

    // Aggressive GeoGuessr-style decay from 50 pts (at 10%) down to 0 pts (at 50%)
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
 * Calculates final round score including 1.5x keep multipliers for Part 2 and Part 3.
 *
 * @param {object} roundGuesses
 * @param {number|null} roundGuesses.part1
 * @param {number|null} roundGuesses.part2
 * @param {number|null} roundGuesses.part3
 * @param {boolean} roundGuesses.keptPart2  True if player kept Part 1 guess in Part 2
 * @param {boolean} roundGuesses.keptPart3  True if player kept Part 2 guess in Part 3
 * @param {number} actualPrice
 */
export function calculateRoundScore (roundGuesses, actualPrice)
{
    const finalGuess = roundGuesses.part3 ?? roundGuesses.part2 ?? roundGuesses.part1 ?? null;

    if (finalGuess === null)
    {
        return {
            finalGuess: null,
            percentOff: null,
            basePoints: 0,
            multiplier: 1,
            totalPoints: 0
        };
    }

    const basePoints = calculateBasePoints(finalGuess, actualPrice);
    const percentOff = calculatePercentOff(finalGuess, actualPrice);

    let multiplier = 1;
    if (roundGuesses.keptPart3)
    {
        // Kept previous guess in Part 3 (+1.5x); if they ALSO kept from Part 1 -> 2.25x
        multiplier = roundGuesses.keptPart2 ? 2.25 : 1.5;
    }

    const totalPoints = Math.round(basePoints * multiplier);

    return {
        finalGuess,
        percentOff,
        basePoints,
        multiplier,
        totalPoints
    };
}
