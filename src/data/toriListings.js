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

function computeMinMaxPrice (items)
{
    let min = Infinity;
    let max = -Infinity;
    for (const item of items)
    {
        if (Number.isFinite(item?.price))
        {
            if (item.price < min) min = item.price;
            if (item.price > max) max = item.price;
        }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max))
    {
        return { min: 0, max: 0 };
    }
    return { min, max };
}

export const GLOBAL_PRICE_BOUNDS = Object.freeze(computeMinMaxPrice(TORI_LISTINGS));

/**
 * Returns the lowest and highest available price for the given categories,
 * preferring unused listings and falling back to all listings in those categories
 * or the global dataset bounds.
 */
export function getAvailablePriceBounds (selectedCategories = ALL_CATEGORIES, usedListingIds = new Set())
{
    const allowedSet = new Set(Array.isArray(selectedCategories) ? selectedCategories : ALL_CATEGORIES);
    const usedSet = usedListingIds instanceof Set ? usedListingIds : new Set(usedListingIds || []);

    const unusedInCats = TORI_LISTINGS.filter(
        (item) => allowedSet.has(item.category) && !usedSet.has(item.id)
    );
    if (unusedInCats.length > 0)
    {
        return computeMinMaxPrice(unusedInCats);
    }

    const allInCats = TORI_LISTINGS.filter((item) => allowedSet.has(item.category));
    if (allInCats.length > 0)
    {
        return computeMinMaxPrice(allInCats);
    }

    return { ...GLOBAL_PRICE_BOUNDS };
}

/**
 * Randomly picks up to `roundCount` unique listings from `selectedCategories`,
 * excluding any listing IDs already used in this room (`usedListingIds`),
 * and optionally filtering by an inclusive `{ min, max }` price range.
 *
 * @param {number} roundCount - Number of rounds to pick listings for.
 * @param {string[]|object} [selectedCategories=ALL_CATEGORIES] - Allowed categories array (or legacy { category, categories } options).
 * @param {Set<string>} [usedListingIds=new Set()] - Listing IDs already used in this room.
 * @param {{ min?: number|null, max?: number|null }|null} [priceRange=null] - Inclusive price range filter.
 * @returns {Array<object>} Shuffled unique listing objects matching listings.js schema.
 */
export function pickRoundListings (roundCount, selectedCategories = ALL_CATEGORIES, usedListingIds = new Set(), priceRange = null)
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
    const minPrice = Number.isFinite(priceRange?.min) ? priceRange.min : null;
    const maxPrice = Number.isFinite(priceRange?.max) ? priceRange.max : null;

    const pool = TORI_LISTINGS
        .filter((item) =>
            allowedSet.has(item.category)
            && !usedSet.has(item.id)
            && (minPrice === null || item.price >= minPrice)
            && (maxPrice === null || item.price <= maxPrice)
        )
        .map((item) => ({ ...item }));

    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i -= 1)
    {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }

    return pool.slice(0, Math.min(roundCount, pool.length));
}
