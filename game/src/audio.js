// All of OVERUNDER's sound is synthesised at run time with WebAudio: a wind bed, a night
// drone, birdsong in the day, and short invented effects for digging, building, stepping,
// eating, hurting, crafting and the gravity flip. No audio files are loaded.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noise = null;
    this.enabled = true;
    this.night = false;
    this.chirpTimer = 3;
  }

  /** Create the audio graph. Must be called from a user gesture the first time. */
  ensure() {
    if (this.ctx || !this.enabled) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.34;
      this.master.connect(this.ctx.destination);
      this.noise = this.makeNoise();
      this.startWind();
      this.startDrone();
    } catch {
      this.enabled = false;
    }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  makeNoise() {
    const length = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  /** A looping wind bed, gently filtered. */
  startWind() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.05;
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    this.windGain = gain;
    this.windFilter = filter;
  }

  /** Two detuned sines that swell at night. */
  startDrone() {
    const a = this.ctx.createOscillator();
    const b = this.ctx.createOscillator();
    a.type = 'sine';
    b.type = 'triangle';
    a.frequency.value = 55;
    b.frequency.value = 82.5;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    a.connect(gain);
    b.connect(gain);
    gain.connect(this.master);
    a.start();
    b.start();
    this.droneGain = gain;
  }

  /** Called each frame (cheaply) to crossfade the ambience and chirp in daylight. */
  update(dt, night) {
    if (!this.ctx) return;
    this.night = night;
    const now = this.ctx.currentTime;
    if (this.droneGain) this.droneGain.gain.setTargetAtTime(night ? 0.08 : 0.0, now, 0.8);
    if (this.windGain) this.windGain.gain.setTargetAtTime(night ? 0.03 : 0.06, now, 1.2);
    if (this.windFilter) this.windFilter.frequency.setTargetAtTime(night ? 340 : 640, now, 1.5);
    if (!night) {
      this.chirpTimer -= dt;
      if (this.chirpTimer <= 0) {
        this.chirpTimer = 4 + Math.random() * 9;
        this.chirp();
      }
    }
  }

  tone(freq, duration, type = 'sine', volume = 0.2, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + duration);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  burst(duration, frequency, volume = 0.3, type = 'bandpass', q = 1.2, delay = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, frequency * 0.55), t0 + duration);
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + duration + 0.05);
  }

  dig(kind) {
    const tuning = { stone: 1500, dirt: 700, wood: 900, sand: 1000, leaves: 1800, ore: 1900, water: 600 }[kind] ?? 900;
    this.burst(0.13, tuning, 0.22, 'bandpass', 0.9);
  }

  place() {
    this.burst(0.1, 480, 0.16, 'lowpass', 1);
    this.tone(150, 0.1, 'sine', 0.16, 90);
  }

  /** A step on leaf litter, stone or turf: the filter opens and closes a little. */
  step() {
    const roll = Math.random();
    const freq = roll < 0.3 ? 820 + Math.random() * 260 : roll < 0.6 ? 420 + Math.random() * 160 : 620 + Math.random() * 220;
    this.burst(0.06 + Math.random() * 0.03, freq, 0.09, 'lowpass', 1.4);
  }

  hurt() {
    this.tone(240, 0.28, 'sawtooth', 0.2, 70);
    this.burst(0.18, 700, 0.14, 'lowpass', 1);
  }

  mobHit() {
    this.burst(0.12, 380, 0.25, 'lowpass', 2);
    this.tone(180, 0.16, 'square', 0.09, 90);
  }

  pickup() {
    this.tone(620, 0.1, 'triangle', 0.16, 900);
    this.tone(940, 0.12, 'sine', 0.1, 1180, 0.06);
  }

  craft() {
    this.tone(440, 0.1, 'triangle', 0.15);
    this.tone(660, 0.14, 'triangle', 0.15, null, 0.09);
    this.tone(880, 0.18, 'sine', 0.12, null, 0.18);
    // The ring of a tool coming off the bench.
    this.burst(0.09, 2600, 0.05, 'bandpass', 3, 0.16);
  }

  /** A Drift cache spilling its shards. */
  loot() {
    this.tone(523, 0.12, 'triangle', 0.14);
    this.tone(784, 0.16, 'triangle', 0.12, null, 0.08);
    this.burst(0.12, 3200, 0.05, 'bandpass', 2.4, 0.02);
  }

  /** A Shade loosing a violet bolt. */
  shadeShot() {
    this.tone(760, 0.34, 'sawtooth', 0.07, 210);
    this.burst(0.28, 1500, 0.1, 'bandpass', 0.8);
  }

  /** Night falls: a low swell under the drone. */
  nightfall() {
    this.tone(98, 1.4, 'sine', 0.11, 65);
    this.burst(1.1, 260, 0.06, 'lowpass', 0.8, 0.1);
  }

  /** A Sky Core stage ignites: one rising chord per stage. */
  coreStage(stage) {
    const roots = [0, 392, 440, 523];
    const root = roots[Math.min(roots.length - 1, Math.max(0, stage))];
    if (!root) return;
    [1, 1.25, 1.5, 2].forEach((ratio, i) => this.tone(root * ratio, 0.7, 'triangle', 0.1, null, i * 0.07));
    this.burst(0.9, 2200, 0.05, 'bandpass', 0.7, 0.05);
  }

  eat() {
    for (let i = 0; i < 3; i += 1) this.burst(0.07, 900 + i * 160, 0.16, 'bandpass', 1.6, i * 0.07);
  }

  flip() {
    this.burst(0.5, 2400, 0.22, 'bandpass', 0.6);
    this.tone(330, 0.45, 'sine', 0.16, 110);
    this.tone(495, 0.5, 'triangle', 0.08, 165, 0.05);
  }

  chirp() {
    if (!this.ctx) return;
    const base = 1400 + Math.random() * 900;
    const notes = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < notes; i += 1) {
      this.tone(base + i * 90, 0.06, 'sine', 0.045, base + 500 + i * 120, i * 0.09);
    }
  }

  win() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => this.tone(n, 0.5, 'triangle', 0.14, null, i * 0.13));
  }

  death() {
    this.tone(320, 0.9, 'sawtooth', 0.18, 48);
    this.burst(0.7, 400, 0.12, 'lowpass', 1);
  }
}
