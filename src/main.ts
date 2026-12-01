import './style.css';
import { SoundEngine } from './audio.ts';
import {
  PHASE_COST,
  PHASE_DURATION_TICKS,
  activatePhase,
  createInitialState,
  enqueueDirection,
  getTickIntervalMs,
  stepGame,
} from './logic.ts';
import { spawnBurst, stepParticles } from './particles.ts';
import { renderGame } from './renderer.ts';
import { loadHighScore, loadSettings, saveHighScore, saveSettings } from './storage.ts';
import type {
  Difficulty,
  Direction,
  GameMode,
  GameState,
  Particle,
  StepEvent,
  UserSettings,
  WallMode,
} from './types.ts';

const CANVAS_SIZE = 528;

function mustGetEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

const canvas = mustGetEl<HTMLCanvasElement>('game-canvas');
const rawCtx = canvas.getContext('2d');
if (!rawCtx) {
  throw new Error('Could not initialize 2D canvas context');
}
const ctx: CanvasRenderingContext2D = rawCtx;

const modeSelect = mustGetEl<HTMLSelectElement>('mode-select');
const difficultySelect = mustGetEl<HTMLSelectElement>('difficulty-select');
const wallSelect = mustGetEl<HTMLSelectElement>('wall-select');
const muteBtn = mustGetEl<HTMLButtonElement>('mute-btn');
const scoreVal = mustGetEl<HTMLElement>('score-val');
const bestVal = mustGetEl<HTMLElement>('best-val');
const comboVal = mustGetEl<HTMLElement>('combo-val');
const comboFill = mustGetEl<HTMLElement>('combo-fill');
const phaseCard = mustGetEl<HTMLElement>('phase-card');
const phaseVal = mustGetEl<HTMLElement>('phase-val');
const phaseFill = mustGetEl<HTMLElement>('phase-fill');
const dilationPill = mustGetEl<HTMLElement>('dilation-pill');
const overlay = mustGetEl<HTMLElement>('board-overlay');
const overlayKicker = mustGetEl<HTMLElement>('overlay-kicker');
const overlayTitle = mustGetEl<HTMLElement>('overlay-title');
const overlayDesc = mustGetEl<HTMLElement>('overlay-desc');
const primaryBtn = mustGetEl<HTMLButtonElement>('primary-btn');
const restartBtn = mustGetEl<HTMLButtonElement>('restart-btn');
const phaseBtn = mustGetEl<HTMLButtonElement>('phase-btn');
const pauseBtn = mustGetEl<HTMLButtonElement>('pause-btn');

let settings: UserSettings = loadSettings();
const sound = new SoundEngine(settings.muted);
let highScore = loadHighScore(settings.mode);
let state: GameState = createInitialState({
  mode: settings.mode,
  difficulty: settings.difficulty,
  wallMode: settings.wallMode,
});
let particles: Particle[] = [];
let shakeAmount = 0;
let accumulatorMs = 0;
let lastFrameMs = performance.now();

function syncSettingsControls(): void {
  modeSelect.value = settings.mode;
  difficultySelect.value = settings.difficulty;
  wallSelect.value = settings.wallMode;
  muteBtn.textContent = settings.muted ? 'Sound: Off' : 'Sound: On';
}

function handleEvents(events: readonly StepEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case 'eat': {
        sound.playEat(ev.combo, ev.kind);
        const color =
          ev.kind === 'chrono' ? '#fbbf24' : ev.kind === 'trim' ? '#c084fc' : '#34d399';
        particles.push(...spawnBurst(ev.pos, color, 14));
        break;
      }
      case 'portal': {
        sound.playPortal();
        particles.push(...spawnBurst(ev.from, '#38bdf8', 10));
        particles.push(...spawnBurst(ev.to, '#e879f9', 12));
        break;
      }
      case 'phase_start': {
        sound.playPhase();
        particles.push(...spawnBurst(ev.pos, '#7df9ff', 16));
        break;
      }
      case 'obstacle_solid': {
        particles.push(...spawnBurst(ev.pos, '#f43f5e', 8));
        break;
      }
      case 'gameover': {
        sound.playGameOver();
        shakeAmount = 8;
        particles.push(...spawnBurst(ev.pos, '#f43f5e', 22));
        break;
      }
      case 'win': {
        sound.playWin();
        particles.push(...spawnBurst(ev.pos, '#00f5d4', 28));
        break;
      }
      case 'phase_end':
      case 'obstacle_warning':
        break;
    }
  }
}

function syncHudAndOverlay(): void {
  scoreVal.textContent = String(state.score);
  bestVal.textContent = String(highScore);
  comboVal.textContent = `×${state.combo}`;
  const comboPct =
    state.maxComboTicks > 0
      ? Math.round((state.comboTicksRemaining / state.maxComboTicks) * 100)
      : 0;
  comboFill.style.width = `${comboPct}%`;

  const isChrono = state.config.mode === 'chrono';
  phaseCard.classList.toggle('is-hidden', !isChrono);
  const isPhasing = state.phaseTicksRemaining > 0;
  const phaseReady = isChrono && !isPhasing && state.phaseEnergy >= PHASE_COST;
  phaseCard.classList.toggle('phase-ready', phaseReady);
  phaseCard.classList.toggle('phase-active', isPhasing);

  phaseVal.textContent = isPhasing
    ? `GHOST (${state.phaseTicksRemaining})`
    : `${state.phaseEnergy}%`;
  const phasePct = isPhasing
    ? Math.round((state.phaseTicksRemaining / PHASE_DURATION_TICKS) * 100)
    : state.phaseEnergy;
  phaseFill.style.width = `${Math.min(100, Math.max(0, phasePct))}%`;

  dilationPill.classList.toggle('hidden', state.dilationTicksRemaining <= 0);
  phaseBtn.disabled = !(isChrono && state.status === 'playing' && phaseReady);
  pauseBtn.textContent = state.status === 'paused' ? 'Resume' : 'Pause';

  if (state.status === 'playing') {
    overlay.classList.add('hidden');
    return;
  }

  overlay.classList.remove('hidden');
  overlayKicker.textContent = isChrono ? 'CHRONO MODE' : 'CLASSIC MODE';

  if (state.status === 'ready') {
    overlayTitle.textContent = 'CHRONO SERPENT';
    overlayDesc.textContent = isChrono
      ? 'Chain cores for combo multipliers, warp through linked portals, and press Shift to ghost-phase.'
      : 'Classic arcade rules: eat cores, dodge walls and your own tail, and chase a high score.';
    primaryBtn.textContent = 'Start Game';
    restartBtn.classList.add('hidden');
  } else if (state.status === 'paused') {
    overlayTitle.textContent = 'PAUSED';
    overlayDesc.textContent = 'Take a breather. Press Space, P, or Resume to continue.';
    primaryBtn.textContent = 'Resume';
    restartBtn.classList.remove('hidden');
  } else if (state.status === 'won') {
    overlayTitle.textContent = 'BOARD CLEARED!';
    overlayDesc.textContent = `Incredible run! Final score: ${state.score}.`;
    primaryBtn.textContent = 'Play Again';
    restartBtn.classList.add('hidden');
  } else {
    const reasonText =
      state.deathReason === 'wall'
        ? 'Collided with the arena wall.'
        : state.deathReason === 'obstacle'
          ? 'Shattered against a barrier.'
          : 'Tangled into your own tail.';
    overlayTitle.textContent = 'GAME OVER';
    overlayDesc.textContent = `${reasonText} Final score: ${state.score} • Best: ${highScore}`;
    primaryBtn.textContent = 'Play Again';
    restartBtn.classList.remove('hidden');
  }
}

function resetGame(autoStart = false): void {
  highScore = loadHighScore(settings.mode);
  const initial = createInitialState({
    mode: settings.mode,
    difficulty: settings.difficulty,
    wallMode: settings.wallMode,
  });
  state = autoStart ? { ...initial, status: 'playing' } : initial;
  particles = [];
  shakeAmount = 0;
  accumulatorMs = 0;
  syncHudAndOverlay();
}

function startOrResume(): void {
  if (state.status === 'ready' || state.status === 'paused') {
    state = { ...state, status: 'playing' };
    syncHudAndOverlay();
  } else if (state.status === 'gameover' || state.status === 'won') {
    resetGame(true);
  }
}

function togglePause(): void {
  if (state.status === 'playing') {
    state = { ...state, status: 'paused' };
    syncHudAndOverlay();
  } else if (state.status === 'paused' || state.status === 'ready') {
    startOrResume();
  }
}

function handleDirectionInput(dir: Direction): void {
  if (state.status === 'ready') {
    state = { ...state, status: 'playing' };
  }
  state = enqueueDirection(state, dir);
  syncHudAndOverlay();
}

function triggerPhaseShift(): void {
  const next = activatePhase(state);
  if (next !== state) {
    state = next;
    handleEvents(state.lastEvents);
    syncHudAndOverlay();
  }
}

const KEY_TO_DIRECTION: Record<string, Direction> = {
  ArrowUp: 'up',
  w: 'up',
  W: 'up',
  ArrowDown: 'down',
  s: 'down',
  S: 'down',
  ArrowLeft: 'left',
  a: 'left',
  A: 'left',
  ArrowRight: 'right',
  d: 'right',
  D: 'right',
};

window.addEventListener('keydown', (event) => {
  const dir = KEY_TO_DIRECTION[event.key];
  if (dir) {
    event.preventDefault();
    handleDirectionInput(dir);
    return;
  }
  if (event.key === 'Shift') {
    event.preventDefault();
    triggerPhaseShift();
    return;
  }
  if (event.key === ' ' || event.key === 'p' || event.key === 'P') {
    event.preventDefault();
    togglePause();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    startOrResume();
    return;
  }
  if (event.key === 'r' || event.key === 'R') {
    event.preventDefault();
    resetGame(true);
  }
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-dir]')) {
  btn.addEventListener('click', () => {
    const dir = btn.dataset.dir as Direction | undefined;
    if (dir) handleDirectionInput(dir);
  });
}

let touchStartX = 0;
let touchStartY = 0;
canvas.addEventListener(
  'touchstart',
  (event) => {
    const touch = event.touches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  },
  { passive: true },
);

canvas.addEventListener(
  'touchend',
  (event) => {
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;
    if (Math.abs(dx) < 20 && Math.abs(dy) < 20) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      handleDirectionInput(dx > 0 ? 'right' : 'left');
    } else {
      handleDirectionInput(dy > 0 ? 'down' : 'up');
    }
  },
  { passive: true },
);

primaryBtn.addEventListener('click', startOrResume);
restartBtn.addEventListener('click', () => resetGame(true));
pauseBtn.addEventListener('click', togglePause);
phaseBtn.addEventListener('click', triggerPhaseShift);

modeSelect.addEventListener('change', () => {
  settings = { ...settings, mode: modeSelect.value as GameMode };
  saveSettings(settings);
  resetGame(false);
});

difficultySelect.addEventListener('change', () => {
  settings = { ...settings, difficulty: difficultySelect.value as Difficulty };
  saveSettings(settings);
  resetGame(false);
});

wallSelect.addEventListener('change', () => {
  settings = { ...settings, wallMode: wallSelect.value as WallMode };
  saveSettings(settings);
  resetGame(false);
});

muteBtn.addEventListener('click', () => {
  const muted = !settings.muted;
  settings = { ...settings, muted };
  sound.setMuted(muted);
  saveSettings(settings);
  syncSettingsControls();
});

function frameLoop(nowMs: number): void {
  const dtMs = Math.min(100, Math.max(0, nowMs - lastFrameMs));
  lastFrameMs = nowMs;

  if (state.status === 'playing') {
    accumulatorMs += dtMs;
    const interval = getTickIntervalMs(state);
    while (accumulatorMs >= interval && state.status === 'playing') {
      accumulatorMs -= interval;
      state = stepGame(state);
      handleEvents(state.lastEvents);
      if (state.score > highScore) {
        highScore = saveHighScore(settings.mode, state.score);
      }
    }
    syncHudAndOverlay();
  }

  particles = stepParticles(particles, dtMs / 1000);
  shakeAmount = Math.max(0, shakeAmount - dtMs * 0.025);
  renderGame(ctx, state, particles, CANVAS_SIZE, nowMs, shakeAmount);

  requestAnimationFrame(frameLoop);
}

syncSettingsControls();
syncHudAndOverlay();
requestAnimationFrame(frameLoop);
