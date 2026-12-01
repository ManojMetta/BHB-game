import { describe, expect, it, vi } from 'vitest';
import { type AudioContextLike, SoundEngine, getComboFrequency } from './audio.ts';

function createMockAudioContext() {
  const start = vi.fn();
  const stop = vi.fn();
  const setFreq = vi.fn();
  const rampFreq = vi.fn();
  const ctx: AudioContextLike = {
    currentTime: 0,
    destination: {},
    state: 'running',
    createOscillator: () => ({
      type: 'sine',
      frequency: {
        setValueAtTime: setFreq,
        exponentialRampToValueAtTime: rampFreq,
      },
      connect: vi.fn(),
      start,
      stop,
    }),
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }),
  };
  return { ctx, start, stop, setFreq, rampFreq };
}

describe('getComboFrequency', () => {
  it('ascends across combo levels 1 to 5 and clamps out-of-range inputs', () => {
    const f1 = getComboFrequency(1);
    const f2 = getComboFrequency(2);
    const f3 = getComboFrequency(3);
    const f4 = getComboFrequency(4);
    const f5 = getComboFrequency(5);

    expect(f1).toBe(440);
    expect(f2).toBeGreaterThan(f1);
    expect(f3).toBeGreaterThan(f2);
    expect(f4).toBeGreaterThan(f3);
    expect(f5).toBeGreaterThan(f4);
    expect(getComboFrequency(0)).toBe(f1);
    expect(getComboFrequency(99)).toBe(f5);
  });
});

describe('SoundEngine', () => {
  it('suppresses all audio creation when muted and plays when unmuted', () => {
    const mock = createMockAudioContext();
    const factory = vi.fn(() => mock.ctx);
    const engine = new SoundEngine(true, factory);

    engine.playEat(2, 'core');
    engine.playPortal();
    engine.playPhase();
    engine.playGameOver();
    expect(factory).not.toHaveBeenCalled();
    expect(mock.start).not.toHaveBeenCalled();

    engine.setMuted(false);
    engine.playEat(3, 'core');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(mock.start).toHaveBeenCalledTimes(1);
    expect(mock.setFreq).toHaveBeenCalledWith(getComboFrequency(3), 0);

    engine.playWin();
    expect(mock.start).toHaveBeenCalledTimes(4);
  });
});
