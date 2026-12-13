/**
 * Pre-scraped Tori.fi listings library for ToriPeli.
 *
 * Drop-in replacement for src/data/listings.js — keeps the same listing schema
 * and pickRoundListings(roundCount) interface so switching libraries is a
 * single import change in src/game/GameEngine.js.
 *
 * Regenerate the dataset + local images with:
 *   npm run scrape
 */
import rawListings from './tori-listings.json' with { type: 'json' };

export const TORI_LISTINGS = rawListings;

export const TORI_CATEGORIES = Object.freeze(
    [...new Set(TORI_LISTINGS.map((item) => item.category))].sort((a, b) => a.localeCompare(b, 'fi'))
);

/**
 * Picks `roundCount` randomized listings for a game session.
 *
 * @param {number} roundCount - Number of rounds to pick listings for.
 * @param {object} [options] - Optional filtering criteria for future use.
 * @param {string} [options.category] - Single category name to filter by.
 * @param {string[]} [options.categories] - Multiple category names to filter by.
 * @returns {Array<object>} Shuffled listing objects matching listings.js schema.
 */
export function pickRoundListings (roundCount, options = {})
{
    let source = TORI_LISTINGS;

    if (options.category)
    {
        source = source.filter((item) => item.category === options.category);
    }
    else if (Array.isArray(options.categories) && options.categories.length > 0)
    {
        const allowed = new Set(options.categories);
        source = source.filter((item) => allowed.has(item.category));
    }

    if (source.length === 0)
    {
        return [];
    }

    const pool = source.map((item) => ({ ...item }));
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i -= 1)
    {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    const result = [];
    for (let i = 0; i < roundCount; i += 1)
    {
        result.push({ ...pool[i % pool.length] });
    }
    return result;
}
