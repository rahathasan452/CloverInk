import { describe, expect, it } from 'vitest';
import {
  findScribbleErasedElementIds,
  isScribbleEraseGesture,
  recognizeSmartShape,
} from '../src/engine/shapeRecognition';
import { ImageElement, PointTuple, StrokeElement } from '../src/types';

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

  it('rejects cursive progressive writing, zigzags, spirals, and short 2-turn squiggles', () => {
    // Progressive cursive/minimum-like strokes moving left-to-right
    const cursivePts: PointTuple[] = [];
    for (let i = 0; i < 16; i++) {
      const x = 50 + i * 14;
      const y = i % 2 === 0 ? 140 : 100;
      cursivePts.push([x, y, 0.5]);
    }
    expect(isScribbleEraseGesture(cursivePts)).toBe(false);

    // Tall vertical zigzag advancing left-to-right
    const zigzagPts: PointTuple[] = [];
    for (let i = 0; i < 14; i++) {
      zigzagPts.push([40 + i * 10, i % 2 === 0 ? 80 : 150, 0.5]);
    }
    expect(isScribbleEraseGesture(zigzagPts)).toBe(false);

    // Spiral / coil sketch
    const spiralPts: PointTuple[] = [];
    for (let i = 0; i <= 48; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 10 + i * 1.4;
      spiralPts.push([200 + Math.cos(a) * r, 200 + Math.sin(a) * r, 0.5]);
    }
    expect(isScribbleEraseGesture(spiralPts)).toBe(false);

    // Short 2-turn scratch (only 2 reversals, passes balanced? No, < 3 reversals)
    const shortPts: PointTuple[] = [
      [100, 100, 0.5],
      [180, 102, 0.5],
      [100, 108, 0.5],
      [180, 114, 0.5],
    ];
    expect(isScribbleEraseGesture(shortPts)).toBe(false);
    expect(isScribbleEraseGesture(shortPts, { sensitivity: 'balanced' })).toBe(false);
  });

  it('requires multiple scribble crossings in findScribbleErasedElementIds and protects images', () => {
    const targetStroke: StrokeElement = {
      id: 'target-ink',
      type: 'stroke',
      penType: 'ink',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: false,
      points: [
        [145, 90, 0.5],
        [145, 160, 0.5],
      ],
    };
    const adjacentGrazedStroke: StrokeElement = {
      id: 'adjacent-ink',
      type: 'stroke',
      penType: 'ink',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: false,
      points: [
        [205, 80, 0.5],
        [205, 160, 0.5],
      ],
    };
    const tinyEnclosedDot: StrokeElement = {
      id: 'tiny-dot',
      type: 'stroke',
      penType: 'ink',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: false,
      points: [
        [138, 120, 0.5],
        [148, 122, 0.5],
      ],
    };
    const embeddedImage: ImageElement = {
      id: 'pasted-img',
      type: 'image',
      x: 90,
      y: 90,
      width: 120,
      height: 80,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    };

    const scribblePts: PointTuple[] = [];
    for (let i = 0; i < 6; i++) {
      const y = 100 + i * 8;
      scribblePts.push([100, y, 0.5]);
      scribblePts.push([145, y + 2, 0.5]);
      scribblePts.push([i === 0 ? 198 : 190, y + 4, 0.5]); // touches adjacent-ink only once on pass 0
      scribblePts.push([145, y + 6, 0.5]);
    }
    expect(isScribbleEraseGesture(scribblePts)).toBe(true);

    const erased = findScribbleErasedElementIds(
      [targetStroke, adjacentGrazedStroke, tinyEnclosedDot, embeddedImage],
      scribblePts,
      1,
      'strict'
    );
    expect(erased.has('target-ink')).toBe(true);
    expect(erased.has('tiny-dot')).toBe(true);
    expect(erased.has('adjacent-ink')).toBe(false);
    expect(erased.has('pasted-img')).toBe(false);
  });
});
