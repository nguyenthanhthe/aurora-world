import { describe, expect, it, vi } from 'vitest';
import { AuroraSoundscape, computeSoundscapeMix } from '../src/audio/soundscape';

describe('Aurora World procedural Web Audio soundscape', () => {
  it('computes bounded mix envelopes for wind, waterfalls, Doppler starships, and aurora pad', () => {
    const calmDay = computeSoundscapeMix(25, 0, 0, 900, { distance: 1200, relativeSpeed: 0 });
    expect(calmDay.windGain).toBeGreaterThan(0);
    expect(calmDay.waterfallGain).toBeLessThan(0.2);
    expect(calmDay.shipGain).toBe(0);
    expect(calmDay.auroraGain).toBe(0);

    const fastFlybyAurora = computeSoundscapeMix(420, 240, 0.95, 45, {
      distance: 110,
      relativeSpeed: 120,
    });
    expect(fastFlybyAurora.windGain).toBeGreaterThan(calmDay.windGain);
    expect(fastFlybyAurora.waterfallGain).toBeGreaterThan(0.65);
    expect(fastFlybyAurora.shipGain).toBeGreaterThan(0.5);
    expect(fastFlybyAurora.shipPitchHz).toBeGreaterThan(70);
    expect(fastFlybyAurora.auroraGain).toBeGreaterThan(0.7);
  });

  it('guards NaN inputs in computeSoundscapeMix without propagating NaN', () => {
    const mix = computeSoundscapeMix(NaN, NaN, NaN, NaN, {
      distance: NaN,
      relativeSpeed: NaN,
    });
    expect(Number.isFinite(mix.windGain)).toBe(true);
    expect(Number.isFinite(mix.windFilterHz)).toBe(true);
    expect(Number.isFinite(mix.waterfallGain)).toBe(true);
    expect(Number.isFinite(mix.shipGain)).toBe(true);
    expect(Number.isFinite(mix.shipPitchHz)).toBe(true);
    expect(Number.isFinite(mix.auroraGain)).toBe(true);
    expect(mix.waterfallGain).toBe(0);
    expect(mix.shipGain).toBe(0);
    expect(mix.auroraGain).toBe(0);
  });

  it('never throws when AudioContext is absent or unlock is called before interaction', async () => {
    const audio = new AuroraSoundscape();
    expect(() =>
      audio.update(50, 20, 0.3, 120, { distance: 300, relativeSpeed: 10 })
    ).not.toThrow();
    await expect(audio.unlock()).resolves.toBeUndefined();
    expect(() => audio.setMasterVolume(0.6)).not.toThrow();
    expect(() => audio.setMuted(true)).not.toThrow();
  });

  it('exercises full AudioContext lifecycle: unlock, update, mute, NaN volume, and dispose', async () => {
    const setTargetCalls: number[] = [];
    const resumeSpy = vi.fn(async () => {
      mockCtx.state = 'running';
    });
    const closeSpy = vi.fn(async () => {
      mockCtx.state = 'closed';
    });
    const makeParam = (init = 0) => ({
      value: init,
      setTargetAtTime: vi.fn((val: number) => {
        setTargetCalls.push(val);
      }),
    });
    const makeConnectable = () => {
      const node = {
        connect: vi.fn(() => node),
        start: vi.fn(),
      };
      return node;
    };
    const mockCtx = {
      state: 'suspended',
      sampleRate: 44100,
      currentTime: 1.0,
      destination: {},
      resume: resumeSpy,
      close: closeSpy,
      createGain: vi.fn(() => ({ ...makeConnectable(), gain: makeParam(0) })),
      createBuffer: vi.fn((_ch: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      })),
      createBufferSource: vi.fn(() => ({ ...makeConnectable(), buffer: null, loop: false })),
      createBiquadFilter: vi.fn(() => ({
        ...makeConnectable(),
        type: 'lowpass',
        frequency: makeParam(340),
        Q: makeParam(1),
      })),
      createOscillator: vi.fn(() => ({
        ...makeConnectable(),
        type: 'sine',
        frequency: makeParam(64),
      })),
    };

    const g = globalThis as unknown as { window?: unknown };
    const hadWindow = 'window' in g;
    const prevWindow = g.window;
    g.window = {
      AudioContext: function MockAudioContext() {
        return mockCtx;
      },
    };

    try {
      const audio = new AuroraSoundscape();
      await audio.unlock();
      expect(resumeSpy).toHaveBeenCalledTimes(1);
      expect(mockCtx.createGain).toHaveBeenCalled();

      setTargetCalls.length = 0;
      audio.update(180, 120, 0.85, 60, { distance: 180, relativeSpeed: 50 });
      expect(setTargetCalls.length).toBe(6);
      expect(setTargetCalls.every(Number.isFinite)).toBe(true);

      setTargetCalls.length = 0;
      audio.setMuted(true);
      expect(setTargetCalls.at(-1)).toBe(0);

      audio.setMuted(false);
      audio.setMasterVolume(NaN);
      expect(Number.isFinite(setTargetCalls.at(-1))).toBe(true);

      audio.dispose();
      expect(closeSpy).toHaveBeenCalledTimes(1);

      // Post-dispose update should safely no-op
      setTargetCalls.length = 0;
      audio.update(180, 120, 0.85, 60, { distance: 180, relativeSpeed: 50 });
      expect(setTargetCalls).toHaveLength(0);
    } finally {
      if (hadWindow) g.window = prevWindow;
      else delete g.window;
    }
  });
});
