export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

export type GameMode = 'chrono' | 'classic';

export type Difficulty = 'easy' | 'normal' | 'hard';

export type WallMode = 'classic' | 'wrap';

export type GameStatus = 'ready' | 'playing' | 'paused' | 'gameover' | 'won';

export type FoodKind = 'core' | 'chrono' | 'trim';

export interface FoodItem {
  readonly pos: Point;
  readonly kind: FoodKind;
  readonly ttlTicks: number | null;
  readonly maxTtlTicks: number | null;
}

export interface PortalPair {
  readonly a: Point;
  readonly b: Point;
}

export type ObstacleStatus = 'warning' | 'solid';

export interface Obstacle {
  readonly pos: Point;
  readonly status: ObstacleStatus;
  readonly warningTicks: number;
}

export type DeathReason = 'wall' | 'self' | 'obstacle';

export type StepEvent =
  | {
      readonly type: 'eat';
      readonly kind: FoodKind;
      readonly pos: Point;
      readonly points: number;
      readonly combo: number;
    }
  | { readonly type: 'portal'; readonly from: Point; readonly to: Point }
  | { readonly type: 'phase_start'; readonly pos: Point }
  | { readonly type: 'phase_end' }
  | { readonly type: 'obstacle_warning'; readonly pos: Point }
  | { readonly type: 'obstacle_solid'; readonly pos: Point }
  | { readonly type: 'gameover'; readonly reason: DeathReason; readonly pos: Point }
  | { readonly type: 'win'; readonly pos: Point };

export interface GameConfig {
  readonly gridSize: number;
  readonly mode: GameMode;
  readonly difficulty: Difficulty;
  readonly wallMode: WallMode;
}

export interface GameState {
  readonly config: GameConfig;
  readonly status: GameStatus;
  readonly snake: readonly Point[];
  readonly direction: Direction;
  readonly directionQueue: readonly Direction[];
  readonly food: FoodItem | null;
  readonly portals: PortalPair | null;
  readonly obstacles: readonly Obstacle[];
  readonly score: number;
  readonly foodsEaten: number;
  readonly combo: number;
  readonly comboTicksRemaining: number;
  readonly maxComboTicks: number;
  readonly phaseEnergy: number;
  readonly phaseTicksRemaining: number;
  readonly dilationTicksRemaining: number;
  readonly nextObstacleMilestone: number;
  readonly tickCount: number;
  readonly lastEvents: readonly StepEvent[];
  readonly deathReason: DeathReason | null;
}

export interface UserSettings {
  readonly mode: GameMode;
  readonly difficulty: Difficulty;
  readonly wallMode: WallMode;
  readonly muted: boolean;
}

export interface Particle {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly life: number;
  readonly maxLife: number;
  readonly color: string;
  readonly size: number;
}

export type Rng = () => number;
