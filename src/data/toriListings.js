/**
 * Pre-scraped Tori.fi listings library for ToriPeli.
 *
 * Drop-in replacement for src/data/listings.js — keeps the same listing schema,
 * exports (ALL_CATEGORIES, LISTING_TEMPLATES, pickRoundListings), and category +
 * used-ID filtering so switching libraries is an import change only.
 *
 * Regenerate the dataset + local images with:
 *   npm run scrape
 */
import rawData from './tori-listings.json' with { type: 'json' };

const DEFAULT_LAST_UPDATED = '12.12.2026';

const parsedListings = Array.isArray(rawData)
    ? rawData
    : (Array.isArray(rawData?.listings) ? rawData.listings : []);

export const LISTINGS_LAST_UPDATED =
    (!Array.isArray(rawData) && typeof rawData?.lastUpdated === 'string' && rawData.lastUpdated.trim())
        ? rawData.lastUpdated.trim()
        : DEFAULT_LAST_UPDATED;

export const TORI_LISTINGS = parsedListings;
export const LISTING_TEMPLATES = TORI_LISTINGS;

export const TORI_CATEGORIES = Object.freeze(
    [...new Set(TORI_LISTINGS.map((item) => item.category))].sort((a, b) => a.localeCompare(b, 'fi'))
);
export const ALL_CATEGORIES = [...TORI_CATEGORIES];

/**
 * Randomly picks up to `roundCount` unique listings from `selectedCategories`,
 * excluding any listing IDs already used in this room (`usedListingIds`).
 *
 * @param {number} roundCount - Number of rounds to pick listings for.
 * @param {string[]|object} [selectedCategories=ALL_CATEGORIES] - Allowed categories array (or legacy { category, categories } options).
 * @param {Set<string>} [usedListingIds=new Set()] - Listing IDs already used in this room.
 * @returns {Array<object>} Shuffled unique listing objects matching listings.js schema.
 */
export function pickRoundListings (roundCount, selectedCategories = ALL_CATEGORIES, usedListingIds = new Set())
{
    let allowedCategories = ALL_CATEGORIES;

    if (Array.isArray(selectedCategories))
    {
        allowedCategories = selectedCategories;
    }
    else if (selectedCategories && typeof selectedCategories === 'object')
    {
        if (selectedCategories.category)
        {
            allowedCategories = [selectedCategories.category];
        }
        else if (Array.isArray(selectedCategories.categories) && selectedCategories.categories.length > 0)
        {
            allowedCategories = selectedCategories.categories;
        }
    }

    const allowedSet = new Set(allowedCategories);
    const usedSet = usedListingIds instanceof Set ? usedListingIds : new Set(usedListingIds || []);

    const pool = TORI_LISTINGS
        .filter((item) => allowedSet.has(item.category) && !usedSet.has(item.id))
        .map((item) => ({ ...item }));

    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i -= 1)
    {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    return pool.slice(0, Math.min(roundCount, pool.length));
}
