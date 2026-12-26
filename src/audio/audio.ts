import { clamp, rng } from "../utils/math";

/**
 * Every sound is synthesised locally with the Web Audio API: engine layers are
 * rendered from simulated firing pulses into seamless loops; effects are
 * filtered noise and short oscillator envelopes.
 */
export interface Volumes { master: number; engine: number; effects: number; music: number; muted: boolean }

interface Loop { src: AudioBufferSourceNode; gain: GainNode }

export class AudioSystem {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineBus!: GainNode;
  private fxBus!: GainNode;
  private musicBus!: GainNode;
  private reverbSend!: GainNode;
  private noise!: AudioBuffer;
  private layers: (Loop & { base: number })[] = [];
  private engineFilter!: BiquadFilterNode;
  private loops: Record<string, Loop & { filter: BiquadFilterNode }> = {};
  private rivals: { a: Loop & { base: number }; pan: StereoPannerNode }[] = [];
  private turbo!: { osc: OscillatorNode; gain: GainNode };
  private volumes: Volumes = { master: 0.8, engine: 0.8, effects: 0.9, music: 0.45, muted: false };
  private musicTimer = 0;
  private beat = 0;
  private nextBeat = 0;
  sources = 0;

  /** Must be called from a user gesture (autoplay policy). */
  unlock() {
    if (!this.ctx) this.build();
    if (this.ctx?.state === "suspended") void this.ctx.resume();
  }

  private build() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(comp);
    const bus = () => {
      const g = ctx.createGain();
      g.connect(this.master);
      return g;
    };
    this.engineBus = bus();
    this.fxBus = bus();
    this.musicBus = bus();

    const random = rng(99);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = random() * 2 - 1;

    // canyon reverb
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (random() * 2 - 1) * Math.pow(1 - i / d.length, 3) * (i % 2900 < 500 ? 1.6 : 0.6);
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0;
    this.reverbSend.connect(conv);
    conv.connect(this.master);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 1400;
    this.engineFilter.connect(this.engineBus);
    this.engineFilter.connect(this.reverbSend);

    for (const base of [34, 68, 128, 215]) {
      const loop = this.loop(this.engineBuffer(base), this.engineFilter);
      this.layers.push({ ...loop, base });
    }
    const noiseLoop = (name: string, type: BiquadFilterType, freq: number, q: number) => {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      filter.connect(this.fxBus);
      this.loops[name] = { ...this.loop(this.noise, filter), filter };
    };
    noiseLoop("wind", "bandpass", 500, 0.5);
    noiseLoop("skid", "bandpass", 900, 3);
    noiseLoop("sand", "lowpass", 600, 0.7);
    noiseLoop("gravel", "highpass", 2400, 0.8);
    noiseLoop("water", "bandpass", 1600, 0.6);
    noiseLoop("nitro", "bandpass", 260, 0.8);
    noiseLoop("ambient", "lowpass", 260, 0.4);

    const rivalBuf = this.engineBuffer(92);
    for (let i = 0; i < 3; i++) {
      const pan = ctx.createStereoPanner();
      pan.connect(this.engineBus);
      pan.connect(this.reverbSend);
      this.rivals.push({ a: { ...this.loop(rivalBuf, pan), base: 92 }, pan });
    }
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "sine";
    gain.gain.value = 0;
    osc.connect(gain).connect(this.engineBus);
    osc.start();
    this.turbo = { osc, gain };
    this.setVolumes(this.volumes);
  }

  /** One second of engine: decaying exhaust pulses at `hz`, loop-seamless. */
  private engineBuffer(hz: number) {
    const ctx = this.ctx!;
    const n = ctx.sampleRate;
    const buf = ctx.createBuffer(1, n, n);
    const d = buf.getChannelData(0);
    const random = rng(hz);
    const pulses = Math.round(hz);
    const len = Math.floor(n / pulses);
    for (let p = 0; p < pulses; p++) {
      const amp = [1, 0.72, 0.9, 0.62][p % 4] * (0.9 + random() * 0.2);
      const start = Math.floor((p * n) / pulses);
      for (let i = 0; i < len * 2; i++) {
        const t = i / len;
        const s = (Math.sin(t * Math.PI * 2 * 1.5) * 0.7 + Math.sin(t * Math.PI * 2 * 3.5) * 0.25 + (random() - 0.5) * 0.45) * Math.exp(-t * 3.2) * Math.min(1, i / 12);
        d[(start + i) % n] += s * amp;
      }
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    for (let i = 0; i < n; i++) d[i] = Math.tanh((d[i] / peak) * 2) * 0.7;
    return buf;
  }

  private loop(buffer: AudioBuffer, out: AudioNode): Loop {
    const src = this.ctx!.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = this.ctx!.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(out);
    src.start(0, Math.random() * buffer.duration);
    this.sources++;
    return { src, gain };
  }

  setVolumes(v: Volumes) {
    this.volumes = v;
    if (!this.ctx) return;
    this.master.gain.value = v.muted ? 0 : v.master;
    this.engineBus.gain.value = v.engine;
    this.fxBus.gain.value = v.effects;
    this.musicBus.gain.value = v.music;
  }

  private set(p: AudioParam, v: number, tc = 0.05) {
    p.setTargetAtTime(v, this.ctx!.currentTime, tc);
  }

  update(state: {
    rpm: number; throttle: number; speed: number; slip: number; surface: string; grounded: boolean; boost: boolean; canyon: boolean; active: boolean;
    rivals: { dist: number; pan: number; rpm: number; doppler: number }[];
  }) {
    if (!this.ctx) return;
    const { rpm, throttle, speed, active } = state;
    const freq = 24 + (rpm / 7600) * 215;
    this.layers.forEach((l) => {
      // equal-power crossfade in log-frequency; playback rate stays near 1
      const dist = Math.abs(Math.log2(freq / l.base));
      const w = Math.cos(clamp(dist / 1.1, 0, 1) * Math.PI * 0.5);
      this.set(l.gain.gain, active ? w * (0.2 + throttle * 0.28) : 0, 0.04);
      this.set(l.src.playbackRate, clamp(freq / l.base, 0.6, 1.8), 0.03);
    });
    this.set(this.engineFilter.frequency, 500 + throttle * 2100 + (rpm / 7600) * 1500);
    this.set(this.turbo.gain.gain, active ? throttle * clamp((rpm - 3500) / 4000, 0, 1) * 0.018 : 0, 0.15);
    this.set(this.turbo.osc.frequency, 1100 + rpm * 0.35, 0.2);
    const sp = clamp(speed / 55, 0, 1.2);
    const g = state.grounded && active ? 1 : 0;
    const L = this.loops;
    this.set(L.wind.gain.gain, active ? sp * sp * 0.3 : 0.015, 0.15);
    this.set(L.wind.filter.frequency, 350 + sp * 900);
    this.set(L.skid.gain.gain, g * state.slip * (state.surface === "water" ? 0 : 0.22));
    this.set(L.skid.filter.frequency, state.surface === "rock" ? 1150 : 700);
    this.set(L.sand.gain.gain, g * sp * (state.surface === "rock" || state.surface === "water" ? 0.08 : 0.3));
    this.set(L.gravel.gain.gain, g * sp * (state.surface === "rock" || state.surface === "offroad" ? 0.1 : 0.015));
    this.set(L.water.gain.gain, g && state.surface === "water" ? sp * 0.55 + 0.02 : 0, 0.08);
    this.set(L.nitro.gain.gain, active && state.boost ? 0.55 : 0, 0.07);
    this.set(L.ambient.gain.gain, 0.07, 0.5);
    this.set(this.reverbSend.gain, state.canyon ? 0.5 : 0.03, 0.4);
    this.rivals.forEach((r, i) => {
      const o = state.rivals[i];
      const vol = o && active ? 0.34 / (1 + Math.pow(o.dist / 9, 2)) : 0;
      this.set(r.a.gain.gain, vol, 0.1);
      if (o) {
        this.set(r.pan.pan, o.pan, 0.08);
        this.set(r.a.src.playbackRate, clamp(((24 + (o.rpm / 7600) * 215) / 92) * o.doppler, 0.4, 2.4), 0.08);
      }
    });
    this.scheduleMusic();
  }

  private burst(type: BiquadFilterType, freq: number, dur: number, vol: number, delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.noise;
    f.type = type;
    f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.fxBus);
    g.connect(this.reverbSend);
    src.start(t, Math.random(), dur + 0.02);
  }

  private tone(freq: number, dur: number, vol: number, type: OscillatorType = "sine", delay = 0, out?: AudioNode, slide = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out ?? this.fxBus);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  play(name: "beep" | "go" | "shift" | "impact" | "land" | "nitro" | "lift" | "finish" | "click" | "hover" | "checkpoint" | "overtake" | "warn" | "splash", amount = 1) {
    if (!this.ctx) return;
    const a = clamp(amount, 0.1, 1.2);
    switch (name) {
      case "beep": this.tone(520, 0.28, 0.25, "square"); break;
      case "go": this.tone(1040, 0.7, 0.3, "square"); break;
      case "shift": this.burst("lowpass", 900, 0.09, 0.35); break;
      case "lift": this.burst("bandpass", 1900, 0.3, 0.12); break;
      case "impact": this.burst("lowpass", 420, 0.3, 0.8 * a); this.burst("bandpass", 2600, 0.14, 0.3 * a); this.tone(190, 0.25, 0.16 * a, "triangle", 0, undefined, 0.5); this.tone(830, 0.12, 0.07 * a, "square"); break;
      case "land": this.burst("lowpass", 240, 0.35, 0.8 * a); this.tone(90, 0.22, 0.3 * a, "sine", 0, undefined, 0.5); this.burst("highpass", 3000, 0.18, 0.1); break;
      case "splash": this.burst("bandpass", 1200, 0.5, 0.5 * a); break;
      case "nitro": this.burst("lowpass", 1800, 0.5, 0.45); this.tone(130, 0.5, 0.18, "sawtooth", 0, undefined, 3); break;
      case "finish": [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.55, 0.2, "triangle", i * 0.13)); break;
      case "click": this.tone(660, 0.09, 0.14, "triangle", 0, undefined, 1.5); break;
      case "hover": this.tone(440, 0.05, 0.05, "sine"); break;
      case "checkpoint": this.tone(880, 0.12, 0.09, "sine"); this.tone(1320, 0.15, 0.07, "sine", 0.07); break;
      case "overtake": this.tone(587, 0.1, 0.09, "triangle"); this.tone(880, 0.16, 0.09, "triangle", 0.08); break;
      case "warn": this.tone(330, 0.2, 0.18, "square"); this.tone(330, 0.2, 0.18, "square", 0.3); break;
    }
  }

  /** Procedural rally score: hand drum pattern, drone and a Hijaz-mode motif. */
  private scheduleMusic() {
    const ctx = this.ctx!;
    if (this.volumes.music <= 0 || this.volumes.muted || ctx.state !== "running") return;
    const spb = 60 / 112 / 2;
    if (this.nextBeat < ctx.currentTime) this.nextBeat = ctx.currentTime + 0.05;
    const scale = [146.8, 155.6, 185, 196, 220, 233.1, 261.6, 293.7];
    const motif = [0, -1, 2, 3, 4, -1, 3, 2, 1, -1, 2, 1, 0, -1, -1, -1, 4, -1, 5, 4, 7, -1, 6, 4, 3, -1, 2, 1, 0, -1, -1, -1];
    while (this.nextBeat < ctx.currentTime + 0.2) {
      const d = this.nextBeat - ctx.currentTime, i = this.beat % 32;
      if (i % 8 === 0 || i % 8 === 3) this.tone(78, 0.24, 0.16, "sine", d, this.musicBus, 0.55);
      if (i % 8 === 2 || i % 8 === 6 || i % 16 === 13) this.tone(215, 0.08, 0.055, "triangle", d, this.musicBus, 0.7);
      if (i % 16 === 0) this.tone(73.4, spb * 15, 0.045, "sawtooth", d, this.musicBus);
      const n = motif[i];
      if (n >= 0 && Math.floor(this.beat / 64) % 2 === 1) this.tone(scale[n], spb * 1.7, 0.035, "triangle", d, this.musicBus);
      this.nextBeat += spb;
      this.beat++;
    }
  }

  suspend() { if (this.ctx?.state === "running") void this.ctx.suspend(); }
  resume() { if (this.ctx?.state === "suspended") void this.ctx.resume(); }
  dispose() {
    clearTimeout(this.musicTimer);
    void this.ctx?.close();
    this.ctx = null;
    this.layers = [];
    this.rivals = [];
  }
}
