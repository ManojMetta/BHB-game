import { describe, expect, it } from 'vitest';
import { spawnBurst, stepParticles } from './particles.ts';

describe('spawnBurst', () => {
  it('creates the requested number of centered particles with positive lifetimes', () => {
    const burst = spawnBurst({ x: 4, y: 7 }, '#00f5d4', 10, () => 0.5);
    expect(burst).toHaveLength(10);
    for (const p of burst) {
      expect(p.x).toBe(4.5);
      expect(p.y).toBe(7.5);
      expect(p.color).toBe('#00f5d4');
      expect(p.life).toBeGreaterThan(0);
      expect(p.life).toBe(p.maxLife);
      expect(Math.hypot(p.vx, p.vy)).toBeGreaterThan(0);
    }
  });
});

describe('stepParticles', () => {
  it('moves active particles, applies velocity damping, and prunes expired ones', () => {
    const active = {
      x: 1,
      y: 2,
      vx: 4,
      vy: 0,
      life: 0.5,
      maxLife: 0.5,
      color: '#fff',
      size: 3,
    };
    const expiring = { ...active, life: 0.05 };

    const next = stepParticles([active, expiring], 0.1);
    expect(next).toHaveLength(1);
    expect(next[0]!.x).toBeGreaterThan(1);
    expect(next[0]!.vx).toBeLessThan(4);
    expect(next[0]!.life).toBeCloseTo(0.4);
  });
});
