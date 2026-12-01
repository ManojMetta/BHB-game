import type { FoodKind } from './types.ts';

export interface OscillatorLike {
  type: OscillatorType;
  frequency: {
    setValueAtTime(value: number, startTime: number): void;
    exponentialRampToValueAtTime(value: number, endTime: number): void;
  };
  connect(destination: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface GainLike {
  gain: {
    setValueAtTime(value: number, startTime: number): void;
    exponentialRampToValueAtTime(value: number, endTime: number): void;
  };
  connect(destination: unknown): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly destination: unknown;
  readonly state?: string;
  resume?(): Promise<void>;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
}

const PENTATONIC_RATIOS = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3];

/**
 * Maps a combo multiplier (1..5+) to an ascending pentatonic chime frequency in Hz.
 */
export function getComboFrequency(combo: number): number {
  const baseHz = 440;
  const clamped = Math.max(1, Math.min(5, Math.floor(combo)));
  const ratio = PENTATONIC_RATIOS[clamped - 1] ?? 1;
  return Math.round(baseHz * ratio);
}

/**
 * Lightweight Web Audio synthesizer for arcade SFX with mute support.
 */
export class SoundEngine {
  private muted: boolean;
  private ctx: AudioContextLike | null;
  private readonly createCtx: () => AudioContextLike | null;

  constructor(
    muted = false,
    createCtx: () => AudioContextLike | null = SoundEngine.defaultContextFactory,
  ) {
    this.muted = muted;
    this.ctx = null;
    this.createCtx = createCtx;
  }

  private static defaultContextFactory(): AudioContextLike | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Ctor ? new Ctor() : null;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private ensureContext(): AudioContextLike | null {
    if (this.muted) return null;
    if (!this.ctx) {
      this.ctx = this.createCtx();
    }
    if (this.ctx?.state === 'suspended' && this.ctx.resume) {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playTone(
    startHz: number,
    endHz: number,
    durationSec: number,
    type: OscillatorType,
    volume = 0.08,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startHz), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endHz), now + durationSec);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec);
  }

  playEat(combo: number, kind: FoodKind): void {
    const freq = getComboFrequency(combo);
    if (kind === 'chrono') {
      this.playTone(freq * 1.25, freq * 0.85, 0.16, 'triangle', 0.1);
      return;
    }
    if (kind === 'trim') {
      this.playTone(freq * 1.5, freq, 0.13, 'sine', 0.09);
      return;
    }
    this.playTone(freq, freq * 1.35, 0.1, 'sine', 0.08);
  }

  playPortal(): void {
    this.playTone(320, 760, 0.14, 'triangle', 0.08);
  }

  playPhase(): void {
    this.playTone(540, 260, 0.18, 'sawtooth', 0.06);
  }

  playGameOver(): void {
    this.playTone(260, 110, 0.28, 'sawtooth', 0.09);
  }

  playWin(): void {
    this.playTone(523, 659, 0.12, 'triangle', 0.09, 0);
    this.playTone(659, 784, 0.16, 'triangle', 0.09, 0.11);
    this.playTone(784, 1046, 0.24, 'triangle', 0.09, 0.22);
  }
}
