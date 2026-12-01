import { describe, expect, it } from 'vitest';
import { getSegmentStyle, gridToPixelRect } from './renderer.ts';

describe('gridToPixelRect', () => {
  it('maps grid coordinates proportionally onto the canvas size', () => {
    expect(gridToPixelRect({ x: 0, y: 0 }, 22, 440)).toEqual({ x: 0, y: 0, size: 20 });
    expect(gridToPixelRect({ x: 3, y: 5 }, 22, 440)).toEqual({ x: 60, y: 100, size: 20 });
  });
});

describe('getSegmentStyle', () => {
  it('tapers segments from head to tail and applies translucent cyan during Phase Shift', () => {
    const head = getSegmentStyle(0, 5, false);
    const tail = getSegmentStyle(4, 5, false);
    expect(head.scale).toBeGreaterThan(tail.scale);
    expect(head.alpha).toBeGreaterThan(tail.alpha);

    const phasedHead = getSegmentStyle(0, 5, true);
    expect(phasedHead.alpha).toBeLessThan(1);
    expect(phasedHead.color).toBe('#a5f3fc');
  });
});
