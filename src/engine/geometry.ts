import type { StrokeOptions } from 'perfect-freehand';
import {
  CloverElement,
  CloverInkDocument,
  CropRect,
  Margins,
  PenType,
  PointTuple,
  StrokeElement,
  TextElement,
  TextFontFamily,
  generateId,
} from '../types';
import { getTextFontCssFamily } from './fonts';

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface TextBoxGeometry {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  textWidth: number;
  padX: number;
  padY: number;
  cx: number;
  cy: number;
  rotation: number;
  corners: [number, number][];
}

export function resolveCanvasFontFamily(family?: TextFontFamily): string {
  return getTextFontCssFamily(family);
}

export function rotatePoint(
  px: number,
  py: number,
  cx: number,
  cy: number,
  rad: number
): [number, number] {
  if (!rad) return [px, py];
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
}

let textMeasureCtx: CanvasRenderingContext2D | null | undefined;
function getTextMeasureCtx(): CanvasRenderingContext2D | null {
  if (textMeasureCtx !== undefined) return textMeasureCtx;
  if (typeof window === 'undefined' || typeof createEl !== 'function') {
    textMeasureCtx = null;
    return null;
  }
  try {
    const c = createEl('canvas');
    textMeasureCtx = c.getContext('2d');
  } catch {
    textMeasureCtx = null;
  }
  return textMeasureCtx;
}

export function getTextBoxGeometry(el: TextElement): TextBoxGeometry {
  const lines = el.text.split('\n');
  const lineHeight = el.fontSize * 1.3;
  const boldMult = el.fontWeight === 'bold' ? 1.07 : 1;
  const boxStyle = el.boxStyle || (el.bgColor ? 'pill' : 'none');
  const padX = boxStyle === 'sticky' || boxStyle === 'callout' ? 12 : boxStyle === 'pill' ? 8 : 4;
  const padY = boxStyle === 'sticky' || boxStyle === 'callout' ? 10 : boxStyle === 'pill' ? 5 : 2;

  let textWidth = 0;
  const mctx = getTextMeasureCtx();
  if (mctx) {
    const fontWeight = el.fontWeight === 'bold' ? '700' : '400';
    const fontStyle = el.fontStyle === 'italic' ? 'italic' : 'normal';
    mctx.font = `${fontStyle} ${fontWeight} ${el.fontSize}px ${resolveCanvasFontFamily(el.fontFamily)}`;
    textWidth = Math.max(16, ...lines.map((line) => mctx.measureText(line || ' ').width));
  } else {
    const maxChars = Math.max(1, ...lines.map((l) => l.length));
    textWidth = Math.max(16, maxChars * el.fontSize * 0.62 * boldMult);
  }

  const width = textWidth + padX * 2;
  const height = lines.length * lineHeight + padY * 2;
  const minX = el.x - padX;
  const minY = el.y - padY;
  const maxX = minX + width;
  const maxY = minY + height;
  const cx = minX + width / 2;
  const cy = minY + height / 2;
  const rotation = el.rotation || 0;

  const corners: [number, number][] = [
    rotatePoint(minX, minY, cx, cy, rotation),
    rotatePoint(maxX, minY, cx, cy, rotation),
    rotatePoint(maxX, maxY, cx, cy, rotation),
    rotatePoint(minX, maxY, cx, cy, rotation),
  ];

  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    textWidth,
    padX,
    padY,
    cx,
    cy,
    rotation,
    corners,
  };
}

export function getTextRotateHandlePos(
  geom: TextBoxGeometry,
  pad: number,
  stemLen: number
): [number, number] {
  return rotatePoint(geom.cx, geom.minY - pad - stemLen, geom.cx, geom.cy, geom.rotation);
}

export interface SelectionFrameGeometry {
  minX: number;
  minY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  rotation: number;
  corners: [number, number][];
  topMid: [number, number];
  rotateHandle: [number, number];
  singleText: TextElement | null;
}

export function getSelectionFrameGeometry(
  selectedEls: CloverElement[],
  invScale = 1
): SelectionFrameGeometry | null {
  if (selectedEls.length === 0) return null;

  let minX: number;
  let minY: number;
  let width: number;
  let height: number;
  let cx: number;
  let cy: number;
  let rotation = 0;
  let singleText: TextElement | null = null;

  const only = selectedEls.length === 1 ? selectedEls[0] : null;
  if (only && only.type === 'text') {
    const geom = getTextBoxGeometry(only);
    minX = geom.minX;
    minY = geom.minY;
    width = geom.width;
    height = geom.height;
    cx = geom.cx;
    cy = geom.cy;
    rotation = geom.rotation;
    singleText = only;
  } else if (
    only &&
    only.type === 'shape' &&
    (only.shape === 'rect' || only.shape === 'ellipse') &&
    only.rotation
  ) {
    const pad = only.strokeWidth / 2 + 2;
    minX = Math.min(only.x1, only.x2) - pad;
    minY = Math.min(only.y1, only.y2) - pad;
    width = Math.abs(only.x2 - only.x1) + pad * 2;
    height = Math.abs(only.y2 - only.y1) + pad * 2;
    cx = (only.x1 + only.x2) / 2;
    cy = (only.y1 + only.y2) / 2;
    rotation = only.rotation;
  } else if (only && only.type === 'image') {
    minX = only.x;
    minY = only.y;
    width = only.width;
    height = only.height;
    cx = only.x + only.width / 2;
    cy = only.y + only.height / 2;
    rotation = only.rotation || 0;
  } else {
    const bounds = getSelectionBounds(selectedEls);
    if (!bounds) return null;
    minX = bounds.minX;
    minY = bounds.minY;
    width = bounds.maxX - bounds.minX;
    height = bounds.maxY - bounds.minY;
    cx = (bounds.minX + bounds.maxX) / 2;
    cy = (bounds.minY + bounds.maxY) / 2;
  }

  const pad = 6 * invScale;
  const stemLen = 24 * invScale;
  const bx = minX - pad;
  const by = minY - pad;
  const bw = width + pad * 2;
  const bh = height + pad * 2;

  return {
    minX: bx,
    minY: by,
    width: bw,
    height: bh,
    cx,
    cy,
    rotation,
    corners: [
      rotatePoint(bx, by, cx, cy, rotation),
      rotatePoint(bx + bw, by, cx, cy, rotation),
      rotatePoint(bx + bw, by + bh, cx, cy, rotation),
      rotatePoint(bx, by + bh, cx, cy, rotation),
    ],
    topMid: rotatePoint(cx, by, cx, cy, rotation),
    rotateHandle: rotatePoint(cx, by - stemLen, cx, cy, rotation),
    singleText,
  };
}

export function getStrokeOptionsForPen(
  penType: PenType,
  size: number,
  simulatePressure: boolean
): StrokeOptions {
  switch (penType) {
    case 'ballpoint':
      return {
        size,
        thinning: 0.15,
        smoothing: 0.5,
        streamline: 0.45,
        simulatePressure,
        start: { cap: true, taper: 0 },
        end: { cap: true, taper: 0 },
      };
    case 'pencil':
      return {
        size: size * 1.12,
        thinning: 0.55,
        smoothing: 0.24,
        streamline: 0.22,
        simulatePressure,
        start: { cap: true, taper: 3 },
        end: { cap: true, taper: 5 },
      };
    case 'highlighter':
      return {
        size: size * 2.4,
        thinning: 0.05,
        smoothing: 0.65,
        streamline: 0.6,
        simulatePressure: false,
        start: { cap: false, taper: 0 },
        end: { cap: false, taper: 0 },
      };
    case 'ink':
    default:
      return {
        size,
        thinning: 0.65,
        smoothing: 0.5,
        streamline: 0.5,
        simulatePressure,
        start: { cap: true, taper: 6 },
        end: { cap: true, taper: 8 },
      };
  }
}

export function computeAverageTilt(points: PointTuple[]): number {
  if (points.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < points.length; i++) {
    const t = points[i][3];
    if (typeof t === 'number' && t > 0) {
      sum += t;
      count++;
    }
  }
  return count > 0 ? Math.min(1, sum / count) : 0;
}

export function getEffectiveStrokeOptions(
  el: Pick<StrokeElement, 'penType' | 'size' | 'simulatePressure' | 'points'>
): { options: StrokeOptions; avgTilt: number } {
  const opts = getStrokeOptionsForPen(el.penType, el.size, el.simulatePressure);
  const avgTilt = el.penType === 'pencil' ? computeAverageTilt(el.points) : 0;
  const options =
    el.penType === 'pencil' && avgTilt > 0.15
      ? { ...opts, size: (opts.size || el.size) * (1 + avgTilt * 0.95) }
      : opts;
  return { options, avgTilt };
}

export function getSvgPathFromStroke(stroke: number[][]): string {
  if (stroke.length === 0) return '';
  if (stroke.length === 1) {
    const [x, y] = stroke[0];
    return `M ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  }

  const d: string[] = [
    `M ${stroke[0][0].toFixed(2)} ${stroke[0][1].toFixed(2)}`,
    'Q',
  ];

  for (let i = 0; i < stroke.length; i++) {
    const [x0, y0] = stroke[i];
    const [x1, y1] = stroke[(i + 1) % stroke.length];
    const mx = ((x0 + x1) / 2).toFixed(2);
    const my = ((y0 + y1) / 2).toFixed(2);
    d.push(`${x0.toFixed(2)} ${y0.toFixed(2)} ${mx} ${my}`);
  }

  d.push('Z');
  return d.join(' ');
}

function perpendicularDistance(
  point: PointTuple,
  lineStart: PointTuple,
  lineEnd: PointTuple
): number {
  const dx = lineEnd[0] - lineStart[0];
  const dy = lineEnd[1] - lineStart[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(point[0] - lineStart[0], point[1] - lineStart[1]);
  }
  const num = Math.abs(
    dy * point[0] - dx * point[1] + lineEnd[0] * lineStart[1] - lineEnd[1] * lineStart[0]
  );
  return num / Math.sqrt(lenSq);
}

/**
 * Ramer-Douglas-Peucker simplification preserving original pressure values.
 */
export function simplifyPoints(points: PointTuple[], tolerance: number): PointTuple[] {
  if (tolerance <= 0 || points.length <= 2) {
    return points.slice();
  }

  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;

  for (let i = 1; i < end; i++) {
    const dist = perpendicularDistance(points[i], points[0], points[end]);
    if (dist > maxDist) {
      index = i;
      maxDist = dist;
    }
  }

  if (maxDist > tolerance) {
    const left = simplifyPoints(points.slice(0, index + 1), tolerance);
    const right = simplifyPoints(points.slice(index), tolerance);
    return left.slice(0, -1).concat(right);
  }

  return [points[0], points[end]];
}

/**
 * Ruler-straight highlighter snap: if a highlighter stroke is mostly straight,
 * snaps it into a clean multi-point line (and levels near-horizontal/vertical lines).
 */
export function straightenHighlighterPoints(points: PointTuple[]): PointTuple[] {
  if (points.length < 4) return points;

  const start = points[0];
  const end = points[points.length - 1];
  const chord = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (chord < 28) return points;

  let totalLen = 0;
  for (let i = 1; i < points.length; i++) {
    totalLen += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  if (totalLen === 0 || chord / totalLen < 0.84) {
    return points;
  }

  let x1 = start[0];
  let y1 = start[1];
  let x2 = end[0];
  let y2 = end[1];
  const angleDeg = (Math.abs(Math.atan2(y2 - y1, x2 - x1)) * 180) / Math.PI;

  // Snap near-horizontal or near-vertical highlights flat
  if (angleDeg <= 8 || angleDeg >= 172) {
    const avgY = (y1 + y2) / 2;
    y1 = avgY;
    y2 = avgY;
  } else if (Math.abs(angleDeg - 90) <= 8) {
    const avgX = (x1 + x2) / 2;
    x1 = avgX;
    x2 = avgX;
  }

  const steps = Math.max(4, Math.min(20, Math.round(chord / 24)));
  const out: PointTuple[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    out.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0.5]);
  }
  return out;
}

export function distToSegmentSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const l2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  if (l2 === 0) {
    return (px - x1) ** 2 + (py - y1) ** 2;
  }
  let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * (x2 - x1);
  const projY = y1 + t * (y2 - y1);
  return (px - projX) ** 2 + (py - projY) ** 2;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

/**
 * Partial/precision vector eraser: removes points/segments touched by eraserPoints
 * and splits surviving contiguous runs into independent editable StrokeElements.
 */
export function eraseStrokePartially(
  stroke: StrokeElement,
  eraserPoints: [number, number][],
  eraserRadius: number
): StrokeElement[] {
  if (stroke.points.length === 0 || eraserPoints.length === 0) {
    return [stroke];
  }

  const threshold = eraserRadius + (stroke.penType === 'highlighter' ? stroke.size : stroke.size * 0.45);
  const thresholdSq = threshold * threshold;

  // Fast AABB early exit before scanning points/segments
  let eMinX = Infinity;
  let eMinY = Infinity;
  let eMaxX = -Infinity;
  let eMaxY = -Infinity;
  for (let i = 0; i < eraserPoints.length; i++) {
    const ex = eraserPoints[i][0];
    const ey = eraserPoints[i][1];
    if (ex < eMinX) eMinX = ex;
    if (ey < eMinY) eMinY = ey;
    if (ex > eMaxX) eMaxX = ex;
    if (ey > eMaxY) eMaxY = ey;
  }
  const sb = getElementBoundsCached(stroke);
  if (
    sb.maxX < eMinX - threshold ||
    sb.minX > eMaxX + threshold ||
    sb.maxY < eMinY - threshold ||
    sb.minY > eMaxY + threshold
  ) {
    return [stroke];
  }

  const isPointErased = (pt: PointTuple): boolean => {
    for (let i = 0; i < eraserPoints.length; i++) {
      const [ex1, ey1] = eraserPoints[i];
      if (i === 0) {
        if ((pt[0] - ex1) ** 2 + (pt[1] - ey1) ** 2 <= thresholdSq) return true;
      } else {
        const [ex0, ey0] = eraserPoints[i - 1];
        if (distToSegmentSq(pt[0], pt[1], ex0, ey0, ex1, ey1) <= thresholdSq) return true;
      }
    }
    return false;
  };

  const doesSegmentCrossEraser = (p0: PointTuple, p1: PointTuple): boolean => {
    for (let i = 0; i < eraserPoints.length; i++) {
      const [ex1, ey1] = eraserPoints[i];
      if (distToSegmentSq(ex1, ey1, p0[0], p0[1], p1[0], p1[1]) <= thresholdSq) {
        return true;
      }
      if (i > 0) {
        const [ex0, ey0] = eraserPoints[i - 1];
        if (segmentsIntersect(p0[0], p0[1], p1[0], p1[1], ex0, ey0, ex1, ey1)) {
          return true;
        }
      }
    }
    return false;
  };

  const runs: PointTuple[][] = [];
  let currentRun: PointTuple[] = [];
  let anyRemoved = false;

  for (let i = 0; i < stroke.points.length; i++) {
    const pt = stroke.points[i];
    if (isPointErased(pt)) {
      anyRemoved = true;
      if (currentRun.length > 0) {
        runs.push(currentRun);
        currentRun = [];
      }
      continue;
    }

    if (currentRun.length > 0) {
      const prev = currentRun[currentRun.length - 1];
      if (doesSegmentCrossEraser(prev, pt)) {
        anyRemoved = true;
        runs.push(currentRun);
        currentRun = [pt];
        continue;
      }
    }
    currentRun.push(pt);
  }

  if (currentRun.length > 0) {
    runs.push(currentRun);
  }

  if (!anyRemoved) {
    return [stroke];
  }

  const wasSingleDot = stroke.points.length === 1;
  const surviving = runs.filter((run) => (wasSingleDot ? run.length >= 1 : run.length >= 2));

  return surviving.map((points, idx) => ({
    ...stroke,
    id: idx === 0 && surviving.length === 1 ? stroke.id : generateId(),
    points,
  }));
}

export function getElementBounds(el: CloverElement): Bounds {
  switch (el.type) {
    case 'stroke': {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const pad = (el.penType === 'highlighter' ? el.size * 2.4 : el.size) * 0.55;
      for (const [x, y] of el.points) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      if (!Number.isFinite(minX)) {
        return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      }
      return {
        minX: minX - pad,
        minY: minY - pad,
        maxX: maxX + pad,
        maxY: maxY + pad,
      };
    }
    case 'shape': {
      const pad = el.strokeWidth / 2 + (el.shape === 'arrow' ? 12 : 2);
      const sx1 = Math.min(el.x1, el.x2) - pad;
      const sy1 = Math.min(el.y1, el.y2) - pad;
      const sx2 = Math.max(el.x1, el.x2) + pad;
      const sy2 = Math.max(el.y1, el.y2) + pad;
      if (!el.rotation || el.shape === 'line' || el.shape === 'arrow') {
        return { minX: sx1, minY: sy1, maxX: sx2, maxY: sy2 };
      }
      const cx = (el.x1 + el.x2) / 2;
      const cy = (el.y1 + el.y2) / 2;
      const rotCorners = [
        rotatePoint(sx1, sy1, cx, cy, el.rotation),
        rotatePoint(sx2, sy1, cx, cy, el.rotation),
        rotatePoint(sx2, sy2, cx, cy, el.rotation),
        rotatePoint(sx1, sy2, cx, cy, el.rotation),
      ];
      return {
        minX: Math.min(...rotCorners.map((c) => c[0])),
        minY: Math.min(...rotCorners.map((c) => c[1])),
        maxX: Math.max(...rotCorners.map((c) => c[0])),
        maxY: Math.max(...rotCorners.map((c) => c[1])),
      };
    }
    case 'badge':
      return {
        minX: el.x - el.radius,
        minY: el.y - el.radius,
        maxX: el.x + el.radius,
        maxY: el.y + el.radius,
      };
    case 'text': {
      const g = getTextBoxGeometry(el);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [cx, cy] of g.corners) {
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;
      }
      return { minX, minY, maxX, maxY };
    }
    case 'redact':
      return {
        minX: Math.min(el.x, el.x + el.width),
        minY: Math.min(el.y, el.y + el.height),
        maxX: Math.max(el.x, el.x + el.width),
        maxY: Math.max(el.y, el.y + el.height),
      };
    case 'image': {
      const ix1 = Math.min(el.x, el.x + el.width);
      const iy1 = Math.min(el.y, el.y + el.height);
      const ix2 = Math.max(el.x, el.x + el.width);
      const iy2 = Math.max(el.y, el.y + el.height);
      if (!el.rotation) {
        return { minX: ix1, minY: iy1, maxX: ix2, maxY: iy2 };
      }
      const cx = (ix1 + ix2) / 2;
      const cy = (iy1 + iy2) / 2;
      const rotCorners = [
        rotatePoint(ix1, iy1, cx, cy, el.rotation),
        rotatePoint(ix2, iy1, cx, cy, el.rotation),
        rotatePoint(ix2, iy2, cx, cy, el.rotation),
        rotatePoint(ix1, iy2, cx, cy, el.rotation),
      ];
      return {
        minX: Math.min(...rotCorners.map((c) => c[0])),
        minY: Math.min(...rotCorners.map((c) => c[1])),
        maxX: Math.max(...rotCorners.map((c) => c[0])),
        maxY: Math.max(...rotCorners.map((c) => c[1])),
      };
    }
  }
}

const elementBoundsCache = new WeakMap<CloverElement, { ptsLen: number; bounds: Bounds }>();

export function getElementBoundsCached(el: CloverElement): Bounds {
  const ptsLen = el.type === 'stroke' ? el.points.length : 0;
  const cached = elementBoundsCache.get(el);
  if (cached && cached.ptsLen === ptsLen) {
    return cached.bounds;
  }
  const bounds = getElementBounds(el);
  elementBoundsCache.set(el, { ptsLen, bounds });
  return bounds;
}

export function getSelectionBounds(elements: CloverElement[]): Bounds | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const b = getElementBoundsCached(el);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

export function hitTestElement(el: CloverElement, x: number, y: number, radius = 10): boolean {
  switch (el.type) {
    case 'stroke': {
      const b = getElementBoundsCached(el);
      if (
        x < b.minX - radius ||
        x > b.maxX + radius ||
        y < b.minY - radius ||
        y > b.maxY + radius
      ) {
        return false;
      }
      const r = radius + (el.penType === 'highlighter' ? el.size : el.size * 0.5);
      const rSq = r * r;
      if (el.points.length === 1) {
        return (x - el.points[0][0]) ** 2 + (y - el.points[0][1]) ** 2 <= rSq;
      }
      for (let i = 1; i < el.points.length; i++) {
        const [x0, y0] = el.points[i - 1];
        const [x1, y1] = el.points[i];
        if (distToSegmentSq(x, y, x0, y0, x1, y1) <= rSq) {
          return true;
        }
      }
      return false;
    }
    case 'shape': {
      const r = radius + el.strokeWidth / 2;
      if (el.shape === 'line' || el.shape === 'arrow') {
        return distToSegmentSq(x, y, el.x1, el.y1, el.x2, el.y2) <= r * r;
      }
      const minX = Math.min(el.x1, el.x2);
      const maxX = Math.max(el.x1, el.x2);
      const minY = Math.min(el.y1, el.y2);
      const maxY = Math.max(el.y1, el.y2);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const [lx, ly] = el.rotation ? rotatePoint(x, y, cx, cy, -el.rotation) : [x, y];
      if (el.shape === 'rect') {
        const nearOuter = lx >= minX - r && lx <= maxX + r && ly >= minY - r && ly <= maxY + r;
        if (!nearOuter) return false;
        if (el.fillColor) return true;
        const strictlyInside = lx > minX + r && lx < maxX - r && ly > minY + r && ly < maxY - r;
        return !strictlyInside;
      }
      // ellipse
      const rx = Math.max(1, (maxX - minX) / 2);
      const ry = Math.max(1, (maxY - minY) / 2);
      const norm = ((lx - cx) / (rx + r)) ** 2 + ((ly - cy) / (ry + r)) ** 2;
      if (norm > 1) return false;
      if (el.fillColor) return true;
      const innerRx = Math.max(0, rx - r);
      const innerRy = Math.max(0, ry - r);
      if (innerRx <= 0 || innerRy <= 0) return true;
      const innerNorm = ((lx - cx) / innerRx) ** 2 + ((ly - cy) / innerRy) ** 2;
      return innerNorm >= 1;
    }
    case 'badge':
      return (x - el.x) ** 2 + (y - el.y) ** 2 <= (el.radius + radius) ** 2;
    case 'text': {
      const g = getTextBoxGeometry(el);
      const [lx, ly] = rotatePoint(x, y, g.cx, g.cy, -g.rotation);
      return (
        lx >= g.minX - radius &&
        lx <= g.maxX + radius &&
        ly >= g.minY - radius &&
        ly <= g.maxY + radius
      );
    }
    case 'redact': {
      const b = getElementBounds(el);
      return x >= b.minX - radius && x <= b.maxX + radius && y >= b.minY - radius && y <= b.maxY + radius;
    }
    case 'image': {
      const ix1 = Math.min(el.x, el.x + el.width);
      const iy1 = Math.min(el.y, el.y + el.height);
      const ix2 = Math.max(el.x, el.x + el.width);
      const iy2 = Math.max(el.y, el.y + el.height);
      const cx = (ix1 + ix2) / 2;
      const cy = (iy1 + iy2) / 2;
      const [lx, ly] = el.rotation ? rotatePoint(x, y, cx, cy, -el.rotation) : [x, y];
      return lx >= ix1 - radius && lx <= ix2 + radius && ly >= iy1 - radius && ly <= iy2 + radius;
    }
  }
}

export function pointInPolygon(x: number, y: number, polygon: [number, number][]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function selectElementsInLasso(
  elements: CloverElement[],
  polygon: [number, number][]
): string[] {
  if (polygon.length < 3) return [];
  const selected: string[] = [];

  for (const el of elements) {
    if (el.type === 'stroke') {
      if (el.points.some(([px, py]) => pointInPolygon(px, py, polygon))) {
        selected.push(el.id);
      }
      continue;
    }
    const b = getElementBounds(el);
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const samplePoints: [number, number][] = [
      [cx, cy],
      [b.minX, b.minY],
      [b.maxX, b.minY],
      [b.maxX, b.maxY],
      [b.minX, b.maxY],
    ];
    if (samplePoints.some(([px, py]) => pointInPolygon(px, py, polygon))) {
      selected.push(el.id);
    }
  }

  return selected;
}

export function translateElement(el: CloverElement, dx: number, dy: number): CloverElement {
  switch (el.type) {
    case 'stroke':
      return {
        ...el,
        points: el.points.map((pt) =>
          pt.length >= 4
            ? ([pt[0] + dx, pt[1] + dy, pt[2], pt[3]!] as PointTuple)
            : ([pt[0] + dx, pt[1] + dy, pt[2]] as PointTuple)
        ),
      };
    case 'shape':
      return {
        ...el,
        x1: el.x1 + dx,
        y1: el.y1 + dy,
        x2: el.x2 + dx,
        y2: el.y2 + dy,
      };
    case 'badge':
    case 'text':
    case 'redact':
    case 'image':
      return {
        ...el,
        x: el.x + dx,
        y: el.y + dy,
      };
  }
}

export function scaleElement(
  el: CloverElement,
  originX: number,
  originY: number,
  scaleX: number,
  scaleY: number
): CloverElement {
  const avgScale = (Math.abs(scaleX) + Math.abs(scaleY)) / 2;
  switch (el.type) {
    case 'stroke':
      return {
        ...el,
        size: Math.max(1, el.size * avgScale),
        points: el.points.map((pt) =>
          pt.length >= 4
            ? ([
                originX + (pt[0] - originX) * scaleX,
                originY + (pt[1] - originY) * scaleY,
                pt[2],
                pt[3]!,
              ] as PointTuple)
            : ([
                originX + (pt[0] - originX) * scaleX,
                originY + (pt[1] - originY) * scaleY,
                pt[2],
              ] as PointTuple)
        ),
      };
    case 'shape':
      return {
        ...el,
        strokeWidth: Math.max(1, el.strokeWidth * avgScale),
        x1: originX + (el.x1 - originX) * scaleX,
        y1: originY + (el.y1 - originY) * scaleY,
        x2: originX + (el.x2 - originX) * scaleX,
        y2: originY + (el.y2 - originY) * scaleY,
      };
    case 'badge':
      return {
        ...el,
        x: originX + (el.x - originX) * scaleX,
        y: originY + (el.y - originY) * scaleY,
        radius: Math.max(8, el.radius * avgScale),
      };
    case 'text':
      return {
        ...el,
        x: originX + (el.x - originX) * scaleX,
        y: originY + (el.y - originY) * scaleY,
        fontSize: Math.max(8, el.fontSize * avgScale),
      };
    case 'redact':
      return {
        ...el,
        x: originX + (el.x - originX) * scaleX,
        y: originY + (el.y - originY) * scaleY,
        width: el.width * scaleX,
        height: el.height * scaleY,
      };
    case 'image':
      return {
        ...el,
        x: originX + (el.x - originX) * scaleX,
        y: originY + (el.y - originY) * scaleY,
        width: Math.max(16, el.width * scaleX),
        height: Math.max(16, el.height * scaleY),
      };
  }
}

export function rotateElement(
  el: CloverElement,
  originX: number,
  originY: number,
  deltaRad: number
): CloverElement {
  if (!deltaRad) return el;

  switch (el.type) {
    case 'stroke':
      return {
        ...el,
        points: el.points.map((pt) => {
          const [rx, ry] = rotatePoint(pt[0], pt[1], originX, originY, deltaRad);
          return pt.length >= 4
            ? ([rx, ry, pt[2], pt[3]!] as PointTuple)
            : ([rx, ry, pt[2]] as PointTuple);
        }),
      };
    case 'shape': {
      if (el.shape === 'line' || el.shape === 'arrow') {
        const [nx1, ny1] = rotatePoint(el.x1, el.y1, originX, originY, deltaRad);
        const [nx2, ny2] = rotatePoint(el.x2, el.y2, originX, originY, deltaRad);
        return { ...el, x1: nx1, y1: ny1, x2: nx2, y2: ny2 };
      }
      const oldCx = (el.x1 + el.x2) / 2;
      const oldCy = (el.y1 + el.y2) / 2;
      const [newCx, newCy] = rotatePoint(oldCx, oldCy, originX, originY, deltaRad);
      const dx = newCx - oldCx;
      const dy = newCy - oldCy;
      return {
        ...el,
        x1: el.x1 + dx,
        y1: el.y1 + dy,
        x2: el.x2 + dx,
        y2: el.y2 + dy,
        rotation: (el.rotation || 0) + deltaRad,
      };
    }
    case 'badge': {
      const [nx, ny] = rotatePoint(el.x, el.y, originX, originY, deltaRad);
      return { ...el, x: nx, y: ny };
    }
    case 'text': {
      const geom = getTextBoxGeometry(el);
      const [newCx, newCy] = rotatePoint(geom.cx, geom.cy, originX, originY, deltaRad);
      return {
        ...el,
        x: el.x + (newCx - geom.cx),
        y: el.y + (newCy - geom.cy),
        rotation: (el.rotation || 0) + deltaRad,
      };
    }
    case 'redact': {
      const oldCx = el.x + el.width / 2;
      const oldCy = el.y + el.height / 2;
      const [newCx, newCy] = rotatePoint(oldCx, oldCy, originX, originY, deltaRad);
      const isQuarterTurn = Math.abs(Math.abs(deltaRad) - Math.PI / 2) < 1e-3;
      const nextW = isQuarterTurn ? el.height : el.width;
      const nextH = isQuarterTurn ? el.width : el.height;
      return {
        ...el,
        x: newCx - nextW / 2,
        y: newCy - nextH / 2,
        width: nextW,
        height: nextH,
      };
    }
    case 'image': {
      const oldCx = el.x + el.width / 2;
      const oldCy = el.y + el.height / 2;
      const [newCx, newCy] = rotatePoint(oldCx, oldCy, originX, originY, deltaRad);
      return {
        ...el,
        x: el.x + (newCx - oldCx),
        y: el.y + (newCy - oldCy),
        rotation: (el.rotation || 0) + deltaRad,
      };
    }
  }
}

export function recolorElement(el: CloverElement, color: string): CloverElement {
  if (el.type === 'redact') {
    return el.mode === 'solid' ? { ...el, color } : el;
  }
  if (el.type === 'image') {
    return el;
  }
  return { ...el, color };
}

export function cloneElement(el: CloverElement, offsetX = 16, offsetY = 16): CloverElement {
  const translated = translateElement(el, offsetX, offsetY);
  return {
    ...translated,
    id: generateId(),
  };
}

/**
 * Rotates a document (note or image-annotation) by +90° or -90°, keeping base image,
 * margins, and all elements aligned in the rotated coordinate frame.
 */
export function rotateDocument90(
  doc: CloverInkDocument,
  delta: 90 | -90
): CloverInkDocument {
  const oldW = doc.margins.left + doc.width + doc.margins.right;
  const oldH = doc.margins.top + doc.height + doc.margins.bottom;
  const newW = oldH;
  const newH = oldW;
  const rad = (delta * Math.PI) / 180;
  const shiftX = (newW - oldW) / 2;
  const shiftY = (newH - oldH) / 2;

  const rotatedElements = doc.elements.map((el) =>
    translateElement(rotateElement(el, oldW / 2, oldH / 2, rad), shiftX, shiftY)
  );

  if (doc.kind === 'image-annotation') {
    const nextRot = (((doc.imageRotation || 0) + delta + 360) % 360) as 0 | 90 | 180 | 270;
    const nextMargins: Margins =
      delta === 90
        ? {
            top: doc.margins.left,
            right: doc.margins.top,
            bottom: doc.margins.right,
            left: doc.margins.bottom,
          }
        : {
            top: doc.margins.right,
            right: doc.margins.bottom,
            bottom: doc.margins.left,
            left: doc.margins.top,
          };
    const nextDoc: CloverInkDocument = {
      ...doc,
      imageRotation: nextRot,
      width: doc.height,
      height: doc.width,
      margins: nextMargins,
      elements: rotatedElements,
    };
    delete nextDoc.crop;
    return nextDoc;
  }

  const nextDoc: CloverInkDocument = {
    ...doc,
    width: doc.height,
    height: doc.width,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    elements: rotatedElements,
  };
  delete nextDoc.crop;
  return nextDoc;
}

export function flipElement(
  el: CloverElement,
  axis: 'x' | 'y',
  totalW: number,
  totalH: number
): CloverElement {
  const fx = (x: number) => (axis === 'x' ? totalW - x : x);
  const fy = (y: number) => (axis === 'y' ? totalH - y : y);

  switch (el.type) {
    case 'stroke':
      return {
        ...el,
        points: el.points.map((pt) =>
          pt.length >= 4
            ? ([fx(pt[0]), fy(pt[1]), pt[2], pt[3]!] as PointTuple)
            : ([fx(pt[0]), fy(pt[1]), pt[2]] as PointTuple)
        ),
      };
    case 'shape':
      if (el.shape === 'line' || el.shape === 'arrow') {
        return {
          ...el,
          x1: fx(el.x1),
          y1: fy(el.y1),
          x2: fx(el.x2),
          y2: fy(el.y2),
        };
      }
      return {
        ...el,
        x1: fx(el.x1),
        y1: fy(el.y1),
        x2: fx(el.x2),
        y2: fy(el.y2),
        rotation: el.rotation ? -el.rotation : 0,
      };
    case 'badge':
      return { ...el, x: fx(el.x), y: fy(el.y) };
    case 'text': {
      const geom = getTextBoxGeometry(el);
      const newCx = fx(geom.cx);
      const newCy = fy(geom.cy);
      return {
        ...el,
        x: el.x + (newCx - geom.cx),
        y: el.y + (newCy - geom.cy),
        rotation: el.rotation ? -el.rotation : 0,
      };
    }
    case 'redact':
      return {
        ...el,
        x: axis === 'x' ? totalW - (el.x + el.width) : el.x,
        y: axis === 'y' ? totalH - (el.y + el.height) : el.y,
      };
    case 'image':
      return {
        ...el,
        x: axis === 'x' ? totalW - (el.x + el.width) : el.x,
        y: axis === 'y' ? totalH - (el.y + el.height) : el.y,
        rotation: el.rotation ? -el.rotation : 0,
      };
  }
}

export function flipDocument(doc: CloverInkDocument, axis: 'x' | 'y'): CloverInkDocument {
  const totalW = doc.margins.left + doc.width + doc.margins.right;
  const totalH = doc.margins.top + doc.height + doc.margins.bottom;
  const flippedElements = doc.elements.map((el) => flipElement(el, axis, totalW, totalH));
  const nextMargins: Margins =
    axis === 'x'
      ? { ...doc.margins, left: doc.margins.right, right: doc.margins.left }
      : { ...doc.margins, top: doc.margins.bottom, bottom: doc.margins.top };
  const nextCrop: CropRect | undefined = doc.crop
    ? {
        x: axis === 'x' ? Math.max(0, totalW - (doc.crop.x + doc.crop.width)) : doc.crop.x,
        y: axis === 'y' ? Math.max(0, totalH - (doc.crop.y + doc.crop.height)) : doc.crop.y,
        width: doc.crop.width,
        height: doc.crop.height,
      }
    : undefined;

  if (doc.kind === 'image-annotation') {
    const rot = doc.imageRotation || 0;
    const toggleLocalX = rot === 90 || rot === 270 ? axis === 'y' : axis === 'x';
    const nextDoc: CloverInkDocument = {
      ...doc,
      flipX: toggleLocalX ? !doc.flipX : Boolean(doc.flipX),
      flipY: toggleLocalX ? Boolean(doc.flipY) : !doc.flipY,
      margins: nextMargins,
      elements: flippedElements,
    };
    if (nextCrop) nextDoc.crop = nextCrop;
    return nextDoc;
  }

  const nextDoc: CloverInkDocument = {
    ...doc,
    margins: nextMargins,
    elements: flippedElements,
  };
  if (nextCrop) nextDoc.crop = nextCrop;
  return nextDoc;
}

export function reorderElements(
  elements: readonly CloverElement[],
  selectedIds: Set<string>,
  direction: 'front' | 'back'
): CloverElement[] {
  const selected: CloverElement[] = [];
  const rest: CloverElement[] = [];
  for (const el of elements) {
    if (selectedIds.has(el.id)) {
      selected.push(el);
    } else {
      rest.push(el);
    }
  }
  return direction === 'front' ? [...rest, ...selected] : [...selected, ...rest];
}
