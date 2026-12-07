import { getStroke } from 'perfect-freehand';
import {
  BadgeElement,
  CloverElement,
  CloverInkDocument,
  CropRect,
  ImageElement,
  PaperTemplate,
  RedactElement,
  ShapeElement,
  StrokeElement,
  TextElement,
} from '../types';
import {
  getEffectiveStrokeOptions,
  getSelectionBounds,
  getSelectionFrameGeometry,
  getSvgPathFromStroke,
  getTextBoxGeometry,
  resolveCanvasFontFamily,
} from './geometry';

export interface RenderOverlayOptions {
  selectedIds?: Set<string>;
  editingElementId?: string | null;
  lassoPoints?: [number, number][];
  draftElement?: CloverElement | null;
  cropPreview?: CropRect | null;
  showCropOverlay?: boolean;
  darkModePreview?: boolean;
  showPaperGrid?: boolean;
  showTransparencyGrid?: boolean;
  transparentBackground?: boolean;
  viewportScale?: number;
  onAssetReady?: () => void;
}

export function getDocumentCanvasSize(doc: CloverInkDocument): {
  width: number;
  height: number;
} {
  return {
    width: Math.max(1, doc.margins.left + doc.width + doc.margins.right),
    height: Math.max(1, doc.margins.top + doc.height + doc.margins.bottom),
  };
}

export function adaptColorForDarkPreview(color: string, adapt: boolean): string {
  if (!adapt) return color;
  const norm = color.trim().toLowerCase();
  if (
    norm === '#000000' ||
    norm === '#000' ||
    norm === '#111827' ||
    norm === '#1e293b' ||
    norm === '#0f172a' ||
    norm === 'black'
  ) {
    return '#f1f5f9';
  }
  return color;
}

const strokePathCache = new WeakMap<
  StrokeElement,
  { ptsLen: number; path: Path2D; shadePath?: Path2D; avgTilt: number }
>();
const graphitePatternCache = new Map<string, CanvasPattern>();
const dotPatternCache = new Map<string, CanvasPattern>();
const checkerPatternCache = new Map<string, CanvasPattern>();
const embeddedImageCache = new Map<string, HTMLImageElement>();

function drawTransparencyCheckerboard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  darkMode: boolean
): void {
  const key = darkMode ? 'dark' : 'light';
  let pattern = checkerPatternCache.get(key) || null;
  const tileSize = 16;

  if (!pattern && typeof createEl === 'function') {
    const tile = createEl('canvas');
    tile.width = tileSize * 2;
    tile.height = tileSize * 2;
    const tctx = tile.getContext('2d');
    if (tctx) {
      // Mid-neutral checkerboard so both dark ink and white ink remain legible in editor preview
      const c1 = darkMode ? '#94a3b8' : '#f1f5f9';
      const c2 = darkMode ? '#a3b1c2' : '#e2e8f0';
      tctx.fillStyle = c1;
      tctx.fillRect(0, 0, tileSize * 2, tileSize * 2);
      tctx.fillStyle = c2;
      tctx.fillRect(tileSize, 0, tileSize, tileSize);
      tctx.fillRect(0, tileSize, tileSize, tileSize);
      pattern = ctx.createPattern(tile, 'repeat');
      if (pattern) {
        checkerPatternCache.set(key, pattern);
      }
    }
  }

  ctx.save();
  if (pattern) {
    ctx.fillStyle = pattern;
  } else {
    ctx.fillStyle = darkMode ? '#94a3b8' : '#f1f5f9';
  }
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = darkMode ? 'rgba(226, 232, 240, 0.35)' : 'rgba(15, 23, 42, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
  ctx.restore();
}

function getOrLoadEmbeddedImage(
  dataUrl: string,
  onAssetReady?: () => void
): HTMLImageElement | null {
  if (!dataUrl) return null;
  let img = embeddedImageCache.get(dataUrl);
  if (!img && typeof createEl === 'function') {
    img = createEl('img');
    img.addEventListener(
      'load',
      () => {
        onAssetReady?.();
      },
      { once: true }
    );
    img.src = dataUrl;
    if (embeddedImageCache.size > 60) {
      embeddedImageCache.clear();
    }
    embeddedImageCache.set(dataUrl, img);
  } else if (img && !img.complete && onAssetReady) {
    img.addEventListener(
      'load',
      () => {
        onAssetReady();
      },
      { once: true }
    );
  }
  return img || null;
}

function drawEmbeddedImage(
  ctx: CanvasRenderingContext2D,
  el: ImageElement,
  onAssetReady?: () => void
): void {
  const img = getOrLoadEmbeddedImage(el.dataUrl, onAssetReady);
  if (!img || !img.complete || (img.naturalWidth || img.width) <= 0) return;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (el.rotation) {
    const cx = el.x + el.width / 2;
    const cy = el.y + el.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(el.rotation);
    ctx.translate(-cx, -cy);
  }
  ctx.drawImage(img, el.x, el.y, el.width, el.height);
  ctx.restore();
}

function createSeededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getGraphitePattern(
  ctx: CanvasRenderingContext2D,
  color: string,
  variant: 'core' | 'shade'
): CanvasPattern | null {
  const key = `${variant}:${color}`;
  const existing = graphitePatternCache.get(key);
  if (existing) return existing;

  const tileSize = 96;
  const tile = createEl('canvas');
  tile.width = tileSize;
  tile.height = tileSize;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  // Deterministic paper-tooth + graphite speckle texture (Samsung Notes pencil feel)
  const rand = createSeededRand(variant === 'core' ? 0x51a7c3d1 : 0x9b3e7219);
  const grainGrid = 48;
  const paperTooth = new Float32Array(grainGrid * grainGrid);
  for (let i = 0; i < paperTooth.length; i++) {
    paperTooth[i] = rand();
  }

  tctx.fillStyle = color;
  const step = variant === 'core' ? 1 : 1.5;
  for (let y = 0; y < tileSize; y += step) {
    const gy = Math.floor((y / tileSize) * grainGrid) % grainGrid;
    const gyNext = (gy + 1) % grainGrid;
    for (let x = 0; x < tileSize; x += step) {
      const gx = Math.floor((x / tileSize) * grainGrid) % grainGrid;
      const gxNext = (gx + 1) % grainGrid;
      // Soft bilinear paper fiber tooth combined with fine graphite grit
      const tooth =
        (paperTooth[gy * grainGrid + gx] +
          paperTooth[gy * grainGrid + gxNext] +
          paperTooth[gyNext * grainGrid + gx]) /
        3;
      const grit = rand();
      const score = tooth * 0.52 + grit * 0.48;

      if (variant === 'core') {
        if (score > 0.3) {
          tctx.globalAlpha = Math.min(0.96, (score - 0.24) * 1.28);
          tctx.fillRect(x, y, 1.15, 1.15);
        }
      } else {
        if (score > 0.46) {
          tctx.globalAlpha = Math.min(0.68, (score - 0.42) * 1.15);
          const dot = score > 0.72 ? 1.8 : 1.25;
          tctx.fillRect(x, y, dot, dot);
        }
      }
    }
  }

  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    if (graphitePatternCache.size > 48) {
      graphitePatternCache.clear();
    }
    graphitePatternCache.set(key, pattern);
  }
  return pattern;
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  el: StrokeElement,
  darkPreview: boolean
): void {
  if (el.points.length === 0) return;

  let entry = strokePathCache.get(el);
  if (!entry || entry.ptsLen !== el.points.length) {
    const { options: effectiveOpts, avgTilt } = getEffectiveStrokeOptions(el);
    const outline = getStroke(el.points, { ...effectiveOpts, last: true });
    const pathStr = getSvgPathFromStroke(outline);
    if (!pathStr) return;
    const path = new Path2D(pathStr);

    let shadePath: Path2D | undefined;
    if (el.penType === 'pencil') {
      const shadeWidth = Math.max(el.size * 1.45, (effectiveOpts.size || el.size) * (1.28 + avgTilt * 0.85));
      const shadeOutline = getStroke(el.points, {
        ...effectiveOpts,
        size: shadeWidth,
        thinning: Math.min(0.65, (effectiveOpts.thinning || 0.5) + 0.08),
        last: true,
      });
      const shadeStr = getSvgPathFromStroke(shadeOutline);
      if (shadeStr) {
        shadePath = new Path2D(shadeStr);
      }
    }

    entry = { ptsLen: el.points.length, path, shadePath, avgTilt };
    strokePathCache.set(el, entry);
  }

  const resolvedColor = adaptColorForDarkPreview(el.color, darkPreview);
  ctx.save();
  if (el.penType === 'pencil') {
    const shadePattern = getGraphitePattern(ctx, resolvedColor, 'shade');
    const corePattern = getGraphitePattern(ctx, resolvedColor, 'core');

    // Soft grainy graphite shading halo (widens naturally when S-Pen is tilted)
    if (entry.shadePath) {
      ctx.globalAlpha = el.opacity * (0.44 + entry.avgTilt * 0.2);
      ctx.fillStyle = shadePattern || resolvedColor;
      ctx.fill(entry.shadePath);
    }

    // Crisp textured graphite lead core
    ctx.globalAlpha = el.opacity * (entry.avgTilt > 0.55 ? 0.72 : 0.88);
    ctx.fillStyle = corePattern || resolvedColor;
    ctx.fill(entry.path);
    ctx.restore();
    return;
  }

  ctx.globalAlpha = el.opacity;
  if (el.penType === 'highlighter') {
    ctx.globalCompositeOperation = darkPreview ? 'screen' : 'multiply';
  }
  ctx.fillStyle = resolvedColor;
  ctx.fill(entry.path);
  ctx.restore();
}

function drawShape(
  ctx: CanvasRenderingContext2D,
  el: ShapeElement,
  darkPreview: boolean
): void {
  const color = adaptColorForDarkPreview(el.color, darkPreview);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = el.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (el.shape === 'line') {
    ctx.beginPath();
    ctx.moveTo(el.x1, el.y1);
    ctx.lineTo(el.x2, el.y2);
    ctx.stroke();
  } else if (el.shape === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(el.x1, el.y1);
    ctx.lineTo(el.x2, el.y2);
    ctx.stroke();

    const angle = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
    const headLen = Math.max(12, el.strokeWidth * 3.5);
    ctx.beginPath();
    ctx.moveTo(
      el.x2 - headLen * Math.cos(angle - Math.PI / 6),
      el.y2 - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.lineTo(el.x2, el.y2);
    ctx.lineTo(
      el.x2 - headLen * Math.cos(angle + Math.PI / 6),
      el.y2 - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.stroke();
  } else {
    const x = Math.min(el.x1, el.x2);
    const y = Math.min(el.y1, el.y2);
    const w = Math.abs(el.x2 - el.x1);
    const h = Math.abs(el.y2 - el.y1);
    const cx = x + w / 2;
    const cy = y + h / 2;
    if (el.rotation) {
      ctx.translate(cx, cy);
      ctx.rotate(el.rotation);
      ctx.translate(-cx, -cy);
    }
    if (el.shape === 'rect') {
      if (el.fillColor) {
        ctx.fillStyle = el.fillColor;
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeRect(x, y, w, h);
    } else {
      const rx = w / 2;
      const ry = h / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
      if (el.fillColor) {
        ctx.fillStyle = el.fillColor;
        ctx.fill();
      }
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawBadge(ctx: CanvasRenderingContext2D, el: BadgeElement): void {
  ctx.save();
  ctx.fillStyle = el.color;
  ctx.beginPath();
  ctx.arc(el.x, el.y, el.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = el.textColor;
  const fontSize = Math.round(el.radius * 1.15);
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(el.number), el.x, el.y + 0.5);
  ctx.restore();
}

function drawText(
  ctx: CanvasRenderingContext2D,
  el: TextElement,
  darkPreview: boolean
): void {
  const lines = el.text.split('\n');
  const lineHeight = el.fontSize * 1.3;
  const fontWeight = el.fontWeight === 'bold' ? '700' : '400';
  const fontStyle = el.fontStyle === 'italic' ? 'italic' : 'normal';
  const fontFamily = resolveCanvasFontFamily(el.fontFamily);
  const boxStyle = el.boxStyle || (el.bgColor ? 'pill' : 'none');
  const geom = getTextBoxGeometry(el);
  const maxWidth = geom.textWidth;

  ctx.save();
  if (geom.rotation) {
    ctx.translate(geom.cx, geom.cy);
    ctx.rotate(geom.rotation);
    ctx.translate(-geom.cx, -geom.cy);
  }

  ctx.font = `${fontStyle} ${fontWeight} ${el.fontSize}px ${fontFamily}`;

  if (boxStyle !== 'none') {
    const bx = geom.minX;
    const by = geom.minY;
    const boxW = geom.width;
    const boxH = geom.height;
    const radius = boxStyle === 'sticky' ? 4 : boxStyle === 'callout' ? 8 : 6;

    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(bx, by, boxW, boxH, radius);
    } else {
      ctx.rect(bx, by, boxW, boxH);
    }

    if (boxStyle === 'sticky') {
      ctx.fillStyle = '#fef08a';
      ctx.fill();
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (boxStyle === 'callout') {
      ctx.fillStyle = el.bgColor || 'rgba(255, 255, 255, 0.96)';
      ctx.fill();
      ctx.strokeStyle = el.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = el.bgColor || 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
    }
  }

  const textColor =
    boxStyle === 'sticky'
      ? '#111827'
      : boxStyle !== 'none'
        ? el.color
        : adaptColorForDarkPreview(el.color, darkPreview);
  ctx.fillStyle = textColor;
  ctx.textBaseline = 'top';

  const align = el.align || 'left';
  ctx.textAlign = align;
  const drawX =
    align === 'center' ? el.x + maxWidth / 2 : align === 'right' ? el.x + maxWidth : el.x;

  lines.forEach((line, i) => {
    ctx.fillText(line, drawX, el.y + i * lineHeight);
  });
  ctx.restore();
}

function drawTransformedBaseImage(
  ctx: CanvasRenderingContext2D,
  doc: CloverInkDocument,
  baseImage: HTMLImageElement
): void {
  const rot = doc.imageRotation || 0;
  const flipX = doc.flipX ? -1 : 1;
  const flipY = doc.flipY ? -1 : 1;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (rot === 0 && flipX === 1 && flipY === 1) {
    ctx.drawImage(baseImage, doc.margins.left, doc.margins.top, doc.width, doc.height);
    ctx.restore();
    return;
  }

  const cx = doc.margins.left + doc.width / 2;
  const cy = doc.margins.top + doc.height / 2;
  const drawW = rot === 90 || rot === 270 ? doc.height : doc.width;
  const drawH = rot === 90 || rot === 270 ? doc.width : doc.height;

  ctx.translate(cx, cy);
  if (rot !== 0) {
    ctx.rotate((rot * Math.PI) / 180);
  }
  if (flipX !== 1 || flipY !== 1) {
    ctx.scale(flipX, flipY);
  }
  ctx.drawImage(baseImage, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function drawPaperTemplate(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  template: PaperTemplate,
  darkPreview: boolean,
  viewportScale = 1,
  neutralSlate = false
): void {
  if (template === 'blank') return;

  ctx.save();
  const safeScale = Math.max(0.2, Math.min(5, viewportScale));
  const subtleColor = neutralSlate
    ? 'rgba(100,116,139,0.26)'
    : darkPreview
      ? 'rgba(255,255,255,0.12)'
      : 'rgba(15,23,42,0.13)';
  const dotColor = neutralSlate
    ? 'rgba(100,116,139,0.42)'
    : darkPreview
      ? 'rgba(255,255,255,0.22)'
      : 'rgba(15,23,42,0.24)';
  const accentColor = neutralSlate
    ? 'rgba(239,68,68,0.34)'
    : darkPreview
      ? 'rgba(248,113,113,0.35)'
      : 'rgba(239,68,68,0.28)';

  if (template === 'dot-grid') {
    const step = 32;
    const qScale = Math.max(0.25, Math.min(4, Math.round(safeScale * 4) / 4));
    const key = `${neutralSlate ? 'n' : darkPreview ? 'd' : 'l'}:${qScale}`;
    let pattern = dotPatternCache.get(key) || null;

    if (!pattern) {
      // Oversampled tile rendered with screen-consistent circular dots so zoom never blurs or hides them
      const oversample = qScale < 0.75 ? 2 : qScale > 1.5 ? 4 : 3;
      const tilePx = step * oversample;
      const tile = createEl('canvas');
      tile.width = tilePx;
      tile.height = tilePx;
      const tileCtx = tile.getContext('2d');
      if (tileCtx) {
        const dotScreenR = 1.2;
        const dotDocR = Math.max(0.35, Math.min(3.5, dotScreenR / qScale));
        const dotTileR = dotDocR * oversample;
        const center = tilePx / 2;
        tileCtx.fillStyle = dotColor;
        tileCtx.beginPath();
        tileCtx.arc(center, center, dotTileR, 0, Math.PI * 2);
        tileCtx.fill();

        pattern = ctx.createPattern(tile, 'repeat');
        if (pattern && typeof pattern.setTransform === 'function' && typeof DOMMatrix === 'function') {
          pattern.setTransform(new DOMMatrix().scale(1 / oversample));
          if (dotPatternCache.size > 36) {
            dotPatternCache.clear();
          }
          dotPatternCache.set(key, pattern);
        } else {
          pattern = null;
        }
      }
    }

    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, width, height);
    } else {
      const dotR = Math.max(0.45, Math.min(3.2, 1.2 / safeScale));
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      for (let gx = step / 2; gx < width; gx += step) {
        for (let gy = step / 2; gy < height; gy += step) {
          ctx.moveTo(gx + dotR, gy);
          ctx.arc(gx, gy, dotR, 0, Math.PI * 2);
        }
      }
      ctx.fill();
    }
  } else if (template === 'grid') {
    ctx.strokeStyle = subtleColor;
    ctx.lineWidth = 1;
    const step = 32;
    ctx.beginPath();
    for (let gx = step; gx < width; gx += step) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
    }
    for (let gy = step; gy < height; gy += step) {
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
    }
    ctx.stroke();
  } else if (template === 'lined') {
    ctx.strokeStyle = subtleColor;
    ctx.lineWidth = 1;
    const step = 36;
    ctx.beginPath();
    for (let gy = step; gy < height; gy += step) {
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
    }
    ctx.stroke();
  } else if (template === 'cornell') {
    ctx.strokeStyle = subtleColor;
    ctx.lineWidth = 1;
    const step = 36;
    const cueX = Math.min(240, Math.round(width * 0.25));
    const summaryY = Math.max(height - 160, Math.round(height * 0.8));

    ctx.beginPath();
    for (let gy = 72; gy < summaryY; gy += step) {
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
    }
    ctx.stroke();

    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cueX, 0);
    ctx.lineTo(cueX, summaryY);
    ctx.moveTo(0, summaryY);
    ctx.lineTo(width, summaryY);
    ctx.stroke();
  }

  ctx.restore();
}

function drawRedact(
  ctx: CanvasRenderingContext2D,
  el: RedactElement,
  doc: CloverInkDocument,
  baseImage: HTMLImageElement | null
): void {
  const rx = Math.min(el.x, el.x + el.width);
  const ry = Math.min(el.y, el.y + el.height);
  const rw = Math.abs(el.width);
  const rh = Math.abs(el.height);
  if (rw < 2 || rh < 2) return;

  if (el.mode === 'solid' || !baseImage) {
    ctx.save();
    ctx.fillStyle = el.color || '#111827';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.restore();
    return;
  }

  const block = Math.max(6, Math.round(el.intensity || 12));

  if (el.mode === 'blur' && typeof ctx.filter === 'string') {
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, ry, rw, rh);
    ctx.clip();
    ctx.filter = `blur(${block}px)`;
    drawTransformedBaseImage(ctx, doc, baseImage);
    ctx.restore();
    return;
  }

  // Pixelate (also acts as clean fallback if ctx.filter is unavailable on mobile WebKit)
  const off = createEl('canvas');
  const smallW = Math.max(1, Math.ceil(rw / block));
  const smallH = Math.max(1, Math.ceil(rh / block));
  off.width = smallW;
  off.height = smallH;
  const offCtx = off.getContext('2d');
  if (!offCtx) return;

  offCtx.fillStyle = '#ffffff';
  offCtx.fillRect(0, 0, smallW, smallH);

  // Transform region so pixelation works accurately even when rotated/flipped
  offCtx.save();
  offCtx.scale(smallW / rw, smallH / rh);
  offCtx.translate(-rx, -ry);
  drawTransformedBaseImage(offCtx, doc, baseImage);
  offCtx.restore();

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, smallW, smallH, rx, ry, rw, rh);
  ctx.restore();
}

export function renderDocumentToCanvas(
  ctx: CanvasRenderingContext2D,
  doc: CloverInkDocument,
  baseImage: HTMLImageElement | null,
  options: RenderOverlayOptions = {}
): void {
  const { width, height } = getDocumentCanvasSize(doc);
  const darkPreview = Boolean(options.darkModePreview && doc.adaptToTheme && doc.kind === 'note');

  ctx.save();

  // Base paper / margin background
  if (doc.kind === 'image-annotation') {
    if (doc.backgroundColor && doc.backgroundColor !== 'transparent') {
      ctx.fillStyle = doc.backgroundColor;
      ctx.fillRect(0, 0, width, height);
    } else if (options.transparentBackground && (options.showTransparencyGrid ?? options.showPaperGrid)) {
      drawTransparencyCheckerboard(ctx, width, height, Boolean(options.darkModePreview));
    } else if (!options.transparentBackground) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }
  } else {
    if (doc.backgroundColor && doc.backgroundColor !== 'transparent') {
      ctx.fillStyle = doc.backgroundColor;
      ctx.fillRect(0, 0, width, height);
    } else if (options.showPaperGrid) {
      ctx.fillStyle = darkPreview ? '#181a1f' : '#fcfcfd';
      ctx.fillRect(0, 0, width, height);
    }
  }

  // Paper template guide (when shown in editor or baked into exported note/image)
  const activeTemplate = doc.paperTemplate || (doc.kind === 'note' ? 'dot-grid' : 'blank');
  if (activeTemplate !== 'blank' && (options.showPaperGrid || doc.exportTemplate)) {
    const isNeutralExport =
      doc.kind === 'image-annotation' &&
      Boolean(options.transparentBackground) &&
      !options.showPaperGrid;
    const showingDarkChecker =
      Boolean(options.darkModePreview) &&
      Boolean(options.transparentBackground) &&
      (!doc.backgroundColor || doc.backgroundColor === 'transparent') &&
      Boolean(options.showTransparencyGrid ?? options.showPaperGrid);
    const templateDark =
      doc.kind === 'image-annotation' ? showingDarkChecker : darkPreview;
    drawPaperTemplate(
      ctx,
      width,
      height,
      activeTemplate,
      templateDark,
      options.viewportScale || 1,
      isNeutralExport
    );
  }

  // Base image at margin offset (with optional rotation/flip)
  if (baseImage) {
    drawTransformedBaseImage(ctx, doc, baseImage);
  }

  // Elements
  const allElements = options.draftElement
    ? [...doc.elements, options.draftElement]
    : doc.elements;

  for (const el of allElements) {
    if (options.editingElementId && el.id === options.editingElementId) {
      continue;
    }
    switch (el.type) {
      case 'image':
        drawEmbeddedImage(ctx, el, options.onAssetReady);
        break;
      case 'redact':
        drawRedact(ctx, el, doc, baseImage);
        break;
      case 'stroke':
        drawStroke(ctx, el, darkPreview);
        break;
      case 'shape':
        drawShape(ctx, el, darkPreview);
        break;
      case 'badge':
        drawBadge(ctx, el);
        break;
      case 'text':
        drawText(ctx, el, darkPreview);
        break;
    }
  }

  const invScale = 1 / Math.max(0.2, options.viewportScale || 1);

  // Selection handles (endpoint handles for single line/arrow, bounding box + corners otherwise)
  if (options.selectedIds && options.selectedIds.size > 0) {
    const selectedEls = doc.elements.filter((el) => options.selectedIds!.has(el.id));
    if (
      selectedEls.length === 1 &&
      selectedEls[0].type === 'shape' &&
      (selectedEls[0].shape === 'line' || selectedEls[0].shape === 'arrow')
    ) {
      const s = selectedEls[0];
      const r = 6 * invScale;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 2 * invScale;
      for (const [ex, ey] of [
        [s.x1, s.y1],
        [s.x2, s.y2],
      ]) {
        ctx.beginPath();
        ctx.arc(ex, ey, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      const frame = getSelectionFrameGeometry(selectedEls, invScale);
      if (frame) {
        const handleSize = 10 * invScale;

        // Dashed selection frame (supports rotated and unrotated drawings)
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 1.5 * invScale;
        ctx.setLineDash([5 * invScale, 4 * invScale]);
        ctx.beginPath();
        ctx.moveTo(frame.corners[0][0], frame.corners[0][1]);
        for (let i = 1; i < frame.corners.length; i++) {
          ctx.lineTo(frame.corners[i][0], frame.corners[i][1]);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);

        // Rotation stem + circular knob above selection
        ctx.beginPath();
        ctx.moveTo(frame.topMid[0], frame.topMid[1]);
        ctx.lineTo(frame.rotateHandle[0], frame.rotateHandle[1]);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 2 * invScale;
        ctx.beginPath();
        ctx.arc(frame.rotateHandle[0], frame.rotateHandle[1], 6.5 * invScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 4 corner resize handles
        for (const [hx, hy] of frame.corners) {
          ctx.save();
          ctx.translate(hx, hy);
          if (frame.rotation) ctx.rotate(frame.rotation);
          ctx.fillRect(-handleSize / 2, -handleSize / 2, handleSize, handleSize);
          ctx.strokeRect(-handleSize / 2, -handleSize / 2, handleSize, handleSize);
          ctx.restore();
        }
      }
    }
  }

  // Active lasso path
  if (options.lassoPoints && options.lassoPoints.length > 1) {
    ctx.beginPath();
    ctx.moveTo(options.lassoPoints[0][0], options.lassoPoints[0][1]);
    for (let i = 1; i < options.lassoPoints.length; i++) {
      ctx.lineTo(options.lassoPoints[i][0], options.lassoPoints[i][1]);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(99, 102, 241, 0.12)';
    ctx.fill();
    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = 1.5 * invScale;
    ctx.setLineDash([6 * invScale, 4 * invScale]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Crop overlay
  const cropRect = options.cropPreview ?? (options.showCropOverlay ? doc.crop : undefined);
  if (options.showCropOverlay) {
    const activeCrop = cropRect || { x: 0, y: 0, width, height };
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(activeCrop.x, activeCrop.y, activeCrop.width, activeCrop.height);
    ctx.fill('evenodd');

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2 * invScale;
    ctx.strokeRect(activeCrop.x, activeCrop.y, activeCrop.width, activeCrop.height);
  }

  ctx.restore();
}

export interface RasterExportScaleParams {
  fullWidth: number;
  fullHeight: number;
  docWidth: number;
  docHeight: number;
  imageSizes: Array<{
    docWidth: number;
    docHeight: number;
    naturalWidth: number;
    naturalHeight: number;
  }>;
  baseNaturalSize?: { width: number; height: number } | null;
  maxDimension?: number;
  maxScale?: number;
}

/**
 * Computes an export pixel multiplier (>= 1) when overlaid/pasted ImageElements
 * or the base image contain finer native resolution than their 1x canvas box,
 * preventing saved PNGs from crushing crisp pasted screenshots.
 */
export function computeRasterExportScale(params: RasterExportScaleParams): number {
  const maxDim = params.maxDimension ?? 4096;
  const maxScale = params.maxScale ?? 4;
  const largestSide = Math.max(1, params.fullWidth, params.fullHeight);
  const dimCap = largestSide < maxDim ? maxDim / largestSide : 1;

  let needed = 1;
  for (const img of params.imageSizes) {
    if (img.docWidth > 0 && img.docHeight > 0 && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const ratio = Math.max(img.naturalWidth / img.docWidth, img.naturalHeight / img.docHeight);
      if (ratio > 1.05 && ratio > needed) {
        needed = ratio;
      }
    }
  }

  if (
    params.baseNaturalSize &&
    params.docWidth > 0 &&
    params.docHeight > 0 &&
    params.baseNaturalSize.width > 0 &&
    params.baseNaturalSize.height > 0
  ) {
    const baseRatio = Math.max(
      params.baseNaturalSize.width / params.docWidth,
      params.baseNaturalSize.height / params.docHeight
    );
    if (baseRatio > 1.05 && baseRatio > needed) {
      needed = baseRatio;
    }
  }

  const clamped = Math.min(maxScale, dimCap, Math.max(1, needed));
  return Math.max(1, Math.round(clamped * 100) / 100);
}

export async function ensureDocumentImagesLoaded(doc: CloverInkDocument): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const el of doc.elements) {
    if (el.type !== 'image' || !el.dataUrl) continue;
    const img = getOrLoadEmbeddedImage(el.dataUrl);
    if (!img || img.complete) continue;
    tasks.push(
      new Promise<void>((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        window.setTimeout(done, 2500);
      })
    );
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

/**
 * Computes the tight export rectangle covering only used content (base image + elements,
 * or explicit user crop) so expanded empty margins are never saved as wasted blank area.
 */
export function computeUsedExportRect(
  doc: CloverInkDocument,
  hasBaseImage: boolean
): CropRect {
  const fullSize = getDocumentCanvasSize(doc);

  if (doc.crop && doc.crop.width > 4 && doc.crop.height > 4) {
    const x = Math.max(0, Math.round(doc.crop.x));
    const y = Math.max(0, Math.round(doc.crop.y));
    const width = Math.max(1, Math.min(fullSize.width - x, Math.round(doc.crop.width)));
    const height = Math.max(1, Math.min(fullSize.height - y, Math.round(doc.crop.height)));
    return { x, y, width, height };
  }

  const elemBounds = doc.elements.length > 0 ? getSelectionBounds(doc.elements) : null;

  if (doc.kind === 'image-annotation' || hasBaseImage) {
    let minX = doc.margins.left;
    let minY = doc.margins.top;
    let maxX = doc.margins.left + doc.width;
    let maxY = doc.margins.top + doc.height;

    if (elemBounds) {
      const pad = 4;
      if (elemBounds.minX < minX) minX = Math.max(0, elemBounds.minX - pad);
      if (elemBounds.minY < minY) minY = Math.max(0, elemBounds.minY - pad);
      if (elemBounds.maxX > maxX) maxX = Math.min(fullSize.width, elemBounds.maxX + pad);
      if (elemBounds.maxY > maxY) maxY = Math.min(fullSize.height, elemBounds.maxY + pad);
    }

    const x = Math.max(0, Math.floor(minX));
    const y = Math.max(0, Math.floor(minY));
    const width = Math.max(1, Math.min(fullSize.width - x, Math.ceil(maxX) - x));
    const height = Math.max(1, Math.min(fullSize.height - y, Math.ceil(maxY) - y));
    return { x, y, width, height };
  }

  if (elemBounds) {
    const pad = 16;
    const x = Math.max(0, Math.floor(elemBounds.minX - pad));
    const y = Math.max(0, Math.floor(elemBounds.minY - pad));
    const right = Math.min(fullSize.width, Math.ceil(elemBounds.maxX + pad));
    const bottom = Math.min(fullSize.height, Math.ceil(elemBounds.maxY + pad));
    return {
      x,
      y,
      width: Math.max(1, right - x),
      height: Math.max(1, bottom - y),
    };
  }

  return { x: 0, y: 0, width: fullSize.width, height: fullSize.height };
}

export async function exportDocumentToRasterBuffer(
  doc: CloverInkDocument,
  baseImage: HTMLImageElement | null,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png'
): Promise<ArrayBuffer> {
  await ensureDocumentImagesLoaded(doc);

  const exportRect = computeUsedExportRect(doc, Boolean(baseImage));
  const imageSizes: RasterExportScaleParams['imageSizes'] = [];
  for (const el of doc.elements) {
    if (el.type !== 'image') continue;
    const loadedImg = embeddedImageCache.get(el.dataUrl);
    const natW = loadedImg?.naturalWidth || loadedImg?.width || 0;
    const natH = loadedImg?.naturalHeight || loadedImg?.height || 0;
    if (natW > 0 && natH > 0) {
      imageSizes.push({
        docWidth: el.width,
        docHeight: el.height,
        naturalWidth: natW,
        naturalHeight: natH,
      });
    }
  }

  const exportScale = computeRasterExportScale({
    fullWidth: exportRect.width,
    fullHeight: exportRect.height,
    docWidth: doc.width,
    docHeight: doc.height,
    imageSizes,
    baseNaturalSize: baseImage
      ? {
          width: baseImage.naturalWidth || baseImage.width,
          height: baseImage.naturalHeight || baseImage.height,
        }
      : null,
  });

  const outCanvas = createEl('canvas');
  outCanvas.width = Math.max(1, Math.round(exportRect.width * exportScale));
  outCanvas.height = Math.max(1, Math.round(exportRect.height * exportScale));

  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Could not acquire 2D canvas context for export.');
  }

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.save();
  outCtx.scale(exportScale, exportScale);
  outCtx.translate(-exportRect.x, -exportRect.y);
  renderDocumentToCanvas(outCtx, doc, baseImage, {
    darkModePreview: false,
    showPaperGrid: false,
    transparentBackground: mimeType !== 'image/jpeg',
  });
  outCtx.restore();

  const blob = await new Promise<Blob | null>((resolve) =>
    outCanvas.toBlob(resolve, mimeType, mimeType === 'image/png' ? undefined : 0.94)
  );
  if (!blob) {
    throw new Error('Failed to encode exported image.');
  }
  return blob.arrayBuffer();
}

export async function exportDocumentForOcrBase64(
  doc: CloverInkDocument,
  baseImage: HTMLImageElement | null,
  maxDimension = 2400
): Promise<string> {
  const fullSize = getDocumentCanvasSize(doc);
  let rx = 0;
  let ry = 0;
  let rw = fullSize.width;
  let rh = fullSize.height;

  if (doc.kind === 'note' && doc.elements.length > 0) {
    const b = getSelectionBounds(doc.elements);
    if (b) {
      const pad = 32;
      rx = Math.floor(b.minX - pad);
      ry = Math.floor(b.minY - pad);
      rw = Math.max(120, Math.ceil(b.maxX + pad - rx));
      rh = Math.max(120, Math.ceil(b.maxY + pad - ry));
    }
  } else if (doc.crop && doc.crop.width > 10 && doc.crop.height > 10) {
    rx = Math.max(0, Math.round(doc.crop.x));
    ry = Math.max(0, Math.round(doc.crop.y));
    rw = Math.min(fullSize.width - rx, Math.round(doc.crop.width));
    rh = Math.min(fullSize.height - ry, Math.round(doc.crop.height));
  }

  const maxSide = Math.max(rw, rh);
  const scale = maxSide > maxDimension ? maxDimension / maxSide : 1;
  const outW = Math.max(1, Math.round(rw * scale));
  const outH = Math.max(1, Math.round(rh * scale));

  const outCanvas = createEl('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for OCR export.');
  }

  // Opaque white surface and crisp resampling keep both embedded image text and handwriting readable
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-rx, -ry);
  renderDocumentToCanvas(ctx, { ...doc, exportTemplate: false }, baseImage, {
    darkModePreview: false,
    showPaperGrid: false,
  });
  ctx.restore();

  const dataUrl = outCanvas.toDataURL('image/png');
  return dataUrl.replace(/^data:image\/png;base64,/, '');
}
