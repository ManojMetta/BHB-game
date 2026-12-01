import type { Particle, Point, Rng } from './types.ts';

/**
 * Creates a radial burst of particles centered in grid-cell coordinates.
 */
export function spawnBurst(
  origin: Point,
  color: string,
  count = 14,
  rng: Rng = Math.random,
): Particle[] {
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / Math.max(1, count) + (rng() - 0.5) * 0.45;
    const speed = 2.2 + rng() * 4.5;
    const maxLife = 0.28 + rng() * 0.25;
    particles.push({
      x: origin.x + 0.5,
      y: origin.y + 0.5,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: maxLife,
      maxLife,
      color,
      size: 2 + rng() * 2.5,
    });
  }
  return particles;
}

/**
 * Advances particle positions, applies damping, and prunes expired particles.
 */
export function stepParticles(
  particles: readonly Particle[],
  dtSeconds: number,
): Particle[] {
  if (dtSeconds <= 0 || particles.length === 0) {
    return [...particles];
  }
  const damping = Math.max(0, 1 - dtSeconds * 2.8);
  const next: Particle[] = [];
  for (const p of particles) {
    const life = p.life - dtSeconds;
    if (life <= 0) continue;
    next.push({
      ...p,
      x: p.x + p.vx * dtSeconds,
      y: p.y + p.vy * dtSeconds,
      vx: p.vx * damping,
      vy: p.vy * damping,
      life,
    });
  }
  return next;
}
