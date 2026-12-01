import type { Direction, FoodItem, GameState, Obstacle, Particle, Point, PortalPair } from './types.ts';

export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface SegmentStyle {
  readonly scale: number;
  readonly alpha: number;
  readonly color: string;
}

/**
 * Computes visual taper scale, opacity, and neon color for a snake segment.
 */
export function getSegmentStyle(
  index: number,
  total: number,
  isPhasing: boolean,
): SegmentStyle {
  const safeTotal = Math.max(1, total);
  const t = safeTotal === 1 ? 0 : index / (safeTotal - 1);
  const scale = 0.92 - t * 0.24;
  const baseAlpha = isPhasing ? 0.58 : 1;
  const alpha = Math.max(0.35, baseAlpha - t * 0.25);

  if (isPhasing) {
    return {
      scale,
      alpha,
      color: index === 0 ? '#7df9ff' : '#38bdf8',
    };
  }
  return {
    scale,
    alpha,
    color: index === 0 ? '#00f5d4' : `hsl(${165 + Math.round(t * 32)}, 92%, ${56 - Math.round(t * 14)}%)`,
  };
}

/**
 * Converts a grid cell coordinate to canvas pixel bounds.
 */
export function gridToPixelRect(
  point: Point,
  gridSize: number,
  canvasSize: number,
): PixelRect {
  const safeGrid = Math.max(1, gridSize);
  const size = canvasSize / safeGrid;
  return {
    x: point.x * size,
    y: point.y * size,
    size,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawGrid(ctx: CanvasRenderingContext2D, state: GameState, canvasSize: number): void {
  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, canvasSize, canvasSize);

  const cell = canvasSize / state.config.gridSize;
  ctx.strokeStyle =
    state.dilationTicksRemaining > 0 ? 'rgba(251, 191, 36, 0.08)' : 'rgba(56, 189, 248, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 1; i < state.config.gridSize; i++) {
    const pos = Math.round(i * cell) + 0.5;
    ctx.moveTo(pos, 0);
    ctx.lineTo(pos, canvasSize);
    ctx.moveTo(0, pos);
    ctx.lineTo(canvasSize, pos);
  }
  ctx.stroke();

  if (state.config.wallMode === 'wrap') {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(1.5, 1.5, canvasSize - 3, canvasSize - 3);
    ctx.restore();
  }
}

function drawObstacles(
  ctx: CanvasRenderingContext2D,
  obstacles: readonly Obstacle[],
  gridSize: number,
  canvasSize: number,
  nowMs: number,
): void {
  const pulse = 0.45 + 0.4 * Math.sin(nowMs / 110);
  for (const obs of obstacles) {
    const rect = gridToPixelRect(obs.pos, gridSize, canvasSize);
    const pad = rect.size * 0.12;
    const x = rect.x + pad;
    const y = rect.y + pad;
    const s = rect.size - pad * 2;

    if (obs.status === 'warning') {
      ctx.save();
      ctx.strokeStyle = `rgba(245, 158, 11, ${pulse.toFixed(2)})`;
      ctx.fillStyle = `rgba(245, 158, 11, ${(pulse * 0.2).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      drawRoundedRect(ctx, x, y, s, s, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, x, y, s, s, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawPortals(
  ctx: CanvasRenderingContext2D,
  portals: PortalPair | null,
  gridSize: number,
  canvasSize: number,
  nowMs: number,
): void {
  if (!portals) return;
  const spin = nowMs / 350;
  const entries: readonly [Point, string][] = [
    [portals.a, '#38bdf8'],
    [portals.b, '#e879f9'],
  ];

  for (const [pt, color] of entries) {
    const rect = gridToPixelRect(pt, gridSize, canvasSize);
    const cx = rect.x + rect.size / 2;
    const cy = rect.y + rect.size / 2;
    const r = rect.size * 0.38;

    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, spin, spin + Math.PI * 1.45);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.56, -spin * 1.3, -spin * 1.3 + Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();
  }
}

function drawFood(
  ctx: CanvasRenderingContext2D,
  food: FoodItem | null,
  gridSize: number,
  canvasSize: number,
  nowMs: number,
): void {
  if (!food) return;
  const rect = gridToPixelRect(food.pos, gridSize, canvasSize);
  const cx = rect.x + rect.size / 2;
  const cy = rect.y + rect.size / 2;
  const pulse = 1 + 0.1 * Math.sin(nowMs / 150);

  ctx.save();
  if (food.kind === 'core') {
    const r = rect.size * 0.34 * pulse;
    ctx.shadowColor = '#34d399';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  } else if (food.kind === 'chrono') {
    const r = rect.size * 0.36 * pulse;
    ctx.shadowColor = '#fbbf24';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    if (food.ttlTicks !== null && food.maxTtlTicks !== null && food.maxTtlTicks > 0) {
      const ratio = Math.max(0, food.ttlTicks / food.maxTtlTicks);
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rect.size * 0.45, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();
    }
  } else {
    const r = rect.size * 0.36 * pulse;
    ctx.translate(cx, cy);
    ctx.rotate(nowMs / 500);
    ctx.shadowColor = '#c084fc';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#c084fc';
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(r, 0);
    ctx.lineTo(0, r);
    ctx.lineTo(-r, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawHeadEyes(
  ctx: CanvasRenderingContext2D,
  rect: PixelRect,
  direction: Direction,
): void {
  const cx = rect.x + rect.size / 2;
  const cy = rect.y + rect.size / 2;
  const forward = rect.size * 0.16;
  const spread = rect.size * 0.17;
  const eyeRadius = Math.max(1.5, rect.size * 0.085);

  const offsets: Record<Direction, readonly [Point, Point]> = {
    right: [
      { x: cx + forward, y: cy - spread },
      { x: cx + forward, y: cy + spread },
    ],
    left: [
      { x: cx - forward, y: cy - spread },
      { x: cx - forward, y: cy + spread },
    ],
    up: [
      { x: cx - spread, y: cy - forward },
      { x: cx + spread, y: cy - forward },
    ],
    down: [
      { x: cx - spread, y: cy + forward },
      { x: cx + spread, y: cy + forward },
    ],
  };

  ctx.fillStyle = '#070b14';
  for (const eye of offsets[direction]) {
    ctx.beginPath();
    ctx.arc(eye.x, eye.y, eyeRadius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawSnake(ctx: CanvasRenderingContext2D, state: GameState, canvasSize: number): void {
  const isPhasing = state.phaseTicksRemaining > 0;
  const total = state.snake.length;

  for (let i = total - 1; i >= 0; i--) {
    const seg = state.snake[i];
    if (!seg) continue;
    const rect = gridToPixelRect(seg, state.config.gridSize, canvasSize);
    const style = getSegmentStyle(i, total, isPhasing);
    const segSize = rect.size * style.scale;
    const offset = (rect.size - segSize) / 2;

    ctx.save();
    ctx.globalAlpha = style.alpha;
    ctx.fillStyle = style.color;
    if (i === 0) {
      ctx.shadowColor = isPhasing ? '#7df9ff' : '#00f5d4';
      ctx.shadowBlur = isPhasing ? 18 : 12;
    }
    drawRoundedRect(ctx, rect.x + offset, rect.y + offset, segSize, segSize, segSize * 0.34);
    ctx.fill();
    ctx.restore();

    if (i === 0) {
      drawHeadEyes(ctx, rect, state.direction);
    }
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  particles: readonly Particle[],
  gridSize: number,
  canvasSize: number,
): void {
  const cell = canvasSize / gridSize;
  for (const p of particles) {
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x * cell, p.y * cell, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * Renders the full Chrono Serpent board, entities, and particles onto a 2D canvas.
 */
export function renderGame(
  ctx: CanvasRenderingContext2D,
  state: GameState,
  particles: readonly Particle[],
  canvasSize: number,
  nowMs: number,
  shakeAmount = 0,
): void {
  ctx.save();
  if (shakeAmount > 0.2) {
    const dx = (Math.sin(nowMs * 0.9) * shakeAmount);
    const dy = (Math.cos(nowMs * 1.3) * shakeAmount);
    ctx.translate(dx, dy);
  }

  drawGrid(ctx, state, canvasSize);
  drawObstacles(ctx, state.obstacles, state.config.gridSize, canvasSize, nowMs);
  drawPortals(ctx, state.portals, state.config.gridSize, canvasSize, nowMs);
  drawFood(ctx, state.food, state.config.gridSize, canvasSize, nowMs);
  drawSnake(ctx, state, canvasSize);
  drawParticles(ctx, particles, state.config.gridSize, canvasSize);

  ctx.restore();
}
