import { pickRoundListings } from '../data/toriListings.js';
import { calculateRoundScore } from './scoring.js';

export const ALLOWED_ROUND_COUNTS = [3, 5, 10];

export const PHASE_DURATIONS_SEC = {
    part1: 15,
    part2: 20,
    part3: 45,
    countdown: 3
};

function createEmptyRoundGuesses ()
{
    return {
        part1: null,
        part2: null,
        part3: null,
        part1Submitted: false,
        part2Submitted: false,
        part3Submitted: false,
        keptPart2: false,
        keptPart3: false
    };
}

function sanitizePlayerName (rawName)
{
    return String(rawName ?? '').trim().slice(0, 20);
}

export class GameEngine
{
    constructor ({ onStateChange } = {})
    {
        this.onStateChange = onStateChange || (() => {});

        this.totalRounds = 5;
        this.currentRound = 0; // 1-based during gameplay
        this.phase = 'waiting'; // 'waiting' | 'part1' | 'part2' | 'part3' | 'countdown' | 'round_results' | 'game_over'
        this.nextPhase = null;  // 'part2' | 'part3' during 'countdown'
        this.paused = false;

        this.listings = [];
        this.players = []; // Host is NEVER included in this array
        this.lastRoundSummary = null;

        this.phaseDurationMs = 0;
        this.timeRemainingMs = 0;
        this._lastTickAt = 0;
        this._lastBroadcastSec = null;
        this._tickInterval = null;
    }

    setTotalRounds (count)
    {
        const numeric = Number(count);
        if (this.phase !== 'waiting' || !ALLOWED_ROUND_COUNTS.includes(numeric))
        {
            return false;
        }
        this.totalRounds = numeric;
        this._notify();
        return true;
    }

    addOrReclaimPlayer (playerId, rawName)
    {
        const name = sanitizePlayerName(rawName);
        if (!name)
        {
            return null;
        }

        const normalized = name.toLowerCase();
        const existing = this.players.find((p) => p.name.toLowerCase() === normalized);

        if (existing)
        {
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

    handlePlayerDisconnect (playerId)
    {
        const idx = this.players.findIndex((p) => p.id === playerId);
        if (idx === -1)
        {
            return;
        }

        if (this.phase === 'waiting')
        {
            this.players.splice(idx, 1);
        }
        else
        {
            this.players[idx].connected = false;
        }

        this._notify();
    }

    startGame ()
    {
        if (this.phase !== 'waiting' && this.phase !== 'game_over')
        {
            return false;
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

        this.listings = pickRoundListings(this.totalRounds);
        this.currentRound = 1;
        this.lastRoundSummary = null;
        this.nextPhase = null;
        this.paused = false;

        this._enterPhase('part1');
        return true;
    }

    returnToLobby ()
    {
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

    togglePause ()
    {
        if (!this._isTimedPhase())
        {
            return false;
        }

        this.paused = !this.paused;
        if (!this.paused)
        {
            this._lastTickAt = Date.now();
        }
        this._notify();
        return this.paused;
    }

    skipCurrentPhase ()
    {
        if (!this._isTimedPhase())
        {
            return false;
        }
        this.paused = false;
        this._advanceFromTimedPhase();
        return true;
    }

    nextRound ()
    {
        if (this.phase !== 'round_results')
        {
            return false;
        }

        if (this.currentRound >= this.totalRounds)
        {
            this._stopTimer();
            this.phase = 'game_over';
            this.nextPhase = null;
            this.paused = false;
            this._notify();
            return true;
        }

        this.currentRound += 1;
        this.lastRoundSummary = null;
        this.nextPhase = null;
        for (const player of this.players)
        {
            player.currentRound = createEmptyRoundGuesses();
        }

        this._enterPhase('part1');
        return true;
    }

    submitGuess (playerId, rawValue)
    {
        if (!this._isGuessingPhase() || this.paused)
        {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player)
        {
            return false;
        }

        const parsed = this._parseWholeEuro(rawValue);
        if (parsed === null)
        {
            return false;
        }

        const cr = player.currentRound;

        if (this.phase === 'part1')
        {
            cr.part1 = parsed;
            cr.part1Submitted = true;
        }
        else if (this.phase === 'part2')
        {
            cr.part2 = parsed;
            cr.part2Submitted = true;
            cr.keptPart2 = cr.part1 !== null && parsed === cr.part1;
        }
        else if (this.phase === 'part3')
        {
            const prev = cr.part2 ?? cr.part1;
            cr.part3 = parsed;
            cr.part3Submitted = true;
            cr.keptPart3 = prev !== null && parsed === prev;
        }

        this._notify();
        return true;
    }

    keepGuess (playerId)
    {
        if (!this._isGuessingPhase() || this.paused)
        {
            return false;
        }

        const player = this.players.find((p) => p.id === playerId);
        if (!player)
        {
            return false;
        }

        const cr = player.currentRound;

        if (this.phase === 'part2')
        {
            if (cr.part1 === null)
            {
                return false;
            }
            cr.part2 = cr.part1;
            cr.part2Submitted = true;
            cr.keptPart2 = true;
            this._notify();
            return true;
        }

        if (this.phase === 'part3')
        {
            const prev = cr.part2 ?? cr.part1;
            if (prev === null)
            {
                return false;
            }
            cr.part3 = prev;
            cr.part3Submitted = true;
            cr.keptPart3 = true;
            this._notify();
            return true;
        }

        return false;
    }

    destroy ()
    {
        this._stopTimer();
    }

    _parseWholeEuro (rawValue)
    {
        const str = String(rawValue ?? '').trim();
        if (!/^\d+$/.test(str))
        {
            return null;
        }
        const num = Number.parseInt(str, 10);
        if (!Number.isFinite(num) || num < 0 || num > 10000000)
        {
            return null;
        }
        return num;
    }

    _isGuessingPhase ()
    {
        return this.phase === 'part1' || this.phase === 'part2' || this.phase === 'part3';
    }

    _isTimedPhase ()
    {
        return this._isGuessingPhase() || this.phase === 'countdown';
    }

    _enterPhase (phaseName, nextPhase = null)
    {
        this._stopTimer();
        this.phase = phaseName;
        this.nextPhase = nextPhase;
        this.paused = false;

        const durationSec = PHASE_DURATIONS_SEC[phaseName] || 0;
        this.phaseDurationMs = durationSec * 1000;
        this.timeRemainingMs = this.phaseDurationMs;
        this._lastTickAt = Date.now();
        this._lastBroadcastSec = durationSec;

        if (durationSec > 0)
        {
            this._tickInterval = setInterval(() => this._tick(), 100);
        }

        this._notify();
    }

    _tick ()
    {
        if (!this._isTimedPhase() || this.paused)
        {
            return;
        }

        const now = Date.now();
        const elapsed = now - this._lastTickAt;
        this._lastTickAt = now;

        this.timeRemainingMs = Math.max(0, this.timeRemainingMs - elapsed);
        const remainingSec = Math.ceil(this.timeRemainingMs / 1000);

        if (this.timeRemainingMs <= 0)
        {
            this._advanceFromTimedPhase();
            return;
        }

        if (remainingSec !== this._lastBroadcastSec)
        {
            this._lastBroadcastSec = remainingSec;
            this._notify();
        }
    }

    _advanceFromTimedPhase ()
    {
        if (this.phase === 'part1')
        {
            // 3, 2, 1 countdown before revealing Image (part2)
            this._enterPhase('countdown', 'part2');
            return;
        }

        if (this.phase === 'part2')
        {
            for (const player of this.players)
            {
                const cr = player.currentRound;
                if (cr.part1 !== null && !cr.part2Submitted)
                {
                    cr.part2 = cr.part1;
                    cr.keptPart2 = true;
                }
            }
            // 3, 2, 1 countdown before revealing Description (part3)
            this._enterPhase('countdown', 'part3');
            return;
        }

        if (this.phase === 'countdown')
        {
            const target = this.nextPhase || 'part2';
            this._enterPhase(target, null);
            return;
        }

        if (this.phase === 'part3')
        {
            for (const player of this.players)
            {
                const cr = player.currentRound;
                const prev = cr.part2 ?? cr.part1;
                if (prev !== null && !cr.part3Submitted)
                {
                    cr.part3 = prev;
                    cr.keptPart3 = true;
                }
            }
            this._finishRound();
        }
    }

    _finishRound ()
    {
        this._stopTimer();
        this.phase = 'round_results';
        this.nextPhase = null;
        this.paused = false;
        this.timeRemainingMs = 0;

        const listing = this.getCurrentListing();
        const actualPrice = listing ? listing.price : 0;

        const roundRows = [];

        for (const player of this.players)
        {
            const cr = player.currentRound;
            const score = calculateRoundScore(cr, actualPrice);

            player.totalPoints += score.totalPoints;

            const result = {
                roundNumber: this.currentRound,
                headline: listing ? listing.headline : '',
                actualPrice,
                part1: cr.part1,
                part2: cr.part2,
                part3: cr.part3,
                keptPart2: cr.keptPart2,
                keptPart3: cr.keptPart3,
                finalGuess: score.finalGuess,
                percentOff: score.percentOff,
                part1Points: score.part1Points,
                part2Points: score.part2Points,
                part3Points: score.part3Points,
                pointsEarned: score.totalPoints,
                totalPointsAfter: player.totalPoints
            };

            player.lastRoundResult = result;
            player.history.push(result);

            roundRows.push({
                id: player.id,
                name: player.name,
                connected: player.connected,
                ...result,
                totalPoints: player.totalPoints
            });
        }

        roundRows.sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name));

        this.lastRoundSummary = {
            roundNumber: this.currentRound,
            totalRounds: this.totalRounds,
            listing: listing ? { ...listing } : null,
            actualPrice,
            results: roundRows
        };

        this._notify();
    }

    _stopTimer ()
    {
        if (this._tickInterval)
        {
            clearInterval(this._tickInterval);
            this._tickInterval = null;
        }
    }

    getCurrentListing ()
    {
        if (this.currentRound < 1 || this.currentRound > this.listings.length)
        {
            return null;
        }
        return this.listings[this.currentRound - 1];
    }

    _getVisibleListing ()
    {
        const listing = this.getCurrentListing();
        if (!listing)
        {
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

        // Keep image visible during part2, countdown->part3, part3, round_results
        if (
            this.phase === 'part2' ||
            (this.phase === 'countdown' && this.nextPhase === 'part3') ||
            this.phase === 'part3' ||
            this.phase === 'round_results'
        )
        {
            visible.image = listing.image;
        }

        if (this.phase === 'part3' || this.phase === 'round_results')
        {
            visible.description = listing.description;
        }

        if (this.phase === 'round_results')
        {
            visible.price = listing.price;
        }

        return visible;
    }

    _hasGuessedCurrentPart (player)
    {
        if (this.phase === 'part1')
        {
            return Boolean(player.currentRound.part1Submitted);
        }
        if (this.phase === 'part2')
        {
            return Boolean(player.currentRound.part2Submitted);
        }
        if (this.phase === 'part3')
        {
            return Boolean(player.currentRound.part3Submitted);
        }
        return false;
    }

    _getRankedPlayers ()
    {
        return [...this.players]
            .sort((a, b) => b.totalPoints - a.totalPoints || a.name.localeCompare(b.name))
            .map((p, index) => ({
                rank: index + 1,
                id: p.id,
                name: p.name,
                totalPoints: p.totalPoints,
                connected: p.connected,
                hasGuessed: this._hasGuessedCurrentPart(p),
                lastRoundPoints: p.lastRoundResult ? p.lastRoundResult.pointsEarned : 0
            }));
    }

    getHostView (meta = {})
    {
        const rankedPlayers = this._getRankedPlayers();
        const connectedPlayers = rankedPlayers.filter((p) => p.connected);
        const guessedCount = connectedPlayers.filter((p) => p.hasGuessed).length;

        return {
            role: 'host',
            code: meta.code || null,
            mode: meta.mode || null,
            phase: this.phase,
            nextPhase: this.nextPhase,
            paused: this.paused,
            totalRounds: this.totalRounds,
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
            roundSummary: this.phase === 'round_results' ? this.lastRoundSummary : null
        };
    }

    getPlayerView (playerId, meta = {})
    {
        const player = this.players.find((p) => p.id === playerId) || null;
        const isWaiting = this.phase === 'waiting';

        return {
            role: 'player',
            code: meta.code || null,
            mode: meta.mode || null,
            phase: this.phase,
            nextPhase: this.nextPhase,
            paused: this.paused,
            totalRounds: this.totalRounds,
            currentRound: this.currentRound,
            timeRemainingMs: Math.round(this.timeRemainingMs),
            phaseDurationMs: this.phaseDurationMs,
            timeRemainingSec: Math.ceil(this.timeRemainingMs / 1000),
            phaseDurationSec: Math.round(this.phaseDurationMs / 1000),
            listing: this._getVisibleListing(),
            lobbyPlayers: isWaiting
                ? this.players.map((p) => ({ id: p.id, name: p.name }))
                : null,
            playerCount: isWaiting ? this.players.length : null,
            me: player
                ? {
                    id: player.id,
                    name: player.name,
                    totalPoints: player.totalPoints,
                    currentRound: { ...player.currentRound },
                    hasGuessed: this._hasGuessedCurrentPart(player),
                    lastRoundResult: player.lastRoundResult ? { ...player.lastRoundResult } : null,
                    history: player.history.map((h) => ({ ...h }))
                }
                : null
        };
    }

    _notify ()
    {
        this.onStateChange();
    }
}
