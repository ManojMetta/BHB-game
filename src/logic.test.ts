import { describe, expect, it } from 'vitest';
import type { GameState } from './types.ts';
import {
  DEFAULT_GRID_SIZE,
  MIN_SNAKE_LENGTH,
  PHASE_CHARGE_PER_CORE,
  PHASE_COST,
  PHASE_DURATION_TICKS,
  SNAKE_PRESETS,
  activatePhase,
  createInitialState,
  dropFoodFromSnake,
  enqueueDirection,
  getTickIntervalMs,
  pointEquals,
  resolvePortalTeleport,
  spawnFood,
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
  it('creates solo and multiplayer states with distinct snake colors and styles', () => {
    const solo = createInitialState({ playMode: 'solo' }, sequenceRng([0.1, 0.8, 0.3]));
    expect(solo.config.gridSize).toBe(DEFAULT_GRID_SIZE);
    expect(solo.snakes).toHaveLength(1);
    expect(solo.snakes[0]?.style).toBe('viper');
    expect(solo.foods).toHaveLength(1);

    const mp = createInitialState({ playMode: 'local2p' }, sequenceRng([0.1, 0.8, 0.3]));
    expect(mp.snakes).toHaveLength(2);
    expect(mp.snakes[0]?.color).not.toBe(mp.snakes[1]?.color);
    expect(mp.snakes[0]?.style).not.toBe(mp.snakes[1]?.style);
  });
});

describe('enqueueDirection & activatePhase', () => {
  it('queues up to 2 turns per player and rejects 180-degree reversals', () => {
    let state: GameState = { ...createInitialState({ playMode: 'local2p' }), status: 'playing' };
    state = enqueueDirection(state, 'left', 'p1');
    expect(state.snakes[0]?.directionQueue).toEqual([]);

    state = enqueueDirection(state, 'up', 'p1');
    state = enqueueDirection(state, 'left', 'p1');
    state = enqueueDirection(state, 'down', 'p1');
    expect(state.snakes[0]?.directionQueue).toEqual(['up', 'left']);

    state = enqueueDirection(state, 'up', 'p2');
    expect(state.snakes[1]?.directionQueue).toEqual(['up']);
  });

  it('activates Phase Shift at 100% energy in Chrono mode', () => {
    const base = createInitialState({ mode: 'chrono' });
    const ready: GameState = {
      ...base,
      status: 'playing',
      snakes: [{ ...base.snakes[0]!, phaseEnergy: PHASE_COST }],
    };
    const next = activatePhase(ready, 'p1');
    expect(next.snakes[0]?.phaseEnergy).toBe(0);
    expect(next.snakes[0]?.phaseTicksRemaining).toBe(PHASE_DURATION_TICKS);
  });
});

describe('dropFoodFromSnake & spawnFood & portals', () => {
  it('drops colored Bio-Fragments along a fallen snake body', () => {
    const preset = SNAKE_PRESETS[1]!;
    const deadSnake = {
      ...createInitialState().snakes[0]!,
      id: preset.id,
      color: preset.color,
      segments: [
        { x: 2, y: 2 },
        { x: 3, y: 2 },
        { x: 4, y: 2 },
      ],
    };
    const dropped = dropFoodFromSnake(
      deadSnake,
      [{ pos: { x: 3, y: 2 }, kind: 'core', ttlTicks: null, maxTtlTicks: null }],
      [],
      null,
    );
    expect(dropped).toHaveLength(2);
    expect(dropped[0]?.kind).toBe('fragment');
    expect(dropped[0]?.color).toBe(preset.color);
  });

  it('spawns food on free cells and teleports through portals', () => {
    const state = createInitialState({ gridSize: 8, mode: 'classic' });
    const food = spawnFood(state, () => 0);
    expect(food).not.toBeNull();
    const res = resolvePortalTeleport({ x: 1, y: 1 }, { a: { x: 1, y: 1 }, b: { x: 6, y: 6 } });
    expect(res).toEqual({ pos: { x: 6, y: 6 }, teleported: true });
    expect(pointEquals(res.pos, { x: 6, y: 6 })).toBe(true);
  });
});

describe('stepGame (solo & multiplayer)', () => {
  it('eats Plasma Cell, grows snake, builds combo, and charges Phase energy', () => {
    const base = createInitialState({ gridSize: 10, mode: 'chrono', playMode: 'solo' });
    const state: GameState = {
      ...base,
      status: 'playing',
      portals: null,
      snakes: [
        {
          ...base.snakes[0]!,
          segments: [
            { x: 4, y: 4 },
            { x: 3, y: 4 },
            { x: 2, y: 4 },
          ],
          direction: 'right',
        },
      ],
      foods: [{ pos: { x: 5, y: 4 }, kind: 'core', ttlTicks: null, maxTtlTicks: null }],
    };
    const next = stepGame(state, () => 0.9);
    expect(next.snakes[0]?.segments).toHaveLength(4);
    expect(next.snakes[0]?.score).toBe(10);
    expect(next.snakes[0]?.phaseEnergy).toBe(PHASE_CHARGE_PER_CORE);
  });

  it('kills a snake hitting another snake body, drops food along its body, and declares winner', () => {
    const base = createInitialState({ gridSize: 12, mode: 'classic', playMode: 'local2p' });
    const p1 = {
      ...base.snakes[0]!,
      segments: [
        { x: 5, y: 5 },
        { x: 4, y: 5 },
        { x: 3, y: 5 },
      ],
      direction: 'right' as const,
    };
    const p2 = {
      ...base.snakes[1]!,
      segments: [
        { x: 6, y: 4 },
        { x: 6, y: 5 },
        { x: 6, y: 6 },
      ],
      direction: 'up' as const,
    };
    const state: GameState = {
      ...base,
      status: 'playing',
      portals: null,
      snakes: [p1, p2],
      foods: [{ pos: { x: 10, y: 10 }, kind: 'core', ttlTicks: null, maxTtlTicks: null }],
    };

    const next = stepGame(state);
    expect(next.snakes[0]?.alive).toBe(false);
    expect(next.snakes[0]?.deathReason).toBe('snake');
    expect(next.status).toBe('won');
    expect(next.winnerId).toBe('p2');
    const fragments = next.foods.filter((f) => f.kind === 'fragment');
    expect(fragments).toHaveLength(3);
    expect(fragments[0]?.color).toBe(p1.color);
  });

  it('respects Trim Nanite minimum length and Time Dilation tick interval', () => {
    const base = createInitialState({ gridSize: 10, mode: 'chrono', playMode: 'solo' });
    const state: GameState = {
      ...base,
      status: 'playing',
      portals: null,
      snakes: [
        {
          ...base.snakes[0]!,
          segments: [
            { x: 4, y: 4 },
            { x: 3, y: 4 },
            { x: 2, y: 4 },
          ],
          direction: 'right',
        },
      ],
      foods: [{ pos: { x: 5, y: 4 }, kind: 'trim', ttlTicks: null, maxTtlTicks: null }],
    };
    const next = stepGame(state, () => 0.9);
    expect(next.snakes[0]?.segments).toHaveLength(MIN_SNAKE_LENGTH);
    expect(getTickIntervalMs({ ...next, dilationTicksRemaining: 5 })).toBeGreaterThan(
      getTickIntervalMs(next),
    );
  });
});
