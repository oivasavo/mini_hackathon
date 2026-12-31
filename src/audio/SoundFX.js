/**
 * Zero-dependency Web Audio synthesizer for ToriPeli beeps, boops, and victory music.
 * Safely unlocks on first pointer/click interaction for mobile and desktop browsers.
 */
class SoundFXManager
{
    constructor ()
    {
        this.ctx = null;
        this.muted = false;
        this._victoryTimer = null;
        this._victoryActive = false;
        this._victoryStep = 0;

        this._bgmTimer = null;
        this._bgmActive = false;
        this._bgmWanted = false;
        this._bgmStep = 0;
        this._wantedTrack = 'none'; // 'none' | 'lobby' | 'game' | 'victory'
        this._activeTrack = 'none';
        this._gameStep = 0;
        this._noiseBuffer = null;

        if (typeof window !== 'undefined')
        {
            const unlock = () =>
            {
                this._ensureContext();
                if (this.ctx && this.ctx.state === 'suspended')
                {
                    this.ctx.resume().then(() =>
                    {
                        this._resumeWantedTrack();
                    }).catch(() => {});
                }
                else
                {
                    this._resumeWantedTrack();
                }
            };
            window.addEventListener('pointerdown', unlock, { passive: true });
            window.addEventListener('keydown', unlock, { passive: true });
        }
    }

    _ensureContext ()
    {
        if (this.ctx)
        {
            return this.ctx;
        }
        const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
        if (!AudioCtx)
        {
            return null;
        }
        try
        {
            this.ctx = new AudioCtx();
            // 3x master gain boost into a brickwall limiter for loud, crisp output without clipping
            this.master = this.ctx.createGain();
            this.master.gain.setValueAtTime(3.0, this.ctx.currentTime);

            const limiter = this.ctx.createDynamicsCompressor();
            limiter.threshold.setValueAtTime(-1, this.ctx.currentTime);
            limiter.knee.setValueAtTime(2, this.ctx.currentTime);
            limiter.ratio.setValueAtTime(12, this.ctx.currentTime);
            limiter.attack.setValueAtTime(0.002, this.ctx.currentTime);
            limiter.release.setValueAtTime(0.1, this.ctx.currentTime);

            this.master.connect(limiter);
            limiter.connect(this.ctx.destination);

            // Dedicated softer sub-bus for background music so SFX always cut through clearly
            this.bgmBus = this.ctx.createGain();
            this.bgmBus.gain.setValueAtTime(0.45, this.ctx.currentTime);
            this.bgmBus.connect(this.master);
        }
        catch (_)
        {
            return null;
        }
        return this.ctx;
    }

    isMuted ()
    {
        return this.muted;
    }

    toggleMute ()
    {
        this.muted = !this.muted;
        if (this.muted)
        {
            this._haltVictoryTimer();
            this._haltBgmTimer();
        }
        else
        {
            this._resumeWantedTrack();
        }
        return this.muted;
    }

    _resumeWantedTrack ()
    {
        if (this.muted || this._wantedTrack === 'none')
        {
            return;
        }
        if (this._wantedTrack === 'victory' && !this._victoryActive)
        {
            this.startVictoryMusic();
        }
        else if (this._wantedTrack === 'lobby' && this._activeTrack !== 'lobby')
        {
            this.startLobbyMusic();
        }
        else if (this._wantedTrack === 'game' && this._activeTrack !== 'game')
        {
            this.startGameMusic();
        }
    }

    _playBgmTone ({ freq, endFreq = null, duration = 0.14, type = 'triangle', gain = 0.12, delay = 0, attack = 0.008 })
    {
        if (this.muted || !this._bgmActive)
        {
            return;
        }
        const ctx = this._ensureContext();
        if (!ctx || ctx.state !== 'running')
        {
            return;
        }

        const now = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq !== null)
        {
            osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
        }

        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.linearRampToValueAtTime(gain, now + attack);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(amp);
        amp.connect(this.bgmBus || this.master || ctx.destination);

        osc.start(now);
        osc.stop(now + duration + 0.025);
    }

    _playBgmHiHat (accent = false)
    {
        if (this.muted || !this._bgmActive)
        {
            return;
        }
        const ctx = this._ensureContext();
        if (!ctx || ctx.state !== 'running')
        {
            return;
        }

        if (!this._noiseBuffer)
        {
            const length = Math.floor(ctx.sampleRate * 0.05);
            const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
            const data = buffer.getChannelData(0);
            for (let i = 0; i < length; i += 1)
            {
                data[i] = Math.random() * 2 - 1;
            }
            this._noiseBuffer = buffer;
        }

        const now = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = this._noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(accent ? 6200 : 8000, now);

        const amp = ctx.createGain();
        const peak = accent ? 0.085 : 0.04;
        amp.gain.setValueAtTime(peak, now);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + (accent ? 0.045 : 0.025));

        src.connect(filter);
        filter.connect(amp);
        amp.connect(this.bgmBus || this.master || ctx.destination);

        src.start(now);
        src.stop(now + 0.05);
    }

    /**
     * Bouncy, jazzy Quiplash-style waiting room background groove.
     */
    startLobbyMusic ()
    {
        this._wantedTrack = 'lobby';
        this._bgmWanted = true;
        this._haltVictoryTimer();

        if (this.muted || this._activeTrack === 'lobby')
        {
            return;
        }

        this._haltBgmTimer();

        const ctx = this._ensureContext();
        if (!ctx)
        {
            return;
        }

        if (ctx.state === 'suspended')
        {
            ctx.resume().then(() =>
            {
                if (this._wantedTrack === 'lobby' && !this.muted && this._activeTrack !== 'lobby')
                {
                    this._beginBgmLoop();
                }
            }).catch(() => {});
            return;
        }

        this._beginBgmLoop();
    }

    /** Alias kept for compatibility — plays waiting room lobby groove */
    startBackgroundMusic ()
    {
        this.startLobbyMusic();
    }

    _beginBgmLoop ()
    {
        if (this._activeTrack === 'lobby' || this.muted || this._wantedTrack !== 'lobby')
        {
            return;
        }
        this._bgmActive = true;
        this._activeTrack = 'lobby';

        // 32-step funky game-show groove (8th-note steps at ~118 BPM, slight swing feel)
        // Progression: Cmaj7 (8) -> Am7 (8) -> Dm7 (8) -> G9 (8)
        const bassLine = [
            // Bar 1: Cmaj7
            130.81, 0, 164.81, 196.00, 0, 196.00, 164.81, 146.83,
            // Bar 2: Am7
            110.00, 0, 130.81, 164.81, 0, 164.81, 196.00, 164.81,
            // Bar 3: Dm7
            146.83, 0, 174.61, 220.00, 0, 220.00, 196.00, 174.61,
            // Bar 4: G9 turnaround
            196.00, 0, 146.83, 196.00, 0, 164.81, 146.83, 123.47
        ];

        // Off-beat bouncy chord stabs (sparse, cheeky Rhodes/marimba comping)
        const chordStabs = {
            2: [329.63, 392.00, 493.88],
            6: [329.63, 392.00, 493.88],
            10: [329.63, 392.00, 523.25],
            14: [329.63, 392.00, 523.25],
            18: [349.23, 440.00, 523.25],
            22: [349.23, 440.00, 523.25],
            26: [349.23, 392.00, 493.88],
            30: [392.00, 493.88, 587.33]
        };

        // Playful syncopated Quiplash-like pluck riff
        const melody = [
            523.25, 0, 659.25, 0, 587.33, 659.25, 783.99, 0,
            659.25, 0, 523.25, 0, 440.00, 523.25, 0, 392.00,
            587.33, 0, 698.46, 0, 659.25, 587.33, 523.25, 0,
            587.33, 659.25, 783.99, 0, 659.25, 0, 587.33, 0
        ];

        const tickStep = () =>
        {
            if (this._activeTrack !== 'lobby' || this.muted || this._victoryActive)
            {
                this._haltBgmTimer();
                return;
            }

            const step = this._bgmStep % 32;
            this._bgmStep += 1;

            // Soft kick-like thump on beats 1 & 3 (steps 0, 4, 8, 12, ...)
            if (step % 4 === 0)
            {
                this._playBgmTone({
                    freq: 105,
                    endFreq: 46,
                    duration: 0.09,
                    type: 'sine',
                    gain: 0.16,
                    attack: 0.004
                });
            }

            // Crisp brushed hi-hat / shaker pulse
            if (step % 2 === 1)
            {
                this._playBgmHiHat(step % 4 === 3);
            }

            // Walking funky bass
            const bassFreq = bassLine[step];
            if (bassFreq)
            {
                this._playBgmTone({
                    freq: bassFreq,
                    duration: 0.21,
                    type: 'triangle',
                    gain: 0.19,
                    attack: 0.006
                });
            }

            // Cheeky off-beat chord stabs
            const stab = chordStabs[step];
            if (stab)
            {
                for (const note of stab)
                {
                    this._playBgmTone({
                        freq: note,
                        duration: 0.14,
                        type: 'sine',
                        gain: 0.065,
                        attack: 0.005
                    });
                }
            }

            // Playful marimba/pluck melody
            const melFreq = melody[step];
            if (melFreq)
            {
                this._playBgmTone({
                    freq: melFreq,
                    duration: 0.17,
                    type: 'triangle',
                    gain: 0.105,
                    attack: 0.005
                });
            }

            // Subtle swing: even steps slightly longer (272ms), odd steps slightly shorter (236ms)
            const nextDelayMs = (step % 2 === 0) ? 272 : 236;
            this._bgmTimer = setTimeout(tickStep, nextDelayMs);
        };

        tickStep();
    }

    /**
     * Synthesizes a bowed orchestral string voice (detuned dual sawtooth + subtle vibrato
     * through a resonant lowpass filter) for the Sibelius-inspired gameplay score.
     */
    _playBowedString ({
        freq,
        duration = 0.55,
        gain = 0.09,
        attack = 0.06,
        cutoff = 1600,
        q = 1.6,
        detuneCents = 6,
        vibratoRate = 5.4,
        vibratoDepth = 4.2,
        delay = 0
    })
    {
        if (this.muted || this._activeTrack !== 'game')
        {
            return;
        }
        const ctx = this._ensureContext();
        if (!ctx || ctx.state !== 'running')
        {
            return;
        }

        const now = ctx.currentTime + delay;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const amp = ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq, now);
        osc2.frequency.setValueAtTime(freq, now);
        osc1.detune.setValueAtTime(-detuneCents, now);
        osc2.detune.setValueAtTime(detuneCents, now);

        let lfo = null;
        if (vibratoDepth > 0 && duration >= 0.28)
        {
            lfo = ctx.createOscillator();
            const lfoGain = ctx.createGain();
            lfo.type = 'sine';
            lfo.frequency.setValueAtTime(vibratoRate, now);
            lfoGain.gain.setValueAtTime(vibratoDepth, now);
            lfo.connect(lfoGain);
            lfoGain.connect(osc1.frequency);
            lfoGain.connect(osc2.frequency);
            lfo.start(now);
            lfo.stop(now + duration + 0.04);
        }

        filter.type = 'lowpass';
        filter.Q.setValueAtTime(q, now);
        filter.frequency.setValueAtTime(Math.max(180, cutoff * 0.72), now);
        filter.frequency.linearRampToValueAtTime(cutoff, now + Math.min(attack * 1.4, duration * 0.45));
        filter.frequency.exponentialRampToValueAtTime(Math.max(160, cutoff * 0.58), now + duration);

        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.linearRampToValueAtTime(gain, now + Math.min(attack, duration * 0.45));
        amp.gain.setValueAtTime(gain * 0.88, now + Math.max(attack, duration * 0.68));
        amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(amp);
        amp.connect(this.bgmBus || this.master || ctx.destination);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + duration + 0.04);
        osc2.stop(now + duration + 0.04);
    }

    /**
     * Intense, anxiety-inducing Nordic orchestral string tension in the style of Sibelius.
     * Features brooding D-minor cello pedals, restless semitone tremolo ostinatos,
     * dissonant viola friction, aching high violin surges, and tense timpani pulses.
     */
    startGameMusic ()
    {
        this._wantedTrack = 'game';
        this._bgmWanted = true;
        this._haltVictoryTimer();

        if (this.muted || this._activeTrack === 'game')
        {
            return;
        }

        this._haltBgmTimer();

        const ctx = this._ensureContext();
        if (!ctx)
        {
            return;
        }

        if (ctx.state === 'suspended')
        {
            ctx.resume().then(() =>
            {
                if (this._wantedTrack === 'game' && !this.muted && this._activeTrack !== 'game')
                {
                    this._beginGameStringLoop();
                }
            }).catch(() => {});
            return;
        }

        this._beginGameStringLoop();
    }

    _beginGameStringLoop ()
    {
        if (this._activeTrack === 'game' || this.muted || this._wantedTrack !== 'game')
        {
            return;
        }
        this._bgmActive = true;
        this._activeTrack = 'game';

        // 64-step restless Sibelian ostinato (16th-note pulse at ~114 BPM = 132ms/step)
        // Dark D harmonic/Phrygian-inflected minor tension building toward a high climax
        const ostinato = [
            // Phrase 1 (0..15): icy D-minor / Eb half-step shiver
            293.66, 311.13, 293.66, 277.18, 293.66, 349.23, 329.63, 293.66,
            293.66, 311.13, 349.23, 329.63, 293.66, 277.18, 220.00, 277.18,
            // Phrase 2 (16..31): climbing into Bb / G-minor angst
            293.66, 349.23, 392.00, 349.23, 392.00, 415.30, 392.00, 349.23,
            329.63, 349.23, 392.00, 440.00, 466.16, 440.00, 392.00, 349.23,
            // Phrase 3 (32..47): dark diminished/tritone agitation
            329.63, 349.23, 329.63, 311.13, 329.63, 392.00, 369.99, 329.63,
            349.23, 392.00, 440.00, 466.16, 523.25, 466.16, 440.00, 415.30,
            // Phrase 4 (48..63): frantic Sibelian surge & breathless drop back to D
            440.00, 466.16, 523.25, 554.37, 587.33, 554.37, 523.25, 466.16,
            440.00, 415.30, 392.00, 349.23, 329.63, 311.13, 277.18, 293.66
        ];

        // Brooding low cello/contrabass pedal notes triggered every 8 steps
        const celloPedal = {
            0: 73.42,   // D2
            8: 73.42,   // D2
            16: 58.27,  // Bb1
            24: 65.41,  // C2
            32: 73.42,  // D2
            40: 69.30,  // C#2 (piercing dissonance against D!)
            48: 55.00,  // A1 (dominant tension)
            56: 55.00   // A1
        };

        // Tense dissonant viola inner-voice chords (minor seconds & tritones) every 8 steps
        const violaChords = {
            0: [146.83, 174.61],        // D3 + F3
            8: [146.83, 155.56],        // D3 + Eb3 (raw semitone rub)
            16: [174.61, 233.08],       // F3 + Bb3
            24: [164.81, 233.08],       // E3 + Bb3 (tritone anxiety)
            32: [146.83, 207.65],       // D3 + Ab3 (tritone)
            40: [138.59, 220.00],       // C#3 + A3
            48: [164.81, 220.00, 233.08], // E3 + A3 + Bb3 (tight cluster)
            56: [138.59, 164.81, 220.00]  // C#3 + E3 + A3 (A7 tension)
        };

        // Soaring, mournful high violin motif (sparse sustained cries)
        const violinSolo = {
            4:  { freq: 440.00, dur: 0.95 }, // A4
            12: { freq: 466.16, dur: 0.65 }, // Bb4 (aching semitone)
            16: { freq: 440.00, dur: 0.85 }, // A4
            22: { freq: 587.33, dur: 0.90 }, // D5 (Nordic leap)
            28: { freq: 554.37, dur: 0.70 }, // C#5
            32: { freq: 587.33, dur: 0.95 }, // D5
            40: { freq: 698.46, dur: 0.95 }, // F5 (piercing peak)
            46: { freq: 659.25, dur: 0.60 }, // E5
            48: { freq: 698.46, dur: 0.75 }, // F5
            52: { freq: 622.25, dur: 0.70 }, // Eb5
            56: { freq: 587.33, dur: 0.75 }, // D5
            60: { freq: 554.37, dur: 0.65 }  // C#5 -> resolves to D
        };

        const tickGameStep = () =>
        {
            if (this._activeTrack !== 'game' || this.muted || this._victoryActive)
            {
                this._haltBgmTimer();
                return;
            }

            const step = this._gameStep % 64;
            this._gameStep += 1;

            // Tension ramps gently across the 64-step cycle (0.0 -> 1.0)
            const tension = step / 63;

            // 1. Deep cello / contrabass Nordic pedal drone
            const pedalFreq = celloPedal[step];
            if (pedalFreq)
            {
                this._playBowedString({
                    freq: pedalFreq,
                    duration: 1.25,
                    gain: 0.145 + (tension * 0.03),
                    attack: 0.14,
                    cutoff: 420 + (tension * 180),
                    q: 1.8,
                    detuneCents: 5,
                    vibratoDepth: 0
                });
            }

            // 2. Brooding dissonant viola inner voices
            const viola = violaChords[step];
            if (viola)
            {
                for (const vf of viola)
                {
                    this._playBowedString({
                        freq: vf,
                        duration: 1.15,
                        gain: 0.055 + (tension * 0.02),
                        attack: 0.12,
                        cutoff: 900 + (tension * 450),
                        q: 1.5,
                        detuneCents: 7,
                        vibratoRate: 4.8,
                        vibratoDepth: 2.2
                    });
                }
            }

            // 3. Agitated 16th-note tremolo string ostinato
            const ostFreq = ostinato[step];
            if (ostFreq)
            {
                const accent = (step % 4 === 0) ? 1.25 : ((step % 2 === 0) ? 1.0 : 0.78);
                this._playBowedString({
                    freq: ostFreq,
                    duration: 0.16,
                    gain: (0.052 + tension * 0.026) * accent,
                    attack: 0.014,
                    cutoff: 1250 + (tension * 950),
                    q: 2.1,
                    detuneCents: 5,
                    vibratoDepth: 0
                });
            }

            // 4. Piercing high Sibelian violin melody
            const solo = violinSolo[step];
            if (solo)
            {
                this._playBowedString({
                    freq: solo.freq,
                    duration: solo.dur,
                    gain: 0.088 + (tension * 0.035),
                    attack: 0.09,
                    cutoff: 2100 + (tension * 900),
                    q: 1.8,
                    detuneCents: 7,
                    vibratoRate: 5.8,
                    vibratoDepth: 5.2
                });
            }

            // 5. Tense orchestral timpani heartbeat on ominous accents
            if (step % 8 === 0 || (step >= 32 && step % 8 === 6) || (step >= 48 && step % 4 === 2))
            {
                const isStrong = step % 8 === 0;
                this._playBgmTone({
                    freq: isStrong ? 92 : 76,
                    endFreq: isStrong ? 48 : 42,
                    duration: isStrong ? 0.24 : 0.16,
                    type: 'sine',
                    gain: (isStrong ? 0.17 : 0.11) + (tension * 0.04),
                    attack: 0.006
                });
            }

            this._bgmTimer = setTimeout(tickGameStep, 132);
        };

        tickGameStep();
    }

    _haltBgmTimer ()
    {
        this._bgmActive = false;
        if (this._activeTrack === 'lobby' || this._activeTrack === 'game')
        {
            this._activeTrack = 'none';
        }
        if (this._bgmTimer)
        {
            clearTimeout(this._bgmTimer);
            this._bgmTimer = null;
        }
    }

    stopBackgroundMusic ()
    {
        if (this._wantedTrack === 'lobby' || this._wantedTrack === 'game')
        {
            this._wantedTrack = 'none';
        }
        this._bgmWanted = false;
        this._haltBgmTimer();
    }

    stopGameMusic ()
    {
        if (this._wantedTrack === 'game')
        {
            this._wantedTrack = 'none';
        }
        if (this._activeTrack === 'game')
        {
            this._haltBgmTimer();
        }
    }

    stopAllMusic ()
    {
        this._wantedTrack = 'none';
        this._bgmWanted = false;
        this._haltBgmTimer();
        this._haltVictoryTimer();
    }

    _playTone ({ freq, endFreq = null, duration = 0.12, type = 'triangle', gain = 0.14, delay = 0 })
    {
        if (this.muted)
        {
            return;
        }
        const ctx = this._ensureContext();
        if (!ctx)
        {
            return;
        }
        if (ctx.state === 'suspended')
        {
            ctx.resume().catch(() => {});
        }

        const now = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq !== null)
        {
            osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
        }

        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.linearRampToValueAtTime(gain, now + 0.012);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(amp);
        amp.connect(this.master || ctx.destination);

        osc.start(now);
        osc.stop(now + duration + 0.02);
    }

    /** Playful pop-boop when a player joins the lobby */
    playJoin ()
    {
        this._playTone({ freq: 380, endFreq: 620, duration: 0.11, type: 'sine', gain: 0.50 });
        this._playTone({ freq: 660, endFreq: 880, duration: 0.12, type: 'triangle', gain: 0.45, delay: 0.08 });
    }

    /** Crisp cheerful beep-boop when a guess is submitted or locked in */
    playGuess ()
    {
        this._playTone({ freq: 523.25, endFreq: 783.99, duration: 0.10, type: 'triangle', gain: 0.55 });
        this._playTone({ freq: 783.99, duration: 0.09, type: 'sine', gain: 0.42, delay: 0.065 });
    }

    /** Soft countdown tick */
    playTick (urgent = false)
    {
        this._playTone({
            freq: urgent ? 880 : 620,
            duration: 0.07,
            type: 'sine',
            gain: urgent ? 0.45 : 0.34
        });
    }

    /** Upbeat rising boop when advancing to a new hint or new round */
    playTransition ()
    {
        this._playTone({ freq: 330, endFreq: 493.88, duration: 0.11, type: 'triangle', gain: 0.50 });
        this._playTone({ freq: 493.88, endFreq: 659.25, duration: 0.13, type: 'triangle', gain: 0.50, delay: 0.09 });
        this._playTone({ freq: 659.25, endFreq: 880, duration: 0.16, type: 'sine', gain: 0.46, delay: 0.18 });
    }

    /** Reveal chime when round results & actual price appear */
    playRoundResults ()
    {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((n, i) =>
        {
            this._playTone({
                freq: n,
                duration: i === notes.length - 1 ? 0.36 : 0.15,
                type: 'triangle',
                gain: 0.48,
                delay: i * 0.08
            });
        });
    }

    /** Upbeat game-show victory fanfare + looping celebratory melody on final screen */
    startVictoryMusic ()
    {
        this._wantedTrack = 'victory';
        this._bgmWanted = false;
        this._haltBgmTimer();
        if (this.muted || this._victoryActive)
        {
            return;
        }
        this._victoryActive = true;
        this._activeTrack = 'victory';
        this._victoryStep = 0;

        // Opening fanfare: C5 - E5 - G5 - C6!
        const fanfare = [
            { freq: 523.25, delay: 0.00, dur: 0.13 },
            { freq: 659.25, delay: 0.11, dur: 0.13 },
            { freq: 783.99, delay: 0.22, dur: 0.13 },
            { freq: 1046.5, delay: 0.34, dur: 0.42 },
            { freq: 783.99, delay: 0.34, dur: 0.42 },
            { freq: 523.25, delay: 0.34, dur: 0.42 }
        ];
        for (const f of fanfare)
        {
            this._playTone({ freq: f.freq, duration: f.dur, type: 'triangle', gain: 0.44, delay: f.delay });
        }

        // Cheerful 16-step victory loop (C major -> G major -> A minor -> F major -> G major)
        const melody = [
            523.25, 659.25, 783.99, 659.25,
            880.00, 783.99, 659.25, 587.33,
            523.25, 587.33, 659.25, 783.99,
            1046.5, 987.77, 880.00, 783.99
        ];
        const bass = [
            130.81, 0, 196.00, 0,
            174.61, 0, 196.00, 0,
            146.83, 0, 196.00, 0,
            130.81, 0, 196.00, 0
        ];

        const startLoop = () =>
        {
            if (!this._victoryActive || this.muted)
            {
                return;
            }
            const step = this._victoryStep % melody.length;
            this._victoryStep += 1;

            const leadFreq = melody[step];
            const bassFreq = bass[step];

            if (leadFreq)
            {
                this._playTone({ freq: leadFreq, duration: 0.19, type: 'triangle', gain: 0.36 });
            }
            if (bassFreq)
            {
                this._playTone({ freq: bassFreq, duration: 0.22, type: 'sine', gain: 0.42 });
            }
        };

        this._victoryTimer = setTimeout(() =>
        {
            if (!this._victoryActive) return;
            startLoop();
            this._victoryTimer = setInterval(startLoop, 240);
        }, 820);
    }

    _haltVictoryTimer ()
    {
        this._victoryActive = false;
        if (this._activeTrack === 'victory')
        {
            this._activeTrack = 'none';
        }
        if (this._victoryTimer)
        {
            clearTimeout(this._victoryTimer);
            clearInterval(this._victoryTimer);
            this._victoryTimer = null;
        }
    }

    stopVictoryMusic ()
    {
        if (this._wantedTrack === 'victory')
        {
            this._wantedTrack = 'none';
        }
        this._haltVictoryTimer();
    }
}

export const soundFX = new SoundFXManager();
