/**
 * Music and sound effects, all made in the browser with Web Audio (no sound files to download).
 * Plucked strings use the Karplus-Strong method, which sounds like a lute or harp; drums are tuned
 * noise and sine thumps; the horn is a filtered sawtooth that swells and bends up.
 *
 * One mute button silences everything (Cindy, 13 Dec 2026). Muted is remembered between visits.
 */

export type Sfx =
  | 'march' | 'sail' | 'coin' | 'build' | 'bad' | 'drums' | 'alarm' | 'goal'
  | 'research' | 'era' | 'clash' | 'win' | 'lose' | 'click';

const MUTE_KEY = 'cb-mute';
const MUSIC_GAIN = 0.16;
const SFX_GAIN = 0.5;

/** D Dorian, the mode of a lot of old dance music: calm, a little wistful, never sad. */
const SCALE = [0, 2, 3, 5, 7, 9, 10];
const ROOT = 50; // D3 as a MIDI note

const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: GainNode | null = null;
  private sfx: GainNode | null = null;
  private plucks = new Map<number, AudioBuffer>();
  private noise: AudioBuffer | null = null;
  private nextBar = 0;
  private bar = 0;
  private timer = 0;
  private last = new Map<Sfx, number>();
  private era = 0;
  muted = localStorage.getItem(MUTE_KEY) === '1';
  onChange: (muted: boolean) => void = () => {};

  /** Browsers allow sound only after the player clicked something, so this runs on the first click. */
  start(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 1;
    // A gentle compressor keeps sudden effects from clipping over the music.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.music = ctx.createGain();
    this.music.gain.value = MUSIC_GAIN;
    this.sfx = ctx.createGain();
    this.sfx.gain.value = SFX_GAIN;
    // A touch of room: a short feedback echo, filtered so it stays soft.
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.23;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2200;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    echo.connect(tone).connect(fb).connect(echo);
    tone.connect(wet).connect(this.master);
    this.music.connect(this.master);
    this.music.connect(echo);
    this.sfx.connect(this.master);
    this.sfx.connect(echo);
    const n = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = n;
    this.nextBar = ctx.currentTime + 0.3;
    this.timer = window.setInterval(() => this.schedule(), 200);
  }

  toggle(): void {
    this.muted = !this.muted;
    localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    if (this.ctx && this.master) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.05);
      if (!this.muted) void this.ctx.resume();
    }
    this.onChange(this.muted);
  }

  /** The medieval era plays a little brighter and fuller. */
  setEra(era: number): void {
    this.era = era;
  }

  stop(): void {
    window.clearInterval(this.timer);
    void this.ctx?.close();
    this.ctx = null;
  }

  play(name: Sfx): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== 'running') return;
    // The same sound again within a moment would only be noise.
    const gap = name === 'click' || name === 'coin' ? 0.08 : name === 'march' ? 1.2 : name === 'drums' || name === 'alarm' ? 4 : 0.35;
    const now = ctx.currentTime;
    if (now - (this.last.get(name) ?? -9) < gap) {
      if (name === 'march') name = 'click';
      else return;
    }
    this.last.set(name, now);
    const t = now + 0.01;
    switch (name) {
      case 'click': this.thump(t, 180, 0.08, 0.25); break;
      case 'march': this.horn(t, hz(ROOT - 5), 0.7, 0.35); this.drum(t + 0.05, 90, 0.4); break;
      case 'sail': this.horn(t, hz(ROOT - 10), 1, 0.3); this.swish(t, 1.2, 0.25); break;
      case 'coin': this.coin(t, 0.35); this.coin(t + 0.07, 0.22); break;
      case 'build': this.knock(t, 0.4); this.knock(t + 0.16, 0.32); this.coin(t + 0.3, 0.2); break;
      case 'bad': this.thump(t, 110, 0.18, 0.4); break;
      case 'drums': for (let i = 0; i < 4; i++) this.drum(t + i * 0.18, i === 3 ? 70 : 95, i === 3 ? 0.6 : 0.4); break;
      case 'alarm': for (let i = 0; i < 6; i++) this.drum(t + i * 0.12, 85, 0.5); this.horn(t + 0.1, hz(ROOT - 2), 0.9, 0.3); break;
      case 'goal': [0, 2, 4, 7].forEach((s, i) => this.pluck(t + i * 0.09, ROOT + 12 + SCALE[s % 7] + (s >= 7 ? 12 : 0), 0.4)); break;
      case 'research': this.pluck(t, ROOT + 19, 0.3); this.pluck(t + 0.12, ROOT + 24, 0.25); break;
      case 'era': this.fanfare(t, false); break;
      case 'clash': this.clang(t, 0.35); break;
      case 'win': this.fanfare(t, true); break;
      case 'lose': [7, 5, 3, 0].forEach((s, i) => this.pluck(t + i * 0.32, ROOT + s, 0.45)); this.drum(t + 1.3, 60, 0.6); break;
    }
  }

  // ---------------------------------------------------------------- instruments

  /** A plucked string (Karplus-Strong), made once per note and kept. */
  private pluckBuffer(midi: number): AudioBuffer {
    let b = this.plucks.get(midi);
    if (b) return b;
    const ctx = this.ctx!, sr = ctx.sampleRate, f = hz(midi);
    const len = Math.floor(sr * 2.4), period = Math.max(2, Math.round(sr / f));
    b = ctx.createBuffer(1, len, sr);
    const out = b.getChannelData(0), ring = new Float32Array(period);
    for (let i = 0; i < period; i++) ring[i] = (Math.random() * 2 - 1) * (0.6 + 0.4 * Math.sin((i / period) * Math.PI));
    const damp = 0.4965 + Math.min(0.0034, f / 400000);
    let p = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const cur = ring[p], next = ring[(p + 1) % period];
      out[i] = cur;
      ring[p] = (cur + next) * damp + (cur - prev) * 0.002;
      prev = cur;
      p = (p + 1) % period;
    }
    this.plucks.set(midi, b);
    return b;
  }

  private pluck(t: number, midi: number, vol: number, dest: AudioNode = this.sfx!): void {
    const ctx = this.ctx!, src = ctx.createBufferSource(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    src.buffer = this.pluckBuffer(midi);
    lp.type = 'lowpass';
    lp.frequency.value = 2600 + this.era * 900;
    g.gain.value = vol;
    src.connect(lp).connect(g).connect(dest);
    src.start(t);
    src.stop(t + 2.4);
  }

  private horn(t: number, f: number, dur: number, vol: number): void {
    const ctx = this.ctx!, g = ctx.createGain(), lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(300, t);
    lp.frequency.linearRampToValueAtTime(1500, t + dur * 0.35);
    lp.frequency.linearRampToValueAtTime(700, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.25);
    g.gain.setValueAtTime(vol, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
    for (const det of [0, 7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.detune.value = det;
      o.frequency.setValueAtTime(f * 0.94, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.12);
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    lp.connect(g).connect(this.sfx!);
  }

  private drum(t: number, f: number, vol: number, dest: AudioNode = this.sfx!): void {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f * 1.6, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.5);
    // The skin: a short burst of filtered noise.
    const n = ctx.createBufferSource(), ng = ctx.createGain(), bp = ctx.createBiquadFilter();
    n.buffer = this.noise;
    bp.type = 'bandpass';
    bp.frequency.value = f * 6;
    bp.Q.value = 1.2;
    ng.gain.setValueAtTime(vol * 0.5, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    n.connect(bp).connect(ng).connect(dest);
    n.start(t, Math.random() * 0.5, 0.15);
  }

  private thump(t: number, f: number, dur: number, vol: number): void {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.6, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfx!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** A coin: a few bright, slightly out-of-tune partials that ring briefly. */
  private coin(t: number, vol: number): void {
    const ctx = this.ctx!;
    for (const [m, v] of [[1, 1], [2.76, 0.5], [5.4, 0.25]] as const) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = 2100 * m;
      g.gain.setValueAtTime(vol * v, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35 / m + 0.05);
      o.connect(g).connect(this.sfx!);
      o.start(t);
      o.stop(t + 0.5);
    }
  }

  /** A mallet on wood, for building. */
  private knock(t: number, vol: number): void {
    const ctx = this.ctx!, n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = this.noise;
    bp.type = 'bandpass';
    bp.frequency.value = 650;
    bp.Q.value = 6;
    g.gain.setValueAtTime(vol * 2.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    n.connect(bp).connect(g).connect(this.sfx!);
    n.start(t, Math.random() * 0.5, 0.12);
    this.thump(t, 220, 0.07, vol * 0.5);
  }

  /** Steel on steel: inharmonic partials over a scrape of noise. */
  private clang(t: number, vol: number): void {
    const ctx = this.ctx!;
    for (const [f, d] of [[1230, 0.5], [1847, 0.35], [2961, 0.25], [4120, 0.15]] as const) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(vol * 0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g).connect(this.sfx!);
      o.start(t);
      o.stop(t + d + 0.02);
    }
    const n = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = this.noise;
    hp.type = 'highpass';
    hp.frequency.value = 3000;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    n.connect(hp).connect(g).connect(this.sfx!);
    n.start(t, Math.random() * 0.5, 0.2);
  }

  /** Water along the hull. */
  private swish(t: number, dur: number, vol: number): void {
    const ctx = this.ctx!, n = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = this.noise;
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(400, t);
    lp.frequency.linearRampToValueAtTime(1400, t + dur * 0.4);
    lp.frequency.linearRampToValueAtTime(300, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.4);
    g.gain.linearRampToValueAtTime(0, t + dur);
    n.connect(lp).connect(g).connect(this.sfx!);
    n.start(t, 0, dur);
  }

  /** Horns in a rising call over drums: a new era, or the match won. */
  private fanfare(t: number, big: boolean): void {
    const notes = big ? [0, 4, 7, 12, 7, 12] : [0, 7, 12];
    notes.forEach((s, i) => this.horn(t + i * 0.22, hz(ROOT + s), i === notes.length - 1 ? 1.2 : 0.4, 0.28));
    for (let i = 0; i < (big ? 6 : 3); i++) this.drum(t + i * 0.22, 90, 0.4);
  }

  // ---------------------------------------------------------------- music

  /**
   * Generative music: a soft drone on D with a lute picking slow patterns in D Dorian, and a frame
   * drum now and then. Each bar is chosen from a few patterns, so it never loops exactly.
   */
  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || !this.music) return;
    const beat = this.era ? 0.5 : 0.6;
    while (this.nextBar < ctx.currentTime + 1.5) {
      const t0 = this.nextBar, bar = this.bar++;
      const phrase = Math.floor(bar / 4) % 4;
      // Chords move I - VII - IV - I in the mode (D, C, G, D), a common old progression.
      const chord = [0, -2, 5, 0][phrase];
      if (bar % 2 === 0) this.drone(t0, ROOT - 12 + chord, beat * 8);
      const shape = PATTERNS[(bar * 7 + phrase) % PATTERNS.length];
      shape.forEach((step, i) => {
        if (step === null) return;
        const deg = step + (chord === -2 ? 6 : chord === 5 ? 3 : 0);
        const oct = Math.floor(deg / 7), midi = ROOT + 12 * oct + SCALE[((deg % 7) + 7) % 7];
        this.pluck(t0 + i * beat * 0.5, midi, i === 0 ? 0.55 : 0.38, this.music!);
      });
      if (bar % 4 === 3 || (this.era && bar % 2 === 1)) {
        this.drum(t0 + beat * 2, 120, 0.25, this.music);
        this.drum(t0 + beat * 3.5, 140, 0.18, this.music);
      }
      this.nextBar += beat * 4;
    }
  }

  private drone(t: number, midi: number, dur: number): void {
    const ctx = this.ctx!, g = ctx.createGain(), lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22, t + dur * 0.3);
    g.gain.linearRampToValueAtTime(0, t + dur);
    for (const [m, det] of [[0, -5], [0, 5], [7, 0]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz(midi + m);
      o.detune.value = det;
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
    lp.connect(g).connect(this.music!);
  }
}

/** Eight half-beat steps per bar, as scale degrees from the chord's root (null = rest). */
const PATTERNS: (number | null)[][] = [
  [0, null, 4, null, 7, null, 4, null],
  [0, 2, 4, null, 2, null, 0, null],
  [7, null, 6, 4, null, 2, 4, null],
  [0, null, null, 4, 7, null, 9, 7],
  [4, null, 2, null, 0, null, null, null],
  [0, 4, 7, 4, 9, 7, 4, 2],
];
