#!/usr/bin/env node
/**
 * Pre-scraper for Tori.fi marketplace listings.
 *
 * Fetches an equal number of valid "Myydään" listings from every top-level
 * Tori.fi category, downloads their images locally, and writes a JSON dataset
 * matching the schema used by src/data/listings.js.
 *
 * Usage:
 *   node scripts/scrape-tori.mjs [--target=300] [--max-mb=50] [--delay=400] [--image-width=960w]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUTPUT_JSON = path.join(ROOT_DIR, 'src', 'data', 'tori-listings.json');
const IMAGES_DIR = path.join(ROOT_DIR, 'public', 'assets', 'tori-listings');
const IMAGE_PUBLIC_PREFIX = 'assets/tori-listings';

const SEARCH_BASE_URL = 'https://www.tori.fi/recommerce/forsale/search';
const ITEM_BASE_URL = 'https://www.tori.fi/recommerce/forsale/item';

const HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'fi-FI,fi;q=0.9,en;q=0.5'
};

function parseArgs (argv)
{
    const opts = {
        target: 300,
        maxMb: 50,
        delayMs: 350,
        imageWidth: '960w',
        maxPagesPerCategory: 5
    };

    for (const arg of argv)
    {
        if (arg.startsWith('--target='))
        {
            opts.target = Math.max(1, Number.parseInt(arg.split('=')[1], 10) || opts.target);
        }
        else if (arg.startsWith('--max-mb='))
        {
            opts.maxMb = Math.max(1, Number.parseFloat(arg.split('=')[1]) || opts.maxMb);
        }
        else if (arg.startsWith('--delay='))
        {
            opts.delayMs = Math.max(0, Number.parseInt(arg.split('=')[1], 10) || opts.delayMs);
        }
        else if (arg.startsWith('--image-width='))
        {
            opts.imageWidth = arg.split('=')[1] || opts.imageWidth;
        }
        else if (arg.startsWith('--max-pages='))
        {
            opts.maxPagesPerCategory = Math.max(1, Number.parseInt(arg.split('=')[1], 10) || opts.maxPagesPerCategory);
        }
    }

    return opts;
}

function sleep (ms)
{
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatMb (bytes)
{
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatScrapeDate (date = new Date())
{
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}.${month}.${year}`;
}

async function fetchWithRetry (url, { retries = 3, delayMs = 500 } = {})
{
    let lastErr;
    for (let attempt = 1; attempt <= retries; attempt += 1)
    {
        try
        {
            const res = await fetch(url, { headers: HEADERS });
            if (res.status === 429 || res.status >= 500)
            {
                const wait = delayMs * attempt * 2;
                await sleep(wait);
                lastErr = new Error(`HTTP ${res.status} for ${url}`);
                continue;
            }
            if (!res.ok)
            {
                throw new Error(`HTTP ${res.status} for ${url}`);
            }
            return res;
        }
        catch (err)
        {
            lastErr = err;
            if (attempt < retries)
            {
                await sleep(delayMs * attempt);
            }
        }
    }
    throw lastErr;
}

function extractReactQueryState (html)
{
    const match = html.match(/<script[^>]*data-react-query-state[^>]*>([\s\S]*?)<\/script>/i);
    if (!match)
    {
        throw new Error('Could not find data-react-query-state on search page');
    }
    const decoded = Buffer.from(match[1].trim(), 'base64').toString('utf8');
    return JSON.parse(decoded);
}

function extractItemData (html)
{
    const match = html.match(/window\.__staticRouterHydrationData\s*=\s*JSON\.parse\(("[\s\S]*?")\);/);
    if (!match)
    {
        return null;
    }
    const parsed = JSON.parse(JSON.parse(match[1]));
    return parsed?.loaderData?.['item-recommerce']?.itemData ?? null;
}

async function fetchCategories ()
{
    const res = await fetchWithRetry(SEARCH_BASE_URL);
    const html = await res.text();
    const rq = extractReactQueryState(html);

    const searchQuery = rq.queries.find((q) => Array.isArray(q.state?.data?.filters));
    const categoryFilter = searchQuery?.state?.data?.filters?.find((f) => f.name === 'category');

    if (!categoryFilter?.filter_items?.length)
    {
        throw new Error('Could not extract top-level categories from Tori.fi');
    }

    return categoryFilter.filter_items.map((item) => ({
        value: item.value,
        name: item.display_name,
        hits: item.hits
    }));
}

async function fetchCategorySearchPage (categoryValue, page)
{
    const url = `${SEARCH_BASE_URL}?category=${encodeURIComponent(categoryValue)}&trade_type=1&page=${page}`;
    const res = await fetchWithRetry(url);
    const html = await res.text();
    const rq = extractReactQueryState(html);
    const searchQuery = rq.queries.find((q) => Array.isArray(q.state?.data?.docs));
    return searchQuery?.state?.data?.docs ?? [];
}

function buildSizedImageUrl (rawUrl, widthToken)
{
    if (!rawUrl) return null;
    return rawUrl.replace(/\/dynamic\/[^/]+\//, `/dynamic/${widthToken}/`);
}

function extensionFromContentType (contentType)
{
    const ct = (contentType || '').toLowerCase();
    if (ct.includes('webp')) return 'webp';
    if (ct.includes('png')) return 'png';
    return 'jpg';
}

function normalizeDescription (text)
{
    if (typeof text !== 'string') return '';
    return text
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function cleanLocation (docLocation, itemLocation)
{
    if (typeof docLocation === 'string' && docLocation.trim())
    {
        return docLocation.trim();
    }
    const postalName = itemLocation?.postalName;
    if (typeof postalName === 'string' && postalName.trim())
    {
        return postalName.split(',')[0].trim();
    }
    return 'Suomi';
}

function isCandidateDocValid (doc)
{
    if (!doc || !doc.id) return false;
    if (doc.trade_type && doc.trade_type !== 'Myydään') return false;
    const amount = doc.price?.amount;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || Math.round(amount) < 1)
    {
        return false;
    }
    if (!doc.heading || !doc.heading.trim()) return false;
    const imgUrl = doc.image?.url || doc.image_urls?.[0];
    if (!imgUrl) return false;
    return true;
}

async function scrape ()
{
    const opts = parseArgs(process.argv.slice(2));
    const maxBytes = Math.floor(opts.maxMb * 1024 * 1024);

    console.log('=== Tori.fi Listing Scraper ===');
    console.log(`Target listings : ${opts.target}`);
    console.log(`Storage cap     : ${opts.maxMb} MB (${maxBytes.toLocaleString()} bytes)`);
    console.log(`Request delay   : ${opts.delayMs} ms`);
    console.log(`Image width     : ${opts.imageWidth}`);
    console.log('');

    // Prepare clean output directory for images
    await fs.mkdir(IMAGES_DIR, { recursive: true });
    const existingFiles = await fs.readdir(IMAGES_DIR);
    for (const file of existingFiles)
    {
        await fs.unlink(path.join(IMAGES_DIR, file));
    }

    console.log('Discovering Tori.fi categories...');
    const categories = await fetchCategories();
    console.log(`Found ${categories.length} top-level categories:`);
    for (const cat of categories)
    {
        console.log(`  - ${cat.name} (${cat.value}, ~${cat.hits} listings)`);
    }

    const perCategoryTarget = Math.floor(opts.target / categories.length);
    const balancedTotalTarget = perCategoryTarget * categories.length;
    console.log(
        `\nEqual distribution: ${perCategoryTarget} per category (${balancedTotalTarget} total listings)\n`
    );

    // Per-category state for round-robin scraping
    const states = categories.map((cat) => ({
        category: cat,
        page: 0,
        exhausted: false,
        queue: [],
        collected: []
    }));

    const seenIds = new Set();
    let totalImageBytes = 0;
    let stopReason = 'target_reached';
    const writtenFiles = new Map(); // listingId -> { filepath, bytes }
    const scrapedDate = formatScrapeDate(new Date());

    function estimateTotalBytes (extraImageBytes = 0, extraItem = null)
    {
        const allItems = states.flatMap((s) => s.collected);
        if (extraItem) allItems.push(extraItem);
        const payload = {
            lastUpdated: scrapedDate,
            listings: allItems
        };
        const jsonBytes = Buffer.byteLength(JSON.stringify(payload, null, 2), 'utf8');
        return totalImageBytes + extraImageBytes + jsonBytes;
    }

    async function nextCandidateForState (state)
    {
        while (state.queue.length === 0 && !state.exhausted)
        {
            if (state.page >= opts.maxPagesPerCategory)
            {
                state.exhausted = true;
                return null;
            }
            state.page += 1;
            await sleep(opts.delayMs);
            try
            {
                const docs = await fetchCategorySearchPage(state.category.value, state.page);
                if (!docs.length)
                {
                    state.exhausted = true;
                    return null;
                }
                for (const doc of docs)
                {
                    const idStr = String(doc.id);
                    if (!seenIds.has(idStr) && isCandidateDocValid(doc))
                    {
                        state.queue.push(doc);
                    }
                }
            }
            catch (err)
            {
                console.warn(`  [warn] Failed page ${state.page} for ${state.category.name}: ${err.message}`);
                state.exhausted = true;
                return null;
            }
        }
        return state.queue.shift() ?? null;
    }

    // Round-robin across all categories so every category stays evenly balanced
    // even if the 50 MB storage cap stops scraping early.
    outer:
    for (let round = 1; round <= perCategoryTarget; round += 1)
    {
        let roundAdditions = 0;

        for (const state of states)
        {
            while (state.collected.length < round)
            {
                const doc = await nextCandidateForState(state);
                if (!doc)
                {
                    console.warn(`  [warn] Category "${state.category.name}" exhausted at ${state.collected.length} items.`);
                    break;
                }

                const rawId = String(doc.id);
                if (seenIds.has(rawId)) continue;
                seenIds.add(rawId);

                // Fetch item detail page for full description and verified metadata
                await sleep(opts.delayMs);
                let itemData;
                try
                {
                    const itemRes = await fetchWithRetry(`${ITEM_BASE_URL}/${rawId}`);
                    const itemHtml = await itemRes.text();
                    itemData = extractItemData(itemHtml);
                }
                catch (err)
                {
                    console.warn(`  [skip] Item ${rawId} fetch failed: ${err.message}`);
                    continue;
                }

                if (!itemData || itemData.disposed) continue;
                if (itemData.adViewTypeLabel && itemData.adViewTypeLabel !== 'Myydään') continue;

                const headline = (itemData.title || doc.heading || '').trim();
                const description = normalizeDescription(itemData.description);
                const rawPrice = typeof itemData.price === 'number' ? itemData.price : doc.price?.amount;
                const price = typeof rawPrice === 'number' && Number.isFinite(rawPrice) ? Math.round(rawPrice) : 0;

                if (!headline || description.length < 10 || price < 1)
                {
                    continue;
                }

                const rawImgUrl = itemData.images?.[0]?.uri || doc.image?.url || doc.image_urls?.[0];
                const sizedImgUrl = buildSizedImageUrl(rawImgUrl, opts.imageWidth);
                if (!sizedImgUrl) continue;

                // Download image
                let imgBuf;
                let ext;
                try
                {
                    const imgRes = await fetchWithRetry(sizedImgUrl);
                    const contentType = imgRes.headers.get('content-type') || '';
                    if (!contentType.startsWith('image/')) continue;
                    imgBuf = Buffer.from(await imgRes.arrayBuffer());
                    if (imgBuf.length < 1000) continue;
                    ext = extensionFromContentType(contentType);
                }
                catch (err)
                {
                    console.warn(`  [skip] Image for ${rawId} failed: ${err.message}`);
                    continue;
                }

                const listingId = `tori-${rawId}`;
                const fileName = `${listingId}.${ext}`;
                const subcategory =
                    itemData.category?.value && itemData.category.value !== state.category.name
                        ? itemData.category.value
                        : null;

                const listing = {
                    id: listingId,
                    category: state.category.name,
                    ...(subcategory ? { subcategory } : {}),
                    location: cleanLocation(doc.location, itemData.location),
                    headline,
                    image: `${IMAGE_PUBLIC_PREFIX}/${fileName}`,
                    description,
                    price
                };

                // Enforce 50 MB total storage cap (images + JSON dataset)
                const projectedBytes = estimateTotalBytes(imgBuf.length, listing);
                if (projectedBytes > maxBytes)
                {
                    console.log(
                        `\n[STOP] Reached storage cap (${formatMb(projectedBytes)} > ${opts.maxMb} MB). Stopping cleanly.`
                    );
                    stopReason = 'storage_cap_reached';
                    break outer;
                }

                const filePath = path.join(IMAGES_DIR, fileName);
                await fs.writeFile(filePath, imgBuf);
                writtenFiles.set(listingId, { filePath, bytes: imgBuf.length });
                totalImageBytes += imgBuf.length;

                state.collected.push(listing);
                roundAdditions += 1;
                break;
            }
        }

        const totalCollected = states.reduce((sum, s) => sum + s.collected.length, 0);
        const currentBytes = estimateTotalBytes();
        console.log(
            `Round ${String(round).padStart(2, ' ')}/${perCategoryTarget} complete — ${totalCollected}/${balancedTotalTarget} listings, ${formatMb(currentBytes)} / ${opts.maxMb} MB`
        );

        if (roundAdditions === 0)
        {
            stopReason = 'all_categories_exhausted';
            break;
        }
    }

    // Guarantee strictly equal count across all categories (e.g., if stopped mid-round by storage cap)
    const minCount = Math.min(...states.map((s) => s.collected.length));
    for (const state of states)
    {
        while (state.collected.length > minCount)
        {
            const removed = state.collected.pop();
            const fileMeta = writtenFiles.get(removed.id);
            if (fileMeta)
            {
                await fs.unlink(fileMeta.filePath).catch(() => {});
                totalImageBytes -= fileMeta.bytes;
                writtenFiles.delete(removed.id);
            }
        }
    }

    // Interleave final array by round so categories are evenly spread
    const finalListings = [];
    for (let i = 0; i < minCount; i += 1)
    {
        for (const state of states)
        {
            finalListings.push(state.collected[i]);
        }
    }

    await fs.mkdir(path.dirname(OUTPUT_JSON), { recursive: true });
    const outputPayload = {
        lastUpdated: scrapedDate,
        listings: finalListings
    };
    const jsonContent = `${JSON.stringify(outputPayload, null, 2)}\n`;
    await fs.writeFile(OUTPUT_JSON, jsonContent, 'utf8');

    const jsonBytes = Buffer.byteLength(jsonContent, 'utf8');
    const grandTotalBytes = totalImageBytes + jsonBytes;

    console.log('\n=== Scrape Summary ===');
    console.log(`Stop reason     : ${stopReason}`);
    console.log(`Last updated    : ${scrapedDate}`);
    console.log(`Categories      : ${categories.length}`);
    console.log(`Per category    : ${minCount}`);
    console.log(`Total listings  : ${finalListings.length}`);
    console.log(`Images size     : ${formatMb(totalImageBytes)}`);
    console.log(`JSON size       : ${formatMb(jsonBytes)}`);
    console.log(`Total size      : ${formatMb(grandTotalBytes)} / ${opts.maxMb} MB`);
    console.log(`JSON output     : ${path.relative(ROOT_DIR, OUTPUT_JSON)}`);
    console.log(`Images output   : ${path.relative(ROOT_DIR, IMAGES_DIR)}/`);
}

scrape().catch((err) => {
    console.error('Scraper failed:', err);
    process.exitCode = 1;
});
