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
  SnakeEntity,
  SnakeStyle,
  StepEvent,
} from './types.ts';

export const DEFAULT_GRID_SIZE = 22;
export const MAX_COMBO_TICKS = 22;
export const MAX_COMBO_MULTIPLIER = 5;
export const PHASE_COST = 100;
export const PHASE_CHARGE_PER_CORE = 25;
export const PHASE_CHARGE_PER_FRAGMENT = 15;
export const PHASE_DURATION_TICKS = 14;
export const DILATION_DURATION_TICKS = 20;
export const CHRONO_FOOD_TTL_TICKS = 36;
export const OBSTACLE_MILESTONE_STEP = 60;
export const OBSTACLE_WARNING_TICKS = 10;
export const MIN_SNAKE_LENGTH = 3;
const MIN_TICK_INTERVAL_MS = 55;
const DILATION_SLOWDOWN_FACTOR = 1.45;
const MAX_OBSTACLES = 16;
const OBSTACLE_HEAD_SAFE_RADIUS = 3;

export const DEFAULT_CONFIG: GameConfig = {
  gridSize: DEFAULT_GRID_SIZE,
  mode: 'chrono',
  playMode: 'solo',
  difficulty: 'normal',
  wallMode: 'classic',
};

export interface SnakePreset {
  readonly id: string;
  readonly name: string;
  readonly style: SnakeStyle;
  readonly color: string;
  readonly headColor: string;
}

export const SNAKE_PRESETS: readonly SnakePreset[] = [
  { id: 'p1', name: 'Cyber Viper', style: 'viper', color: '#00f5d4', headColor: '#7df9ff' },
  { id: 'p2', name: 'Plasma Dragon', style: 'dragon', color: '#f472b6', headColor: '#fbcfe8' },
  { id: 'p3', name: 'Mech Wyrm', style: 'wyrm', color: '#fbbf24', headColor: '#fef08a' },
  { id: 'p4', name: 'Void Phantom', style: 'phantom', color: '#c084fc', headColor: '#e9d5ff' },
];

const BASE_INTERVAL_MS: Record<Difficulty, number> = {
  easy: 165,
  normal: 125,
  hard: 92,
};

const OPPOSITE_DIRECTION: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

const FOOD_BASE_POINTS: Record<FoodKind, number> = {
  core: 10,
  fragment: 15,
  trim: 15,
  chrono: 30,
};

export function pointEquals(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

function pointKey(p: Point): string {
  return `${p.x},${p.y}`;
}

function buildOccupiedSet(
  snakes: readonly SnakeEntity[],
  portals: PortalPair | null,
  obstacles: readonly Obstacle[],
  extraExcluded: readonly Point[] = [],
): Set<string> {
  const occupied = new Set<string>();
  for (const snake of snakes) {
    if (!snake.alive) continue;
    for (const seg of snake.segments) occupied.add(pointKey(seg));
  }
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
      if (!occupied.has(pointKey(p))) free.push(p);
    }
  }
  return free;
}

function pickRandomCell(cells: readonly Point[], rng: Rng): Point | null {
  if (cells.length === 0) return null;
  const idx = Math.min(cells.length - 1, Math.floor(rng() * cells.length));
  return cells[idx] ?? null;
}

function createSnakeEntity(
  preset: SnakePreset,
  segments: readonly Point[],
  direction: Direction,
): SnakeEntity {
  return {
    id: preset.id,
    name: preset.name,
    style: preset.style,
    color: preset.color,
    headColor: preset.headColor,
    segments,
    direction,
    directionQueue: [],
    score: 0,
    foodsEaten: 0,
    combo: 1,
    comboTicksRemaining: 0,
    phaseEnergy: 0,
    phaseTicksRemaining: 0,
    alive: true,
    deathReason: null,
  };
}

/**
 * Spawns a pair of separated linked portals on free cells in Chrono mode.
 */
export function spawnPortals(
  state: Pick<GameState, 'config' | 'snakes' | 'obstacles' | 'foods'>,
  rng: Rng = Math.random,
): PortalPair | null {
  if (state.config.mode !== 'chrono' || state.config.gridSize < 8) {
    return null;
  }
  const excluded = state.foods.map((f) => f.pos);
  const occupied = buildOccupiedSet(state.snakes, null, state.obstacles, excluded);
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
  if (!portals) return { pos: point, teleported: false };
  if (pointEquals(point, portals.a)) return { pos: portals.b, teleported: true };
  if (pointEquals(point, portals.b)) return { pos: portals.a, teleported: true };
  return { pos: point, teleported: false };
}

/**
 * Spawns a new food item on a guaranteed-free cell, returning null if the board is full.
 */
export function spawnFood(
  state: Pick<GameState, 'config' | 'snakes' | 'portals' | 'obstacles' | 'foods'>,
  rng: Rng = Math.random,
): FoodItem | null {
  const excluded = state.foods.map((f) => f.pos);
  const occupied = buildOccupiedSet(state.snakes, state.portals, state.obstacles, excluded);
  const free = collectFreeCells(state.config.gridSize, occupied);
  const pos = pickRandomCell(free, rng);
  if (!pos) return null;

  const maxLen = Math.max(...state.snakes.map((s) => s.segments.length), 0);
  let kind: FoodKind = 'core';
  if (state.config.mode === 'chrono') {
    const roll = rng();
    if (roll < 0.14 && maxLen > MIN_SNAKE_LENGTH + 1) {
      kind = 'trim';
    } else if (roll < 0.3) {
      kind = 'chrono';
    }
  }

  const ttl = kind === 'chrono' ? CHRONO_FOOD_TTL_TICKS : null;
  return { pos, kind, ttlTicks: ttl, maxTtlTicks: ttl };
}

/**
 * Creates a fresh initial GameState for solo or multiplayer modes.
 */
export function createInitialState(
  partialConfig: Partial<GameConfig> = {},
  rng: Rng = Math.random,
): GameState {
  const config: GameConfig = { ...DEFAULT_CONFIG, ...partialConfig };
  const mid = Math.floor(config.gridSize / 2);

  const snakes: SnakeEntity[] =
    config.playMode === 'solo'
      ? [
          createSnakeEntity(
            SNAKE_PRESETS[0]!,
            [
              { x: mid, y: mid },
              { x: mid - 1, y: mid },
              { x: mid - 2, y: mid },
            ],
            'right',
          ),
        ]
      : [
          createSnakeEntity(
            SNAKE_PRESETS[0]!,
            [
              { x: 4, y: Math.max(2, mid - 3) },
              { x: 3, y: Math.max(2, mid - 3) },
              { x: 2, y: Math.max(2, mid - 3) },
            ],
            'right',
          ),
          createSnakeEntity(
            SNAKE_PRESETS[1]!,
            [
              { x: config.gridSize - 5, y: Math.min(config.gridSize - 3, mid + 3) },
              { x: config.gridSize - 4, y: Math.min(config.gridSize - 3, mid + 3) },
              { x: config.gridSize - 3, y: Math.min(config.gridSize - 3, mid + 3) },
            ],
            'left',
          ),
        ];

  const portals = spawnPortals({ config, snakes, obstacles: [], foods: [] }, rng);
  const occupiedForFood = buildOccupiedSet(snakes, portals, []);
  const freeForFood = collectFreeCells(config.gridSize, occupiedForFood);
  const foodPos = pickRandomCell(freeForFood, rng);
  const foods: FoodItem[] = foodPos
    ? [{ pos: foodPos, kind: 'core', ttlTicks: null, maxTtlTicks: null }]
    : [];

  return {
    config,
    status: 'ready',
    snakes,
    foods,
    portals,
    obstacles: [],
    maxComboTicks: MAX_COMBO_TICKS,
    dilationTicksRemaining: 0,
    nextObstacleMilestone: OBSTACLE_MILESTONE_STEP,
    tickCount: 0,
    lastEvents: [],
    winnerId: null,
  };
}

/**
 * Queues a directional turn (up to 2 buffered inputs) for the given player, preventing 180-degree reversals.
 */
export function enqueueDirection(
  state: GameState,
  nextDir: Direction,
  playerId = 'p1',
): GameState {
  if (state.status !== 'playing' && state.status !== 'ready') return state;

  let changed = false;
  const snakes = state.snakes.map((snake) => {
    if (snake.id !== playerId || !snake.alive || snake.directionQueue.length >= 2) {
      return snake;
    }
    const ref = snake.directionQueue[snake.directionQueue.length - 1] ?? snake.direction;
    if (nextDir === ref || nextDir === OPPOSITE_DIRECTION[ref]) {
      return snake;
    }
    changed = true;
    return { ...snake, directionQueue: [...snake.directionQueue, nextDir] };
  });

  return changed ? { ...state, snakes } : state;
}

/**
 * Activates Ghost Phase Shift for the given player when in Chrono mode with full Phase Energy.
 */
export function activatePhase(state: GameState, playerId = 'p1'): GameState {
  if (state.config.mode !== 'chrono' || state.status !== 'playing') return state;

  let activatedEvent: StepEvent | null = null;
  const snakes = state.snakes.map((snake) => {
    if (
      snake.id !== playerId ||
      !snake.alive ||
      snake.phaseTicksRemaining > 0 ||
      snake.phaseEnergy < PHASE_COST
    ) {
      return snake;
    }
    const head = snake.segments[0] ?? { x: 0, y: 0 };
    activatedEvent = { type: 'phase_start', playerId: snake.id, pos: head };
    return {
      ...snake,
      phaseEnergy: snake.phaseEnergy - PHASE_COST,
      phaseTicksRemaining: PHASE_DURATION_TICKS,
    };
  });

  if (!activatedEvent) return state;
  return {
    ...state,
    snakes,
    lastEvents: [activatedEvent],
  };
}

/**
 * Converts a fallen snake's body segments into colored crystalline Bio-Fragment food items.
 */
export function dropFoodFromSnake(
  deadSnake: SnakeEntity,
  existingFoods: readonly FoodItem[],
  obstacles: readonly Obstacle[],
  portals: PortalPair | null,
): FoodItem[] {
  const blocked = new Set<string>();
  for (const f of existingFoods) blocked.add(pointKey(f.pos));
  for (const o of obstacles) blocked.add(pointKey(o.pos));
  if (portals) {
    blocked.add(pointKey(portals.a));
    blocked.add(pointKey(portals.b));
  }

  const dropped: FoodItem[] = [];
  for (const seg of deadSnake.segments) {
    const key = pointKey(seg);
    if (blocked.has(key)) continue;
    blocked.add(key);
    dropped.push({
      pos: seg,
      kind: 'fragment',
      ttlTicks: null,
      maxTtlTicks: null,
      color: deadSnake.color,
    });
  }
  return dropped;
}

/**
 * Advances telegraphed warning obstacles and spawns new ones at score milestones in Chrono mode.
 */
export function advanceObstacles(
  state: Pick<
    GameState,
    'config' | 'obstacles' | 'snakes' | 'portals' | 'foods' | 'nextObstacleMilestone'
  > & { readonly topScore: number },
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
  const heads = state.snakes.filter((s) => s.alive).map((s) => s.segments[0]).filter((p): p is Point => !!p);

  while (state.topScore >= milestone && nextObstacles.length < MAX_OBSTACLES) {
    const excluded = state.foods.map((f) => f.pos);
    const occupied = buildOccupiedSet(state.snakes, state.portals, nextObstacles, excluded);
    const free = collectFreeCells(state.config.gridSize, occupied).filter((cell) =>
      heads.every((h) => Math.abs(cell.x - h.x) + Math.abs(cell.y - h.y) > OBSTACLE_HEAD_SAFE_RADIUS),
    );

    const pos = pickRandomCell(free, rng);
    milestone += OBSTACLE_MILESTONE_STEP;
    if (!pos) break;

    nextObstacles.push({ pos, status: 'warning', warningTicks: OBSTACLE_WARNING_TICKS });
    events.push({ type: 'obstacle_warning', pos });
  }

  return { obstacles: nextObstacles, nextObstacleMilestone: milestone, events };
}

/**
 * Computes the current tick interval in ms based on difficulty, speed scaling, and Time Dilation.
 */
export function getTickIntervalMs(
  state: Pick<GameState, 'config' | 'snakes' | 'dilationTicksRemaining'>,
): number {
  const base = BASE_INTERVAL_MS[state.config.difficulty];
  const maxEaten = Math.max(...state.snakes.map((s) => s.foodsEaten), 0);
  const spedUp = Math.max(MIN_TICK_INTERVAL_MS, Math.round(base - maxEaten * 2));
  if (state.dilationTicksRemaining > 0) {
    return Math.round(spedUp * DILATION_SLOWDOWN_FACTOR);
  }
  return spedUp;
}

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

/**
 * Advances the game simulation by one deterministic tick across all living snakes.
 */
export function stepGame(state: GameState, rng: Rng = Math.random): GameState {
  if (state.status !== 'playing') {
    return state.lastEvents.length === 0 ? state : { ...state, lastEvents: [] };
  }

  const events: StepEvent[] = [];
  const { gridSize, wallMode, playMode } = state.config;
  let foods = [...state.foods];
  let dilationTicksRemaining = Math.max(0, state.dilationTicksRemaining - 1);

  interface PlannedMove {
    readonly snake: SnakeEntity;
    readonly nextDir: Direction;
    readonly restQueue: readonly Direction[];
    readonly landedHead: Point;
    readonly eatenIndex: number;
    readonly deadReason: DeathReason | null;
  }

  const planned: PlannedMove[] = state.snakes.map((snake) => {
    if (!snake.alive) {
      return {
        snake,
        nextDir: snake.direction,
        restQueue: snake.directionQueue,
        landedHead: snake.segments[0] ?? { x: 0, y: 0 },
        eatenIndex: -1,
        deadReason: snake.deathReason,
      };
    }

    const [queuedDir, ...restQueue] = snake.directionQueue;
    const nextDir = queuedDir ?? snake.direction;
    const head = snake.segments[0] ?? { x: 0, y: 0 };
    const rawNext = movePoint(head, nextDir);
    const outOfBounds =
      rawNext.x < 0 || rawNext.x >= gridSize || rawNext.y < 0 || rawNext.y >= gridSize;

    if (outOfBounds && wallMode === 'classic') {
      return { snake, nextDir, restQueue, landedHead: head, eatenIndex: -1, deadReason: 'wall' };
    }

    const boundedHead: Point =
      wallMode === 'wrap'
        ? { x: (rawNext.x + gridSize) % gridSize, y: (rawNext.y + gridSize) % gridSize }
        : rawNext;

    const { pos: landedHead, teleported } = resolvePortalTeleport(boundedHead, state.portals);
    if (teleported) {
      events.push({ type: 'portal', playerId: snake.id, from: boundedHead, to: landedHead });
    }

    const eatenIndex = foods.findIndex((f) => pointEquals(f.pos, landedHead));
    const isPhasing = snake.phaseTicksRemaining > 0;

    if (!isPhasing) {
      const hitObs = state.obstacles.some(
        (obs) => obs.status === 'solid' && pointEquals(obs.pos, landedHead),
      );
      if (hitObs) {
        return { snake, nextDir, restQueue, landedHead, eatenIndex: -1, deadReason: 'obstacle' };
      }

      const willGrow = eatenIndex >= 0 && foods[eatenIndex]?.kind !== 'trim';
      const selfBody = willGrow ? snake.segments : snake.segments.slice(0, -1);
      if (selfBody.some((seg) => pointEquals(seg, landedHead))) {
        return { snake, nextDir, restQueue, landedHead, eatenIndex: -1, deadReason: 'self' };
      }

      const hitOther = state.snakes.some(
        (other) =>
          other.id !== snake.id &&
          other.alive &&
          other.segments.some((seg) => pointEquals(seg, landedHead)),
      );
      if (hitOther) {
        return { snake, nextDir, restQueue, landedHead, eatenIndex: -1, deadReason: 'snake' };
      }
    }

    return { snake, nextDir, restQueue, landedHead, eatenIndex, deadReason: null };
  });

  const consumedIndices = new Set<number>();
  const droppedFoods: FoodItem[] = [];

  const nextSnakes: SnakeEntity[] = planned.map((p) => {
    if (!p.snake.alive) return p.snake;

    if (p.deadReason !== null) {
      const dropped =
        playMode !== 'solo'
          ? dropFoodFromSnake(p.snake, foods, state.obstacles, state.portals)
          : [];
      droppedFoods.push(...dropped);
      events.push({
        type: 'snake_died',
        playerId: p.snake.id,
        reason: p.deadReason,
        pos: p.landedHead,
        droppedCount: dropped.length,
      });
      return {
        ...p.snake,
        direction: p.nextDir,
        directionQueue: p.restQueue,
        alive: false,
        deathReason: p.deadReason,
      };
    }

    const eatenFood =
      p.eatenIndex >= 0 && !consumedIndices.has(p.eatenIndex) ? foods[p.eatenIndex] : undefined;
    if (eatenFood) consumedIndices.add(p.eatenIndex);

    const nextSegments: Point[] = [p.landedHead, ...p.snake.segments];
    if (!eatenFood) {
      nextSegments.pop();
    } else if (eatenFood.kind === 'trim') {
      nextSegments.pop();
      for (let i = 0; i < 2 && nextSegments.length > MIN_SNAKE_LENGTH; i++) {
        nextSegments.pop();
      }
    }

    let comboTicksRemaining = Math.max(0, p.snake.comboTicksRemaining - 1);
    let combo = comboTicksRemaining === 0 ? 1 : p.snake.combo;
    const phaseTicksRemaining = Math.max(0, p.snake.phaseTicksRemaining - 1);
    if (p.snake.phaseTicksRemaining > 0 && phaseTicksRemaining === 0) {
      events.push({ type: 'phase_end', playerId: p.snake.id });
    }

    let phaseEnergy = p.snake.phaseEnergy;
    let score = p.snake.score;
    let foodsEaten = p.snake.foodsEaten;

    if (eatenFood) {
      foodsEaten += 1;
      combo = p.snake.comboTicksRemaining > 0 ? Math.min(MAX_COMBO_MULTIPLIER, p.snake.combo + 1) : 1;
      comboTicksRemaining = MAX_COMBO_TICKS;

      const points = FOOD_BASE_POINTS[eatenFood.kind] * combo;
      score += points;

      if (state.config.mode === 'chrono') {
        if (eatenFood.kind === 'core') {
          phaseEnergy = Math.min(PHASE_COST, phaseEnergy + PHASE_CHARGE_PER_CORE);
        } else if (eatenFood.kind === 'fragment') {
          phaseEnergy = Math.min(PHASE_COST, phaseEnergy + PHASE_CHARGE_PER_FRAGMENT);
        } else if (eatenFood.kind === 'chrono') {
          dilationTicksRemaining = DILATION_DURATION_TICKS;
        }
      }

      events.push({
        type: 'eat',
        playerId: p.snake.id,
        kind: eatenFood.kind,
        pos: p.landedHead,
        points,
        combo,
      });
    }

    return {
      ...p.snake,
      segments: nextSegments,
      direction: p.nextDir,
      directionQueue: p.restQueue,
      score,
      foodsEaten,
      combo,
      comboTicksRemaining,
      phaseEnergy,
      phaseTicksRemaining,
    };
  });

  foods = foods
    .filter((_, idx) => !consumedIndices.has(idx))
    .map((f) => (f.ttlTicks !== null ? { ...f, ttlTicks: f.ttlTicks - 1 } : f))
    .filter((f) => f.ttlTicks === null || f.ttlTicks > 0);

  foods.push(...droppedFoods);

  const hasStandardFood = foods.some((f) => f.kind !== 'fragment');
  if (!hasStandardFood) {
    const spawned = spawnFood(
      {
        config: state.config,
        snakes: nextSnakes,
        portals: state.portals,
        obstacles: state.obstacles,
        foods,
      },
      rng,
    );
    if (spawned) {
      foods.push(spawned);
    } else if (playMode === 'solo' && nextSnakes[0]?.alive) {
      const head = nextSnakes[0].segments[0] ?? { x: 0, y: 0 };
      events.push({ type: 'win', winnerId: nextSnakes[0].id, pos: head });
      return {
        ...state,
        status: 'won',
        snakes: nextSnakes,
        foods,
        dilationTicksRemaining,
        tickCount: state.tickCount + 1,
        lastEvents: events,
        winnerId: nextSnakes[0].id,
      };
    }
  }

  const aliveSnakes = nextSnakes.filter((s) => s.alive);
  if (aliveSnakes.length === 0) {
    const firstDead = nextSnakes[0];
    const pos = firstDead?.segments[0] ?? { x: 0, y: 0 };
    const reason = firstDead?.deathReason ?? 'wall';
    events.push({ type: 'gameover', reason, pos });
    return {
      ...state,
      status: 'gameover',
      snakes: nextSnakes,
      foods,
      dilationTicksRemaining,
      tickCount: state.tickCount + 1,
      lastEvents: events,
    };
  }

  if (playMode !== 'solo' && aliveSnakes.length === 1) {
    const winner = aliveSnakes[0]!;
    const pos = winner.segments[0] ?? { x: 0, y: 0 };
    events.push({ type: 'win', winnerId: winner.id, pos });
    return {
      ...state,
      status: 'won',
      snakes: nextSnakes,
      foods,
      dilationTicksRemaining,
      tickCount: state.tickCount + 1,
      lastEvents: events,
      winnerId: winner.id,
    };
  }

  const topScore = Math.max(...nextSnakes.map((s) => s.score), 0);
  const obstacleResult = advanceObstacles(
    {
      config: state.config,
      obstacles: state.obstacles,
      snakes: nextSnakes,
      portals: state.portals,
      foods,
      nextObstacleMilestone: state.nextObstacleMilestone,
      topScore,
    },
    rng,
  );
  events.push(...obstacleResult.events);

  return {
    ...state,
    snakes: nextSnakes,
    foods,
    obstacles: obstacleResult.obstacles,
    dilationTicksRemaining,
    nextObstacleMilestone: obstacleResult.nextObstacleMilestone,
    tickCount: state.tickCount + 1,
    lastEvents: events,
  };
}
