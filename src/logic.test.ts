import { describe, expect, it } from 'vitest';
import type { GameState } from './types.ts';
import {
  CHRONO_FOOD_TTL_TICKS,
  DEFAULT_GRID_SIZE,
  DILATION_DURATION_TICKS,
  MAX_COMBO_TICKS,
  MIN_SNAKE_LENGTH,
  OBSTACLE_MILESTONE_STEP,
  OBSTACLE_WARNING_TICKS,
  PHASE_CHARGE_PER_CORE,
  PHASE_COST,
  PHASE_DURATION_TICKS,
  activatePhase,
  advanceObstacles,
  createInitialState,
  enqueueDirection,
  getTickIntervalMs,
  pointEquals,
  resolvePortalTeleport,
  spawnFood,
  spawnPortals,
  stepGame,
} from './logic.ts';

function sequenceRng(values: number[]): () => number {
  let i = 0;
  return () => {
    const v = values[i % values.length] ?? 0;
    i++;
    return v;
  };
}

describe('createInitialState', () => {
  it('creates a valid default Chrono mode state', () => {
    const state = createInitialState({}, sequenceRng([0.1, 0.8, 0.3]));

    expect(state.config.gridSize).toBe(DEFAULT_GRID_SIZE);
    expect(state.config.mode).toBe('chrono');
    expect(state.status).toBe('ready');
    expect(state.snake).toHaveLength(3);
    expect(state.direction).toBe('right');
    expect(state.score).toBe(0);
    expect(state.combo).toBe(1);
    expect(state.maxComboTicks).toBe(MAX_COMBO_TICKS);
    expect(state.phaseEnergy).toBe(0);
    expect(state.nextObstacleMilestone).toBe(OBSTACLE_MILESTONE_STEP);

    expect(state.portals).not.toBeNull();
    expect(state.food).not.toBeNull();
    expect(state.food?.kind).toBe('core');

    if (state.portals && state.food) {
      expect(pointEquals(state.portals.a, state.portals.b)).toBe(false);
      for (const seg of state.snake) {
        expect(pointEquals(seg, state.food.pos)).toBe(false);
        expect(pointEquals(seg, state.portals.a)).toBe(false);
        expect(pointEquals(seg, state.portals.b)).toBe(false);
      }
      expect(pointEquals(state.food.pos, state.portals.a)).toBe(false);
      expect(pointEquals(state.food.pos, state.portals.b)).toBe(false);
    }
  });

  it('omits portals in Classic mode', () => {
    const state = createInitialState({ mode: 'classic', difficulty: 'hard' }, sequenceRng([0.25]));
    expect(state.config.mode).toBe('classic');
    expect(state.config.difficulty).toBe('hard');
    expect(state.portals).toBeNull();
    expect(state.food).not.toBeNull();
  });
});

describe('enqueueDirection', () => {
  it('queues a valid 90-degree turn', () => {
    const state = { ...createInitialState(), status: 'playing' as const };
    const next = enqueueDirection(state, 'up');
    expect(next.directionQueue).toEqual(['up']);
  });

  it('rejects 180-degree reversal and duplicate directions', () => {
    const state = { ...createInitialState(), status: 'playing' as const };
    expect(enqueueDirection(state, 'left').directionQueue).toEqual([]);
    expect(enqueueDirection(state, 'right').directionQueue).toEqual([]);
  });

  it('allows rapid double-turn cornering up to 2 buffered inputs', () => {
    let state: GameState = { ...createInitialState(), status: 'playing' };
    state = enqueueDirection(state, 'up');
    state = enqueueDirection(state, 'left');
    state = enqueueDirection(state, 'down');
    expect(state.directionQueue).toEqual(['up', 'left']);
  });

  it('ignores inputs when paused or game over', () => {
    const paused = { ...createInitialState(), status: 'paused' as const };
    const over = { ...createInitialState(), status: 'gameover' as const };
    expect(enqueueDirection(paused, 'up').directionQueue).toEqual([]);
    expect(enqueueDirection(over, 'up').directionQueue).toEqual([]);
  });
});

describe('activatePhase', () => {
  it('activates Phase Shift at 100% energy in playing Chrono mode', () => {
    const state: GameState = {
      ...createInitialState({ mode: 'chrono' }),
      status: 'playing',
      phaseEnergy: PHASE_COST,
    };
    const next = activatePhase(state);
    expect(next.phaseEnergy).toBe(0);
    expect(next.phaseTicksRemaining).toBe(PHASE_DURATION_TICKS);
    expect(next.lastEvents[0]?.type).toBe('phase_start');
  });

  it('rejects activation when energy is insufficient, already active, paused, or Classic mode', () => {
    const base = createInitialState({ mode: 'chrono' });
    expect(activatePhase({ ...base, status: 'playing', phaseEnergy: 75 }).phaseTicksRemaining).toBe(0);
    expect(activatePhase({ ...base, status: 'paused', phaseEnergy: 100 }).phaseTicksRemaining).toBe(0);
    expect(
      activatePhase({ ...base, status: 'playing', phaseEnergy: 100, phaseTicksRemaining: 5 })
        .phaseEnergy,
    ).toBe(100);
    const classic = { ...createInitialState({ mode: 'classic' }), status: 'playing' as const, phaseEnergy: 100 };
    expect(activatePhase(classic).phaseTicksRemaining).toBe(0);
  });
});

describe('spawnFood', () => {
  it('places food only on the single remaining free cell', () => {
    const state: GameState = {
      ...createInitialState({ gridSize: 2, mode: 'classic' }),
      snake: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ],
      portals: null,
      obstacles: [],
    };
    const food = spawnFood(state, () => 0);
    expect(food).toEqual({ pos: { x: 1, y: 1 }, kind: 'core', ttlTicks: null, maxTtlTicks: null });
  });

  it('returns null when the grid is completely occupied', () => {
    const state: GameState = {
      ...createInitialState({ gridSize: 2, mode: 'classic' }),
      snake: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
      ],
      portals: null,
      obstacles: [],
    };
    expect(spawnFood(state)).toBeNull();
  });

  it('spawns timed Chrono Fruit and Trim Shard in Chrono mode when rolled', () => {
    const longSnake = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 4, y: 0 },
    ];
    const base = { ...createInitialState({ mode: 'chrono' }), snake: longSnake };

    const chronoFood = spawnFood(base, sequenceRng([0, 0.2]));
    expect(chronoFood?.kind).toBe('chrono');
    expect(chronoFood?.ttlTicks).toBe(CHRONO_FOOD_TTL_TICKS);

    const trimFood = spawnFood(base, sequenceRng([0, 0.05]));
    expect(trimFood?.kind).toBe('trim');
    expect(trimFood?.ttlTicks).toBeNull();
  });
});

describe('spawnPortals', () => {
  it('places two distinct, separated portals avoiding occupied cells', () => {
    const base = createInitialState({ mode: 'chrono', gridSize: 10 });
    const portals = spawnPortals(base, sequenceRng([0, 0.99]));
    expect(portals).not.toBeNull();
    if (portals) {
      expect(pointEquals(portals.a, portals.b)).toBe(false);
      const dist = Math.abs(portals.a.x - portals.b.x) + Math.abs(portals.a.y - portals.b.y);
      expect(dist).toBeGreaterThanOrEqual(5);
      for (const seg of base.snake) {
        expect(pointEquals(seg, portals.a)).toBe(false);
        expect(pointEquals(seg, portals.b)).toBe(false);
      }
      if (base.food) {
        expect(pointEquals(base.food.pos, portals.a)).toBe(false);
        expect(pointEquals(base.food.pos, portals.b)).toBe(false);
      }
    }
  });

  it('returns null in Classic mode or on tiny grids', () => {
    expect(spawnPortals(createInitialState({ mode: 'classic' }))).toBeNull();
    expect(spawnPortals(createInitialState({ mode: 'chrono', gridSize: 6 }))).toBeNull();
  });
});

describe('resolvePortalTeleport', () => {
  const portals = { a: { x: 2, y: 3 }, b: { x: 15, y: 16 } };

  it('teleports from A to B and B to A', () => {
    expect(resolvePortalTeleport({ x: 2, y: 3 }, portals)).toEqual({
      pos: { x: 15, y: 16 },
      teleported: true,
    });
    expect(resolvePortalTeleport({ x: 15, y: 16 }, portals)).toEqual({
      pos: { x: 2, y: 3 },
      teleported: true,
    });
  });

  it('leaves non-portal coordinates unchanged and handles null portals', () => {
    expect(resolvePortalTeleport({ x: 5, y: 5 }, portals)).toEqual({
      pos: { x: 5, y: 5 },
      teleported: false,
    });
    expect(resolvePortalTeleport({ x: 2, y: 3 }, null)).toEqual({
      pos: { x: 2, y: 3 },
      teleported: false,
    });
  });
});

describe('advanceObstacles', () => {
  it('counts down warning obstacles and promotes them to solid', () => {
    const base = createInitialState({ mode: 'chrono' });
    const state = {
      ...base,
      obstacles: [{ pos: { x: 1, y: 1 }, status: 'warning' as const, warningTicks: 2 }],
    };

    const step1 = advanceObstacles(state);
    expect(step1.obstacles[0]).toEqual({ pos: { x: 1, y: 1 }, status: 'warning', warningTicks: 1 });
    expect(step1.events).toEqual([]);

    const step2 = advanceObstacles({ ...state, obstacles: step1.obstacles });
    expect(step2.obstacles[0]).toEqual({ pos: { x: 1, y: 1 }, status: 'solid', warningTicks: 0 });
    expect(step2.events).toEqual([{ type: 'obstacle_solid', pos: { x: 1, y: 1 } }]);
  });

  it('spawns a telegraphed obstacle outside head safe radius when milestone is reached', () => {
    const base = createInitialState({ mode: 'chrono' });
    const head = base.snake[0]!;
    const res = advanceObstacles(
      {
        ...base,
        score: OBSTACLE_MILESTONE_STEP,
      },
      () => 0,
    );

    expect(res.obstacles).toHaveLength(1);
    expect(res.obstacles[0]?.status).toBe('warning');
    expect(res.obstacles[0]?.warningTicks).toBe(OBSTACLE_WARNING_TICKS);
    expect(res.nextObstacleMilestone).toBe(OBSTACLE_MILESTONE_STEP * 2);
    expect(res.events[0]?.type).toBe('obstacle_warning');

    const spawned = res.obstacles[0]!.pos;
    expect(Math.abs(spawned.x - head.x) + Math.abs(spawned.y - head.y)).toBeGreaterThan(3);
  });

  it('does nothing in Classic mode', () => {
    const base = createInitialState({ mode: 'classic' });
    const res = advanceObstacles({ ...base, score: OBSTACLE_MILESTONE_STEP * 3 });
    expect(res.obstacles).toEqual([]);
    expect(res.events).toEqual([]);
  });
});

describe('getTickIntervalMs', () => {
  it('returns difficulty-based intervals that speed up with foods eaten down to a floor', () => {
    const easy = createInitialState({ difficulty: 'easy' });
    const normal = createInitialState({ difficulty: 'normal' });
    const hard = createInitialState({ difficulty: 'hard' });

    expect(getTickIntervalMs(easy)).toBeGreaterThan(getTickIntervalMs(normal));
    expect(getTickIntervalMs(normal)).toBeGreaterThan(getTickIntervalMs(hard));

    expect(getTickIntervalMs({ ...normal, foodsEaten: 10 })).toBeLessThan(getTickIntervalMs(normal));
    expect(getTickIntervalMs({ ...hard, foodsEaten: 500 })).toBe(55);
  });

  it('slows down tick speed during Time Dilation', () => {
    const normal = createInitialState({ difficulty: 'normal' });
    const baseMs = getTickIntervalMs(normal);
    const dilatedMs = getTickIntervalMs({ ...normal, dilationTicksRemaining: 5 });
    expect(dilatedMs).toBeGreaterThan(baseMs);
  });
});

describe('stepGame', () => {
  function playingState(overrides: Partial<GameState> = {}): GameState {
    const base = createInitialState({ gridSize: 10, mode: 'chrono', wallMode: 'classic' });
    return {
      ...base,
      status: 'playing',
      portals: null,
      obstacles: [],
      snake: [
        { x: 4, y: 4 },
        { x: 3, y: 4 },
        { x: 2, y: 4 },
      ],
      direction: 'right',
      food: { pos: { x: 8, y: 8 }, kind: 'core', ttlTicks: null, maxTtlTicks: null },
      ...overrides,
    };
  }

  it('moves forward and consumes queued directions', () => {
    const start = enqueueDirection(playingState(), 'up');
    const next = stepGame(start);
    expect(next.snake).toEqual([
      { x: 4, y: 3 },
      { x: 4, y: 4 },
      { x: 3, y: 4 },
    ]);
    expect(next.direction).toBe('up');
    expect(next.directionQueue).toEqual([]);
  });

  it('eats Energy Core, grows snake, builds combo, and charges Phase energy', () => {
    const start = playingState({
      food: { pos: { x: 5, y: 4 }, kind: 'core', ttlTicks: null, maxTtlTicks: null },
      combo: 1,
      comboTicksRemaining: 10,
    });
    const next = stepGame(start, () => 0.9);
    expect(next.snake).toHaveLength(4);
    expect(next.combo).toBe(2);
    expect(next.score).toBe(20);
    expect(next.phaseEnergy).toBe(PHASE_CHARGE_PER_CORE);
    expect(next.lastEvents.some((e) => e.type === 'eat')).toBe(true);
  });

  it('decays combo back to 1 when combo timer expires', () => {
    const start = playingState({ combo: 4, comboTicksRemaining: 1 });
    const next = stepGame(start);
    expect(next.comboTicksRemaining).toBe(0);
    expect(next.combo).toBe(1);
  });

  it('activates Time Dilation on Chrono Fruit and replaces expired Chrono Fruit', () => {
    const eatChrono = playingState({
      food: { pos: { x: 5, y: 4 }, kind: 'chrono', ttlTicks: 5, maxTtlTicks: CHRONO_FOOD_TTL_TICKS },
    });
    const ate = stepGame(eatChrono, () => 0.9);
    expect(ate.dilationTicksRemaining).toBe(DILATION_DURATION_TICKS);
    expect(ate.score).toBe(30);

    const expiring = playingState({
      food: { pos: { x: 8, y: 8 }, kind: 'chrono', ttlTicks: 1, maxTtlTicks: CHRONO_FOOD_TTL_TICKS },
    });
    const expired = stepGame(expiring, () => 0.9);
    expect(expired.food).not.toBeNull();
    expect(expired.food?.kind).toBe('core');
  });

  it('sheds up to 2 tail segments on Trim Shard without dropping below minimum length', () => {
    const start = playingState({
      snake: [
        { x: 5, y: 4 },
        { x: 4, y: 4 },
        { x: 3, y: 4 },
        { x: 2, y: 4 },
        { x: 1, y: 4 },
        { x: 0, y: 4 },
      ],
      food: { pos: { x: 6, y: 4 }, kind: 'trim', ttlTicks: null, maxTtlTicks: null },
    });
    const next = stepGame(start, () => 0.9);
    expect(next.snake).toHaveLength(4);

    const shortStart = playingState({
      food: { pos: { x: 5, y: 4 }, kind: 'trim', ttlTicks: null, maxTtlTicks: null },
    });
    const shortNext = stepGame(shortStart, () => 0.9);
    expect(shortNext.snake).toHaveLength(MIN_SNAKE_LENGTH);
  });

  it('ends on Classic wall collision and wraps in Wrap-Around wall mode', () => {
    const edge = playingState({
      snake: [
        { x: 9, y: 4 },
        { x: 8, y: 4 },
        { x: 7, y: 4 },
      ],
    });
    const dead = stepGame(edge);
    expect(dead.status).toBe('gameover');
    expect(dead.deathReason).toBe('wall');

    const wrapped = stepGame({ ...edge, config: { ...edge.config, wallMode: 'wrap' } });
    expect(wrapped.status).toBe('playing');
    expect(wrapped.snake[0]).toEqual({ x: 0, y: 4 });
  });

  it('allows moving into the vacating tail cell, kills on body collision, and survives with Phase Shift', () => {
    // 2x2 loop where head moves into current tail cell (4,5) -> (4,4)
    const tailVacate = playingState({
      snake: [
        { x: 4, y: 5 },
        { x: 5, y: 5 },
        { x: 5, y: 4 },
        { x: 4, y: 4 },
      ],
      direction: 'up',
    });
    expect(stepGame(tailVacate).status).toBe('playing');

    // Moving into a non-tail body segment + solid obstacle
    const selfTrap = playingState({
      snake: [
        { x: 4, y: 4 },
        { x: 5, y: 4 },
        { x: 5, y: 5 },
        { x: 4, y: 5 },
        { x: 3, y: 5 },
      ],
      direction: 'down',
    });
    expect(stepGame(selfTrap).deathReason).toBe('self');

    const phased = stepGame({ ...selfTrap, phaseTicksRemaining: 3 });
    expect(phased.status).toBe('playing');
    expect(phased.phaseTicksRemaining).toBe(2);

    const obstacleHit = playingState({
      obstacles: [{ pos: { x: 5, y: 4 }, status: 'solid', warningTicks: 0 }],
    });
    expect(stepGame(obstacleHit).deathReason).toBe('obstacle');
    expect(stepGame({ ...obstacleHit, phaseTicksRemaining: 2 }).status).toBe('playing');
  });

  it('teleports through linked portals and detects full-board win', () => {
    const withPortal = playingState({
      portals: { a: { x: 5, y: 4 }, b: { x: 1, y: 1 } },
    });
    const warped = stepGame(withPortal);
    expect(warped.snake[0]).toEqual({ x: 1, y: 1 });
    expect(warped.lastEvents.some((e) => e.type === 'portal')).toBe(true);

    const almostWon = playingState({
      config: { gridSize: 2, mode: 'classic', difficulty: 'normal', wallMode: 'classic' },
      snake: [
        { x: 0, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
      ],
      direction: 'right',
      food: { pos: { x: 1, y: 0 }, kind: 'core', ttlTicks: null, maxTtlTicks: null },
    });
    const won = stepGame(almostWon);
    expect(won.status).toBe('won');
    expect(won.lastEvents.some((e) => e.type === 'win')).toBe(true);
  });
});
