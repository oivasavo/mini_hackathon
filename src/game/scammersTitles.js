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
    },
    {
        id: 'spy_tori',
        label: 'spyTori',
        description: 'One player is the Spy and sees only the category. Find them before time runs out!'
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
        description: 'Write the funniest title and rank everyone’s answers from best to worst (real title hidden)'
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

/**
 * Extracts non-empty sentences from a listing's description split on periods,
 * excluding the periods themselves.
 */
export function extractSafetyQuipSentences (listing)
{
    const desc = String(listing?.description ?? '').replace(/\s+/g, ' ').trim();
    if (!desc)
    {
        return [];
    }

    return desc
        .split('.')
        .map((part) => sanitizeSubmittedTitle(part))
        .filter(Boolean);
}

/**
 * SafetyQuip helper:
 *  - 0..(S-1): Nth sentence from description (excluding periods)
 *  - S: original listing headline (if non-empty)
 *  - S+1, S+2, ...: "1", "2", "3", ...
 */
export function extractSafetyQuipTitle (listing, usageIndex = 0)
{
    const idx = Math.max(0, Math.floor(Number(usageIndex) || 0));
    const sentences = extractSafetyQuipSentences(listing);
    if (idx < sentences.length)
    {
        return sentences[idx];
    }

    const afterSentences = idx - sentences.length;
    const originalTitle = sanitizeSubmittedTitle(listing?.headline ?? '');
    if (afterSentences === 0 && originalTitle)
    {
        return originalTitle;
    }

    const fallbackNumber = originalTitle ? afterSentences : (afterSentences + 1);
    return String(fallbackNumber);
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

/**
 * Scores a ranked 'funniest' round where every voter drags all other players'
 * titles from best (index 0) to worst (last index).
 *
 * Answers are ordered from best to worst by average normalized rank across voters.
 * Final points are scaled by SCAMMERS_POINTS.fooledPlayer (50):
 *   1st (best)  -> (M - 1) * 50
 *   2nd         -> (M - 2) * 50
 *   ...
 *   last (worst)-> 0
 * where M is the number of ranked answers. Ties share the same rank & points.
 */
export function calculateRankedFunniestScores (players, choices)
{
    const choiceById = new Map(choices.map((c) => [c.id, c]));
    const playerById = new Map(players.map((p) => [p.id, p]));
    const statsByChoiceId = new Map();

    for (const choice of choices)
    {
        statsByChoiceId.set(choice.id, {
            choice,
            rankSum: 0,
            normSum: 0,
            voteCount: 0,
            topPickVoters: []
        });
    }

    const voterTopPickByPlayerId = new Map();
    let totalBallots = 0;

    for (const p of players)
    {
        const rawOrder = Array.isArray(p.currentRound?.voteOrder) ? p.currentRound.voteOrder : null;
        if (!rawOrder || rawOrder.length === 0)
        {
            continue;
        }

        // Deduplicate & strip any invalid or self-authored choice IDs
        const seen = new Set();
        const validOrder = [];
        for (const id of rawOrder)
        {
            if (seen.has(id)) continue;
            const c = choiceById.get(id);
            if (!c || c.authorIds.includes(p.id)) continue;
            seen.add(id);
            validOrder.push(id);
        }

        if (validOrder.length === 0)
        {
            continue;
        }

        totalBallots += 1;
        const k = validOrder.length;
        const topChoice = choiceById.get(validOrder[0]);
        if (topChoice)
        {
            voterTopPickByPlayerId.set(p.id, {
                choiceId: topChoice.id,
                text: topChoice.text,
                authorNames: topChoice.authorIds
                    .map((aid) => playerById.get(aid)?.name)
                    .filter(Boolean)
            });
        }

        for (let idx = 0; idx < k; idx += 1)
        {
            const cid = validOrder[idx];
            const st = statsByChoiceId.get(cid);
            if (!st) continue;
            st.rankSum += (idx + 1);
            st.normSum += k > 1 ? ((k - 1 - idx) / (k - 1)) : 1;
            st.voteCount += 1;
            if (idx === 0)
            {
                st.topPickVoters.push({
                    id: p.id,
                    name: p.name,
                    characterId: p.characterId
                });
            }
        }
    }

    const EPSILON = 1e-9;
    const rankedStats = Array.from(statsByChoiceId.values()).map((st) => ({
        ...st,
        avgRank: st.voteCount > 0 ? Number((st.rankSum / st.voteCount).toFixed(2)) : null,
        avgNorm: st.voteCount > 0 ? (st.normSum / st.voteCount) : -1
    }));

    rankedStats.sort((a, b) =>
    {
        if (Math.abs(b.avgNorm - a.avgNorm) > EPSILON)
        {
            return b.avgNorm - a.avgNorm;
        }
        const aRank = a.avgRank ?? Infinity;
        const bRank = b.avgRank ?? Infinity;
        if (Math.abs(aRank - bRank) > EPSILON)
        {
            return aRank - bRank;
        }
        return b.topPickVoters.length - a.topPickVoters.length;
    });

    const M = rankedStats.length;
    let prevNorm = null;
    let prevVoteCount = null;
    let currentRankIndex = 0;

    for (let i = 0; i < M; i += 1)
    {
        const st = rankedStats[i];
        const sameAsPrev = prevNorm !== null
            && Math.abs(st.avgNorm - prevNorm) <= EPSILON
            && (st.voteCount > 0) === (prevVoteCount > 0);
        if (!sameAsPrev)
        {
            currentRankIndex = i;
            prevNorm = st.avgNorm;
            prevVoteCount = st.voteCount;
        }
        st.rankIndex = currentRankIndex;
        st.placement = currentRankIndex + 1;
        st.pointsEach = (M > 1 && totalBallots > 0 && st.voteCount > 0)
            ? Math.max(0, (M - 1 - currentRankIndex) * SCAMMERS_POINTS.fooledPlayer)
            : 0;
        st.isTopVoted = totalBallots > 0 && st.voteCount > 0 && currentRankIndex === 0;
    }

    const placementCounts = new Map();
    for (const st of rankedStats)
    {
        placementCounts.set(st.placement, (placementCounts.get(st.placement) || 0) + 1);
    }
    for (const st of rankedStats)
    {
        st.isTiedPlacement = (placementCounts.get(st.placement) || 0) > 1;
    }

    const results = new Map();
    for (const p of players)
    {
        const topPick = voterTopPickByPlayerId.get(p.id) || null;
        results.set(p.id, {
            submittedTitle: sanitizeSubmittedTitle(p.currentRound?.titleText || ''),
            usedSafetyQuip: Boolean(p.currentRound?.usedSafetyQuip),
            isExactGuess: false,
            exactPoints: 0,
            voteChoiceId: topPick ? topPick.choiceId : null,
            votedTitle: topPick ? topPick.text : null,
            votedIsReal: false,
            votedAuthorNames: topPick ? topPick.authorNames : [],
            votePoints: 0,
            fooledVoterNames: [],
            fooledCount: 0,
            bluffPoints: 0,
            rankedPlacement: null,
            rankedTotalChoices: M,
            rankedAvgRank: null,
            rankedIsTied: false,
            topPickCount: 0,
            totalPoints: 0
        });
    }

    for (const st of rankedStats)
    {
        const safetyQuipAuthorIds = st.choice.authorIds.filter(
            (aid) => Boolean(playerById.get(aid)?.currentRound?.usedSafetyQuip)
        );
        st.safetyQuipAuthorIds = safetyQuipAuthorIds;
        st.isSafetyQuip = safetyQuipAuthorIds.length > 0;
        st.allSafetyQuip = st.choice.authorIds.length > 0 && safetyQuipAuthorIds.length === st.choice.authorIds.length;
        st.halfPointsEach = Math.round(st.pointsEach / 2);
        st.displayPointsEach = st.allSafetyQuip ? st.halfPointsEach : st.pointsEach;

        for (const authorId of st.choice.authorIds)
        {
            const entry = results.get(authorId);
            if (!entry) continue;
            const authorUsedQuip = Boolean(playerById.get(authorId)?.currentRound?.usedSafetyQuip);
            const awardedPts = authorUsedQuip ? st.halfPointsEach : st.pointsEach;
            entry.usedSafetyQuip = authorUsedQuip;
            entry.rankedPlacement = st.placement;
            entry.rankedTotalChoices = M;
            entry.rankedAvgRank = st.avgRank;
            entry.rankedIsTied = st.isTiedPlacement;
            entry.topPickCount = st.topPickVoters.length;
            entry.fooledCount = st.topPickVoters.length;
            entry.fooledVoterNames = st.topPickVoters.map((v) => v.name);
            entry.bluffPoints = awardedPts;
            entry.totalPoints = awardedPts;
        }
    }

    return {
        scoresByPlayerId: results,
        rankedStats
    };
}
