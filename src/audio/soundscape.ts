export interface SoundscapeMix {
  readonly windGain: number;
  readonly windFilterHz: number;
  readonly waterfallGain: number;
  readonly shipGain: number;
  readonly shipPitchHz: number;
  readonly auroraGain: number;
}

function clamp01(v: number): number {
  if (Number.isNaN(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function computeSoundscapeMix(
  altitude: number,
  speed: number,
  skyPhase: number,
  nearestWaterDist: number,
  nearestShip: { distance: number; relativeSpeed: number }
): SoundscapeMix {
  const safeAlt = Number.isFinite(altitude) ? altitude : 0;
  const safeSpeed = Number.isFinite(speed) ? speed : 0;
  const safeSky = Number.isNaN(skyPhase) ? 0 : skyPhase;
  const safeWaterDist = Number.isFinite(nearestWaterDist) ? nearestWaterDist : Infinity;
  const shipDist = Number.isFinite(nearestShip.distance) ? nearestShip.distance : Infinity;
  const shipRelSpeed = Number.isFinite(nearestShip.relativeSpeed) ? nearestShip.relativeSpeed : 0;

  const altFactor = clamp01((safeAlt - 20) / 480);
  const speedFactor = clamp01(safeSpeed / 240);
  const windGain = clamp01(0.08 + altFactor * 0.16 + speedFactor * 0.28);
  const windFilterHz = 260 + altFactor * 520 + speedFactor * 1150;

  const waterfallGain = clamp01(1 / (1 + Math.max(safeWaterDist, 0) / 140)) * 0.92;

  let shipGain = 0;
  let shipPitchHz = 62;
  if (shipDist < 460) {
    const prox = clamp01(1 - shipDist / 460);
    shipGain = Math.pow(prox, 1.45) * 0.92;
    // Subtle Doppler pitch shift for approaching vs receding starships
    const doppler = Math.min(Math.max(shipRelSpeed / 340, -0.35), 0.35);
    shipPitchHz = 64 * (1 + doppler);
  }

  const auroraGain = clamp01((safeSky - 0.5) / 0.45) * 0.85;

  return {
    windGain,
    windFilterHz,
    waterfallGain,
    shipGain,
    shipPitchHz,
    auroraGain,
  };
}

export class AuroraSoundscape {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windGainNode: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private waterGainNode: GainNode | null = null;
  private shipGainNode: GainNode | null = null;
  private shipOsc: OscillatorNode | null = null;
  private auroraGainNode: GainNode | null = null;

  private masterVolume = 0.55;
  private muted = false;
  private unlocked = false;

  async unlock(): Promise<void> {
    if (typeof window === 'undefined') return;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtor();
        this.buildAudioGraph(this.ctx);
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.unlocked = true;
      this.applyMasterGain();
    } catch {
      // Gracefully ignore browser autoplay / audio device restrictions
    }
  }

  private buildAudioGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Shared 2-second brown/pink noise loop buffer for wind & waterfalls
    const length = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const out = noiseBuffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.03 * white) / 1.03;
      out[i] = last * 3.2;
    }

    // 1. Altitude & flight-speed reactive wind
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 0.9;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.08;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windFilter = windFilter;
    this.windGainNode = windGain;

    // 2. Positional waterfall & river roar
    const waterSrc = ctx.createBufferSource();
    waterSrc.buffer = noiseBuffer;
    waterSrc.loop = true;
    const waterFilter = ctx.createBiquadFilter();
    waterFilter.type = 'lowpass';
    waterFilter.frequency.value = 680;
    const waterGain = ctx.createGain();
    waterGain.gain.value = 0;
    waterSrc.connect(waterFilter).connect(waterGain).connect(master);
    waterSrc.start();
    this.waterGainNode = waterGain;

    // 3. Doppler starship flyby sub-harmonic turbine hum
    const shipOsc = ctx.createOscillator();
    shipOsc.type = 'sawtooth';
    shipOsc.frequency.value = 64;
    const shipFilter = ctx.createBiquadFilter();
    shipFilter.type = 'lowpass';
    shipFilter.frequency.value = 185;
    const shipGain = ctx.createGain();
    shipGain.gain.value = 0;
    shipOsc.connect(shipFilter).connect(shipGain).connect(master);
    shipOsc.start();
    this.shipOsc = shipOsc;
    this.shipGainNode = shipGain;

    // 4. Ethereal Aurora Twilight fifth pad (D3 + A3 + E4)
    const auroraGain = ctx.createGain();
    auroraGain.gain.value = 0;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 520;
    padFilter.connect(auroraGain).connect(master);
    for (const freq of [146.83, 220.0, 329.63]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = 0.045;
      osc.connect(g).connect(padFilter);
      osc.start();
    }
    this.auroraGainNode = auroraGain;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted || !this.unlocked ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = clamp01(volume);
    this.applyMasterGain();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  update(
    altitude: number,
    speed: number,
    skyPhase: number,
    nearestWaterDist: number,
    nearestShip: { distance: number; relativeSpeed: number }
  ): void {
    if (!this.ctx || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const mix = computeSoundscapeMix(altitude, speed, skyPhase, nearestWaterDist, nearestShip);

    this.windGainNode?.gain.setTargetAtTime(mix.windGain * 0.45, now, 0.12);
    this.windFilter?.frequency.setTargetAtTime(mix.windFilterHz, now, 0.15);
    this.waterGainNode?.gain.setTargetAtTime(mix.waterfallGain * 0.4, now, 0.15);
    this.shipGainNode?.gain.setTargetAtTime(mix.shipGain * 0.32, now, 0.12);
    this.shipOsc?.frequency.setTargetAtTime(mix.shipPitchHz, now, 0.1);
    this.auroraGainNode?.gain.setTargetAtTime(mix.auroraGain * 0.42, now, 0.35);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
