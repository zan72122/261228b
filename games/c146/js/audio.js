/* ============================================================================
 * audio.js
 * Procedural Web Audio API synthesizer (unlocked on first user gesture)
 * Playful picture-book sound effects: punyon root stretch, poyon rock bounce,
 * gokugoku water drink, world-tree harp bloom, and sleepy puff sound.
 * ============================================================================ */
(function (global) {
  'use strict';

  function SoundEngine() {
    this.ctx = null;
    this.muted = false;
    this.masterGain = null;
    this.lastStretchTime = 0;
    this.lastBounceTime = 0;
  }

  SoundEngine.prototype.unlock = function () {
    if (!this.ctx) {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.34;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  };

  SoundEngine.prototype.toggleMute = function () {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.34, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  };

  // Soft comical "punyon" wooden marimba-bubble when root extends
  SoundEngine.prototype.playRootStretch = function (depthRatio) {
    if (this.muted || !this.ctx) return;
    var now = this.ctx.currentTime;
    if (now - this.lastStretchTime < 0.085) return;
    this.lastStretchTime = now;

    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    var baseFreq = 240 + (1 - Math.min(1, depthRatio || 0)) * 140 + Math.random() * 35;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq * 0.86, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.24, now + 0.075);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);
  };

  // Playful "poyon!" rubbery wood-block bounce when brushing a rounded boulder
  SoundEngine.prototype.playRockBounce = function () {
    if (this.muted || !this.ctx) return;
    var now = this.ctx.currentTime;
    if (now - this.lastBounceTime < 0.22) return;
    this.lastBounceTime = now;

    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(410, now + 0.07);
    osc.frequency.exponentialRampToValueAtTime(260, now + 0.18);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.20);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.21);
  };

  // Comical "goku-goku-goku!" water drinking gulps
  SoundEngine.prototype.playWaterDrink = function (isGreatLake) {
    if (this.muted || !this.ctx) return;
    var now = this.ctx.currentTime;
    var gulps = isGreatLake ? 5 : 3;
    var notes = [330, 392, 494, 587, 659];

    for (var i = 0; i < gulps; i++) {
      var t = now + i * 0.11;
      var osc = this.ctx.createOscillator();
      var gain = this.ctx.createGain();
      osc.type = 'sine';
      var f = notes[i % notes.length];
      osc.frequency.setValueAtTime(f * 0.78, t);
      osc.frequency.exponentialRampToValueAtTime(f * 1.32, t + 0.08);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.105);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.11);
    }
  };

  // Shimmering pentatonic harp chord when World Tree grows or reaches Finale
  SoundEngine.prototype.playTreeBloom = function (isFinale) {
    if (this.muted || !this.ctx) return;
    var now = this.ctx.currentTime;
    var chord = isFinale
      ? [261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5]
      : [329.63, 392.0, 493.88, 659.25];

    for (var i = 0; i < chord.length; i++) {
      var t = now + i * 0.065;
      var osc = this.ctx.createOscillator();
      var gain = this.ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(chord[i], t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.24, t + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, t + (isFinale ? 0.95 : 0.48));

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + (isFinale ? 1.0 : 0.5));
    }
  };

  // Tap tip selection chime
  SoundEngine.prototype.playTipSelect = function () {
    if (this.muted || !this.ctx) return;
    var now = this.ctx.currentTime;
    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  };

  // Gentle comical descending slide whistle when sprout goes into sleepy dry-nap
  SoundEngine.prototype.playDrySleep = function () {
    if (this.muted || !this.ctx) return;
    var now = this.ctx.currentTime;
    var osc = this.ctx.createOscillator();
    var gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(175, now + 0.42);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.48);
  };

  global.SoundEngine = SoundEngine;
})(window);
