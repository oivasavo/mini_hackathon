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
                        if (this._bgmWanted && !this.muted && !this._victoryActive && !this._bgmActive)
                        {
                            this._beginBgmLoop();
                        }
                    }).catch(() => {});
                }
                else if (this._bgmWanted && !this.muted && !this._victoryActive && !this._bgmActive)
                {
                    this._beginBgmLoop();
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
            this.stopVictoryMusic();
            this._haltBgmTimer();
        }
        else if (this._bgmWanted && !this._victoryActive)
        {
            this.startBackgroundMusic();
        }
        return this.muted;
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
     * Bouncy, jazzy Quiplash-style game-show background groove.
     * Plays on host & lobby screens; stops automatically on victory scoreboard or mute.
     */
    startBackgroundMusic ()
    {
        this._bgmWanted = true;
        if (this.muted || this._victoryActive || this._bgmActive)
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
            ctx.resume().then(() =>
            {
                if (this._bgmWanted && !this.muted && !this._victoryActive && !this._bgmActive)
                {
                    this._beginBgmLoop();
                }
            }).catch(() => {});
            return;
        }

        this._beginBgmLoop();
    }

    _beginBgmLoop ()
    {
        if (this._bgmActive || this.muted || this._victoryActive || !this._bgmWanted)
        {
            return;
        }
        this._bgmActive = true;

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
            if (!this._bgmActive || this.muted || this._victoryActive)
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

    _haltBgmTimer ()
    {
        this._bgmActive = false;
        if (this._bgmTimer)
        {
            clearTimeout(this._bgmTimer);
            this._bgmTimer = null;
        }
    }

    stopBackgroundMusic ()
    {
        this._bgmWanted = false;
        this._haltBgmTimer();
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
        this.stopBackgroundMusic();
        if (this.muted || this._victoryActive)
        {
            return;
        }
        this._victoryActive = true;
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

    stopVictoryMusic ()
    {
        this._victoryActive = false;
        if (this._victoryTimer)
        {
            clearTimeout(this._victoryTimer);
            clearInterval(this._victoryTimer);
            this._victoryTimer = null;
        }
    }
}

export const soundFX = new SoundFXManager();
