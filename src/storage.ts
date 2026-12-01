import type { Difficulty, GameMode, UserSettings, WallMode } from './types.ts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const HIGH_SCORE_PREFIX = 'chrono_serpent_high_score_';
const SETTINGS_KEY = 'chrono_serpent_settings_v1';

export const DEFAULT_USER_SETTINGS: UserSettings = {
  mode: 'chrono',
  difficulty: 'normal',
  wallMode: 'classic',
  muted: false,
};

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

/**
 * Loads the persisted high score for a given game mode, returning 0 on missing/invalid data.
 */
export function loadHighScore(
  mode: GameMode,
  storage: StorageLike | null = getDefaultStorage(),
): number {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(`${HIGH_SCORE_PREFIX}${mode}`);
    if (raw === null) return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Persists a new high score for the mode if it exceeds the stored record, returning the active record.
 */
export function saveHighScore(
  mode: GameMode,
  score: number,
  storage: StorageLike | null = getDefaultStorage(),
): number {
  const current = loadHighScore(mode, storage);
  const sanitized = Number.isFinite(score) && score > 0 ? Math.floor(score) : 0;
  const best = Math.max(current, sanitized);
  if (storage && best > current) {
    try {
      storage.setItem(`${HIGH_SCORE_PREFIX}${mode}`, String(best));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return best;
}

function isValidMode(v: unknown): v is GameMode {
  return v === 'chrono' || v === 'classic';
}

function isValidDifficulty(v: unknown): v is Difficulty {
  return v === 'easy' || v === 'normal' || v === 'hard';
}

function isValidWallMode(v: unknown): v is WallMode {
  return v === 'classic' || v === 'wrap';
}

/**
 * Loads user settings with schema validation and safe defaults.
 */
export function loadSettings(storage: StorageLike | null = getDefaultStorage()): UserSettings {
  if (!storage) return DEFAULT_USER_SETTINGS;
  try {
    const raw = storage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_USER_SETTINGS;
    const record = parsed as Record<string, unknown>;
    return {
      mode: isValidMode(record.mode) ? record.mode : DEFAULT_USER_SETTINGS.mode,
      difficulty: isValidDifficulty(record.difficulty)
        ? record.difficulty
        : DEFAULT_USER_SETTINGS.difficulty,
      wallMode: isValidWallMode(record.wallMode)
        ? record.wallMode
        : DEFAULT_USER_SETTINGS.wallMode,
      muted: typeof record.muted === 'boolean' ? record.muted : DEFAULT_USER_SETTINGS.muted,
    };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

/**
 * Saves user settings to storage safely.
 */
export function saveSettings(
  settings: UserSettings,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export { getDefaultStorage };
