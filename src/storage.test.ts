import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  type StorageLike,
  loadHighScore,
  loadSettings,
  saveHighScore,
  saveSettings,
} from './storage.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe('loadHighScore & saveHighScore', () => {
  it('returns 0 when storage is missing, empty, or corrupted', () => {
    expect(loadHighScore('chrono', null)).toBe(0);
    expect(loadHighScore('chrono', createMemoryStorage())).toBe(0);
    expect(
      loadHighScore('chrono', createMemoryStorage({ chrono_serpent_high_score_chrono: 'abc' })),
    ).toBe(0);
    expect(
      loadHighScore('chrono', createMemoryStorage({ chrono_serpent_high_score_chrono: '-50' })),
    ).toBe(0);
  });

  it('persists higher scores per mode and never overwrites with lower scores', () => {
    const store = createMemoryStorage();
    expect(saveHighScore('chrono', 120, store)).toBe(120);
    expect(loadHighScore('chrono', store)).toBe(120);
    expect(loadHighScore('classic', store)).toBe(0);

    expect(saveHighScore('chrono', 80, store)).toBe(120);
    expect(saveHighScore('chrono', 250, store)).toBe(250);
    expect(saveHighScore('classic', 95, store)).toBe(95);
  });
});

describe('loadSettings & saveSettings', () => {
  it('returns defaults when missing or malformed JSON', () => {
    expect(loadSettings(null)).toEqual(DEFAULT_USER_SETTINGS);
    expect(loadSettings(createMemoryStorage())).toEqual(DEFAULT_USER_SETTINGS);
    expect(
      loadSettings(createMemoryStorage({ chrono_serpent_settings_v1: '{bad-json' })),
    ).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('sanitizes invalid fields and persists valid settings', () => {
    const partialBad = createMemoryStorage({
      chrono_serpent_settings_v1: JSON.stringify({
        mode: 'invalid',
        difficulty: 'hard',
        wallMode: 'wrap',
        muted: 'yes',
      }),
    });
    expect(loadSettings(partialBad)).toEqual({
      mode: 'chrono',
      difficulty: 'hard',
      wallMode: 'wrap',
      muted: false,
    });

    const store = createMemoryStorage();
    const custom = {
      mode: 'classic' as const,
      difficulty: 'easy' as const,
      wallMode: 'wrap' as const,
      muted: true,
    };
    saveSettings(custom, store);
    expect(loadSettings(store)).toEqual(custom);
  });
});
