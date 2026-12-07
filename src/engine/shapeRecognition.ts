import { CloverElement, PointTuple, ScribbleSensitivity, ShapeElement, generateId } from '../types';
import { getElementBounds, hitTestElement } from './geometry';

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

function pointToLineDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const len = dist(ax, ay, bx, by);
  if (len === 0) return dist(px, py, ax, ay);
  return Math.abs((by - ay) * px - (bx - ax) * py + bx * ay - by * ax) / len;
}

function pathLength(points: PointTuple[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    sum += dist(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return sum;
}

function tryRecognizeArrow(
  points: PointTuple[],
  color: string,
  strokeWidth: number
): ShapeElement | null {
  if (points.length < 10) return null;

  const start = points[0];
  let apexIdx = -1;
  let maxDistFromStart = 0;

  // Look for the farthest vertex in the second half of the stroke (single-stroke arrow tip)
  const searchStart = Math.floor(points.length * 0.45);
  for (let i = searchStart; i < points.length - 2; i++) {
    const d = dist(start[0], start[1], points[i][0], points[i][1]);
    if (d > maxDistFromStart) {
      maxDistFromStart = d;
      apexIdx = i;
    }
  }

  if (apexIdx < 4 || maxDistFromStart < 40) return null;

  const apex = points[apexIdx];
  const shaft = points.slice(0, apexIdx + 1);
  const tail = points.slice(apexIdx);
  const shaftLen = pathLength(shaft);
  const tailLen = pathLength(tail);

  if (shaftLen === 0 || maxDistFromStart / shaftLen < 0.9) return null;
  if (tailLen < 12 || tailLen > maxDistFromStart * 0.55) return null;

  // Verify shaft points lie close to start -> apex
  let maxShaftDev = 0;
  for (const p of shaft) {
    const dev = pointToLineDist(p[0], p[1], start[0], start[1], apex[0], apex[1]);
    if (dev > maxShaftDev) maxShaftDev = dev;
  }
  if (maxShaftDev > Math.max(12, maxDistFromStart * 0.08)) return null;

  // Verify tail turns backward from the shaft direction (forms arrowhead barb)
  const end = points[points.length - 1];
  const sdx = (apex[0] - start[0]) / maxDistFromStart;
  const sdy = (apex[1] - start[1]) / maxDistFromStart;
  const tdx = end[0] - apex[0];
  const tdy = end[1] - apex[1];
  const tNorm = Math.hypot(tdx, tdy);
  if (tNorm < 10) return null;

  const dot = (sdx * tdx + sdy * tdy) / tNorm;
  // Angle between shaft forward vector and barb should point noticeably backwards
  if (dot > -0.25) return null;

  return {
    id: generateId(),
    type: 'shape',
    shape: 'arrow',
    color,
    strokeWidth,
    x1: start[0],
    y1: start[1],
    x2: apex[0],
    y2: apex[1],
  };
}

/**
 * Recognizes rough freehand strokes into clean vector shapes (line, arrow, ellipse, rect)
 * when the user draws and holds still. Returns null for regular handwriting.
 */
export function recognizeSmartShape(
  points: PointTuple[],
  color: string,
  strokeWidth: number
): ShapeElement | null {
  if (points.length < 8) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  const diag = Math.hypot(bboxW, bboxH);
  if (diag < 32) return null;

  const start = points[0];
  const end = points[points.length - 1];
  const chord = dist(start[0], start[1], end[0], end[1]);
  const totalLen = pathLength(points);
  if (totalLen === 0) return null;

  // 1. Straight line
  if (chord >= 30 && chord / totalLen >= 0.9) {
    let maxDev = 0;
    for (const p of points) {
      const d = pointToLineDist(p[0], p[1], start[0], start[1], end[0], end[1]);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev <= Math.max(12, chord * 0.08)) {
      return {
        id: generateId(),
        type: 'shape',
        shape: 'line',
        color,
        strokeWidth,
        x1: start[0],
        y1: start[1],
        x2: end[0],
        y2: end[1],
      };
    }
  }

  // 2. Single-stroke arrow
  const arrow = tryRecognizeArrow(points, color, strokeWidth);
  if (arrow) return arrow;

  // 3. Closed shapes (ellipse vs rectangle)
  const isClosed = chord <= Math.max(36, diag * 0.28);
  if (!isClosed || bboxW < 24 || bboxH < 24) {
    return null;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rx = bboxW / 2;
  const ry = bboxH / 2;

  let ellipseErrSum = 0;
  let rectErrSum = 0;
  let nearLeft = false;
  let nearRight = false;
  let nearTop = false;
  let nearBottom = false;
  const edgeTol = Math.max(14, Math.min(bboxW, bboxH) * 0.22);

  for (const [x, y] of points) {
    const normR = Math.hypot((x - cx) / rx, (y - cy) / ry);
    ellipseErrSum += Math.abs(normR - 1);

    const dLeft = Math.abs(x - minX);
    const dRight = Math.abs(x - maxX);
    const dTop = Math.abs(y - minY);
    const dBottom = Math.abs(y - maxY);
    const minEdge = Math.min(dLeft, dRight, dTop, dBottom);
    rectErrSum += minEdge;

    if (dLeft <= edgeTol) nearLeft = true;
    if (dRight <= edgeTol) nearRight = true;
    if (dTop <= edgeTol) nearTop = true;
    if (dBottom <= edgeTol) nearBottom = true;
  }

  const meanEllipseErr = ellipseErrSum / points.length;
  const meanRectErr = rectErrSum / points.length;
  const edgesVisited = [nearLeft, nearRight, nearTop, nearBottom].filter(Boolean).length;

  // Normalized rect error relative to half-diagonal
  const normRectErr = meanRectErr / (diag * 0.5);

  if (meanEllipseErr < 0.24 && meanEllipseErr < normRectErr * 1.15) {
    return {
      id: generateId(),
      type: 'shape',
      shape: 'ellipse',
      color,
      strokeWidth,
      x1: minX,
      y1: minY,
      x2: maxX,
      y2: maxY,
    };
  }

  if (edgesVisited >= 3 && meanRectErr < Math.max(14, diag * 0.08)) {
    return {
      id: generateId(),
      type: 'shape',
      shape: 'rect',
      color,
      strokeWidth,
      x1: minX,
      y1: minY,
      x2: maxX,
      y2: maxY,
    };
  }

  return null;
}

export interface ScribbleGestureOptions {
  sensitivity?: ScribbleSensitivity;
  viewportScale?: number;
}

interface ScribbleLeg {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  midX: number;
  midY: number;
  dx: number;
  dy: number;
  length: number;
}

function buildScribbleLeg(pts: PointTuple[]): ScribbleLeg {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dx = Math.abs(last[0] - first[0]);
  const dy = Math.abs(last[1] - first[1]);
  return {
    minX,
    minY,
    maxX,
    maxY,
    midX: (minX + maxX) / 2,
    midY: (minY + maxY) / 2,
    dx: Math.max(dx, maxX - minX),
    dy: Math.max(dy, maxY - minY),
    length: pathLength(pts),
  };
}

/**
 * Detects a deliberate back-and-forth scribble gesture over existing ink
 * while rejecting cursive handwriting, zigzags, spirals, and normal sketches.
 */
export function isScribbleEraseGesture(
  points: PointTuple[],
  options: ScribbleGestureOptions = {}
): boolean {
  if (points.length < 12) return false;

  const sensitivity: ScribbleSensitivity = options.sensitivity ?? 'strict';
  const invScale = 1 / Math.max(0.25, Math.min(4, options.viewportScale ?? 1));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }

  const bboxW = maxX - minX;
  const bboxH = maxY - minY;
  const diag = Math.hypot(bboxW, bboxH);
  if (diag < 24 * invScale || diag > 550 * invScale) return false;

  const totalLen = pathLength(points);
  const minLenRatio = sensitivity === 'strict' ? 3.2 : 2.5;
  if (totalLen < diag * minLenRatio) return false;

  // Reject progressive writing/waves whose endpoint drifts steadily away from start
  const netDisp = dist(points[0][0], points[0][1], points[points.length - 1][0], points[points.length - 1][1]);
  const maxDriftRatio = sensitivity === 'strict' ? 0.30 : 0.38;
  if (netDisp > totalLen * maxDriftRatio) return false;

  // Sample direction vectors over scaled stride to ignore tiny hand tremor
  const stride = Math.max(6, 10 * invScale);
  const dirs: Array<{ ux: number; uy: number; pointIdx: number }> = [];
  let anchor = points[0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - anchor[0];
    const dy = points[i][1] - anchor[1];
    const d = Math.hypot(dx, dy);
    if (d >= stride) {
      dirs.push({ ux: dx / d, uy: dy / d, pointIdx: i });
      anchor = points[i];
    }
  }

  if (dirs.length < 5) return false;

  const dotThreshold = sensitivity === 'strict' ? -0.72 : -0.60;
  const minReversals = sensitivity === 'strict' ? 4 : 3;

  const splitIndices: number[] = [0];
  let lastRevSample = -1;
  for (let i = 1; i < dirs.length; i++) {
    const prevDot = dirs[i - 1].ux * dirs[i].ux + dirs[i - 1].uy * dirs[i].uy;
    const skipOneDot =
      i >= 2 && lastRevSample < i - 1
        ? dirs[i - 2].ux * dirs[i].ux + dirs[i - 2].uy * dirs[i].uy
        : 1;
    if (prevDot < dotThreshold || skipOneDot < dotThreshold) {
      const turnPtIdx = prevDot < dotThreshold ? dirs[i - 1].pointIdx : dirs[i - 2].pointIdx;
      if (turnPtIdx > splitIndices[splitIndices.length - 1]) {
        splitIndices.push(turnPtIdx);
      }
      lastRevSample = i;
    }
  }
  splitIndices.push(points.length - 1);

  const reversals = splitIndices.length - 2;
  if (reversals < minReversals) return false;

  const legs: ScribbleLeg[] = [];
  for (let k = 0; k < splitIndices.length - 1; k++) {
    const seg = points.slice(splitIndices[k], splitIndices[k + 1] + 1);
    if (seg.length >= 2) {
      const leg = buildScribbleLeg(seg);
      if (leg.length >= stride) {
        legs.push(leg);
      }
    }
  }
  if (legs.length < minReversals + 1) return false;

  // Reject progressive cursive writing where each stroke leg only spans a narrow letter width
  const avgLegLen = legs.reduce((acc, l) => acc + l.length, 0) / legs.length;
  const minLegToDiag = sensitivity === 'strict' ? 0.42 : 0.35;
  if (avgLegLen < diag * minLegToDiag) return false;

  // Reject progressive zigzags whose leg midpoints walk farther than a scratch stays clustered
  let mMinX = Infinity;
  let mMinY = Infinity;
  let mMaxX = -Infinity;
  let mMaxY = -Infinity;
  for (const l of legs) {
    if (l.midX < mMinX) mMinX = l.midX;
    if (l.midY < mMinY) mMinY = l.midY;
    if (l.midX > mMaxX) mMaxX = l.midX;
    if (l.midY > mMaxY) mMaxY = l.midY;
  }
  const midpointDiag = Math.hypot(mMaxX - mMinX, mMaxY - mMinY);
  const maxMidpointDrift = sensitivity === 'strict' ? 0.95 : 1.35;
  if (midpointDiag > avgLegLen * maxMidpointDrift) return false;

  const sumDx = legs.reduce((acc, l) => acc + l.dx, 0);
  const sumDy = legs.reduce((acc, l) => acc + l.dy, 0);
  const useHoriz = sumDx >= sumDy;
  const totalAxisSpan = Math.max(1, useHoriz ? bboxW : bboxH);
  const avgAxisSpan =
    legs.reduce((acc, l) => acc + (useHoriz ? l.maxX - l.minX : l.maxY - l.minY), 0) / legs.length;
  if (avgAxisSpan < totalAxisSpan * 0.38) return false;

  // Verify consecutive legs repeatedly retrace/overlap along the dominant axis
  let overlapCount = 0;
  for (let i = 1; i < legs.length; i++) {
    const a = legs[i - 1];
    const b = legs[i];
    const aMin = useHoriz ? a.minX : a.minY;
    const aMax = useHoriz ? a.maxX : a.maxY;
    const bMin = useHoriz ? b.minX : b.minY;
    const bMax = useHoriz ? b.maxX : b.maxY;
    const inter = Math.max(0, Math.min(aMax, bMax) - Math.max(aMin, bMin));
    const minSpan = Math.max(1, Math.min(aMax - aMin, bMax - bMin));
    if (inter / minSpan >= 0.45) {
      overlapCount++;
    }
  }

  const requiredOverlaps = sensitivity === 'strict' ? 3 : 2;
  return overlapCount >= requiredOverlaps;
}

/**
 * Selects elements genuinely crossed back-and-forth multiple times by a scribble gesture,
 * preventing accidental single-graze erases and protecting pasted/embedded images.
 */
export function findScribbleErasedElementIds(
  elements: readonly CloverElement[],
  scribblePoints: PointTuple[],
  viewportScale = 1,
  sensitivity: ScribbleSensitivity = 'strict'
): Set<string> {
  const hitIds = new Set<string>();
  if (scribblePoints.length === 0 || elements.length === 0) return hitIds;

  const safeScale = Math.max(0.25, viewportScale);
  const hitRadius = (sensitivity === 'strict' ? 8 : 11) / safeScale;
  const minHitSpacing = Math.max(8, 12 / safeScale);
  const smallEnclosedDiag = 32 / safeScale;
  const baseRequiredHits = sensitivity === 'strict' ? 3 : 2;

  let sMinX = Infinity;
  let sMinY = Infinity;
  let sMaxX = -Infinity;
  let sMaxY = -Infinity;
  for (const [px, py] of scribblePoints) {
    if (px < sMinX) sMinX = px;
    if (py < sMinY) sMinY = py;
    if (px > sMaxX) sMaxX = px;
    if (py > sMaxY) sMaxY = py;
  }

  for (const el of elements) {
    if (el.type === 'image') continue;

    const b = getElementBounds(el);
    const overlapsBox =
      b.maxX >= sMinX - hitRadius &&
      b.minX <= sMaxX + hitRadius &&
      b.maxY >= sMinY - hitRadius &&
      b.minY <= sMaxY + hitRadius;
    if (!overlapsBox) continue;

    const elDiag = Math.hypot(b.maxX - b.minX, b.maxY - b.minY);
    const isSmallAndEnclosed =
      elDiag <= smallEnclosedDiag &&
      b.minX >= sMinX - hitRadius &&
      b.maxX <= sMaxX + hitRadius &&
      b.minY >= sMinY - hitRadius &&
      b.maxY <= sMaxY + hitRadius;
    const neededHits = isSmallAndEnclosed ? 1 : baseRequiredHits;

    let hits = 0;
    let lastHitX = 0;
    let lastHitY = 0;
    for (const [px, py] of scribblePoints) {
      if (hits > 0 && Math.hypot(px - lastHitX, py - lastHitY) < minHitSpacing) {
        continue;
      }
      if (hitTestElement(el, px, py, hitRadius)) {
        hits++;
        lastHitX = px;
        lastHitY = py;
        if (hits >= neededHits) {
          hitIds.add(el.id);
          break;
        }
      }
    }
  }

  return hitIds;
}
