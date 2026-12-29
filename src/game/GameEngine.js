import { ALL_CATEGORIES, LISTING_TEMPLATES, getAvailablePriceBounds, pickRoundListings } from '../data/toriListings.js';
import { pickCharacterForPlayer } from '../data/characters.js';
import {
    DEFAULT_SCORING_MODE,
    calculateAllPlayerRoundScores,
    formatAccuracyLabel,
    isValidScoringMode
} from './scoring.js';

export const ALLOWED_ROUND_COUNTS = [3, 5, 10];

export const PHASE_DURATIONS_SEC = {
    part1: 20,
    part2: 20,
    part3: 20,
    roundStartCountdown: 1,
    betweenHintsCountdown: 1,
    roundResultsAutoNext: 20
};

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
        draft: null
    };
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
        this.phase = 'waiting'; // 'waiting' | 'part1' | 'part2' | 'part3' | 'countdown' | 'round_results' | 'game_over'
        this.nextPhase = null;  // 'part1' | 'part2' | 'part3' during 'countdown'
        this.paused = false;

        this.selectedCategories = [...ALL_CATEGORIES];
        this.priceMin = null; // null = lowest available price
        this.priceMax = null; // null = highest available price
        this.scoringMode = DEFAULT_SCORING_MODE;
        this.closestBonus = false;
        this.usedListingIds = new Set(); // Persists for the entire room lifetime

        this.listings = [];
        this.players = []; // Host is NEVER included in this array
        this.lastRoundSummary = null;

        this.phaseDurationMs = 0;
        this.timeRemainingMs = 0;
        this._lastTickAt = 0;
        this._lastBroadcastSec = null;
        this._tickInterval = null;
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
            totalPoints: 0,
            connected: true,
            currentRound: createEmptyRoundGuesses(),
            lastRoundResult: null,
            history: []
        };

        this.players.push(player);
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
        }
        else {
            this.players[idx].connected = false;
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

        const { min, max } = this.getEffectivePriceRange();
        const picked = pickRoundListings(this.totalRounds, this.selectedCategories, this.usedListingIds, { min, max });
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
                totalPoints: 0,
                currentRound: createEmptyRoundGuesses(),
                lastRoundResult: null,
                history: []
            }));

        this.listings = picked;
        this.matchRounds = picked.length;
        this.currentRound = 1;
        this.lastRoundSummary = null;
        this.paused = false;

        // 2, 1 second countdown when launching a new round
        this._enterPhase('countdown', 'part1', PHASE_DURATIONS_SEC.roundStartCountdown);
        return true;
    }

    returnToLobby() {
        this._stopTimer();
        this.phase = 'waiting';
        this.nextPhase = null;
        this.currentRound = 0;
        this.paused = false;
        this.lastRoundSummary = null;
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
        this._advanceFromTimedPhase();
        return true;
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
        this.lastRoundSummary = null;
        for (const player of this.players) {
            player.currentRound = createEmptyRoundGuesses();
        }

        // 2, 1 second countdown when launching a new round
        this._enterPhase('countdown', 'part1', PHASE_DURATIONS_SEC.roundStartCountdown);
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
        return this.phase === 'part1' || this.phase === 'part2' || this.phase === 'part3';
    }

    _isTimedPhase() {
        return this._isGuessingPhase() || this.phase === 'countdown' || this.phase === 'round_results';
    }

    _checkAllGuessedEndPart() {
        if (!this._isGuessingPhase() || this.paused) {
            return false;
        }

        const connected = this.players.filter((p) => p.connected);
        if (connected.length === 0) {
            return false;
        }

        const allGuessed = connected.every((p) => this._hasGuessedCurrentPart(p));
        if (allGuessed) {
            this._advanceFromTimedPhase();
            return true;
        }
        return false;
    }

    _clearAllDrafts() {
        for (const player of this.players) {
            player.currentRound.draft = null;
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

        const durationSec = customDurationSec !== null
            ? customDurationSec
            : (PHASE_DURATIONS_SEC[phaseName] || 0);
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

        if (this.timeRemainingMs <= 0) {
            this._advanceFromTimedPhase();
            return;
        }

        if (remainingSec !== this._lastBroadcastSec) {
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
            const target = this.nextPhase || 'part1';
            this._enterPhase(target, null);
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

        this.lastRoundSummary = {
            roundNumber: this.currentRound,
            totalRounds: this.matchRounds,
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus,
            listing: listing ? { ...listing } : null,
            actualPrice,
            results: roundRows
        };

        this._notify();
    }

    _computeGameHighlights() {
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

    _computePointProgress() {
        const rounds = this.listings.map((item, idx) => ({
            roundNumber: idx + 1,
            headline: item?.headline || `Round ${idx + 1}`
        }));

        const ranked = [...this.players]
            .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));

        const series = ranked.map((p, idx) => {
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
                rank: idx + 1,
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

    _getVisibleListing() {
        const listing = this.getCurrentListing();
        if (!listing) {
            return null;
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
        return false;
    }

    _getRankedPlayers() {
        return [...this.players]
            .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name))
            .map((p, index) => ({
                rank: index + 1,
                id: p.id,
                name: p.name,
                characterId: p.characterId,
                totalPoints: p.totalPoints,
                connected: p.connected,
                hasGuessed: this._hasGuessedCurrentPart(p),
                lastRoundPoints: p.lastRoundResult ? p.lastRoundResult.pointsEarned : 0
            }));
    }

    getHostView(meta = {}) {
        const rankedPlayers = this._getRankedPlayers();
        const connectedPlayers = rankedPlayers.filter((p) => p.connected);
        const guessedCount = connectedPlayers.filter((p) => p.hasGuessed).length;
        const effectiveTotal = this.phase === 'waiting' ? this.totalRounds : this.matchRounds;

        return {
            role: 'host',
            code: meta.code || null,
            mode: meta.mode || null,
            phase: this.phase,
            nextPhase: this.nextPhase,
            paused: this.paused,
            totalRounds: effectiveTotal,
            selectedRoundCount: this.totalRounds,
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus,
            selectedCategories: [...this.selectedCategories],
            priceRange: this.getEffectivePriceRange(),
            availableListingCount: this.getAvailableListingCount(),
            currentRound: this.currentRound,
            timeRemainingMs: Math.round(this.timeRemainingMs),
            phaseDurationMs: this.phaseDurationMs,
            timeRemainingSec: Math.ceil(this.timeRemainingMs / 1000),
            phaseDurationSec: Math.round(this.phaseDurationMs / 1000),
            listing: this._getVisibleListing(),
            players: rankedPlayers,
            playerCount: rankedPlayers.length,
            connectedCount: connectedPlayers.length,
            guessedCount,
            roundSummary: this.phase === 'round_results' ? this.lastRoundSummary : null,
            highlights: this.phase === 'game_over' ? this._computeGameHighlights() : null,
            pointProgress: this.phase === 'game_over' ? this._computePointProgress() : null
        };
    }

    getPlayerView(playerId, meta = {}) {
        const player = this.players.find((p) => p.id === playerId) || null;
        const isWaiting = this.phase === 'waiting';
        const effectiveTotal = isWaiting ? this.totalRounds : this.matchRounds;

        return {
            role: 'player',
            code: meta.code || null,
            mode: meta.mode || null,
            phase: this.phase,
            nextPhase: this.nextPhase,
            paused: this.paused,
            totalRounds: effectiveTotal,
            scoringMode: this.scoringMode,
            closestBonus: this.closestBonus,
            currentRound: this.currentRound,
            timeRemainingMs: Math.round(this.timeRemainingMs),
            phaseDurationMs: this.phaseDurationMs,
            timeRemainingSec: Math.ceil(this.timeRemainingMs / 1000),
            phaseDurationSec: Math.round(this.phaseDurationMs / 1000),
            listing: this._getVisibleListing(),
            lobbyPlayers: isWaiting
                ? this.players.map((p) => ({ id: p.id, name: p.name, characterId: p.characterId }))
                : null,
            playerCount: isWaiting ? this.players.length : null,
            me: player
                ? {
                    id: player.id,
                    name: player.name,
                    characterId: player.characterId,
                    totalPoints: player.totalPoints,
                    currentRound: { ...player.currentRound },
                    hasGuessed: this._hasGuessedCurrentPart(player),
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
