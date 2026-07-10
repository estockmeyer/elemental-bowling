// Small WebAudio synth for game sounds. Everything is generated, no assets.
// iOS requires a user gesture before audio can start, so call unlock() from
// the first pointer event.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this._lastHit = 0;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);

    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // looped filtered noise = ball rumbling down the lane
    this.rollSrc = this.ctx.createBufferSource();
    this.rollSrc.buffer = this.noise;
    this.rollSrc.loop = true;
    this.rollFilter = this.ctx.createBiquadFilter();
    this.rollFilter.type = 'lowpass';
    this.rollFilter.frequency.value = 200;
    this.rollGain = this.ctx.createGain();
    this.rollGain.gain.value = 0;
    this.rollSrc.connect(this.rollFilter);
    this.rollFilter.connect(this.rollGain);
    this.rollGain.connect(this.master);
    this.rollSrc.start();
  }

  setRoll(intensity) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rollGain.gain.setTargetAtTime(Math.min(intensity, 1) * 0.4, t, 0.08);
    this.rollFilter.frequency.setTargetAtTime(140 + 500 * intensity, t, 0.1);
  }

  _burst({ freq = 1200, type = 'bandpass', dur = 0.1, gain = 0.4, q = 1 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  _tone({ freq = 440, endFreq = null, type = 'sine', dur = 0.15, gain = 0.2, at = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  pinHit(force) {
    if (!this.ctx) return;
    const now = performance.now();
    if (now - this._lastHit < 35) return; // don't stack a wall of clacks
    this._lastHit = now;
    const v = Math.min(force, 1);
    this._burst({ freq: 900 + Math.random() * 900, dur: 0.07, gain: 0.15 + 0.4 * v, q: 0.8 });
    this._tone({ freq: 180 + Math.random() * 240, type: 'triangle', dur: 0.09, gain: 0.1 + 0.2 * v });
  }

  whoosh() {
    this._burst({ freq: 500, dur: 0.3, gain: 0.25, q: 0.5 });
  }

  sizzle() {
    this._burst({ freq: 2600, dur: 0.5, gain: 0.3, q: 0.4 });
    this._tone({ freq: 90, endFreq: 40, type: 'sine', dur: 0.4, gain: 0.3 });
  }

  thunder() {
    this._burst({ freq: 3400, dur: 0.08, gain: 0.5, q: 0.3 });
    this._burst({ freq: 160, type: 'lowpass', dur: 0.5, gain: 0.7 });
  }

  crackle() {
    this._burst({ freq: 2800 + Math.random() * 1500, dur: 0.05, gain: 0.3, q: 2 });
  }

  freeze() {
    this._tone({ freq: 1800, endFreq: 3600, type: 'sine', dur: 0.25, gain: 0.15 });
    this._burst({ freq: 5000, dur: 0.2, gain: 0.12, q: 1.5 });
  }

  shatter() {
    this._burst({ freq: 4200, dur: 0.25, gain: 0.3, q: 1.2 });
  }

  zap() {
    this._tone({ freq: 2400, endFreq: 300, type: 'sawtooth', dur: 0.18, gain: 0.2 });
    this._burst({ freq: 3000, dur: 0.12, gain: 0.25, q: 2 });
  }

  lock() {
    this._tone({ freq: 1200, type: 'square', dur: 0.06, gain: 0.1 });
    this._tone({ freq: 1600, type: 'square', dur: 0.08, gain: 0.1, at: 0.07 });
  }

  fanfare(kind) {
    const notes = kind === 'strike' ? [523, 659, 784, 1047] : [440, 554, 659];
    notes.forEach((f, i) =>
      this._tone({ freq: f, type: 'triangle', dur: 0.22, gain: 0.22, at: i * 0.09 })
    );
    if (kind === 'strike') this._burst({ freq: 300, type: 'lowpass', dur: 0.4, gain: 0.5 });
  }
}
