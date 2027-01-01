import { ALL_CATEGORIES, LISTING_TEMPLATES, getAvailablePriceBounds, pickRoundListings } from '../data/toriListings.js';
import { pickCharacterForPlayer } from '../data/characters.js';
import {
    DEFAULT_SCORING_MODE,
    calculateAllPlayerRoundScores,
    formatAccuracyLabel,
    isValidScoringMode
} from './scoring.js';
import {
    DEFAULT_GAME_MODE,
    DEFAULT_SCAMMERS_TASK,
    SCAMMERS_POINTS,
    buildVotingChoices,
    calculateRankedFunniestScores,
    calculateScammersRoundScores,
    extractSafetyQuipTitle,
    isValidGameMode,
    isValidScammersTask,
    sanitizeSubmittedTitle
} from './scammersTitles.js';

export const ALLOWED_ROUND_COUNTS = [3, 5, 10];

export const PHASE_DURATIONS_SEC = {
    part1: 20,
    part2: 20,
    part3: 20,
    write: 40,
    vote: 25,
    roundStartCountdown: 1,
    betweenHintsCountdown: 1,
    roundResultsAutoNext: 20
};

export const MIN_PHASE_DURATION_SEC = 5;
export const MAX_PHASE_DURATION_SEC = 120;

export const DEFAULT_SPY_DURATION_MIN = 5;
export const MIN_SPY_DURATION_MIN = 1;
export const MAX_SPY_DURATION_MIN = 15;
export const SPY_CANDIDATE_COUNT = 30;
export const MIN_SPY_CANDIDATE_COUNT = 4;
export const MAX_SPY_CANDIDATE_COUNT = 100;
export const SPY_VIEW_MODES = Object.freeze(['grid', 'swipe']);

export const EMOJI_SPAM_POOL = Object.freeze([
    '🔥', '😂', '💀', '👀', '🤡', '🤑', '😱', '🤯', '🕵️', '💎', '🚀', '💩',
    '🎉', '❤️', '👏', '🤔', '🥶', '🥵', '👻', '🐸', '🦊', '🦄', '🍕', '💸',
    '⚡', '🎯', '👑', '🫡', '😭', '🫠', '🤝', '🚩', '💣', '🎭', '🧠', '🥳'
]);

function pickRandomEmojis(count = 3) {
    return shuffleArray(EMOJI_SPAM_POOL).slice(0, count);
}

export const EDITABLE_PHASE_KEYS = Object.freeze([
    'part1',
    'part2',
    'part3',
    'write',
    'vote'
]);

function createEmptyRoundGuesses() {
    return {
        part1: null,
        part2: null,
        part3: null,
        part1Submitted: false,
        part2Submitted: false,
        part3Submitted: false,
        keptPart2: false,
        keptPart3: false,
        draft: null,
        // Scammers' Titles fields
        titleText: '',
        titleSubmitted: false,
        titleLocked: false,
        usedSafetyQuip: false,
        safetyQuipIndex: null,
        draftTitle: '',
        isExactPart1: false,
        voteChoiceId: null,
        voteOrder: null,
        voteLocked: false,
        draftVoteChoiceId: null,
        draftVoteOrder: null,
        // spyTori fields
        spyVoteTargetId: null,
        spyVoteLocked: false
    };
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

/**
 * Assigns standard competition ranks (1, 1, 3) and `isTied` flags
 * to an array already sorted descending by totalPoints.
 */
function assignCompetitionRanks(sortedItems) {
    const countByPoints = new Map();
    for (const item of sortedItems) {
        const pts = item.totalPoints ?? 0;
        countByPoints.set(pts, (countByPoints.get(pts) || 0) + 1);
    }

    let prevPoints = null;
    let currentRank = 0;
    return sortedItems.map((item, idx) => {
        const pts = item.totalPoints ?? 0;
        if (pts !== prevPoints) {
            currentRank = idx + 1;
            prevPoints = pts;
        }
        return {
            ...item,
            rank: currentRank,
            isTied: (countByPoints.get(pts) || 0) > 1
        };
    });
}

function sanitizePlayerName(rawName) {
    return String(rawName ?? '').trim().slice(0, 20);
}

export class GameEngine {
    constructor({ onStateChange } = {}) {
        this.onStateChange = onStateChange || (() => { });

        this.totalRounds = 5;
        this.matchRounds = 5;
        this.currentRound = 0; // 1-based during gameplay
        this.gameMode = DEFAULT_GAME_MODE; // 'price' | 'scammers_titles' | 'spy_tori'
        this.scammersTask = DEFAULT_SCAMMERS_TASK; // 'real_title' | 'funniest'
        this.phase = 'waiting'; // 'waiting' | 'part1' | 'part2' | 'part3' | 'write' | 'vote' | 'spy_play' | 'countdown' | 'round_results' | 'game_over'
        this.nextPhase = null;  // 'part1' | 'part2' | 'part3' | 'write' | 'vote' | 'spy_play' during 'countdown'
        this.paused = false;

        this.selectedCategories = [...ALL_CATEGORIES];
        this.priceMin = null; // null = lowest available price
        this.priceMax = null; // null = highest available price
        this.scoringMode = DEFAULT_SCORING_MODE;
        this.closestBonus = false;
        this.phaseDurationsSec = {
            part1: PHASE_DURATIONS_SEC.part1,
            part2: PHASE_DURATIONS_SEC.part2,
            part3: PHASE_DURATIONS_SEC.part3,
            write: PHASE_DURATIONS_SEC.write,
            vote: PHASE_DURATIONS_SEC.vote
        };
        this.spyDurationMin = DEFAULT_SPY_DURATION_MIN;
        this.spyCandidateCount = SPY_CANDIDATE_COUNT;
        this.spyViewMode = 'grid'; // 'grid' | 'swipe'
        this.spyAutoEliminate = false;
        this.spyMineReveal = false;
        this.spyAllSpies = false;
        this.emojiSpamEnabled = true;
        this.usedListingIds = new Set(); // Persists for the entire room lifetime

        this.listings = [];
        this.players = []; // Host is NEVER included in this array
        this.hostPlayerId = null; // First joined player (VIP) with remote host controls
        this.qrModalOpen = false; // Synced enlarged QR modal state for the TV display
        this.roundChoices = []; // Scammers' Titles Part 2 choices
        this.exactGuesserIds = new Set(); // Scammers' Titles Part 1 exact guessers
        this.safetyQuipCount = 0; // Per-round SafetyQuip sequence counter
        this.lastRoundSummary = null;
        this.spyPlayerId = null; // spyTori chosen spy player ID
        this.spyFirstPlayerId = null; // spyTori randomized first guesser / asker
        this.spyCandidateListings = []; // Shuffled listings shown to the spy (1 real + decoys)
        this.spyAutoElimOrder = []; // Shuffled decoy IDs eliminated progressively over time
        this.spyAutoEliminatedIds = []; // Decoy IDs already auto-crossed out
        this.spyGuessedListing = null; // Listing the spy guessed (if they took a shot)
        this.spyGuesserId = null; // Which spy submitted the guess (useful in all-spies debug mode)
        this.spyOutcome = null; // spyTori final outcome summary

        this.phaseDurationMs = 0;
        this.timeRemainingMs = 0;
        this._lastTickAt = 0;
        this._lastBroadcastSec = null;
        this._tickInterval = null;
    }

    _ensureHostPlayer() {
        const current = this.players.find((p) => p.id === this.hostPlayerId && p.connected);
        if (current) {
            return;
        }
        const nextConnected = this.players.find((p) => p.connected) || null;
        this.hostPlayerId = nextConnected ? nextConnected.id : null;
    }

    transferHostPlayer(fromPlayerId, targetPlayerId) {
        if (fromPlayerId !== null && fromPlayerId !== this.hostPlayerId) {
            return false;
        }
        const target = this.players.find((p) => p.id === targetPlayerId && p.connected);
        if (!target || target.id === this.hostPlayerId) {
            return false;
        }
        this.hostPlayerId = target.id;
        this._notify();
        return true;
    }

    setQrModalOpen(open) {
        const next = Boolean(open);
        if (this.qrModalOpen === next) {
            return true;
        }
        this.qrModalOpen = next;
        this._notify();
        return true;
    }

    toggleQrModal() {
        return this.setQrModalOpen(!this.qrModalOpen);
    }

    setGameMode(mode) {
        if (this.phase !== 'waiting' || !isValidGameMode(mode)) {
            return false;
        }
        if (this.gameMode === mode) {
            return true;
        }
        this.gameMode = mode;
        this._notify();
        return true;
    }

    setScammersTask(task) {
        if (this.phase !== 'waiting' || !isValidScammersTask(task)) {
            return false;
        }
        if (this.scammersTask === task) {
            return true;
        }
        this.scammersTask = task;
        this._notify();
        return true;
    }

    setPhaseDuration(phaseKey, rawSeconds) {
        if (this.phase !== 'waiting' || !EDITABLE_PHASE_KEYS.includes(phaseKey)) {
            return false;
        }
        const parsed = Number(rawSeconds);
        if (!Number.isFinite(parsed)) {
            return false;
        }
        const clamped = Math.max(
            MIN_PHASE_DURATION_SEC,
            Math.min(MAX_PHASE_DURATION_SEC, Math.round(parsed))
        );
        if (this.phaseDurationsSec[phaseKey] === clamped) {
            return true;
        }
        this.phaseDurationsSec[phaseKey] = clamped;
        this._notify();
        return true;
    }

    setSpyDurationMin(rawMinutes) {
        if (this.phase !== 'waiting') {
            return false;
        }
        const parsed = Number(rawMinutes);
        if (!Number.isFinite(parsed)) {
            return false;
        }
        const clamped = Math.max(
            MIN_SPY_DURATION_MIN,
            Math.min(MAX_SPY_DURATION_MIN, Math.round(parsed))
        );
        if (this.spyDurationMin === clamped) {
            return true;
        }
        this.spyDurationMin = clamped;
        this._notify();
        return true;
    }

    setSpyCandidateCount(rawCount) {
        if (this.phase !== 'waiting') {
            return false;
        }
        const parsed = Number(rawCount);
        if (!Number.isFinite(parsed)) {
            return false;
        }
        const clamped = Math.max(
            MIN_SPY_CANDIDATE_COUNT,
            Math.min(MAX_SPY_CANDIDATE_COUNT, Math.round(parsed))
        );
        if (this.spyCandidateCount === clamped) {
            return true;
        }
        this.spyCandidateCount = clamped;
        this._notify();
        return true;
    }

    setSpyViewMode(mode) {
        if (this.phase !== 'waiting' || !SPY_VIEW_MODES.includes(mode)) {
            return false;
        }
        if (this.spyViewMode === mode) {
            return true;
        }
        this.spyViewMode = mode;
        this._notify();
        return true;
    }

    setSpyAutoEliminate(enabled) {
        if (this.phase !== 'waiting') {
            return false;
        }
        const next = Boolean(enabled);
        if (this.spyAutoEliminate === next) {
            return true;
        }
        this.spyAutoEliminate = next;
        this._notify();
        return true;
    }

    toggleSpyAutoEliminate() {
        return this.setSpyAutoEliminate(!this.spyAutoEliminate);
    }

    setSpyMineReveal(enabled) {
        if (this.phase !== 'waiting') {
            return false;
        }
        const next = Boolean(enabled);
        if (this.spyMineReveal === next) {
            return true;
        }
        this.spyMineReveal = next;
        this._notify();
        return true;
    }

    toggleSpyMineReveal() {
        return this.setSpyMineReveal(!this.spyMineReveal);
    }

    setSpyAllSpies(enabled) {
        if (this.phase !== 'waiting') {
            return false;
        }
        const next = Boolean(enabled);
        if (this.spyAllSpies === next) {
            return true;
        }
        this.spyAllSpies = next;
        this._notify();
        return true;
    }

    toggleSpyAllSpies() {
        return this.setSpyAllSpies(!this.spyAllSpies);
    }

    setEmojiSpamEnabled(enabled) {
        if (this.phase !== 'waiting') {
            return false;
        }
        const next = Boolean(enabled);
        if (this.emojiSpamEnabled === next) {
            return true;
        }
        this.emojiSpamEnabled = next;
        this._notify();
        return true;
    }

    toggleEmojiSpam() {
        return this.setEmojiSpamEnabled(!this.emojiSpamEnabled);
    }

    resetPhaseDurations(mode = this.gameMode) {
        if (this.phase !== 'waiting') {
            return false;
        }
        if (mode === 'spy_tori') {
            this.spyDurationMin = DEFAULT_SPY_DURATION_MIN;
            this._notify();
            return true;
        }
        const keys = mode === 'scammers_titles'
            ? ['write', 'vote']
            : ['part1', 'part2', 'part3'];
        for (const key of keys) {
            this.phaseDurationsSec[key] = PHASE_DURATIONS_SEC[key];
        }
        this._notify();
        return true;
    }

    setTotalRounds(count) {
        const numeric = Number(count);
        if (this.phase !== 'waiting' || !ALLOWED_ROUND_COUNTS.includes(numeric)) {
            return false;
        }
        this.totalRounds = numeric;
        this._notify();
        return true;
    }

    setScoringMode(mode) {
        if (this.phase !== 'waiting' || !isValidScoringMode(mode)) {
            return false;
        }
        if (this.scoringMode === mode) {
            return true;
        }
        this.scoringMode = mode;
        this._notify();
        return true;
    }

    setClosestBonus(enabled) {
        if (this.phase !== 'waiting') {
            return false;
        }
        this.closestBonus = Boolean(enabled);
        this._notify();
        return true;
    }

    toggleClosestBonus() {
        return this.setClosestBonus(!this.closestBonus);
    }

    toggleCategory(category) {
        if (this.phase !== 'waiting' || !ALL_CATEGORIES.includes(category)) {
            return false;
        }

        const idx = this.selectedCategories.indexOf(category);
        if (idx >= 0) {
            // Keep at least one category enabled
            if (this.selectedCategories.length <= 1) {
                return false;
            }
            this.selectedCategories.splice(idx, 1);
        }
        else {
            this.selectedCategories.push(category);
        }

        this._notify();
        return true;
    }

    setAllCategories(enabled) {
        if (this.phase !== 'waiting') {
            return false;
        }
        if (enabled) {
            this.selectedCategories = [...ALL_CATEGORIES];
        }
        this._notify();
        return true;
    }

    getAvailablePriceBounds() {
        return getAvailablePriceBounds(this.selectedCategories, this.usedListingIds);
    }

    getEffectivePriceRange() {
        const bounds = this.getAvailablePriceBounds();
        const effectiveMin = (this.priceMin !== null && this.priceMin > bounds.min)
            ? this.priceMin
            : bounds.min;

        let effectiveMax;
        if (this.priceMax !== null) {
            if (this.priceMax >= bounds.max && effectiveMin <= bounds.max) {
                effectiveMax = bounds.max;
            }
            else {
                effectiveMax = Math.max(effectiveMin, this.priceMax);
            }
        }
        else {
            effectiveMax = Math.max(bounds.max, effectiveMin);
        }

        return {
            min: effectiveMin,
            max: effectiveMax,
            boundsMin: bounds.min,
            boundsMax: bounds.max,
            isCustom: this.priceMin !== null || this.priceMax !== null
        };
    }

    setPriceRange(minVal, maxVal) {
        if (this.phase !== 'waiting') {
            return false;
        }

        const bounds = this.getAvailablePriceBounds();
        const parseBound = (v) => {
            if (v === null || v === '') {
                return null;
            }
            const n = Number(v);
            if (!Number.isFinite(n)) {
                return null;
            }
            return Math.max(0, Math.round(n));
        };

        let nextMin = minVal === undefined ? this.priceMin : parseBound(minVal);
        let nextMax = maxVal === undefined ? this.priceMax : parseBound(maxVal);

        if (nextMin !== null && nextMin <= bounds.min) {
            nextMin = null;
        }
        if (nextMax !== null && nextMax >= bounds.max) {
            nextMax = null;
        }

        const effMin = nextMin !== null ? nextMin : bounds.min;
        const effMax = nextMax !== null ? nextMax : bounds.max;

        if (effMin > effMax) {
            if (minVal !== undefined && maxVal === undefined) {
                nextMax = effMin >= bounds.max ? null : effMin;
            }
            else if (maxVal !== undefined && minVal === undefined) {
                nextMin = effMax <= bounds.min ? null : effMax;
            }
            else {
                nextMax = effMin >= bounds.max ? null : effMin;
            }
        }

        this.priceMin = nextMin;
        this.priceMax = nextMax;
        this._notify();
        return true;
    }

    resetPriceRange() {
        if (this.phase !== 'waiting') {
            return false;
        }
        this.priceMin = null;
        this.priceMax = null;
        this._notify();
        return true;
    }

    getAvailableListingCount() {
        const allowed = new Set(this.selectedCategories);
        if (this.gameMode === 'scammers_titles' || this.gameMode === 'spy_tori') {
            return LISTING_TEMPLATES.filter(
                (item) => allowed.has(item.category)
                    && !this.usedListingIds.has(item.id)
                    && Boolean(item.image && item.headline)
            ).length;
        }
        const { min, max } = this.getEffectivePriceRange();
        return LISTING_TEMPLATES.filter(
            (item) => allowed.has(item.category)
                && !this.usedListingIds.has(item.id)
                && item.price >= min
                && item.price <= max
        ).length;
    }

    addOrReclaimPlayer(playerId, rawName) {
        const name = sanitizePlayerName(rawName);
        if (!name) {
            return null;
        }

        const normalized = name.toLowerCase();
        const existing = this.players.find((p) => p.name.toLowerCase() === normalized);

        if (existing) {
            const previousId = existing.id;
            const inheritedPoints = existing.totalPoints;
            const inherited = this.phase !== 'waiting' && (existing.totalPoints > 0 || existing.history.length > 0 || !existing.connected);

            existing.id = playerId;
            existing.name = name;
            existing.connected = true;

            if (previousId !== playerId) {
                if (this.hostPlayerId === previousId) {
                    this.hostPlayerId = playerId;
                }
                if (this.spyPlayerId === previousId) {
                    this.spyPlayerId = playerId;
                }
                if (this.spyFirstPlayerId === previousId) {
                    this.spyFirstPlayerId = playerId;
                }
                if (this.spyGuesserId === previousId) {
                    this.spyGuesserId = playerId;
                }
                for (const p of this.players) {
                    if (p.currentRound?.spyVoteTargetId === previousId) {
                        p.currentRound.spyVoteTargetId = playerId;
                    }
                }
                if (this.exactGuesserIds.has(previousId)) {
                    this.exactGuesserIds.delete(previousId);
                    this.exactGuesserIds.add(playerId);
                }
                for (const choice of this.roundChoices) {
                    const idx = choice.authorIds.indexOf(previousId);
                    if (idx !== -1) {
                        choice.authorIds[idx] = playerId;
                    }
                }
            }

            this._ensureHostPlayer();
            this._notify();
            return {
                player: existing,
                replacedPlayerId: previousId !== playerId ? previousId : null,
                inherited,
                inheritedPoints
            };
        }

        const player = {
            id: playerId,
            name,
            characterId: pickCharacterForPlayer(this.players),
            emojis: pickRandomEmojis(3),
            totalPoints: 0,
            connected: true,
            currentRound: createEmptyRoundGuesses(),
            lastRoundResult: null,
            history: []
        };

        this.players.push(player);
        this._ensureHostPlayer();
        this._notify();

        return {
            player,
            replacedPlayerId: null,
            inherited: false,
            inheritedPoints: 0
        };
    }

    handlePlayerDisconnect(playerId) {
        const idx = this.players.findIndex((p) => p.id === playerId);
        if (idx === -1) {
            return;
        }

        if (this.phase === 'waiting') {
            this.players.splice(idx, 1);
            this._ensureHostPlayer();
        }
        else {
            this.players[idx].connected = false;
            this._ensureHostPlayer();
            if (this._checkAllGuessedEndPart()) {
                return;
            }
        }

        this._notify();
    }

    startGame() {
        if (this.phase !== 'waiting' && this.phase !== 'game_over') {
            return false;
        }

        const isScammers = this.gameMode === 'scammers_titles';
        const isSpyTori = this.gameMode === 'spy_tori';
        let picked;
        if (isSpyTori) {
            const allowed = new Set(this.selectedCategories);
            const withDesc = LISTING_TEMPLATES
                .filter((item) => allowed.has(item.category)
                    && !this.usedListingIds.has(item.id)
                    && Boolean(item.image && item.headline && item.description))
                .map((item) => ({ ...item }));
            const pool = withDesc.length > 0
                ? withDesc
                : LISTING_TEMPLATES
                    .filter((item) => allowed.has(item.category)
                        && !this.usedListingIds.has(item.id)
                        && Boolean(item.image && item.headline))
                    .map((item) => ({ ...item }));
            for (let i = pool.length - 1; i > 0; i -= 1) {
                const j = Math.floor(Math.random() * (i + 1));
                [pool[i], pool[j]] = [pool[j], pool[i]];
            }
            picked = pool.slice(0, Math.min(1, pool.length));
        }
        else if (isScammers) {
            const allowed = new Set(this.selectedCategories);
            const pool = LISTING_TEMPLATES
                .filter((item) => allowed.has(item.category)
                    && !this.usedListingIds.has(item.id)
                    && Boolean(item.image && item.headline))
                .map((item) => ({ ...item }));
            for (let i = pool.length - 1; i > 0; i -= 1) {
                const j = Math.floor(Math.random() * (i + 1));
                [pool[i], pool[j]] = [pool[j], pool[i]];
            }
            picked = pool.slice(0, Math.min(this.totalRounds, pool.length));
        }
        else {
            const priceFilter = this.getEffectivePriceRange();
            picked = pickRoundListings(this.totalRounds, this.selectedCategories, this.usedListingIds, priceFilter);
        }
        if (picked.length === 0) {
            return false;
        }

        for (const item of picked) {
            this.usedListingIds.add(item.id);
        }

        this._stopTimer();

        this.players = this.players
            .filter((p) => p.connected)
            .map((p) => ({
                ...p,
                emojis: pickRandomEmojis(3),
                totalPoints: 0,
                currentRound: createEmptyRoundGuesses(),
                lastRoundResult: null,
                history: []
            }));
        this._ensureHostPlayer();
        this.qrModalOpen = false;

        this.listings = picked;
        this.matchRounds = isSpyTori ? 1 : picked.length;
        this.currentRound = 1;
        this.roundChoices = [];
        this.exactGuesserIds = new Set();
        this.safetyQuipCount = 0;
        this.lastRoundSummary = null;
        this.spyOutcome = null;
        this.spyGuessedListing = null;
        this.spyGuesserId = null;
        this.spyCandidateListings = [];
        this.spyAutoElimOrder = [];
        this.spyAutoEliminatedIds = [];
        if (isSpyTori && this.players.length > 0) {
            const spyIdx = Math.floor(Math.random() * this.players.length);
            this.spyPlayerId = this.players[spyIdx].id;
            const firstIdx = Math.floor(Math.random() * this.players.length);
            this.spyFirstPlayerId = this.players[firstIdx].id;
        }
        else {
            this.spyPlayerId = null;
            this.spyFirstPlayerId = null;
        }
        if (isSpyTori && picked[0]) {
            this.spyCandidateListings = this._buildSpyCandidateListings(picked[0]);
            this.spyAutoElimOrder = shuffleArray(
                this.spyCandidateListings
                    .filter((item) => item.id !== picked[0].id)
                    .map((item) => item.id)
            );
        }
        this.paused = false;

        // 1 second countdown when launching a new round
        const firstPhase = isSpyTori
            ? 'spy_play'
            : (isScammers ? 'write' : 'part1');
        this._enterPhase('countdown', firstPhase, PHASE_DURATIONS_SEC.roundStartCountdown);
        return true;
    }

    returnToLobby() {
        this._stopTimer();
        this.phase = 'waiting';
        this.nextPhase = null;
        this.currentRound = 0;
        this.paused = false;
        this.roundChoices = [];
        this.exactGuesserIds = new Set();
        this.safetyQuipCount = 0;
        this.lastRoundSummary = null;
        this.spyPlayerId = null;
        this.spyFirstPlayerId = null;
        this.spyCandidateListings = [];
        this.spyAutoElimOrder = [];
        this.spyAutoEliminatedIds = [];
        this.spyGuessedListing = null;
        this.spyGuesserId = null;
        this.spyOutcome = null;
        this.listings = [];
        this.players = this.players
            .filter((p) => p.connected)
            .map((p) => ({
                ...p,
                totalPoints: 0,
                currentRound: createEmptyRoundGuesses(),
                lastRoundResult: null,
                history: []
            }));
        this._ensureHostPlayer();
        this._notify();
    }

    togglePause() {
        if (!this._isTimedPhase()) {
            return false;
        }

        this.paused = !this.paused;
        if (!this.paused) {
            this._lastTickAt = Date.now();
        }
        this._notify();
        return this.paused;
    }

    skipCurrentPhase() {
        if (!this._isTimedPhase()) {
            return false;
        }
        this.paused = false;
        if (this.phase === 'spy_play') {
            this._finishSpyRound('host_end');
            return true;
        }
        this._advanceFromTimedPhase();
        return true;
    }

    // ---- spyTori actions ----

    setSpySuspect(playerId, targetPlayerId) {
        if (this.phase !== 'spy_play' || this.paused) {
            return false;
        }
        const player = this.players.find((p) => p.id === playerId);
        if (!player || player.currentRound.spyVoteLocked) {
            return false;
        }
        if (!targetPlayerId || targetPlayerId === player.id) {
            return false;
        }
        const target = this.players.find((p) => p.id === targetPlayerId);
        if (!target) {
            return false;
        }
        player.currentRound.spyVoteTargetId = target.id;
        this._notify();
        return true;
    }

    lockSpyVote(playerId, targetPlayerId) {
        if (this.phase !== 'spy_play' || this.paused) {
            return false;
        }
        const player = this.players.find((p) => p.id === playerId);
        if (!player) {
            return false;
        }
        const resolvedTargetId = targetPlayerId || player.currentRound.spyVoteTargetId;
        if (!resolvedTargetId || resolvedTargetId === player.id) {
            return false;
        }
        const target = this.players.find((p) => p.id === resolvedTargetId);
        if (!target) {
            return false;
        }

        player.currentRound.spyVoteTargetId = target.id;
        player.currentRound.spyVoteLocked = true;

        if (!this._checkAllGuessedEndPart()) {
            this._notify();
        }
        return true;
    }

    unlockSpyVote(playerId) {
        if (this.phase !== 'spy_play' || this.paused) {
            return false;
        }
        const player = this.players.find((p) => p.id === playerId);
        if (!player || !player.currentRound.spyVoteLocked) {
            return false;
        }
        player.currentRound.spyVoteLocked = false;
        this._notify();
        return true;
    }

    declareSpyGuessed() {
        if (this.phase !== 'spy_play') {
            return false;
        }
        this.paused = false;
        this._finishSpyRound('spy_guessed');
        return true;
    }

    _isPlayerSpy(playerId) {
        if (this.gameMode !== 'spy_tori' || !playerId) {
            return false;
        }
        if (this.spyAllSpies) {
            return this.players.some((p) => p.id === playerId);
        }
        return playerId === this.spyPlayerId;
    }

    submitSpyGuess(playerId, listingId) {
        if (this.phase !== 'spy_play' || this.paused) {
            return false;
        }
        if (!this._isPlayerSpy(playerId)) {
            return false;
        }
        const chosen = this.spyCandidateListings.find((item) => item.id === listingId);
        if (!chosen) {
            return false;
        }
        this.spyGuessedListing = { ...chosen };
        this.spyGuesserId = playerId;
        this.paused = false;
        this._finishSpyRound('spy_guess_attempt');
        return true;
    }

    _buildSpyCandidateListings(secretListing) {
        const toCandidate = (item) => ({
            id: item.id,
            category: item.category,
            headline: item.headline,
            image: item.image,
            description: item.description || ''
        });

        const sameCategory = shuffleArray(
            LISTING_TEMPLATES.filter(
                (item) => item.id !== secretListing.id
                    && item.category === secretListing.category
                    && Boolean(item.image && item.headline)
            )
        );

        const neededDecoys = Math.max(0, this.spyCandidateCount - 1);
        const decoys = sameCategory.slice(0, neededDecoys);

        if (decoys.length < neededDecoys) {
            const usedIds = new Set([secretListing.id, ...decoys.map((d) => d.id)]);
            const extras = shuffleArray(
                LISTING_TEMPLATES.filter(
                    (item) => !usedIds.has(item.id) && Boolean(item.image && item.headline)
                )
            );
            decoys.push(...extras.slice(0, neededDecoys - decoys.length));
        }

        return shuffleArray([secretListing, ...decoys]).map(toCandidate);
    }

    nextRound() {
        if (this.phase !== 'round_results') {
            return false;
        }

        if (this.currentRound >= this.matchRounds) {
            this._stopTimer();
            this.phase = 'game_over';
            this.nextPhase = null;
            this.paused = false;
            this._notify();
            return true;
        }

        this.currentRound += 1;
        this.roundChoices = [];
        this.exactGuesserIds = new Set();
        this.safetyQuipCount = 0;
        this.lastRoundSummary = null;
        for (const player of this.players) {
            player.currentRound = createEmptyRoundGuesses();
        }

        // 2, 1 second countdown when launching a new round
        const firstPhase = this.gameMode === 'scammers_titles' ? 'write' : 'part1';
        this._enterPhase('countdown', firstPhase, PHASE_DURATIONS_SEC.roundStartCountdown);
        return true;
    }

    /**
     * Stores an unsubmitted draft price typed by the player.
     * Used ONLY if the player has not submitted a guess in the current part when time runs out.
     */
    setDraftGuess(playerId, rawValue) {
        if (!this._isGuessingPhase() || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player) {
            return false;
        }

        const str = String(rawValue ?? '').trim();
        if (str === '') {
            player.currentRound.draft = null;
            return true;
        }

        const parsed = this._parseWholeEuro(str);
        player.currentRound.draft = parsed;
        return parsed !== null;
    }

    submitGuess(playerId, rawValue) {
        if (!this._isGuessingPhase() || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player) {
            return false;
        }

        const parsed = this._parseWholeEuro(rawValue);
        if (parsed === null) {
            return false;
        }

        const cr = player.currentRound;
        cr.draft = null;

        if (this.phase === 'part1') {
            cr.part1 = parsed;
            cr.part1Submitted = true;
        }
        else if (this.phase === 'part2') {
            cr.part2 = parsed;
            cr.part2Submitted = true;
            cr.keptPart2 = cr.part1 !== null && parsed === cr.part1;
        }
        else if (this.phase === 'part3') {
            const prev = cr.part2 ?? cr.part1;
            cr.part3 = parsed;
            cr.part3Submitted = true;
            cr.keptPart3 = prev !== null && parsed === prev;
        }

        if (!this._checkAllGuessedEndPart()) {
            this._notify();
        }
        return true;
    }

    keepGuess(playerId) {
        if (!this._isGuessingPhase() || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player) {
            return false;
        }

        const cr = player.currentRound;
        cr.draft = null;

        if (this.phase === 'part2') {
            if (cr.part1 === null) {
                return false;
            }
            cr.part2 = cr.part1;
            cr.part2Submitted = true;
            cr.keptPart2 = true;
            if (!this._checkAllGuessedEndPart()) {
                this._notify();
            }
            return true;
        }

        if (this.phase === 'part3') {
            const prev = cr.part2 ?? cr.part1;
            if (prev === null) {
                return false;
            }
            cr.part3 = prev;
            cr.part3Submitted = true;
            cr.keptPart3 = true;
            if (!this._checkAllGuessedEndPart()) {
                this._notify();
            }
            return true;
        }

        return false;
    }

    // ---- Scammers' Titles player actions ----

    setDraftTitle(playerId, rawText) {
        if (this.phase !== 'write' || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player || player.currentRound.titleLocked) {
            return false;
        }

        player.currentRound.draftTitle = sanitizeSubmittedTitle(rawText);
        return true;
    }

    submitTitle(playerId, rawText, { isSafetyQuip = false, lockTitle = false } = {}) {
        if (this.phase !== 'write' || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player || player.currentRound.titleLocked) {
            return false;
        }

        const text = sanitizeSubmittedTitle(rawText);
        if (!text) {
            return false;
        }

        player.currentRound.titleText = text;
        player.currentRound.titleSubmitted = true;
        player.currentRound.titleLocked = Boolean(lockTitle);
        player.currentRound.usedSafetyQuip = Boolean(isSafetyQuip);
        player.currentRound.draftTitle = '';

        if (!this._checkAllGuessedEndPart()) {
            this._notify();
        }
        return true;
    }

    submitSafetyQuip(playerId) {
        if (
            this.phase !== 'write'
            || this.paused
            || this.gameMode !== 'scammers_titles'
            || this.scammersTask !== 'funniest'
        ) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player || player.currentRound.titleLocked) {
            return false;
        }

        // Reuse the player's already-assigned SafetyQuip slot if they click it again in the same round
        if (player.currentRound.safetyQuipIndex === null) {
            player.currentRound.safetyQuipIndex = this.safetyQuipCount;
            this.safetyQuipCount += 1;
        }

        const listing = this.getCurrentListing();
        const text = extractSafetyQuipTitle(listing, player.currentRound.safetyQuipIndex);
        if (!text) {
            return false;
        }

        return this.submitTitle(playerId, text, { isSafetyQuip: true, lockTitle: true });
    }

    _normalizePlayerVoteOrder(playerId, rawOrder) {
        const votableIds = this.roundChoices
            .filter((c) => !c.authorIds.includes(playerId))
            .map((c) => c.id);
        const votableSet = new Set(votableIds);
        const seen = new Set();
        const normalized = [];

        if (Array.isArray(rawOrder)) {
            for (const id of rawOrder) {
                if (votableSet.has(id) && !seen.has(id)) {
                    seen.add(id);
                    normalized.push(id);
                }
            }
        }

        for (const id of votableIds) {
            if (!seen.has(id)) {
                seen.add(id);
                normalized.push(id);
            }
        }

        return normalized;
    }

    setDraftVoteOrder(playerId, rawOrder) {
        if (
            this.phase !== 'vote'
            || this.paused
            || this.gameMode !== 'scammers_titles'
            || this.scammersTask !== 'funniest'
        ) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player || player.currentRound.voteLocked) {
            return false;
        }

        const normalized = this._normalizePlayerVoteOrder(player.id, rawOrder);
        if (normalized.length === 0) {
            return false;
        }

        player.currentRound.draftVoteOrder = normalized;
        return true;
    }

    lockVoteOrder(playerId, rawOrder) {
        if (
            this.phase !== 'vote'
            || this.paused
            || this.gameMode !== 'scammers_titles'
            || this.scammersTask !== 'funniest'
        ) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player) {
            return false;
        }

        const sourceOrder = Array.isArray(rawOrder) && rawOrder.length > 0
            ? rawOrder
            : player.currentRound.draftVoteOrder;
        const normalized = this._normalizePlayerVoteOrder(player.id, sourceOrder);
        if (normalized.length === 0) {
            return false;
        }

        player.currentRound.voteOrder = normalized;
        player.currentRound.draftVoteOrder = normalized;
        player.currentRound.voteLocked = true;

        if (!this._checkAllGuessedEndPart()) {
            this._notify();
        }
        return true;
    }

    setDraftVote(playerId, choiceId) {
        if (this.phase !== 'vote' || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player || this.exactGuesserIds.has(player.id) || player.currentRound.voteLocked) {
            return false;
        }

        const validChoice = this.roundChoices.find(
            (c) => c.id === choiceId && !c.authorIds.includes(player.id)
        );
        if (!validChoice) {
            return false;
        }

        player.currentRound.draftVoteChoiceId = validChoice.id;
        this._notify();
        return true;
    }

    lockVote(playerId, choiceId) {
        if (this.phase !== 'vote' || this.paused) {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player || this.exactGuesserIds.has(player.id)) {
            return false;
        }

        const targetId = choiceId || player.currentRound.draftVoteChoiceId;
        const validChoice = this.roundChoices.find(
            (c) => c.id === targetId && !c.authorIds.includes(player.id)
        );
        if (!validChoice) {
            return false;
        }

        player.currentRound.voteChoiceId = validChoice.id;
        player.currentRound.draftVoteChoiceId = validChoice.id;
        player.currentRound.voteLocked = true;

        if (!this._checkAllGuessedEndPart()) {
            this._notify();
        }
        return true;
    }

    destroy() {
        this._stopTimer();
    }

    _parseWholeEuro(rawValue) {
        const str = String(rawValue ?? '').trim();
        if (!/^\d+$/.test(str)) {
            return null;
        }
        const num = Number.parseInt(str, 10);
        if (!Number.isFinite(num) || num < 0 || num > 10000000) {
            return null;
        }
        return num;
    }

    _isGuessingPhase() {
        return (
            this.phase === 'part1'
            || this.phase === 'part2'
            || this.phase === 'part3'
            || this.phase === 'write'
            || this.phase === 'vote'
            || this.phase === 'spy_play'
        );
    }

    _isTimedPhase() {
        return this._isGuessingPhase() || this.phase === 'countdown' || this.phase === 'round_results';
    }

    _isPlayerEligibleForCurrentPhase(player) {
        if (this.phase === 'vote') {
            if (this.exactGuesserIds.has(player.id)) {
                return false;
            }
            return this.roundChoices.some((c) => !c.authorIds.includes(player.id));
        }
        if (this.phase === 'spy_play') {
            return this.players.some((p) => p.id !== player.id);
        }
        return true;
    }

    _checkAllGuessedEndPart() {
        if (!this._isGuessingPhase() || this.paused) {
            return false;
        }

        const connected = this.players.filter((p) => p.connected);
        if (connected.length === 0) {
            return false;
        }

        const eligible = (this.phase === 'vote' || this.phase === 'spy_play')
            ? connected.filter((p) => this._isPlayerEligibleForCurrentPhase(p))
            : connected;

        if (eligible.length === 0) {
            return false;
        }

        const allGuessed = eligible.every((p) => this._hasGuessedCurrentPart(p));
        if (allGuessed) {
            if (this.phase === 'spy_play') {
                this._finishSpyRound('vote');
                return true;
            }
            this._advanceFromTimedPhase();
            return true;
        }
        return false;
    }

    _clearAllDrafts() {
        for (const player of this.players) {
            player.currentRound.draft = null;
            player.currentRound.draftTitle = '';
            player.currentRound.draftVoteChoiceId = null;
            player.currentRound.draftVoteOrder = null;
        }
    }

    _initRankedVoteOrders() {
        for (const player of this.players) {
            const votableIds = this.roundChoices
                .filter((c) => !c.authorIds.includes(player.id))
                .map((c) => c.id);
            player.currentRound.draftVoteOrder = shuffleArray(votableIds);
            player.currentRound.voteOrder = null;
        }
    }

    _enterPhase(phaseName, nextPhase = null, customDurationSec = null) {
        this._stopTimer();
        this.phase = phaseName;
        this.nextPhase = nextPhase;
        this.paused = false;

        if (this._isGuessingPhase()) {
            this._clearAllDrafts();
        }

        if (phaseName === 'vote' && this.gameMode === 'scammers_titles' && this.scammersTask === 'funniest') {
            this._initRankedVoteOrders();
        }

        const durationSec = customDurationSec !== null
            ? customDurationSec
            : (phaseName === 'spy_play'
                ? this.spyDurationMin * 60
                : (this.phaseDurationsSec[phaseName] ?? PHASE_DURATIONS_SEC[phaseName] ?? 0));
        this.phaseDurationMs = durationSec * 1000;
        this.timeRemainingMs = this.phaseDurationMs;
        this._lastTickAt = Date.now();
        this._lastBroadcastSec = durationSec;

        if (durationSec > 0) {
            this._tickInterval = setInterval(() => this._tick(), 100);
        }

        this._notify();
    }

    _tick() {
        if (!this._isTimedPhase() || this.paused) {
            return;
        }

        const now = Date.now();
        const elapsed = now - this._lastTickAt;
        this._lastTickAt = now;

        this.timeRemainingMs = Math.max(0, this.timeRemainingMs - elapsed);
        const remainingSec = Math.ceil(this.timeRemainingMs / 1000);

        let autoElimChanged = false;
        if (
            this.phase === 'spy_play'
            && this.spyAutoEliminate
            && this.spyAutoElimOrder.length > 1
            && this.phaseDurationMs > 0
        ) {
            const elapsedMs = Math.max(0, this.phaseDurationMs - this.timeRemainingMs);
            const ratio = Math.min(1, elapsedMs / this.phaseDurationMs);
            const maxAutoElim = this.spyAutoElimOrder.length - 1;
            const targetCount = Math.min(maxAutoElim, Math.floor(ratio * this.spyAutoElimOrder.length));
            if (targetCount > this.spyAutoEliminatedIds.length) {
                this.spyAutoEliminatedIds = this.spyAutoElimOrder.slice(0, targetCount);
                autoElimChanged = true;
            }
        }

        if (this.timeRemainingMs <= 0) {
            this._advanceFromTimedPhase();
            return;
        }

        if (remainingSec !== this._lastBroadcastSec || autoElimChanged) {
            this._lastBroadcastSec = remainingSec;
            this._notify();
        }
    }

    _advanceFromTimedPhase() {
        if (this.phase === 'part1') {
            for (const player of this.players) {
                const cr = player.currentRound;
                if (!cr.part1Submitted && cr.draft !== null) {
                    cr.part1 = cr.draft;
                    cr.part1Submitted = true;
                }
                cr.draft = null;
            }
            // 1 second countdown between guesses
            this._enterPhase('countdown', 'part2', PHASE_DURATIONS_SEC.betweenHintsCountdown);
            return;
        }

        if (this.phase === 'part2') {
            for (const player of this.players) {
                const cr = player.currentRound;
                if (!cr.part2Submitted) {
                    if (cr.draft !== null) {
                        cr.part2 = cr.draft;
                        cr.part2Submitted = true;
                        cr.keptPart2 = cr.part1 !== null && cr.draft === cr.part1;
                    }
                    else if (cr.part1 !== null) {
                        cr.part2 = cr.part1;
                        cr.keptPart2 = true;
                    }
                }
                cr.draft = null;
            }
            // 1 second countdown between guesses
            this._enterPhase('countdown', 'part3', PHASE_DURATIONS_SEC.betweenHintsCountdown);
            return;
        }

        if (this.phase === 'countdown') {
            const target = this.nextPhase || (
                this.gameMode === 'spy_tori'
                    ? 'spy_play'
                    : (this.gameMode === 'scammers_titles' ? 'write' : 'part1')
            );
            this._enterPhase(target, null);
            return;
        }

        if (this.phase === 'spy_play') {
            this._finishSpyRound('timeout');
            return;
        }

        if (this.phase === 'write') {
            for (const player of this.players) {
                const cr = player.currentRound;
                if (!cr.titleSubmitted && cr.draftTitle) {
                    cr.titleText = cr.draftTitle;
                    cr.titleSubmitted = true;
                }
                cr.draftTitle = '';
            }

            const listing = this.getCurrentListing();
            const realHeadline = listing ? listing.headline : '';
            const isFunniest = this.scammersTask === 'funniest';
            const { choices, exactGuesserIds, fakeCount } = buildVotingChoices(
                this.players,
                realHeadline,
                { task: this.scammersTask }
            );
            this.roundChoices = choices;
            this.exactGuesserIds = exactGuesserIds;

            for (const player of this.players) {
                player.currentRound.isExactPart1 = exactGuesserIds.has(player.id);
            }

            // Part 2 playability check:
            //  - 'funniest': at least 1 submitted title AND at least 1 connected player has >= 1 votable choice
            //  - 'real_title': at least 1 fake title AND at least 1 connected non-exempt player has >= 2 choices
            const hasPlayableVoter = isFunniest
                ? (choices.length > 0 && this.players.some((p) => (
                    p.connected && choices.some((c) => !c.authorIds.includes(p.id))
                )))
                : (fakeCount > 0 && this.players.some((p) => {
                    if (!p.connected || exactGuesserIds.has(p.id)) {
                        return false;
                    }
                    const visibleOptions = choices.filter((c) => !c.authorIds.includes(p.id));
                    return visibleOptions.length >= 2;
                }));

            if (hasPlayableVoter) {
                this._enterPhase('countdown', 'vote', PHASE_DURATIONS_SEC.betweenHintsCountdown);
            }
            else {
                this._finishScammersRound();
            }
            return;
        }

        if (this.phase === 'vote') {
            const isFunniest = this.scammersTask === 'funniest';
            for (const player of this.players) {
                const cr = player.currentRound;
                if (isFunniest) {
                    if (!cr.voteLocked && Array.isArray(cr.draftVoteOrder) && cr.draftVoteOrder.length > 0) {
                        const normalized = this._normalizePlayerVoteOrder(player.id, cr.draftVoteOrder);
                        if (normalized.length > 0) {
                            cr.voteOrder = normalized;
                            cr.voteLocked = true;
                        }
                    }
                }
                else if (!this.exactGuesserIds.has(player.id) && !cr.voteLocked && cr.draftVoteChoiceId) {
                    const validChoice = this.roundChoices.find(
                        (c) => c.id === cr.draftVoteChoiceId && !c.authorIds.includes(player.id)
                    );
                    if (validChoice) {
                        cr.voteChoiceId = validChoice.id;
                        cr.voteLocked = true;
                    }
                }
            }
            this._finishScammersRound();
            return;
        }

        if (this.phase === 'round_results') {
            this.nextRound();
            return;
        }

        if (this.phase === 'part3') {
            for (const player of this.players) {
                const cr = player.currentRound;
                const prev = cr.part2 ?? cr.part1;
                if (!cr.part3Submitted) {
                    if (cr.draft !== null) {
                        cr.part3 = cr.draft;
                        cr.part3Submitted = true;
                        cr.keptPart3 = prev !== null && cr.draft === prev;
                    }
                    else if (prev !== null) {
                        cr.part3 = prev;
                        cr.keptPart3 = true;
                    }
                }
                cr.draft = null;
            }
            this._finishRound();
        }
    }

    _finishRound() {
        this._stopTimer();
        this.phase = 'round_results';
        this.nextPhase = null;
        this.paused = false;

        const autoNextSec = PHASE_DURATIONS_SEC.roundResultsAutoNext;
        this.phaseDurationMs = autoNextSec * 1000;
        this.timeRemainingMs = this.phaseDurationMs;
        this._lastTickAt = Date.now();
        this._lastBroadcastSec = autoNextSec;
        this._tickInterval = setInterval(() => this._tick(), 100);

        const listing = this.getCurrentListing();
        const actualPrice = listing ? listing.price : 0;

        const scoreByPlayerId = calculateAllPlayerRoundScores(this.players, actualPrice, {
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus
        });

        const roundRows = [];

        for (const player of this.players) {
            const cr = player.currentRound;
            const score = scoreByPlayerId.get(player.id);

            player.totalPoints += score.totalPoints;

            const result = {
                roundNumber: this.currentRound,
                headline: listing ? listing.headline : '',
                image: listing ? listing.image : null,
                actualPrice,
                scoringMode: this.scoringMode,
                part1: cr.part1,
                part2: cr.part2,
                part3: cr.part3,
                keptPart2: cr.keptPart2,
                keptPart3: cr.keptPart3,
                finalGuess: score.finalGuess,
                percentOff: score.percentOff,
                logError: score.logError,
                accuracyLabel: score.accuracyLabel,
                part1Points: score.part1Points,
                part2Points: score.part2Points,
                part3Points: score.part3Points,
                closestBonusPoints: score.closestBonusPoints,
                isClosestWinner: score.isClosestWinner,
                pointsEarned: score.totalPoints,
                totalPointsAfter: player.totalPoints
            };

            player.lastRoundResult = result;
            player.history.push(result);

            roundRows.push({
                id: player.id,
                name: player.name,
                characterId: player.characterId,
                connected: player.connected,
                ...result,
                totalPoints: player.totalPoints
            });
        }

        roundRows.sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));
        const rankedRoundRows = assignCompetitionRanks(roundRows);

        this.lastRoundSummary = {
            gameMode: 'price',
            roundNumber: this.currentRound,
            totalRounds: this.matchRounds,
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus,
            listing: listing ? { ...listing } : null,
            actualPrice,
            results: rankedRoundRows
        };

        this._notify();
    }

    _finishScammersRound() {
        this._stopTimer();
        this.phase = 'round_results';
        this.nextPhase = null;
        this.paused = false;

        const autoNextSec = PHASE_DURATIONS_SEC.roundResultsAutoNext;
        this.phaseDurationMs = autoNextSec * 1000;
        this.timeRemainingMs = this.phaseDurationMs;
        this._lastTickAt = Date.now();
        this._lastBroadcastSec = autoNextSec;
        this._tickInterval = setInterval(() => this._tick(), 100);

        const listing = this.getCurrentListing();
        const playerById = new Map(this.players.map((p) => [p.id, p]));
        const isFunniest = this.scammersTask === 'funniest';

        let scoreByPlayerId;
        let rankedStats = null;
        if (isFunniest) {
            const rankedOut = calculateRankedFunniestScores(this.players, this.roundChoices);
            scoreByPlayerId = rankedOut.scoresByPlayerId;
            rankedStats = rankedOut.rankedStats;
        }
        else {
            scoreByPlayerId = calculateScammersRoundScores(
                this.players,
                this.roundChoices,
                this.exactGuesserIds,
                { task: this.scammersTask }
            );
        }

        const roundRows = [];

        for (const player of this.players) {
            const score = scoreByPlayerId.get(player.id);
            player.totalPoints += score.totalPoints;

            const result = {
                gameMode: 'scammers_titles',
                scammersTask: this.scammersTask,
                roundNumber: this.currentRound,
                headline: listing ? listing.headline : '',
                category: listing ? listing.category : '',
                image: listing ? listing.image : null,
                submittedTitle: score.submittedTitle,
                usedSafetyQuip: Boolean(score.usedSafetyQuip),
                isExactGuess: score.isExactGuess,
                exactPoints: score.exactPoints,
                voteChoiceId: score.voteChoiceId,
                votedTitle: score.votedTitle,
                votedIsReal: score.votedIsReal,
                votedAuthorNames: [...score.votedAuthorNames],
                votePoints: score.votePoints,
                fooledVoterNames: [...score.fooledVoterNames],
                fooledCount: score.fooledCount,
                bluffPoints: score.bluffPoints,
                rankedPlacement: score.rankedPlacement ?? null,
                rankedTotalChoices: score.rankedTotalChoices ?? 0,
                rankedAvgRank: score.rankedAvgRank ?? null,
                rankedIsTied: Boolean(score.rankedIsTied),
                topPickCount: score.topPickCount ?? 0,
                pointsEarned: score.totalPoints,
                totalPointsAfter: player.totalPoints
            };

            player.lastRoundResult = result;
            player.history.push(result);

            roundRows.push({
                id: player.id,
                name: player.name,
                characterId: player.characterId,
                connected: player.connected,
                ...result,
                totalPoints: player.totalPoints
            });
        }

        roundRows.sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));
        const rankedRoundRows = assignCompetitionRanks(roundRows);

        let revealedChoices;
        if (isFunniest && rankedStats) {
            revealedChoices = rankedStats.map((st) => {
                const authors = st.choice.authorIds
                    .map((aid) => playerById.get(aid))
                    .filter(Boolean)
                    .map((p) => ({ id: p.id, name: p.name, characterId: p.characterId }));
                return {
                    id: st.choice.id,
                    text: st.choice.text,
                    isReal: false,
                    authors,
                    voters: st.topPickVoters,
                    voteCount: st.voteCount,
                    avgRank: st.avgRank,
                    placement: st.placement,
                    isTiedPlacement: st.isTiedPlacement,
                    isSafetyQuip: Boolean(st.isSafetyQuip),
                    allSafetyQuip: Boolean(st.allSafetyQuip),
                    fullPointsEach: st.pointsEach,
                    bluffPointsEach: st.displayPointsEach,
                    isTopVoted: st.isTopVoted
                };
            });
        }
        else {
            const votersByChoiceId = new Map();
            for (const choice of this.roundChoices) {
                votersByChoiceId.set(choice.id, []);
            }
            for (const player of this.players) {
                const score = scoreByPlayerId.get(player.id);
                if (!score.isExactGuess && score.voteChoiceId && votersByChoiceId.has(score.voteChoiceId)) {
                    votersByChoiceId.get(score.voteChoiceId).push({
                        id: player.id,
                        name: player.name,
                        characterId: player.characterId
                    });
                }
            }

            revealedChoices = this.roundChoices.map((choice) => {
                const authors = choice.authorIds
                    .map((aid) => playerById.get(aid))
                    .filter(Boolean)
                    .map((p) => ({ id: p.id, name: p.name, characterId: p.characterId }));
                const voters = votersByChoiceId.get(choice.id) || [];
                return {
                    id: choice.id,
                    text: choice.text,
                    isReal: Boolean(choice.isReal),
                    authors,
                    voters,
                    bluffPointsEach: choice.isReal ? 0 : voters.length * SCAMMERS_POINTS.fooledPlayer,
                    isTopVoted: false
                };
            });

            revealedChoices.sort((a, b) => {
                if (a.isReal !== b.isReal) return a.isReal ? -1 : 1;
                return b.voters.length - a.voters.length;
            });
        }

        const exactGuessers = isFunniest
            ? []
            : this.players
                .filter((p) => this.exactGuesserIds.has(p.id))
                .map((p) => ({
                    id: p.id,
                    name: p.name,
                    characterId: p.characterId,
                    guessText: scoreByPlayerId.get(p.id)?.submittedTitle || ''
                }));

        this.lastRoundSummary = {
            gameMode: 'scammers_titles',
            scammersTask: this.scammersTask,
            roundNumber: this.currentRound,
            totalRounds: this.matchRounds,
            listing: listing ? { ...listing } : null,
            revealedChoices,
            exactGuessers,
            results: rankedRoundRows
        };

        this._notify();
    }

    _finishSpyRound(trigger = 'vote') {
        this._stopTimer();
        this.phase = 'game_over';
        this.nextPhase = null;
        this.paused = false;

        const listing = this.getCurrentListing();
        const playerById = new Map(this.players.map((p) => [p.id, p]));
        const spyObj = playerById.get(this.spyGuesserId || this.spyPlayerId) || null;
        const toBrief = (p) => (p ? { id: p.id, name: p.name, characterId: p.characterId } : null);

        // Determine which ballots to tally
        const lockedBallots = this.players.filter(
            (p) => p.currentRound?.spyVoteLocked && p.currentRound?.spyVoteTargetId && playerById.has(p.currentRound.spyVoteTargetId)
        );
        const draftBallots = this.players.filter(
            (p) => p.currentRound?.spyVoteTargetId && playerById.has(p.currentRound.spyVoteTargetId)
        );
        const activeBallots = trigger === 'host_end'
            ? (lockedBallots.length > 0 ? lockedBallots : draftBallots)
            : lockedBallots;

        const votes = [];
        const votersByTargetId = new Map();
        for (const p of this.players) {
            votersByTargetId.set(p.id, []);
        }

        for (const voter of activeBallots) {
            const target = playerById.get(voter.currentRound.spyVoteTargetId);
            if (!target || target.id === voter.id) {
                continue;
            }
            votes.push({
                voterId: voter.id,
                voterName: voter.name,
                voterCharacterId: voter.characterId,
                isSpyVoter: this._isPlayerSpy(voter.id),
                targetId: target.id,
                targetName: target.name,
                targetCharacterId: target.characterId
            });
            votersByTargetId.get(target.id).push({
                id: voter.id,
                name: voter.name,
                characterId: voter.characterId
            });
        }

        const voteCounts = this.players
            .map((p) => ({
                id: p.id,
                name: p.name,
                characterId: p.characterId,
                isSpy: this._isPlayerSpy(p.id),
                count: (votersByTargetId.get(p.id) || []).length,
                voters: votersByTargetId.get(p.id) || []
            }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

        let winner = 'spy';
        let reason = 'timeout';
        let votedOutPlayer = null;
        let tiedPlayers = [];

        if (trigger === 'spy_guess_attempt' && this.spyGuessedListing) {
            const isCorrect = Boolean(listing && this.spyGuessedListing.id === listing.id);
            if (isCorrect) {
                winner = 'spy';
                reason = 'spy_guessed';
            }
            else {
                winner = 'players';
                reason = 'spy_wrong_guess';
            }
        }
        else if (trigger === 'spy_guessed') {
            winner = 'spy';
            reason = 'spy_guessed';
        }
        else if (trigger === 'timeout') {
            winner = 'spy';
            reason = 'timeout';
        }
        else {
            const maxVotes = voteCounts.length > 0 ? voteCounts[0].count : 0;
            if (maxVotes === 0) {
                winner = 'spy';
                reason = 'no_votes';
            }
            else {
                const topTargets = voteCounts.filter((entry) => entry.count === maxVotes);
                if (topTargets.length > 1) {
                    winner = 'spy';
                    reason = 'tie';
                    tiedPlayers = topTargets.map((entry) => ({
                        id: entry.id,
                        name: entry.name,
                        characterId: entry.characterId
                    }));
                }
                else {
                    const top = topTargets[0];
                    votedOutPlayer = {
                        id: top.id,
                        name: top.name,
                        characterId: top.characterId
                    };
                    if (this._isPlayerSpy(top.id)) {
                        winner = 'players';
                        reason = 'spy_caught';
                    }
                    else {
                        winner = 'spy';
                        reason = 'wrong_vote';
                    }
                }
            }
        }

        this.spyOutcome = {
            winner,
            reason,
            allSpies: Boolean(this.spyAllSpies),
            spyPlayer: toBrief(spyObj),
            votedOutPlayer,
            tiedPlayers,
            spyGuessedListing: this.spyGuessedListing ? { ...this.spyGuessedListing } : null,
            listing: listing ? { ...listing } : null,
            votes,
            voteCounts
        };

        for (const player of this.players) {
            const isSpy = this._isPlayerSpy(player.id);
            const won = (winner === 'spy' && isSpy) || (winner === 'players' && !isSpy);
            player.lastRoundResult = {
                gameMode: 'spy_tori',
                roundNumber: 1,
                isSpy,
                won,
                winner,
                reason,
                spyName: spyObj ? spyObj.name : null,
                votedOutName: votedOutPlayer ? votedOutPlayer.name : null,
                pointsEarned: 0,
                totalPointsAfter: 0
            };
        }

        this._notify();
    }

    _computeGameHighlights() {
        if (this.gameMode === 'scammers_titles') {
            return this._computeScammersHighlights();
        }
        let bestAnswer = null;
        let worstAnswer = null;
        const useLogMetric = this.scoringMode === 'gaussian' || this.scoringMode === 'ratio';
        const useEuroDiffMetric = this.scoringMode === 'closest';

        const metricOf = (entry) => {
            if (useLogMetric) {
                return entry.logError ?? Infinity;
            }
            if (useEuroDiffMetric) {
                return Math.abs(entry.finalGuess - entry.actualPrice);
            }
            return entry.percentOff;
        };

        for (const player of this.players) {
            for (const entry of player.history) {
                if (entry.finalGuess === null || entry.finalGuess === undefined || entry.percentOff === null) {
                    continue;
                }

                const diff = Math.abs(entry.finalGuess - entry.actualPrice);
                const metric = metricOf(entry);
                const candidate = {
                    playerName: player.name,
                    characterId: player.characterId,
                    roundNumber: entry.roundNumber,
                    headline: entry.headline,
                    image: entry.image || null,
                    guess: entry.finalGuess,
                    actualPrice: entry.actualPrice,
                    percentOff: entry.percentOff,
                    accuracyLabel: entry.accuracyLabel || formatAccuracyLabel(entry.finalGuess, entry.actualPrice, this.scoringMode),
                    pointsEarned: entry.pointsEarned,
                    diff,
                    metric
                };

                if (
                    !bestAnswer ||
                    candidate.metric < bestAnswer.metric ||
                    (candidate.metric === bestAnswer.metric && candidate.diff < bestAnswer.diff) ||
                    (candidate.metric === bestAnswer.metric && candidate.diff === bestAnswer.diff && candidate.pointsEarned > bestAnswer.pointsEarned)
                ) {
                    bestAnswer = candidate;
                }

                if (
                    !worstAnswer ||
                    candidate.metric > worstAnswer.metric ||
                    (candidate.metric === worstAnswer.metric && candidate.diff > worstAnswer.diff)
                ) {
                    worstAnswer = candidate;
                }
            }
        }

        return { bestAnswer, worstAnswer };
    }

    _computeScammersHighlights() {
        const isFunniest = this.scammersTask === 'funniest';
        let bestBluff = null;
        let sharpestGuesser = null;
        let crowdFavorite = null;

        for (const player of this.players) {
            let exactCount = 0;
            let voteCorrectCount = 0;
            let totalBluffPts = 0;
            let totalFooled = 0;
            let firstPlaceCount = 0;

            for (const entry of player.history) {
                if (entry.isExactGuess) {
                    exactCount += 1;
                }
                if (entry.votedIsReal) {
                    voteCorrectCount += 1;
                }
                totalBluffPts += entry.bluffPoints || 0;
                totalFooled += entry.fooledCount || 0;
                if (entry.rankedPlacement === 1 && entry.bluffPoints > 0) {
                    firstPlaceCount += 1;
                }

                if (isFunniest) {
                    if (entry.bluffPoints > 0 && entry.submittedTitle) {
                        const candidate = {
                            playerName: player.name,
                            characterId: player.characterId,
                            roundNumber: entry.roundNumber,
                            headline: entry.headline,
                            image: entry.image || null,
                            fakeTitle: entry.submittedTitle,
                            fooledCount: entry.topPickCount || 0,
                            rankedAvgRank: entry.rankedAvgRank,
                            rankedPlacement: entry.rankedPlacement,
                            bluffPoints: entry.bluffPoints
                        };
                        const bestAvg = bestBluff?.rankedAvgRank ?? Infinity;
                        const candAvg = candidate.rankedAvgRank ?? Infinity;
                        if (
                            !bestBluff
                            || candidate.bluffPoints > bestBluff.bluffPoints
                            || (candidate.bluffPoints === bestBluff.bluffPoints && candAvg < bestAvg)
                        ) {
                            bestBluff = candidate;
                        }
                    }
                }
                else if (entry.fooledCount > 0 && entry.submittedTitle) {
                    const candidate = {
                        playerName: player.name,
                        characterId: player.characterId,
                        roundNumber: entry.roundNumber,
                        headline: entry.headline,
                        image: entry.image || null,
                        fakeTitle: entry.submittedTitle,
                        fooledCount: entry.fooledCount,
                        bluffPoints: entry.bluffPoints
                    };
                    if (
                        !bestBluff
                        || candidate.fooledCount > bestBluff.fooledCount
                        || (candidate.fooledCount === bestBluff.fooledCount && candidate.bluffPoints > bestBluff.bluffPoints)
                    ) {
                        bestBluff = candidate;
                    }
                }
            }

            if (isFunniest && (firstPlaceCount > 0 || totalFooled > 0 || player.totalPoints > 0)) {
                const candidate = {
                    playerName: player.name,
                    characterId: player.characterId,
                    firstPlaceCount,
                    totalVotes: totalFooled,
                    totalPoints: player.totalPoints
                };
                if (
                    !crowdFavorite
                    || candidate.firstPlaceCount > crowdFavorite.firstPlaceCount
                    || (candidate.firstPlaceCount === crowdFavorite.firstPlaceCount && candidate.totalVotes > crowdFavorite.totalVotes)
                    || (candidate.firstPlaceCount === crowdFavorite.firstPlaceCount && candidate.totalVotes === crowdFavorite.totalVotes && candidate.totalPoints > crowdFavorite.totalPoints)
                ) {
                    crowdFavorite = candidate;
                }
            }

            const correctTotal = exactCount + voteCorrectCount;
            if (!isFunniest && correctTotal > 0) {
                const candidate = {
                    playerName: player.name,
                    characterId: player.characterId,
                    exactCount,
                    voteCorrectCount,
                    correctTotal,
                    totalBluffPts,
                    totalFooled,
                    totalPoints: player.totalPoints
                };
                if (
                    !sharpestGuesser
                    || candidate.correctTotal > sharpestGuesser.correctTotal
                    || (candidate.correctTotal === sharpestGuesser.correctTotal && candidate.exactCount > sharpestGuesser.exactCount)
                    || (candidate.correctTotal === sharpestGuesser.correctTotal && candidate.exactCount === sharpestGuesser.exactCount && candidate.totalPoints > sharpestGuesser.totalPoints)
                ) {
                    sharpestGuesser = candidate;
                }
            }
        }

        return {
            gameMode: 'scammers_titles',
            scammersTask: this.scammersTask,
            bestBluff,
            sharpestGuesser,
            crowdFavorite
        };
    }

    _computePointProgress() {
        const rounds = this.listings.map((item, idx) => ({
            roundNumber: idx + 1,
            headline: item?.headline || `Round ${idx + 1}`
        }));

        const sorted = [...this.players]
            .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));
        const ranked = assignCompetitionRanks(sorted);

        const series = ranked.map((p) => {
            const byRound = new Map();
            for (const entry of p.history) {
                byRound.set(entry.roundNumber, entry);
            }

            let runningTotal = 0;
            const points = [{ round: 0, total: 0, delta: 0 }];
            for (let r = 1; r <= this.matchRounds; r += 1) {
                const entry = byRound.get(r);
                if (entry) {
                    runningTotal = entry.totalPointsAfter;
                    points.push({
                        round: r,
                        total: runningTotal,
                        delta: entry.pointsEarned
                    });
                }
                else {
                    points.push({
                        round: r,
                        total: runningTotal,
                        delta: 0
                    });
                }
            }

            return {
                rank: p.rank,
                isTied: p.isTied,
                id: p.id,
                name: p.name,
                characterId: p.characterId,
                totalPoints: p.totalPoints,
                connected: p.connected,
                points
            };
        });

        return {
            totalRounds: this.matchRounds,
            rounds,
            series
        };
    }

    _stopTimer() {
        if (this._tickInterval) {
            clearInterval(this._tickInterval);
            this._tickInterval = null;
        }
    }

    getCurrentListing() {
        if (this.currentRound < 1 || this.currentRound > this.listings.length) {
            return null;
        }
        return this.listings[this.currentRound - 1];
    }

    _getVisibleListing({ forHost = false, isSpy = false } = {}) {
        const listing = this.getCurrentListing();
        if (!listing) {
            return null;
        }

        if (this.gameMode === 'spy_tori') {
            if (this.phase === 'countdown' && this.nextPhase === 'spy_play') {
                return null;
            }

            if (this.phase === 'game_over') {
                return {
                    id: listing.id,
                    category: listing.category,
                    location: listing.location,
                    headline: listing.headline,
                    image: listing.image,
                    description: listing.description,
                    price: listing.price
                };
            }

            // Host TV and Spy NEVER see the title, picture, or bio during play — only the category!
            if (forHost || isSpy) {
                return {
                    id: listing.id,
                    category: listing.category,
                    location: null,
                    headline: null,
                    image: null,
                    description: null,
                    price: null
                };
            }

            // Non-spy players see the title, picture, bio, and category
            return {
                id: listing.id,
                category: listing.category,
                location: listing.location,
                headline: listing.headline,
                image: listing.image,
                description: listing.description,
                price: null
            };
        }

        if (this.gameMode === 'scammers_titles') {
            // Do not leak image/category before write phase starts during round-start countdown
            if (this.phase === 'countdown' && this.nextPhase === 'write') {
                return null;
            }

            const visible = {
                id: listing.id,
                category: listing.category,
                location: listing.location,
                headline: null,
                image: listing.image,
                description: null,
                price: null
            };

            if (this.phase === 'round_results') {
                visible.headline = listing.headline;
                visible.price = listing.price;
            }

            return visible;
        }

        // Do not leak headline before part1 starts during the 2-1 round start countdown
        if (this.phase === 'countdown' && this.nextPhase === 'part1') {
            return null;
        }

        const visible = {
            id: listing.id,
            category: listing.category,
            location: listing.location,
            headline: listing.headline,
            image: null,
            description: null,
            price: null
        };

        if (
            this.phase === 'part2' ||
            (this.phase === 'countdown' && this.nextPhase === 'part3') ||
            this.phase === 'part3' ||
            this.phase === 'round_results'
        ) {
            visible.image = listing.image;
        }

        if (this.phase === 'part3' || this.phase === 'round_results') {
            visible.description = listing.description;
        }

        if (this.phase === 'round_results') {
            visible.price = listing.price;
        }

        return visible;
    }

    _hasGuessedCurrentPart(player) {
        if (this.phase === 'part1') {
            return Boolean(player.currentRound.part1Submitted);
        }
        if (this.phase === 'part2') {
            return Boolean(player.currentRound.part2Submitted);
        }
        if (this.phase === 'part3') {
            return Boolean(player.currentRound.part3Submitted);
        }
        if (this.phase === 'write') {
            return Boolean(player.currentRound.titleSubmitted);
        }
        if (this.phase === 'vote') {
            return Boolean(player.currentRound.voteLocked);
        }
        if (this.phase === 'spy_play') {
            return Boolean(player.currentRound.spyVoteLocked);
        }
        return false;
    }

    _getRankedPlayers() {
        const sorted = [...this.players]
            .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));
        return assignCompetitionRanks(sorted).map((p) => ({
            rank: p.rank,
            isTied: p.isTied,
            id: p.id,
            name: p.name,
            characterId: p.characterId,
            totalPoints: p.totalPoints,
            connected: p.connected,
            isHostPlayer: p.id === this.hostPlayerId,
            hasGuessed: this._hasGuessedCurrentPart(p),
            isExactPart1: this.exactGuesserIds.has(p.id),
            isEligible: this._isPlayerEligibleForCurrentPhase(p),
            lastRoundPoints: p.lastRoundResult ? p.lastRoundResult.pointsEarned : 0
        }));
    }

    getHostView(meta = {}) {
        const rankedPlayers = this._getRankedPlayers();
        const connectedPlayers = rankedPlayers.filter((p) => p.connected);
        const eligiblePlayers = (this.phase === 'vote' || this.phase === 'spy_play')
            ? connectedPlayers.filter((p) => p.isEligible)
            : connectedPlayers;
        const guessedCount = eligiblePlayers.filter((p) => p.hasGuessed).length;
        const effectiveTotal = this.phase === 'waiting'
            ? (this.gameMode === 'spy_tori' ? 1 : this.totalRounds)
            : this.matchRounds;

        const spyFirstObj = (this.gameMode === 'spy_tori' && (this.phase === 'countdown' || this.phase === 'spy_play'))
            ? (this.players.find((p) => p.id === this.spyFirstPlayerId) || null)
            : null;
        const spyFirstPlayer = spyFirstObj
            ? { id: spyFirstObj.id, name: spyFirstObj.name, characterId: spyFirstObj.characterId }
            : null;

        return {
            role: 'host',
            code: meta.code || null,
            mode: meta.mode || null,
            gameMode: this.gameMode,
            scammersTask: this.scammersTask,
            phase: this.phase,
            nextPhase: this.nextPhase,
            paused: this.paused,
            hostPlayerId: this.hostPlayerId,
            qrModalOpen: this.qrModalOpen,
            totalRounds: effectiveTotal,
            selectedRoundCount: this.totalRounds,
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus,
            phaseDurationsSec: { ...this.phaseDurationsSec },
            spyDurationMin: this.spyDurationMin,
            spyCandidateCount: this.spyCandidateCount,
            spyViewMode: this.spyViewMode,
            spyAutoEliminate: this.spyAutoEliminate,
            spyMineReveal: this.spyMineReveal,
            spyAllSpies: this.spyAllSpies,
            emojiSpamEnabled: this.emojiSpamEnabled,
            spyFirstPlayer,
            selectedCategories: [...this.selectedCategories],
            priceRange: this.getEffectivePriceRange(),
            availableListingCount: this.getAvailableListingCount(),
            currentRound: this.currentRound,
            timeRemainingMs: Math.round(this.timeRemainingMs),
            phaseDurationMs: this.phaseDurationMs,
            timeRemainingSec: Math.ceil(this.timeRemainingMs / 1000),
            phaseDurationSec: Math.round(this.phaseDurationMs / 1000),
            listing: this._getVisibleListing({ forHost: true }),
            voteChoices: this.phase === 'vote'
                ? this.roundChoices.map((c) => ({ id: c.id, text: c.text }))
                : null,
            players: rankedPlayers,
            playerCount: rankedPlayers.length,
            connectedCount: connectedPlayers.length,
            eligibleCount: eligiblePlayers.length,
            guessedCount,
            roundSummary: this.phase === 'round_results' ? this.lastRoundSummary : null,
            spyOutcome: (this.gameMode === 'spy_tori' && this.phase === 'game_over') ? this.spyOutcome : null,
            highlights: (this.phase === 'game_over' && this.gameMode !== 'spy_tori') ? this._computeGameHighlights() : null,
            pointProgress: (this.phase === 'game_over' && this.gameMode !== 'spy_tori') ? this._computePointProgress() : null
        };
    }

    getPlayerView(playerId, meta = {}) {
        const player = this.players.find((p) => p.id === playerId) || null;
        const isWaiting = this.phase === 'waiting';
        const effectiveTotal = isWaiting
            ? (this.gameMode === 'spy_tori' ? 1 : this.totalRounds)
            : this.matchRounds;
        const isHostPlayer = Boolean(player && player.id === this.hostPlayerId);
        const isExactPart1 = player ? this.exactGuesserIds.has(player.id) : false;
        const isSpy = this._isPlayerSpy(player?.id);
        let voteChoices = null;
        if (this.phase === 'vote' && player && !isExactPart1) {
            const votable = this.roundChoices.filter((c) => !c.authorIds.includes(player.id));
            if (this.gameMode === 'scammers_titles' && this.scammersTask === 'funniest') {
                // Ensure every player has their own independently randomized initial order
                if (!Array.isArray(player.currentRound.draftVoteOrder) || player.currentRound.draftVoteOrder.length === 0) {
                    player.currentRound.draftVoteOrder = shuffleArray(votable.map((c) => c.id));
                }
                const orderIds = this._normalizePlayerVoteOrder(
                    player.id,
                    player.currentRound.voteOrder || player.currentRound.draftVoteOrder
                );
                const byId = new Map(votable.map((c) => [c.id, c]));
                voteChoices = orderIds
                    .map((id) => byId.get(id))
                    .filter(Boolean)
                    .map((c) => ({ id: c.id, text: c.text }));
            }
            else {
                voteChoices = votable.map((c) => ({ id: c.id, text: c.text }));
            }
        }

        const spyVoteTargets = (this.phase === 'spy_play' && player)
            ? this.players
                .filter((p) => p.id !== player.id)
                .map((p) => ({
                    id: p.id,
                    name: p.name,
                    characterId: p.characterId,
                    connected: p.connected
                }))
            : null;

        const connectedCount = this.players.filter((p) => p.connected).length;
        const spyLockedCount = this.phase === 'spy_play'
            ? this.players.filter((p) => p.connected && this._isPlayerEligibleForCurrentPhase(p) && p.currentRound.spyVoteLocked).length
            : null;
        const spyEligibleCount = this.phase === 'spy_play'
            ? this.players.filter((p) => p.connected && this._isPlayerEligibleForCurrentPhase(p)).length
            : null;

        const hostTargets = isHostPlayer
            ? this.players
                .filter((p) => p.connected && p.id !== player.id)
                .map((p) => ({ id: p.id, name: p.name, characterId: p.characterId }))
            : null;

        const spyFirstObj = (this.gameMode === 'spy_tori' && (this.phase === 'countdown' || this.phase === 'spy_play'))
            ? (this.players.find((p) => p.id === this.spyFirstPlayerId) || null)
            : null;
        const spyFirstPlayer = spyFirstObj
            ? { id: spyFirstObj.id, name: spyFirstObj.name, characterId: spyFirstObj.characterId }
            : null;

        return {
            role: 'player',
            code: meta.code || null,
            mode: meta.mode || null,
            gameMode: this.gameMode,
            scammersTask: this.scammersTask,
            phase: this.phase,
            nextPhase: this.nextPhase,
            paused: this.paused,
            hostPlayerId: this.hostPlayerId,
            qrModalOpen: this.qrModalOpen,
            totalRounds: effectiveTotal,
            selectedRoundCount: this.totalRounds,
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus,
            phaseDurationsSec: { ...this.phaseDurationsSec },
            spyDurationMin: this.spyDurationMin,
            spyCandidateCount: this.spyCandidateCount,
            spyViewMode: this.spyViewMode,
            spyAutoEliminate: this.spyAutoEliminate,
            spyMineReveal: this.spyMineReveal,
            spyAllSpies: this.spyAllSpies,
            emojiSpamEnabled: this.emojiSpamEnabled,
            spyFirstPlayer,
            selectedCategories: isHostPlayer ? [...this.selectedCategories] : null,
            priceRange: isHostPlayer ? this.getEffectivePriceRange() : null,
            availableListingCount: isHostPlayer ? this.getAvailableListingCount() : null,
            hostTargets,
            currentRound: this.currentRound,
            timeRemainingMs: Math.round(this.timeRemainingMs),
            phaseDurationMs: this.phaseDurationMs,
            timeRemainingSec: Math.ceil(this.timeRemainingMs / 1000),
            phaseDurationSec: Math.round(this.phaseDurationMs / 1000),
            listing: this._getVisibleListing({ forHost: false, isSpy }),
            voteChoices,
            spyVoteTargets,
            spyCandidateListings: (this.phase === 'spy_play' && isSpy)
                ? this.spyCandidateListings.map((item) => ({ ...item }))
                : null,
            spyAutoEliminatedIds: (this.phase === 'spy_play' && isSpy)
                ? [...this.spyAutoEliminatedIds]
                : null,
            spyLockedCount,
            spyEligibleCount,
            spyOutcome: (this.gameMode === 'spy_tori' && this.phase === 'game_over') ? this.spyOutcome : null,
            lobbyPlayers: isWaiting
                ? this.players.map((p) => ({
                    id: p.id,
                    name: p.name,
                    characterId: p.characterId,
                    isHostPlayer: p.id === this.hostPlayerId
                }))
                : null,
            playerCount: isWaiting ? this.players.length : connectedCount,
            me: player
                ? {
                    id: player.id,
                    name: player.name,
                    characterId: player.characterId,
                    emojis: Array.isArray(player.emojis) ? [...player.emojis] : pickRandomEmojis(3),
                    totalPoints: player.totalPoints,
                    currentRound: { ...player.currentRound },
                    hasGuessed: this._hasGuessedCurrentPart(player),
                    isHostPlayer,
                    isExactPart1,
                    isSpy,
                    lastRoundResult: player.lastRoundResult ? { ...player.lastRoundResult } : null,
                    history: player.history.map((h) => ({ ...h }))
                }
                : null
        };
    }

    _notify() {
        this.onStateChange();
    }
}
