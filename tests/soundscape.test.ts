import { describe, expect, it } from 'vitest';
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

  it('never throws when AudioContext is absent or unlock is called before interaction', async () => {
    const audio = new AuroraSoundscape();
    expect(() =>
      audio.update(50, 20, 0.3, 120, { distance: 300, relativeSpeed: 10 })
    ).not.toThrow();
    await expect(audio.unlock()).resolves.toBeUndefined();
    expect(() => audio.setMasterVolume(0.6)).not.toThrow();
    expect(() => audio.setMuted(true)).not.toThrow();
  });
});
