/**
 * Procedural Maritime & Fjord Canyon Spatial Soundscape (Web Audio API, zero external files).
 * Layers surging ocean swells, hollow canyon wind gusts, deep expedition vessel engine hum,
 * and distant waterfall shimmer — toggled cleanly from the minimal cinema footer.
 */
export class PassageSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private surfFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private enabled = false;

  public get isEnabled(): boolean {
    return this.enabled;
  }

  public toggle(): boolean {
    if (!this.ctx) {
      this.init();
    }
    this.enabled = !this.enabled;
    if (this.ctx && this.masterGain) {
      if (this.enabled && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.enabled ? 0.42 : 0.0, now, 0.25);
    }
    return this.enabled;
  }

  private init(): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 4-second looping pink-ish noise buffer
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + w * 0.5362) * 0.06;
      }
    }

    // 1. Deep rolling ocean swells
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = buf;
    surfSrc.loop = true;
    const surfFilter = ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 320;
    surfFilter.Q.value = 0.7;
    const surfGain = ctx.createGain();
    surfGain.gain.value = 0.72;
    surfSrc.connect(surfFilter).connect(surfGain).connect(master);
    surfSrc.start();
    this.surfFilter = surfFilter;

    // 2. Echoing fjord canyon wind
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 480;
    windFilter.Q.value = 2.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.24;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windGain = windGain;

    // 3. Low rhythmic vessel diesel hull thrum (44 Hz + 88 Hz)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 43;
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 86;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 120;
    const engGain = ctx.createGain();
    engGain.gain.value = 0.12;
    osc1.connect(engFilter);
    osc2.connect(engFilter);
    engFilter.connect(engGain).connect(master);
    osc1.start();
    osc2.start();
    this.engineGain = engGain;
  }

  public update(elapsed: number, waveAmp: number, speed: number, paused: boolean): void {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    if (this.surfFilter) {
      const freq = 240 + waveAmp * 180 + Math.sin(elapsed * 0.45) * 90;
      this.surfFilter.frequency.setTargetAtTime(freq, now, 0.2);
    }
    if (this.windGain) {
      const wg = 0.16 + waveAmp * 0.14 + Math.sin(elapsed * 0.27) * 0.06;
      this.windGain.gain.setTargetAtTime(wg, now, 0.3);
    }
    if (this.engineGain) {
      this.engineGain.gain.setTargetAtTime(paused ? 0.04 : 0.09 + speed * 0.05, now, 0.25);
    }
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
