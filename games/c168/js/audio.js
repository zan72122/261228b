// js/audio.js
// Procedural WebAudio synthesizer (unlocked on first gesture, SVG mute toggle, zero external audio files)

(function (global) {
  'use strict';

  const SoundFX = {
    ctx: null,
    muted: false,
    unlocked: false,

    init() {
      if (this.ctx) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    },

    unlock() {
      if (!this.ctx) this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      this.unlocked = true;
    },

    toggleMute() {
      this.unlock();
      this.muted = !this.muted;
      return this.muted;
    },

    _canPlay() {
      if (this.muted) return false;
      if (!this.ctx) this.init();
      if (!this.ctx) return false;
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    },

    // Crisp stone/clay crack when slicing a brick
    playBrickCut(pieceRatio) {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      // Filtered noise snap
      const len = Math.floor(ctx.sampleRate * 0.085);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.6);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1250 + (1 - (pieceRatio || 0.5)) * 500, now);
      filter.Q.setValueAtTime(2.4, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.36, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);

      // Resonant terracotta pop
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.065);
      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.24, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.075);
    },

    // Chisel kerf scoring click
    playKerfScore() {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(620, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    },

    // Gentle magnetic snap into hole
    playSnapSeat(isPerfect) {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const base = isPerfect ? 440 : 370;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * 0.75, now);
      osc.frequency.exponentialRampToValueAtTime(base * 1.25, now + 0.09);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    },

    // Soft pouring mortar sand sound
    playMortarSand() {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const len = Math.floor(ctx.sampleRate * 0.28);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.sin(t * Math.PI) * (1 - t * 0.35);
        d[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2900, now);
      bp.Q.setValueAtTime(1.4, now);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

      src.connect(bp);
      bp.connect(g);
      g.connect(ctx.destination);
      src.start(now);
    },

    // Comical rubbery boing when brick is too big for hole
    playComicalBounce() {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(410, now + 0.09);
      osc.frequency.exponentialRampToValueAtTime(230, now + 0.20);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.28);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.31);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.32);
    },

    // 3-step wooden mallet hammer tap (step 1, 2, 3)
    playHammerTap(step) {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const pitches = [195, 245, 310];
      const f0 = pitches[Math.min(2, Math.max(0, step - 1))];

      // Woody knock
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 0.48, now + 0.09);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);

      // On 3rd tap (solidified!), play warm marimba sparkle chord
      if (step >= 3) {
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((freq, idx) => {
          const o = ctx.createOscillator();
          o.type = 'sine';
          const t0 = now + 0.04 + idx * 0.045;
          o.frequency.setValueAtTime(freq, t0);
          const og = ctx.createGain();
          og.gain.setValueAtTime(0.15, t0);
          og.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
          o.connect(og);
          og.connect(ctx.destination);
          o.start(t0);
          o.stop(t0 + 0.30);
        });
      }
    },

    // Clattering ceramic/brick shards in the wooden crate
    playShardClatter(count) {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const hits = Math.min(4, Math.max(1, count || 2));
      for (let i = 0; i < hits; i++) {
        const t0 = now + i * 0.042 + Math.random() * 0.015;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const f = 580 + Math.random() * 420;
        osc.frequency.setValueAtTime(f, t0);
        osc.frequency.exponentialRampToValueAtTime(f * 0.62, t0 + 0.045);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.11, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.05);

        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.055);
      }
    },

    // Joyful marimba melody & chirp when a stage or all 9 stations complete
    playParadeChime() {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const melody = [523.25, 587.33, 659.25, 783.99, 1046.5];
      melody.forEach((freq, i) => {
        const t0 = now + i * 0.095;
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.setValueAtTime(freq, t0);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.42);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t0);
        o.stop(t0 + 0.44);
      });
    },

    // Bird chirp
    playBirdChirp() {
      if (!this._canPlay()) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(1450, now);
      o.frequency.exponentialRampToValueAtTime(2150, now + 0.055);
      o.frequency.exponentialRampToValueAtTime(1680, now + 0.10);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(now);
      o.stop(now + 0.12);
    }
  };

  global.SoundFX = SoundFX;
})(window);
