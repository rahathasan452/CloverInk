import { describe, expect, it } from 'vitest';
import { isScribbleEraseGesture, recognizeSmartShape } from '../src/engine/shapeRecognition';
import { PointTuple } from '../src/types';

describe('shapeRecognition', () => {
  it('recognizes a straight horizontal/diagonal line', () => {
    const pts: PointTuple[] = [];
    for (let i = 0; i <= 12; i++) {
      pts.push([i * 20, i * 10 + (i % 2 === 0 ? 1 : -1), 0.5]);
    }
    const shape = recognizeSmartShape(pts, '#111827', 4);
    expect(shape).not.toBeNull();
    expect(shape?.shape).toBe('line');
  });

  it('recognizes a single-stroke arrow', () => {
    const pts: PointTuple[] = [];
    // Shaft from (0, 100) to (200, 100)
    for (let i = 0; i <= 12; i++) {
      pts.push([(i / 12) * 200, 100, 0.5]);
    }
    // Barb turning back toward (170, 80)
    for (let i = 1; i <= 4; i++) {
      pts.push([200 - i * 8, 100 - i * 5, 0.5]);
    }
    const shape = recognizeSmartShape(pts, '#ef4444', 4);
    expect(shape).not.toBeNull();
    expect(shape?.shape).toBe('arrow');
    expect(shape?.x2).toBeCloseTo(200, 0);
  });

  it('recognizes a hand-drawn circle as an ellipse', () => {
    const pts: PointTuple[] = [];
    const cx = 200;
    const cy = 200;
    const r = 80;
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0.5]);
    }
    const shape = recognizeSmartShape(pts, '#3b82f6', 3);
    expect(shape).not.toBeNull();
    expect(shape?.shape).toBe('ellipse');
  });

  it('recognizes a hand-drawn rectangle', () => {
    const pts: PointTuple[] = [
      [0, 0, 0.5],
      [60, 1, 0.5],
      [120, 0, 0.5],
      [180, 2, 0.5],
      [180, 50, 0.5],
      [179, 100, 0.5],
      [120, 100, 0.5],
      [60, 99, 0.5],
      [0, 100, 0.5],
      [1, 50, 0.5],
      [0, 2, 0.5],
    ];
    const shape = recognizeSmartShape(pts, '#10b981', 3);
    expect(shape).not.toBeNull();
    expect(shape?.shape).toBe('rect');
  });

  it('returns null for normal cursive handwriting squiggles', () => {
    const pts: PointTuple[] = [];
    for (let i = 0; i < 24; i++) {
      pts.push([i * 10, 100 + Math.sin(i * 1.3) * 35, 0.5]);
    }
    const shape = recognizeSmartShape(pts, '#111827', 4);
    expect(shape).toBeNull();
  });

  it('detects dense back-and-forth scribble-to-erase gestures', () => {
    const pts: PointTuple[] = [];
    for (let i = 0; i < 6; i++) {
      const y = 100 + i * 8;
      pts.push([100, y, 0.5]);
      pts.push([145, y + 2, 0.5]);
      pts.push([190, y + 4, 0.5]);
      pts.push([145, y + 6, 0.5]);
    }
    expect(isScribbleEraseGesture(pts)).toBe(true);
  });

  it('does not trigger scribble-to-erase on normal lines, waves, or circles', () => {
    const linePts: PointTuple[] = [];
    for (let i = 0; i <= 12; i++) {
      linePts.push([i * 15, 50, 0.5]);
    }
    expect(isScribbleEraseGesture(linePts)).toBe(false);

    const wavePts: PointTuple[] = [];
    for (let i = 0; i < 20; i++) {
      wavePts.push([i * 12, 100 + Math.sin(i * 0.6) * 20, 0.5]);
    }
    expect(isScribbleEraseGesture(wavePts)).toBe(false);

    const circlePts: PointTuple[] = [];
    for (let i = 0; i <= 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      circlePts.push([150 + Math.cos(a) * 60, 150 + Math.sin(a) * 60, 0.5]);
    }
    expect(isScribbleEraseGesture(circlePts)).toBe(false);
  });
});
