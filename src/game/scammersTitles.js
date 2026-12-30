export const GAME_MODES = Object.freeze([
    {
        id: 'price',
        label: 'Price Guess',
        description: 'Guess the real Tori listing price across 3 clues'
    },
    {
        id: 'scammers_titles',
        label: "Scammers' Titles",
        description: 'Guess the listing title from a photo, or fool everyone with a fake one'
    }
]);

export const DEFAULT_GAME_MODE = 'price';

const VALID_GAME_MODE_IDS = new Set(GAME_MODES.map((m) => m.id));

export function isValidGameMode (mode)
{
    return VALID_GAME_MODE_IDS.has(mode);
}

export function getGameModeMeta (mode)
{
    return GAME_MODES.find((m) => m.id === mode) || GAME_MODES[0];
}

export const SCAMMERS_TASKS = Object.freeze([
    {
        id: 'real_title',
        label: 'Guess Real Title',
        shortLabel: 'Real Title',
        description: 'Guess the real listing title or fool everyone with a fake one'
    },
    {
        id: 'funniest',
        label: 'Funniest Title',
        shortLabel: 'Funniest Title',
        description: 'Write the funniest title for the photo and vote for your favorite (real title hidden)'
    }
]);

export const DEFAULT_SCAMMERS_TASK = 'real_title';

const VALID_SCAMMERS_TASK_IDS = new Set(SCAMMERS_TASKS.map((t) => t.id));

export function isValidScammersTask (task)
{
    return VALID_SCAMMERS_TASK_IDS.has(task);
}

export function getScammersTaskMeta (task)
{
    return SCAMMERS_TASKS.find((t) => t.id === task) || SCAMMERS_TASKS[0];
}

export const SCAMMERS_POINTS = Object.freeze({
    exactGuess: 200,
    correctVote: 100,
    fooledPlayer: 50
});

export const SCAMMERS_MAX_TITLE_LENGTH = 80;

const FILLER_TOKENS = new Set([
    'myydään', 'myydaan', 'myyntiin', 'annetaan',
    'uusi', 'uudet', 'vanha', 'vanhat', 'hyvä', 'hyva', 'hyväkuntoinen', 'hyvakuntoinen',
    'siisti', 'siistit', 'käyttämätön', 'kayttamaton', 'löytö', 'loyto', 'edullinen',
    'koko', 'cm', 'mm', 'm', 'kg', 'g', 'l', 'kpl', 'pari', 'paria', 'set', 'setti',
    'e', 'eur', 'euro', 'euroa', 'nro', 'no', 'nr',
    'ja', 'tai', 'sekä', 'seka', 'sis', 'sisältää', 'sisaltaa', 'mukaan', 'kanssa',
    'the', 'a', 'an', 'of', 'for', 'with', 'and', 'or', 'in', 'on'
]);

export function sanitizeSubmittedTitle (raw)
{
    return String(raw ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SCAMMERS_MAX_TITLE_LENGTH);
}

export function normalizeTitleForMatch (raw)
{
    return String(raw ?? '')
        .normalize('NFC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function levenshteinDistance (a, b)
{
    if (a === b) return 0;
    const lenA = a.length;
    const lenB = b.length;
    if (lenA === 0) return lenB;
    if (lenB === 0) return lenA;

    let prev = new Array(lenB + 1);
    let curr = new Array(lenB + 1);

    for (let j = 0; j <= lenB; j += 1)
    {
        prev[j] = j;
    }

    for (let i = 1; i <= lenA; i += 1)
    {
        curr[0] = i;
        const charA = a[i - 1];
        for (let j = 1; j <= lenB; j += 1)
        {
            const cost = charA === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(
                prev[j] + 1,
                curr[j - 1] + 1,
                prev[j - 1] + cost
            );
        }
        [prev, curr] = [curr, prev];
    }

    return prev[lenB];
}

function stringSimilarity (a, b)
{
    if (!a || !b) return 0;
    if (a === b) return 1;
    const maxLen = Math.max(a.length, b.length);
    return 1 - (levenshteinDistance(a, b) / maxLen);
}

function extractSignificantTokens (normalized)
{
    const allTokens = normalized.split(' ').filter(Boolean);
    if (allTokens.length === 0)
    {
        return [];
    }

    const nonFiller = allTokens.filter((t) => !FILLER_TOKENS.has(t));
    const base = nonFiller.length > 0 ? nonFiller : allTokens;
    const nonNumeric = base.filter((t) => !/^\d+$/.test(t));
    return nonNumeric.length > 0 ? nonNumeric : base;
}

function tokensMatch (a, b)
{
    if (a === b) return true;
    const minLen = Math.min(a.length, b.length);
    const maxLen = Math.max(a.length, b.length);

    if (minLen >= 4 && stringSimilarity(a, b) >= 0.78)
    {
        return true;
    }

    if (minLen >= 5 && (a.startsWith(b) || b.startsWith(a)) && (minLen / maxLen) >= 0.72)
    {
        return true;
    }

    return false;
}

/**
 * Determines whether a player's Part 1 title guess is "correct enough"
 * compared to the real Tori.fi listing headline.
 */
export function isTitleCorrectEnough (guess, realHeadline)
{
    const normGuess = normalizeTitleForMatch(guess);
    const normReal = normalizeTitleForMatch(realHeadline);

    if (!normGuess || !normReal)
    {
        return false;
    }

    if (normGuess === normReal)
    {
        return true;
    }

    // Spaceless check handles Finnish compound words ("piian peili" vs "piianpeili")
    const compactGuess = normGuess.replace(/\s+/g, '');
    const compactReal = normReal.replace(/\s+/g, '');

    if (compactGuess === compactReal)
    {
        return true;
    }

    const minCompactLen = Math.min(compactGuess.length, compactReal.length);
    const maxCompactLen = Math.max(compactGuess.length, compactReal.length);

    if (minCompactLen >= 3)
    {
        const compactDist = levenshteinDistance(compactGuess, compactReal);
        const compactSim = 1 - (compactDist / maxCompactLen);
        if (maxCompactLen <= 4)
        {
            if (compactDist <= 1 && minCompactLen >= 4)
            {
                return true;
            }
        }
        else if (compactSim >= 0.80)
        {
            return true;
        }
    }

    if (Math.min(normGuess.length, normReal.length) >= 5 && stringSimilarity(normGuess, normReal) >= 0.80)
    {
        return true;
    }

    // Key-word overlap check (with fuzzy Finnish inflection tolerance)
    const realTokens = extractSignificantTokens(normReal);
    const guessTokens = extractSignificantTokens(normGuess);

    if (realTokens.length === 0 || guessTokens.length === 0)
    {
        return false;
    }

    let matchedReal = 0;
    for (const rt of realTokens)
    {
        if (guessTokens.some((gt) => tokensMatch(gt, rt)))
        {
            matchedReal += 1;
        }
    }

    let matchedGuess = 0;
    for (const gt of guessTokens)
    {
        if (realTokens.some((rt) => tokensMatch(gt, rt)))
        {
            matchedGuess += 1;
        }
    }

    const realCoverage = matchedReal / realTokens.length;
    const guessPrecision = matchedGuess / guessTokens.length;

    if (realTokens.length === 1)
    {
        return realCoverage === 1 && guessPrecision >= 0.65;
    }

    return realCoverage >= 0.75 && guessPrecision >= 0.65;
}

/**
 * Evaluates all Part 1 submissions, identifies exact/correct-enough guessers
 * (in 'real_title' task), merges duplicate player titles (case/punctuation-insensitive),
 * and builds the shuffled Part 2 voting choices array.
 */
export function buildVotingChoices (players, realHeadline, { task = DEFAULT_SCAMMERS_TASK } = {})
{
    const isFunniest = task === 'funniest';
    const exactGuesserIds = new Set();
    const fakeByKey = new Map();
    let fakeCounter = 0;

    for (const player of players)
    {
        const rawText = sanitizeSubmittedTitle(player.currentRound?.titleText || '');
        if (!rawText)
        {
            continue;
        }

        if (!isFunniest && isTitleCorrectEnough(rawText, realHeadline))
        {
            exactGuesserIds.add(player.id);
            continue;
        }

        const key = normalizeTitleForMatch(rawText) || rawText.toLowerCase();
        const existing = fakeByKey.get(key);
        if (existing)
        {
            if (!existing.authorIds.includes(player.id))
            {
                existing.authorIds.push(player.id);
            }
        }
        else
        {
            fakeCounter += 1;
            fakeByKey.set(key, {
                id: `fake-${fakeCounter}`,
                text: rawText,
                isReal: false,
                authorIds: [player.id]
            });
        }
    }

    const choices = isFunniest
        ? [...fakeByKey.values()]
        : [
            {
                id: 'real',
                text: realHeadline,
                isReal: true,
                authorIds: []
            },
            ...fakeByKey.values()
        ];

    // Fisher-Yates shuffle
    for (let i = choices.length - 1; i > 0; i -= 1)
    {
        const j = Math.floor(Math.random() * (i + 1));
        [choices[i], choices[j]] = [choices[j], choices[i]];
    }

    return {
        choices,
        exactGuesserIds,
        fakeCount: fakeByKey.size
    };
}

/**
 * Scores all players for a Scammers' Titles round:
 *  - 'real_title' task:
 *      +200 pts for a correct-enough Part 1 title guess
 *      +100 pts for picking the real title in Part 2
 *      +50 pts per player who picked your fake title in Part 2
 *  - 'funniest' task:
 *      0 pts for matching the real title (disabled)
 *      +50 pts per player who voted for your title in Part 2
 */
export function calculateScammersRoundScores (
    players,
    choices,
    exactGuesserIds,
    { task = DEFAULT_SCAMMERS_TASK } = {}
)
{
    const isFunniest = task === 'funniest';
    const choiceById = new Map(choices.map((c) => [c.id, c]));
    const playerById = new Map(players.map((p) => [p.id, p]));
    const results = new Map();

    for (const p of players)
    {
        const isExact = !isFunniest && exactGuesserIds.has(p.id);
        results.set(p.id, {
            submittedTitle: sanitizeSubmittedTitle(p.currentRound?.titleText || ''),
            isExactGuess: isExact,
            exactPoints: isExact ? SCAMMERS_POINTS.exactGuess : 0,
            voteChoiceId: isExact ? null : (p.currentRound?.voteChoiceId || null),
            votedTitle: null,
            votedIsReal: false,
            votedAuthorNames: [],
            votePoints: 0,
            fooledVoterNames: [],
            fooledCount: 0,
            bluffPoints: 0,
            totalPoints: isExact ? SCAMMERS_POINTS.exactGuess : 0
        });
    }

    for (const p of players)
    {
        const entry = results.get(p.id);
        if (entry.isExactGuess || !entry.voteChoiceId)
        {
            continue;
        }

        const choice = choiceById.get(entry.voteChoiceId);
        if (!choice)
        {
            entry.voteChoiceId = null;
            continue;
        }

        // Guard against self-voting
        if (choice.authorIds.includes(p.id))
        {
            entry.voteChoiceId = null;
            continue;
        }

        entry.votedTitle = choice.text;
        entry.votedIsReal = !isFunniest && Boolean(choice.isReal);

        if (!isFunniest && choice.isReal)
        {
            entry.votePoints = SCAMMERS_POINTS.correctVote;
            entry.totalPoints += SCAMMERS_POINTS.correctVote;
        }
        else if (!choice.isReal)
        {
            entry.votedAuthorNames = choice.authorIds
                .map((aid) => playerById.get(aid)?.name)
                .filter(Boolean);

            for (const authorId of choice.authorIds)
            {
                const authorEntry = results.get(authorId);
                if (authorEntry)
                {
                    authorEntry.fooledCount += 1;
                    authorEntry.fooledVoterNames.push(p.name);
                    authorEntry.bluffPoints += SCAMMERS_POINTS.fooledPlayer;
                    authorEntry.totalPoints += SCAMMERS_POINTS.fooledPlayer;
                }
            }
        }
    }

    return results;
}
