/**
 * Template Tori.fi listings for ToriPeli.
 * Replace headlines, images (stored in public/assets/listings/), descriptions,
 * and prices with real listing data later.
 */
export const LISTING_TEMPLATES = [
    {
        id: 'template-01',
        category: 'Koti ja sisustus',
        location: 'Helsinki',
        headline: '[Template 1] Vintage birch dining table + 4 chairs',
        image: 'assets/listings/template-01.svg',
        description: '[Template Description 1] Solid Nordic birch dining table with four matching chairs from the 1970s. Minor surface wear on the tabletop, sturdy joints. Pick-up only from central Helsinki.',
        price: 240
    },
    {
        id: 'template-02',
        category: 'Elektroniikka',
        location: 'Espoo',
        headline: '[Template 2] Used DSLR camera kit with two lenses',
        image: 'assets/listings/template-02.svg',
        description: '[Template Description 2] Well-maintained digital SLR camera body with 18-55mm and 50mm f/1.8 lenses, original charger, battery, and padded camera bag. Shutter count around 12,000.',
        price: 380
    },
    {
        id: 'template-03',
        category: 'Urheilu ja ulkoilu',
        location: 'Tampere',
        headline: '[Template 3] 7-speed city bicycle with basket',
        image: 'assets/listings/template-03.svg',
        description: '[Template Description 3] Classic Finnish city bike serviced this spring. Includes front basket, rear rack, mudguards, and frame lock with two keys. Rides smoothly.',
        price: 165
    },
    {
        id: 'template-04',
        category: 'Viihde ja harrastukset',
        location: 'Turku',
        headline: '[Template 4] Electric bass guitar + practice amp',
        image: 'assets/listings/template-04.svg',
        description: '[Template Description 4] 4-string electric bass in dark sunburst finish bundled with a 25W practice amplifier, cable, and soft gig bag. Great starter bundle with fresh strings.',
        price: 290
    },
    {
        id: 'template-05',
        category: 'Piha ja remontointi',
        location: 'Vantaa',
        headline: '[Template 5] Cordless drill set in hard carrying case',
        image: 'assets/listings/template-05.svg',
        description: '[Template Description 5] 18V brushless cordless drill/driver with two lithium batteries, fast charger, and original molded case. Used lightly on one apartment renovation.',
        price: 135
    },
    {
        id: 'template-06',
        category: 'Vaatteet ja asusteet',
        location: 'Oulu',
        headline: '[Template 6] Winter down parka jacket (size M)',
        image: 'assets/listings/template-06.svg',
        description: '[Template Description 6] Warm hooded winter parka worn for one season. Clean, no rips or stains, all zippers work smoothly. Stored in a smoke-free and pet-free home.',
        price: 85
    },
    {
        id: 'template-07',
        category: 'Lapset ja vanhemmat',
        location: 'Jyväskylä',
        headline: '[Template 7] Convertible baby stroller with rain cover',
        image: 'assets/listings/template-07.svg',
        description: '[Template Description 7] Lightweight foldable stroller suitable from newborn to toddler. Includes bassinet attachment, mosquito net, and rain cover. Wheels clean and smooth.',
        price: 210
    },
    {
        id: 'template-08',
        category: 'Antiikki ja taide',
        location: 'Lahti',
        headline: '[Template 8] Classic wristwatch in original box',
        image: 'assets/listings/template-08.svg',
        description: '[Template Description 8] Minimalist stainless steel quartz watch with original presentation box and extra strap links. Fresh battery installed last month.',
        price: 115
    },
    {
        id: 'template-09',
        category: 'Elektroniikka',
        location: 'Kuopio',
        headline: '[Template 9] 27-inch QHD monitor with adjustable stand',
        image: 'assets/listings/template-09.svg',
        description: '[Template Description 9] IPS 1440p monitor with height/tilt stand, DisplayPort and HDMI cables included. Zero dead pixels, used mainly for remote office work.',
        price: 175
    },
    {
        id: 'template-10',
        category: 'Koti ja sisustus',
        location: 'Rovaniemi',
        headline: '[Template 10] Espresso coffee machine + milk frother',
        image: 'assets/listings/template-10.svg',
        description: '[Template Description 10] Compact stainless steel pump espresso maker with portafilter, tamper, and steaming wand. Descaled regularly and works like new.',
        price: 150
    }
];

export function pickRoundListings (roundCount)
{
    const pool = LISTING_TEMPLATES.map((item) => ({ ...item }));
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
