import { describe, expect, it } from 'vitest';
import {
  eraseStrokePartially,
  getElementBounds,
  getSelectionFrameGeometry,
  getTextBoxGeometry,
  hitTestElement,
  recolorElement,
  rotateElement,
  scaleElement,
  selectElementsInLasso,
  simplifyPoints,
  straightenHighlighterPoints,
  translateElement,
} from '../src/engine/geometry';
import { HistoryManager } from '../src/engine/history';
import {
  DEFAULT_SETTINGS,
  DEFAULT_TOOLBAR_ITEMS,
  ImageElement,
  PointTuple,
  StrokeElement,
  TextElement,
  normalizeToolbarItems,
} from '../src/types';

describe('geometry & history', () => {
  it('simplifies collinear points while preserving pressure', () => {
    const pts: PointTuple[] = [
      [0, 0, 0.2],
      [10, 0.1, 0.5],
      [20, 0.05, 0.7],
      [30, 0, 0.9],
      [30, 40, 0.8],
    ];
    const simplified = simplifyPoints(pts, 0.5);
    expect(simplified).toEqual([
      [0, 0, 0.2],
      [30, 0, 0.9],
      [30, 40, 0.8],
    ]);
  });

  it('splits a stroke into two editable segments with partial eraser', () => {
    const stroke: StrokeElement = {
      id: 'st-1',
      type: 'stroke',
      penType: 'ink',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: false,
      points: [
        [0, 0, 0.5],
        [20, 0, 0.5],
        [40, 0, 0.5],
        [60, 0, 0.5],
        [80, 0, 0.5],
        [100, 0, 0.5],
      ],
    };

    const result = eraseStrokePartially(
      stroke,
      [
        [50, -10],
        [50, 10],
      ],
      14
    );

    expect(result).toHaveLength(2);
    expect(result[0].points.length).toBeGreaterThanOrEqual(2);
    expect(result[1].points.length).toBeGreaterThanOrEqual(2);
    expect(result[0].id).not.toBe(result[1].id);
  });

  it('selects, translates, scales, and recolors via lasso helpers', () => {
    const stroke: StrokeElement = {
      id: 'st-2',
      type: 'stroke',
      penType: 'ballpoint',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: true,
      points: [
        [50, 50, 0.5],
        [70, 70, 0.5],
      ],
    };

    const selected = selectElementsInLasso(
      [stroke],
      [
        [30, 30],
        [90, 30],
        [90, 90],
        [30, 90],
      ]
    );
    expect(selected).toEqual(['st-2']);

    const moved = translateElement(stroke, 10, -20) as StrokeElement;
    expect(moved.points[0]).toEqual([60, 30, 0.5]);

    const scaled = scaleElement(moved, 60, 30, 2, 2) as StrokeElement;
    expect(scaled.points[1]).toEqual([100, 70, 0.5]);

    const recolored = recolorElement(scaled, '#ef4444');
    expect(recolored.type === 'stroke' ? recolored.color : '').toBe('#ef4444');
  });

  it('supports undo and redo history snapshots', () => {
    const history = new HistoryManager({ count: 0 });
    history.push({ count: 1 });
    history.push({ count: 2 });

    expect(history.canUndo()).toBe(true);
    expect(history.undo()?.count).toBe(1);
    expect(history.undo()?.count).toBe(0);
    expect(history.undo()).toBeNull();
    expect(history.canRedo()).toBe(true);
    expect(history.redo()?.count).toBe(1);
  });

  it('snaps near-horizontal highlighter strokes flat', () => {
    const horizPts: PointTuple[] = [];
    for (let i = 0; i <= 10; i++) {
      horizPts.push([i * 20, 100 + (i % 2 === 0 ? 4 : -4), 0.5]);
    }
    const snappedHoriz = straightenHighlighterPoints(horizPts);
    expect(snappedHoriz.length).toBeGreaterThanOrEqual(4);
    const firstY = snappedHoriz[0][1];
    expect(snappedHoriz.every((p) => Math.abs(p[1] - firstY) < 1e-6)).toBe(true);
  });

  it('snaps near-vertical highlighter strokes vertical and preserves curved ones', () => {
    const vertPts: PointTuple[] = [];
    for (let i = 0; i <= 10; i++) {
      vertPts.push([200 + (i % 2 === 0 ? 3 : -3), i * 20, 0.5]);
    }
    const snappedVert = straightenHighlighterPoints(vertPts);
    expect(snappedVert.length).toBeGreaterThanOrEqual(4);
    const firstX = snappedVert[0][0];
    expect(snappedVert.every((p) => Math.abs(p[0] - firstX) < 1e-6)).toBe(true);

    const curvedPts: PointTuple[] = [
      [0, 0, 0.5],
      [0, 80, 0.5],
      [40, 120, 0.5],
      [80, 80, 0.5],
      [80, 0, 0.5],
    ];
    const unchanged = straightenHighlighterPoints(curvedPts);
    expect(unchanged).toBe(curvedPts);
  });

  it('normalizes editable toolbar items while preserving custom order and dropping unknown IDs', () => {
    const custom = [
      { id: 'ocr' as const, visible: true },
      { id: 'badge' as unknown as 'pen', visible: true },
      { id: 'pen' as const, visible: false },
    ];
    const normalized = normalizeToolbarItems(custom);
    expect(normalized[0]).toEqual({ id: 'ocr', visible: true });
    expect(normalized[1]).toEqual({ id: 'pen', visible: false });
    expect(normalized.some((i) => (i.id as string) === 'badge')).toBe(false);
    expect(normalized).toHaveLength(DEFAULT_TOOLBAR_ITEMS.length);
  });

  it('computes rotated text bounds and inverse-rotated hit testing accurately', () => {
    const textEl: TextElement = {
      id: 'txt-rot',
      type: 'text',
      x: 200,
      y: 200,
      text: 'Rotated Label',
      color: '#111827',
      fontSize: 30,
      rotation: Math.PI / 2, // 90 deg
    };
    const geom = getTextBoxGeometry(textEl);
    const bounds = getElementBounds(textEl);
    // When rotated 90°, vertical span should be roughly the unrotated width
    expect(bounds.maxY - bounds.minY).toBeCloseTo(geom.width, 1);
    expect(bounds.maxX - bounds.minX).toBeCloseTo(geom.height, 1);

    // Center point must always hit
    expect(hitTestElement(textEl, geom.cx, geom.cy, 4)).toBe(true);
    // A point far to the right of the unrotated box is now outside the 90°-rotated box
    expect(hitTestElement(textEl, geom.cx + geom.width * 0.45, geom.cy, 2)).toBe(false);
    // A point below center along the rotated axis must hit
    expect(hitTestElement(textEl, geom.cx, geom.cy + geom.width * 0.4, 2)).toBe(true);
  });

  it('preserves optional pencil tilt on translate and scale', () => {
    const pencilStroke: StrokeElement = {
      id: 'st-pencil',
      type: 'stroke',
      penType: 'pencil',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: false,
      points: [
        [10, 20, 0.6, 0.75],
        [40, 20, 0.7, 0.8],
      ],
    };
    const moved = translateElement(pencilStroke, 5, 10) as StrokeElement;
    expect(moved.points[0]).toEqual([15, 30, 0.6, 0.75]);
    const scaled = scaleElement(moved, 15, 30, 2, 2) as StrokeElement;
    expect(scaled.points[1]).toEqual([75, 30, 0.7, 0.8]);
  });

  it('defaults stroke simplification tolerance to 0 to preserve raw handwriting', () => {
    expect(DEFAULT_SETTINGS.simplificationTolerance).toBe(0);
    const pts: PointTuple[] = [
      [0, 0, 0.4],
      [5, 0.2, 0.6],
      [10, 0, 0.8],
    ];
    expect(simplifyPoints(pts, DEFAULT_SETTINGS.simplificationTolerance)).toEqual(pts);
  });

  it('rotates strokes and shapes cleanly via rotateElement and provides selection rotation knob', () => {
    const stroke: StrokeElement = {
      id: 'st-rot',
      type: 'stroke',
      penType: 'ink',
      color: '#111827',
      size: 4,
      opacity: 1,
      simulatePressure: false,
      points: [
        [100, 100, 0.5],
        [200, 100, 0.8],
      ],
    };
    const frame = getSelectionFrameGeometry([stroke], 1);
    expect(frame).not.toBeNull();
    expect(frame!.rotateHandle[1]).toBeLessThan(frame!.topMid[1]);

    // Rotate 90 degrees around midpoint (150, 100)
    const rotatedStroke = rotateElement(stroke, 150, 100, Math.PI / 2) as StrokeElement;
    expect(rotatedStroke.points[0][0]).toBeCloseTo(150, 4);
    expect(rotatedStroke.points[0][1]).toBeCloseTo(50, 4);
    expect(rotatedStroke.points[1][0]).toBeCloseTo(150, 4);
    expect(rotatedStroke.points[1][1]).toBeCloseTo(150, 4);

    // Rotated rect shape stores rotation and hit-tests inverse-rotated points
    const rectShape = rotateElement(
      {
        id: 'rect-rot',
        type: 'shape',
        shape: 'rect',
        color: '#ef4444',
        strokeWidth: 4,
        x1: 100,
        y1: 180,
        x2: 200,
        y2: 220,
      },
      150,
      200,
      Math.PI / 2
    );
    expect(rectShape.type === 'shape' ? rectShape.rotation : 0).toBeCloseTo(Math.PI / 2, 5);
    // Center edge point at top of rotated rect (150, 150) hits when rotated 90°, wouldn't when upright
    expect(hitTestElement(rectShape, 150, 150, 4)).toBe(true);
    expect(hitTestElement(rectShape, 100, 200, 2)).toBe(false);
  });

  it('supports translating, scaling, rotating, and hit-testing embedded ImageElement objects', () => {
    const imgEl: ImageElement = {
      id: 'img-1',
      type: 'image',
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      rotation: 0,
    };

    const frame = getSelectionFrameGeometry([imgEl], 1);
    expect(frame).not.toBeNull();
    expect(frame!.cx).toBe(200);
    expect(frame!.cy).toBe(150);

    const moved = translateElement(imgEl, 20, -10) as ImageElement;
    expect(moved.x).toBe(120);
    expect(moved.y).toBe(90);

    const scaled = scaleElement(imgEl, 200, 150, 1.5, 1.5) as ImageElement;
    expect(scaled.width).toBe(300);
    expect(scaled.height).toBe(150);

    // Rotate 90° around center (200, 150): width 200 x height 100 becomes tall vertical 100 x 200 footprint
    const rotated = rotateElement(imgEl, 200, 150, Math.PI / 2) as ImageElement;
    expect(rotated.rotation).toBeCloseTo(Math.PI / 2, 5);
    expect(hitTestElement(rotated, 200, 240, 2)).toBe(true);
    expect(hitTestElement(rotated, 290, 150, 2)).toBe(false);
  });
});
