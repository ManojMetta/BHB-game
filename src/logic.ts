import type {
  DeathReason,
  Difficulty,
  Direction,
  FoodItem,
  FoodKind,
  GameConfig,
  GameState,
  Obstacle,
  Point,
  PortalPair,
  Rng,
  StepEvent,
} from './types.ts';

export const DEFAULT_GRID_SIZE = 22;
export const MAX_COMBO_TICKS = 22;
export const MAX_COMBO_MULTIPLIER = 5;
export const PHASE_COST = 100;
export const PHASE_CHARGE_PER_CORE = 25;
export const PHASE_DURATION_TICKS = 14;
export const DILATION_DURATION_TICKS = 20;
export const CHRONO_FOOD_TTL_TICKS = 36;
export const OBSTACLE_MILESTONE_STEP = 60;
export const OBSTACLE_WARNING_TICKS = 10;
export const MIN_SNAKE_LENGTH = 3;

export const DEFAULT_CONFIG: GameConfig = {
  gridSize: DEFAULT_GRID_SIZE,
  mode: 'chrono',
  difficulty: 'normal',
  wallMode: 'classic',
};

const BASE_INTERVAL_MS: Record<Difficulty, number> = {
  easy: 165,
  normal: 125,
  hard: 92,
};

export function pointEquals(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

function pointKey(p: Point): string {
  return `${p.x},${p.y}`;
}

function buildOccupiedSet(
  snake: readonly Point[],
  portals: PortalPair | null,
  obstacles: readonly Obstacle[],
  extraExcluded: readonly Point[] = [],
): Set<string> {
  const occupied = new Set<string>();
  for (const seg of snake) occupied.add(pointKey(seg));
  if (portals) {
    occupied.add(pointKey(portals.a));
    occupied.add(pointKey(portals.b));
  }
  for (const obs of obstacles) occupied.add(pointKey(obs.pos));
  for (const pt of extraExcluded) occupied.add(pointKey(pt));
  return occupied;
}

function collectFreeCells(gridSize: number, occupied: Set<string>): Point[] {
  const free: Point[] = [];
  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      const p = { x, y };
      if (!occupied.has(pointKey(p))) {
        free.push(p);
      }
    }
  }
  return free;
}

function pickRandomCell(cells: readonly Point[], rng: Rng): Point | null {
  if (cells.length === 0) return null;
  const idx = Math.min(cells.length - 1, Math.floor(rng() * cells.length));
  return cells[idx] ?? null;
}

/**
 * Creates a fresh initial GameState for the given configuration.
 */
export function createInitialState(
  partialConfig: Partial<GameConfig> = {},
  rng: Rng = Math.random,
): GameState {
  const config: GameConfig = { ...DEFAULT_CONFIG, ...partialConfig };
  const center = Math.floor(config.gridSize / 2);
  const snake: Point[] = [
    { x: center, y: center },
    { x: center - 1, y: center },
    { x: center - 2, y: center },
  ];

  let portals: PortalPair | null = null;
  if (config.mode === 'chrono' && config.gridSize >= 8) {
    portals = spawnPortals({ config, snake, obstacles: [], food: null }, rng);
  }

  const occupiedForFood = buildOccupiedSet(snake, portals, []);
  const freeForFood = collectFreeCells(config.gridSize, occupiedForFood);
  const foodPos = pickRandomCell(freeForFood, rng);
  const food: FoodItem | null = foodPos
    ? { pos: foodPos, kind: 'core', ttlTicks: null, maxTtlTicks: null }
    : null;

  return {
    config,
    status: 'ready',
    snake,
    direction: 'right',
    directionQueue: [],
    food,
    portals,
    obstacles: [],
    score: 0,
    foodsEaten: 0,
    combo: 1,
    comboTicksRemaining: 0,
    maxComboTicks: MAX_COMBO_TICKS,
    phaseEnergy: 0,
    phaseTicksRemaining: 0,
    dilationTicksRemaining: 0,
    nextObstacleMilestone: OBSTACLE_MILESTONE_STEP,
    tickCount: 0,
    lastEvents: [],
    deathReason: null,
  };
}

const OPPOSITE_DIRECTION: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

/**
 * Queues a directional turn (up to 2 buffered inputs), preventing 180-degree reversals.
 */
export function enqueueDirection(state: GameState, nextDir: Direction): GameState {
  if (state.status !== 'playing' && state.status !== 'ready') {
    return state;
  }
  if (state.directionQueue.length >= 2) {
    return state;
  }
  const referenceDir = state.directionQueue[state.directionQueue.length - 1] ?? state.direction;
  if (nextDir === referenceDir || nextDir === OPPOSITE_DIRECTION[referenceDir]) {
    return state;
  }
  return {
    ...state,
    directionQueue: [...state.directionQueue, nextDir],
  };
}

/**
 * Activates Ghost Phase Shift when in Chrono mode with full Phase Energy.
 */
export function activatePhase(state: GameState): GameState {
  if (
    state.config.mode !== 'chrono' ||
    state.status !== 'playing' ||
    state.phaseTicksRemaining > 0 ||
    state.phaseEnergy < PHASE_COST
  ) {
    return state;
  }
  const head = state.snake[0] ?? { x: 0, y: 0 };
  return {
    ...state,
    phaseEnergy: state.phaseEnergy - PHASE_COST,
    phaseTicksRemaining: PHASE_DURATION_TICKS,
    lastEvents: [{ type: 'phase_start', pos: head }],
  };
}

/**
 * Spawns a food item on a guaranteed-free cell, returning null if the board is full.
 */
export function spawnFood(
  state: Pick<GameState, 'config' | 'snake' | 'portals' | 'obstacles'>,
  rng: Rng = Math.random,
): FoodItem | null {
  const occupied = buildOccupiedSet(state.snake, state.portals, state.obstacles);
  const free = collectFreeCells(state.config.gridSize, occupied);
  const pos = pickRandomCell(free, rng);
  if (!pos) return null;

  let kind: FoodKind = 'core';
  if (state.config.mode === 'chrono') {
    const roll = rng();
    if (roll < 0.14 && state.snake.length > MIN_SNAKE_LENGTH + 1) {
      kind = 'trim';
    } else if (roll < 0.3) {
      kind = 'chrono';
    }
  }

  const ttl = kind === 'chrono' ? CHRONO_FOOD_TTL_TICKS : null;
  return {
    pos,
    kind,
    ttlTicks: ttl,
    maxTtlTicks: ttl,
  };
}

/**
 * Spawns a pair of separated linked portals on free cells in Chrono mode.
 */
export function spawnPortals(
  state: Pick<GameState, 'config' | 'snake' | 'obstacles'> & { readonly food?: FoodItem | null },
  rng: Rng = Math.random,
): PortalPair | null {
  if (state.config.mode !== 'chrono' || state.config.gridSize < 8) {
    return null;
  }
  const excluded = state.food ? [state.food.pos] : [];
  const occupied = buildOccupiedSet(state.snake, null, state.obstacles, excluded);
  const free = collectFreeCells(state.config.gridSize, occupied);
  const a = pickRandomCell(free, rng);
  if (!a) return null;

  const minDistance = Math.floor(state.config.gridSize / 2);
  const farCandidates = free.filter((c) => Math.abs(c.x - a.x) + Math.abs(c.y - a.y) >= minDistance);
  const pool = farCandidates.length > 0 ? farCandidates : free.filter((c) => !pointEquals(c, a));
  const b = pickRandomCell(pool, rng);
  return b ? { a, b } : null;
}

/**
 * Teleports a point through linked portals (A <-> B), or returns it unchanged.
 */
export function resolvePortalTeleport(
  point: Point,
  portals: PortalPair | null,
): { readonly pos: Point; readonly teleported: boolean } {
  if (!portals) {
    return { pos: point, teleported: false };
  }
  if (pointEquals(point, portals.a)) {
    return { pos: portals.b, teleported: true };
  }
  if (pointEquals(point, portals.b)) {
    return { pos: portals.a, teleported: true };
  }
  return { pos: point, teleported: false };
}

const MAX_OBSTACLES = 16;
const OBSTACLE_HEAD_SAFE_RADIUS = 3;

/**
 * Advances telegraphed warning obstacles and spawns new ones at score milestones in Chrono mode.
 */
export function advanceObstacles(
  state: Pick<
    GameState,
    'config' | 'obstacles' | 'snake' | 'portals' | 'food' | 'score' | 'nextObstacleMilestone'
  >,
  rng: Rng = Math.random,
): {
  readonly obstacles: readonly Obstacle[];
  readonly nextObstacleMilestone: number;
  readonly events: readonly StepEvent[];
} {
  if (state.config.mode !== 'chrono') {
    return {
      obstacles: state.obstacles,
      nextObstacleMilestone: state.nextObstacleMilestone,
      events: [],
    };
  }

  const events: StepEvent[] = [];
  const nextObstacles: Obstacle[] = state.obstacles.map((obs) => {
    if (obs.status !== 'warning') return obs;
    const nextTicks = obs.warningTicks - 1;
    if (nextTicks <= 0) {
      events.push({ type: 'obstacle_solid', pos: obs.pos });
      return { pos: obs.pos, status: 'solid', warningTicks: 0 };
    }
    return { ...obs, warningTicks: nextTicks };
  });

  let milestone = state.nextObstacleMilestone;
  const head = state.snake[0];

  while (state.score >= milestone && nextObstacles.length < MAX_OBSTACLES) {
    const excluded: Point[] = state.food ? [state.food.pos] : [];
    const occupied = buildOccupiedSet(state.snake, state.portals, nextObstacles, excluded);
    const free = collectFreeCells(state.config.gridSize, occupied).filter((cell) => {
      if (!head) return true;
      return Math.abs(cell.x - head.x) + Math.abs(cell.y - head.y) > OBSTACLE_HEAD_SAFE_RADIUS;
    });

    const pos = pickRandomCell(free, rng);
    milestone += OBSTACLE_MILESTONE_STEP;
    if (!pos) break;

    nextObstacles.push({
      pos,
      status: 'warning',
      warningTicks: OBSTACLE_WARNING_TICKS,
    });
    events.push({ type: 'obstacle_warning', pos });
  }

  return {
    obstacles: nextObstacles,
    nextObstacleMilestone: milestone,
    events,
  };
}

const MIN_TICK_INTERVAL_MS = 55;
const DILATION_SLOWDOWN_FACTOR = 1.45;

/**
 * Computes the current tick interval in ms based on difficulty, speed scaling, and Time Dilation.
 */
export function getTickIntervalMs(
  state: Pick<GameState, 'config' | 'foodsEaten' | 'dilationTicksRemaining'>,
): number {
  const base = BASE_INTERVAL_MS[state.config.difficulty];
  const spedUp = Math.max(MIN_TICK_INTERVAL_MS, Math.round(base - state.foodsEaten * 2));
  if (state.dilationTicksRemaining > 0) {
    return Math.round(spedUp * DILATION_SLOWDOWN_FACTOR);
  }
  return spedUp;
}

const FOOD_BASE_POINTS: Record<FoodKind, number> = {
  core: 10,
  trim: 15,
  chrono: 30,
};

function movePoint(point: Point, dir: Direction): Point {
  switch (dir) {
    case 'up':
      return { x: point.x, y: point.y - 1 };
    case 'down':
      return { x: point.x, y: point.y + 1 };
    case 'left':
      return { x: point.x - 1, y: point.y };
    case 'right':
      return { x: point.x + 1, y: point.y };
  }
}

function makeGameOverState(
  state: GameState,
  direction: Direction,
  directionQueue: readonly Direction[],
  reason: DeathReason,
  pos: Point,
  priorEvents: readonly StepEvent[],
): GameState {
  return {
    ...state,
    status: 'gameover',
    direction,
    directionQueue,
    deathReason: reason,
    lastEvents: [...priorEvents, { type: 'gameover', reason, pos }],
  };
}

/**
 * Advances the game simulation by one deterministic tick.
 */
export function stepGame(state: GameState, rng: Rng = Math.random): GameState {
  if (state.status !== 'playing') {
    return state.lastEvents.length === 0 ? state : { ...state, lastEvents: [] };
  }

  const [queuedDir, ...restQueue] = state.directionQueue;
  const nextDir = queuedDir ?? state.direction;
  const currentHead = state.snake[0];
  if (!currentHead) return state;

  const rawNext = movePoint(currentHead, nextDir);
  const { gridSize, wallMode } = state.config;
  const outOfBounds =
    rawNext.x < 0 || rawNext.x >= gridSize || rawNext.y < 0 || rawNext.y >= gridSize;

  if (outOfBounds && wallMode === 'classic') {
    return makeGameOverState(state, nextDir, restQueue, 'wall', currentHead, []);
  }

  const boundedHead: Point =
    wallMode === 'wrap'
      ? {
          x: (rawNext.x + gridSize) % gridSize,
          y: (rawNext.y + gridSize) % gridSize,
        }
      : rawNext;

  const events: StepEvent[] = [];
  const { pos: landedHead, teleported } = resolvePortalTeleport(boundedHead, state.portals);
  if (teleported) {
    events.push({ type: 'portal', from: boundedHead, to: landedHead });
  }

  const ateFood = state.food !== null && pointEquals(landedHead, state.food.pos);
  const willGrow = ateFood && state.food?.kind !== 'trim';
  const isPhasing = state.phaseTicksRemaining > 0;

  if (!isPhasing) {
    const hitObstacle = state.obstacles.some(
      (obs) => obs.status === 'solid' && pointEquals(obs.pos, landedHead),
    );
    if (hitObstacle) {
      return makeGameOverState(state, nextDir, restQueue, 'obstacle', landedHead, events);
    }

    const bodyToCheck = willGrow ? state.snake : state.snake.slice(0, -1);
    if (bodyToCheck.some((seg) => pointEquals(seg, landedHead))) {
      return makeGameOverState(state, nextDir, restQueue, 'self', landedHead, events);
    }
  }

  const nextSnake: Point[] = [landedHead, ...state.snake];
  if (!ateFood) {
    nextSnake.pop();
  } else if (state.food?.kind === 'trim') {
    nextSnake.pop();
    for (let i = 0; i < 2 && nextSnake.length > MIN_SNAKE_LENGTH; i++) {
      nextSnake.pop();
    }
  }

  let comboTicksRemaining = Math.max(0, state.comboTicksRemaining - 1);
  let combo = comboTicksRemaining === 0 ? 1 : state.combo;
  const phaseTicksRemaining = Math.max(0, state.phaseTicksRemaining - 1);
  if (state.phaseTicksRemaining > 0 && phaseTicksRemaining === 0) {
    events.push({ type: 'phase_end' });
  }
  let dilationTicksRemaining = Math.max(0, state.dilationTicksRemaining - 1);
  let phaseEnergy = state.phaseEnergy;
  let score = state.score;
  let foodsEaten = state.foodsEaten;
  let nextFood = state.food;

  if (ateFood && state.food) {
    foodsEaten += 1;
    combo = state.comboTicksRemaining > 0 ? Math.min(MAX_COMBO_MULTIPLIER, state.combo + 1) : 1;
    comboTicksRemaining = MAX_COMBO_TICKS;

    const points = FOOD_BASE_POINTS[state.food.kind] * combo;
    score += points;

    if (state.food.kind === 'core' && state.config.mode === 'chrono') {
      phaseEnergy = Math.min(PHASE_COST, phaseEnergy + PHASE_CHARGE_PER_CORE);
    } else if (state.food.kind === 'chrono') {
      dilationTicksRemaining = DILATION_DURATION_TICKS;
    }

    events.push({
      type: 'eat',
      kind: state.food.kind,
      pos: landedHead,
      points,
      combo,
    });

    nextFood = spawnFood(
      {
        config: state.config,
        snake: nextSnake,
        portals: state.portals,
        obstacles: state.obstacles,
      },
      rng,
    );

    if (nextFood === null) {
      events.push({ type: 'win', pos: landedHead });
      return {
        ...state,
        status: 'won',
        snake: nextSnake,
        direction: nextDir,
        directionQueue: restQueue,
        food: null,
        score,
        foodsEaten,
        combo,
        comboTicksRemaining,
        phaseEnergy,
        phaseTicksRemaining,
        dilationTicksRemaining,
        tickCount: state.tickCount + 1,
        lastEvents: events,
      };
    }
  } else if (nextFood && nextFood.ttlTicks !== null) {
    const remaining = nextFood.ttlTicks - 1;
    if (remaining <= 0) {
      nextFood = spawnFood(
        {
          config: state.config,
          snake: nextSnake,
          portals: state.portals,
          obstacles: state.obstacles,
        },
        rng,
      );
    } else {
      nextFood = { ...nextFood, ttlTicks: remaining };
    }
  }

  const obstacleResult = advanceObstacles(
    {
      config: state.config,
      obstacles: state.obstacles,
      snake: nextSnake,
      portals: state.portals,
      food: nextFood,
      score,
      nextObstacleMilestone: state.nextObstacleMilestone,
    },
    rng,
  );
  events.push(...obstacleResult.events);

  return {
    ...state,
    snake: nextSnake,
    direction: nextDir,
    directionQueue: restQueue,
    food: nextFood,
    obstacles: obstacleResult.obstacles,
    score,
    foodsEaten,
    combo,
    comboTicksRemaining,
    phaseEnergy,
    phaseTicksRemaining,
    dilationTicksRemaining,
    nextObstacleMilestone: obstacleResult.nextObstacleMilestone,
    tickCount: state.tickCount + 1,
    lastEvents: events,
  };
}

export { BASE_INTERVAL_MS, buildOccupiedSet, collectFreeCells, pickRandomCell };
