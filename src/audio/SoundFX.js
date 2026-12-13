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

        if (typeof window !== 'undefined')
        {
            const unlock = () =>
            {
                this._ensureContext();
                if (this.ctx && this.ctx.state === 'suspended')
                {
                    this.ctx.resume().catch(() => {});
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
        }
        return this.muted;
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
