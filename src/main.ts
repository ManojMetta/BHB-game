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
import { RoomNetwork } from './network.ts';
import { spawnBurst, stepParticles } from './particles.ts';
import { renderGame } from './renderer.ts';
import { loadHighScore, loadSettings, saveHighScore, saveSettings } from './storage.ts';
import type {
  Difficulty,
  Direction,
  GameMode,
  GameState,
  Particle,
  PlayMode,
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
if (!rawCtx) throw new Error('Could not initialize 2D canvas context');
const ctx: CanvasRenderingContext2D = rawCtx;

const playModeSelect = mustGetEl<HTMLSelectElement>('play-mode-select');
const modeSelect = mustGetEl<HTMLSelectElement>('mode-select');
const difficultySelect = mustGetEl<HTMLSelectElement>('difficulty-select');
const wallSelect = mustGetEl<HTMLSelectElement>('wall-select');
const muteBtn = mustGetEl<HTMLButtonElement>('mute-btn');
const onlineBar = mustGetEl<HTMLElement>('online-bar');
const hostBtn = mustGetEl<HTMLButtonElement>('host-btn');
const joinBtn = mustGetEl<HTMLButtonElement>('join-btn');
const copyLinkBtn = mustGetEl<HTMLButtonElement>('copy-link-btn');
const roomInput = mustGetEl<HTMLInputElement>('room-input');
const netStatus = mustGetEl<HTMLElement>('net-status');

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
let playMode: PlayMode = 'solo';
const sound = new SoundEngine(settings.muted);
let highScore = loadHighScore(settings.mode);
let state: GameState = createInitialState({
  mode: settings.mode,
  playMode,
  difficulty: settings.difficulty,
  wallMode: settings.wallMode,
});
let particles: Particle[] = [];
let shakeAmount = 0;
let accumulatorMs = 0;
let lastFrameMs = performance.now();

const network = new RoomNetwork({
  onStatus: (text, connected) => {
    netStatus.textContent = text;
    if (connected && network.getRole() === 'host') {
      resetGame(true);
      network.sendState(state);
    }
  },
  onRemoteInput: (msg) => {
    if (network.getRole() !== 'host') return;
    if (msg.type === 'dir') {
      state = enqueueDirection(state, msg.dir, 'p2');
    } else if (msg.type === 'phase') {
      const next = activatePhase(state, 'p2');
      if (next !== state) {
        state = next;
        handleEvents(state.lastEvents);
      }
    }
  },
  onRemoteState: (remoteState) => {
    if (network.getRole() !== 'guest') return;
    state = remoteState;
    handleEvents(state.lastEvents);
    syncHudAndOverlay();
  },
});

function syncSettingsControls(): void {
  playModeSelect.value = playMode;
  modeSelect.value = settings.mode;
  difficultySelect.value = settings.difficulty;
  wallSelect.value = settings.wallMode;
  muteBtn.textContent = settings.muted ? 'Sound: Off' : 'Sound: On';
  onlineBar.classList.toggle('hidden', playMode !== 'online');
}

function handleEvents(events: readonly StepEvent[]): void {
  for (const ev of events) {
    switch (ev.type) {
      case 'eat': {
        sound.playEat(ev.combo, ev.kind === 'fragment' ? 'core' : ev.kind);
        const color =
          ev.kind === 'chrono'
            ? '#fbbf24'
            : ev.kind === 'trim'
              ? '#c084fc'
              : ev.kind === 'fragment'
                ? '#f472b6'
                : '#34d399';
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
      case 'snake_died': {
        sound.playGameOver();
        shakeAmount = 7;
        particles.push(...spawnBurst(ev.pos, '#f43f5e', 20));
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
  const p1 = state.snakes[0];
  const p2 = state.snakes[1];
  scoreVal.textContent = p2 ? `${p1?.score ?? 0} | ${p2.score}` : String(p1?.score ?? 0);
  bestVal.textContent = String(highScore);

  const activeSnake = network.getRole() === 'guest' && p2 ? p2 : p1;
  comboVal.textContent = `×${activeSnake?.combo ?? 1}`;
  const comboPct =
    state.maxComboTicks > 0 && activeSnake
      ? Math.round((activeSnake.comboTicksRemaining / state.maxComboTicks) * 100)
      : 0;
  comboFill.style.width = `${comboPct}%`;

  const isChrono = state.config.mode === 'chrono';
  phaseCard.classList.toggle('is-hidden', !isChrono);
  const phaseTicks = activeSnake?.phaseTicksRemaining ?? 0;
  const phaseEnergy = activeSnake?.phaseEnergy ?? 0;
  const isPhasing = phaseTicks > 0;
  const phaseReady = isChrono && !isPhasing && phaseEnergy >= PHASE_COST;
  phaseCard.classList.toggle('phase-ready', phaseReady);
  phaseCard.classList.toggle('phase-active', isPhasing);

  phaseVal.textContent = isPhasing ? `GHOST (${phaseTicks})` : `${phaseEnergy}%`;
  const phasePct = isPhasing
    ? Math.round((phaseTicks / PHASE_DURATION_TICKS) * 100)
    : phaseEnergy;
  phaseFill.style.width = `${Math.min(100, Math.max(0, phasePct))}%`;

  dilationPill.classList.toggle('hidden', state.dilationTicksRemaining <= 0);
  phaseBtn.disabled = !(isChrono && state.status === 'playing' && phaseReady);
  pauseBtn.textContent = state.status === 'paused' ? 'Resume' : 'Pause';

  if (state.status === 'playing') {
    overlay.classList.add('hidden');
    return;
  }

  overlay.classList.remove('hidden');
  overlayKicker.textContent =
    playMode === 'solo'
      ? isChrono
        ? 'CHRONO MODE'
        : 'CLASSIC MODE'
      : playMode === 'local2p'
        ? 'LOCAL 2P ARENA'
        : 'ONLINE P2P ARENA';

  if (state.status === 'ready') {
    overlayTitle.textContent = 'CHRONO SERPENT';
    overlayDesc.textContent =
      playMode === 'local2p'
        ? 'P1 Cyber Viper (WASD + Left Shift) vs P2 Plasma Dragon (Arrows + /). Hit a rival body and you shatter into Bio-Fragments!'
        : 'Chain Plasma Cells for combos, warp through portals, and press Shift to Ghost-Phase.';
    primaryBtn.textContent = 'Start Game';
    restartBtn.classList.add('hidden');
  } else if (state.status === 'paused') {
    overlayTitle.textContent = 'PAUSED';
    overlayDesc.textContent = 'Press Space, P, or Resume to continue.';
    primaryBtn.textContent = 'Resume';
    restartBtn.classList.remove('hidden');
  } else if (state.status === 'won') {
    const winner = state.snakes.find((s) => s.id === state.winnerId);
    overlayTitle.textContent = winner ? `${winner.name.toUpperCase()} WINS!` : 'BOARD CLEARED!';
    overlayDesc.textContent = p2
      ? `P1: ${p1?.score ?? 0} pts • P2: ${p2.score} pts`
      : `Final score: ${p1?.score ?? 0}`;
    primaryBtn.textContent = 'Play Again';
    restartBtn.classList.add('hidden');
  } else {
    overlayTitle.textContent = 'GAME OVER';
    overlayDesc.textContent = p2
      ? `Both snakes fell! P1: ${p1?.score ?? 0} • P2: ${p2.score}`
      : `Final score: ${p1?.score ?? 0} • Best: ${highScore}`;
    primaryBtn.textContent = 'Play Again';
    restartBtn.classList.remove('hidden');
  }
}

function resetGame(autoStart = false): void {
  highScore = loadHighScore(settings.mode);
  const initial = createInitialState({
    mode: settings.mode,
    playMode,
    difficulty: settings.difficulty,
    wallMode: settings.wallMode,
  });
  state = autoStart ? { ...initial, status: 'playing' } : initial;
  particles = [];
  shakeAmount = 0;
  accumulatorMs = 0;
  syncHudAndOverlay();
  if (network.getRole() === 'host') {
    network.sendState(state);
  }
}

function startOrResume(): void {
  if (network.getRole() === 'guest') return;
  if (state.status === 'ready' || state.status === 'paused') {
    state = { ...state, status: 'playing' };
    syncHudAndOverlay();
    network.sendState(state);
  } else if (state.status === 'gameover' || state.status === 'won') {
    resetGame(true);
  }
}

function togglePause(): void {
  if (network.getRole() === 'guest') return;
  if (state.status === 'playing') {
    state = { ...state, status: 'paused' };
    syncHudAndOverlay();
    network.sendState(state);
  } else if (state.status === 'paused' || state.status === 'ready') {
    startOrResume();
  }
}

function handleDirectionInput(dir: Direction, playerId = 'p1'): void {
  if (network.getRole() === 'guest') {
    network.sendInput({ type: 'dir', dir });
    return;
  }
  if (state.status === 'ready') {
    state = { ...state, status: 'playing' };
  }
  state = enqueueDirection(state, dir, playerId);
  syncHudAndOverlay();
}

function triggerPhaseShift(playerId = 'p1'): void {
  if (network.getRole() === 'guest') {
    network.sendInput({ type: 'phase' });
    return;
  }
  const next = activatePhase(state, playerId);
  if (next !== state) {
    state = next;
    handleEvents(state.lastEvents);
    syncHudAndOverlay();
  }
}

const WASD_DIR: Record<string, Direction> = {
  w: 'up',
  W: 'up',
  s: 'down',
  S: 'down',
  a: 'left',
  A: 'left',
  d: 'right',
  D: 'right',
};

const ARROW_DIR: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

window.addEventListener('keydown', (event) => {
  const wasd = WASD_DIR[event.key];
  if (wasd) {
    event.preventDefault();
    handleDirectionInput(wasd, 'p1');
    return;
  }

  const arrow = ARROW_DIR[event.key];
  if (arrow) {
    event.preventDefault();
    const targetPlayer = playMode === 'local2p' ? 'p2' : 'p1';
    handleDirectionInput(arrow, targetPlayer);
    return;
  }

  if (event.key === 'Shift') {
    event.preventDefault();
    triggerPhaseShift('p1');
    return;
  }
  if (event.key === '/' && playMode === 'local2p') {
    event.preventDefault();
    triggerPhaseShift('p2');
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
    if (network.getRole() !== 'guest') resetGame(true);
  }
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-dir]')) {
  btn.addEventListener('click', () => {
    const dir = btn.dataset.dir as Direction | undefined;
    if (dir) handleDirectionInput(dir, 'p1');
  });
}

primaryBtn.addEventListener('click', startOrResume);
restartBtn.addEventListener('click', () => resetGame(true));
pauseBtn.addEventListener('click', togglePause);
phaseBtn.addEventListener('click', () => triggerPhaseShift('p1'));

playModeSelect.addEventListener('change', () => {
  playMode = playModeSelect.value as PlayMode;
  if (playMode !== 'online') network.disconnect();
  syncSettingsControls();
  resetGame(false);
});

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

hostBtn.addEventListener('click', () => {
  const id = network.hostRoom();
  roomInput.value = id;
  copyLinkBtn.classList.remove('hidden');
});

joinBtn.addEventListener('click', () => {
  network.joinRoom(roomInput.value);
});

copyLinkBtn.addEventListener('click', () => {
  const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(
    network.getRoomId(),
  )}`;
  void navigator.clipboard?.writeText(url);
  netStatus.textContent = 'Invite link copied!';
});

const urlRoom = new URLSearchParams(window.location.search).get('room');
if (urlRoom) {
  playMode = 'online';
  roomInput.value = urlRoom;
  network.joinRoom(urlRoom);
}

function frameLoop(nowMs: number): void {
  const dtMs = Math.min(100, Math.max(0, nowMs - lastFrameMs));
  lastFrameMs = nowMs;

  if (state.status === 'playing' && network.getRole() !== 'guest') {
    accumulatorMs += dtMs;
    const interval = getTickIntervalMs(state);
    while (accumulatorMs >= interval && state.status === 'playing') {
      accumulatorMs -= interval;
      state = stepGame(state);
      handleEvents(state.lastEvents);
      const topScore = Math.max(...state.snakes.map((s) => s.score), 0);
      if (topScore > highScore) {
        highScore = saveHighScore(settings.mode, topScore);
      }
      if (network.getRole() === 'host') {
        network.sendState(state);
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
