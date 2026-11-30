import { PointTuple, ShapeElement, generateId } from '../types';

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

/**
 * Detects a rapid back-and-forth scribble gesture over existing ink so users
 * can erase mistakes without switching tools.
 */
export function isScribbleEraseGesture(points: PointTuple[]): boolean {
  if (points.length < 10) return false;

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

  const diag = Math.hypot(maxX - minX, maxY - minY);
  if (diag < 20 || diag > 500) return false;

  const totalLen = pathLength(points);
  if (totalLen < diag * 2.0) return false;

  // Sample direction vectors over >= 8px strides to ignore tiny pointer jitter
  const dirs: [number, number][] = [];
  let anchor = points[0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - anchor[0];
    const dy = points[i][1] - anchor[1];
    const d = Math.hypot(dx, dy);
    if (d >= 8) {
      dirs.push([dx / d, dy / d]);
      anchor = points[i];
    }
  }

  if (dirs.length < 4) return false;

  let reversals = 0;
  for (let i = 1; i < dirs.length; i++) {
    const dot = dirs[i - 1][0] * dirs[i][0] + dirs[i - 1][1] * dirs[i][1];
    if (dot < -0.45) {
      reversals++;
    }
  }

  return reversals >= 3;
}
