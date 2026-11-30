import { getStroke } from 'perfect-freehand';
import {
  BadgeElement,
  CloverElement,
  CloverInkDocument,
  CropRect,
  RedactElement,
  ShapeElement,
  StrokeElement,
  TextElement,
} from '../types';
import {
  getSelectionBounds,
  getStrokeOptionsForPen,
  getSvgPathFromStroke,
} from './geometry';

export interface RenderOverlayOptions {
  selectedIds?: Set<string>;
  lassoPoints?: [number, number][];
  draftElement?: CloverElement | null;
  cropPreview?: CropRect | null;
  showCropOverlay?: boolean;
  darkModePreview?: boolean;
  showPaperGrid?: boolean;
  viewportScale?: number;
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

function adaptColorForDarkPreview(color: string, adapt: boolean): string {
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

function drawStroke(
  ctx: CanvasRenderingContext2D,
  el: StrokeElement,
  darkPreview: boolean
): void {
  if (el.points.length === 0) return;
  const opts = getStrokeOptionsForPen(el.penType, el.size, el.simulatePressure);
  const outline = getStroke(el.points, { ...opts, last: true });
  const pathStr = getSvgPathFromStroke(outline);
  if (!pathStr) return;

  ctx.save();
  ctx.globalAlpha = el.opacity;
  if (el.penType === 'highlighter') {
    ctx.globalCompositeOperation = darkPreview ? 'screen' : 'multiply';
  }
  ctx.fillStyle = adaptColorForDarkPreview(el.color, darkPreview);
  const path = new Path2D(pathStr);
  ctx.fill(path);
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
  } else if (el.shape === 'rect') {
    const x = Math.min(el.x1, el.x2);
    const y = Math.min(el.y1, el.y2);
    const w = Math.abs(el.x2 - el.x1);
    const h = Math.abs(el.y2 - el.y1);
    if (el.fillColor) {
      ctx.fillStyle = el.fillColor;
      ctx.fillRect(x, y, w, h);
    }
    ctx.strokeRect(x, y, w, h);
  } else {
    const cx = (el.x1 + el.x2) / 2;
    const cy = (el.y1 + el.y2) / 2;
    const rx = Math.abs(el.x2 - el.x1) / 2;
    const ry = Math.abs(el.y2 - el.y1) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
    if (el.fillColor) {
      ctx.fillStyle = el.fillColor;
      ctx.fill();
    }
    ctx.stroke();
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

  ctx.save();
  ctx.font = `${el.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const maxWidth = Math.max(
    12,
    ...lines.map((line) => ctx.measureText(line || ' ').width)
  );

  if (el.bgColor) {
    const boxW = maxWidth + 16;
    const boxH = lines.length * lineHeight + 10;
    ctx.fillStyle = el.bgColor;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(el.x - 6, el.y - 4, boxW, boxH, 6);
    } else {
      ctx.rect(el.x - 6, el.y - 4, boxW, boxH);
    }
    ctx.fill();
  }

  ctx.fillStyle = adaptColorForDarkPreview(el.color, darkPreview);
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => {
    ctx.fillText(line, el.x + 2, el.y + 2 + i * lineHeight);
  });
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
    ctx.drawImage(baseImage, doc.margins.left, doc.margins.top, doc.width, doc.height);
    ctx.restore();
    return;
  }

  // Pixelate (also acts as clean fallback if ctx.filter is unavailable on mobile WebKit)
  const off = document.createElement('canvas');
  const smallW = Math.max(1, Math.ceil(rw / block));
  const smallH = Math.max(1, Math.ceil(rh / block));
  off.width = smallW;
  off.height = smallH;
  const offCtx = off.getContext('2d');
  if (!offCtx) return;

  // Map document region back to baseImage natural coordinates
  const scaleX = baseImage.naturalWidth / doc.width;
  const scaleY = baseImage.naturalHeight / doc.height;
  const srcX = (rx - doc.margins.left) * scaleX;
  const srcY = (ry - doc.margins.top) * scaleY;
  const srcW = rw * scaleX;
  const srcH = rh * scaleY;

  offCtx.fillStyle = '#ffffff';
  offCtx.fillRect(0, 0, smallW, smallH);
  offCtx.drawImage(baseImage, srcX, srcY, srcW, srcH, 0, 0, smallW, smallH);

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
  const darkPreview = Boolean(options.darkModePreview && doc.adaptToTheme);

  ctx.save();

  // Base paper / margin background
  if (doc.kind === 'image-annotation') {
    ctx.fillStyle =
      doc.backgroundColor && doc.backgroundColor !== 'transparent'
        ? doc.backgroundColor
        : '#ffffff';
    ctx.fillRect(0, 0, width, height);
  } else {
    if (doc.backgroundColor && doc.backgroundColor !== 'transparent') {
      ctx.fillStyle = doc.backgroundColor;
      ctx.fillRect(0, 0, width, height);
    } else if (options.showPaperGrid) {
      ctx.fillStyle = darkPreview ? '#181a1f' : '#fcfcfd';
      ctx.fillRect(0, 0, width, height);
    }
  }

  // Subtle dot grid inside editor for handwritten notes
  if (options.showPaperGrid && doc.kind === 'note') {
    ctx.fillStyle = darkPreview ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.09)';
    const step = 32;
    for (let gx = step; gx < width; gx += step) {
      for (let gy = step; gy < height; gy += step) {
        ctx.fillRect(gx, gy, 1.5, 1.5);
      }
    }
  }

  // Base image at margin offset
  if (baseImage) {
    ctx.drawImage(baseImage, doc.margins.left, doc.margins.top, doc.width, doc.height);
  }

  // Elements
  const allElements = options.draftElement
    ? [...doc.elements, options.draftElement]
    : doc.elements;

  for (const el of allElements) {
    switch (el.type) {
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

  // Selection bounding box & corner scale handles
  if (options.selectedIds && options.selectedIds.size > 0) {
    const selectedEls = doc.elements.filter((el) => options.selectedIds!.has(el.id));
    const bounds = getSelectionBounds(selectedEls);
    if (bounds) {
      const pad = 6 * invScale;
      const bx = bounds.minX - pad;
      const by = bounds.minY - pad;
      const bw = bounds.maxX - bounds.minX + pad * 2;
      const bh = bounds.maxY - bounds.minY + pad * 2;

      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 1.5 * invScale;
      ctx.setLineDash([5 * invScale, 4 * invScale]);
      ctx.strokeRect(bx, by, bw, bh);
      ctx.setLineDash([]);

      const handleSize = 10 * invScale;
      const corners: [number, number][] = [
        [bx, by],
        [bx + bw, by],
        [bx + bw, by + bh],
        [bx, by + bh],
      ];
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 2 * invScale;
      for (const [cx, cy] of corners) {
        ctx.fillRect(cx - handleSize / 2, cy - handleSize / 2, handleSize, handleSize);
        ctx.strokeRect(cx - handleSize / 2, cy - handleSize / 2, handleSize, handleSize);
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

export async function exportDocumentToRasterBuffer(
  doc: CloverInkDocument,
  baseImage: HTMLImageElement | null,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png'
): Promise<ArrayBuffer> {
  const fullSize = getDocumentCanvasSize(doc);
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = fullSize.width;
  fullCanvas.height = fullSize.height;

  const fullCtx = fullCanvas.getContext('2d');
  if (!fullCtx) {
    throw new Error('Could not acquire 2D canvas context for export.');
  }

  renderDocumentToCanvas(fullCtx, doc, baseImage, {
    darkModePreview: false,
    showPaperGrid: false,
  });

  let outCanvas = fullCanvas;
  if (doc.crop && doc.crop.width > 4 && doc.crop.height > 4) {
    const cx = Math.max(0, Math.round(doc.crop.x));
    const cy = Math.max(0, Math.round(doc.crop.y));
    const cw = Math.min(fullSize.width - cx, Math.round(doc.crop.width));
    const ch = Math.min(fullSize.height - cy, Math.round(doc.crop.height));
    if (cw > 2 && ch > 2) {
      outCanvas = document.createElement('canvas');
      outCanvas.width = cw;
      outCanvas.height = ch;
      const cropCtx = outCanvas.getContext('2d');
      if (cropCtx) {
        cropCtx.drawImage(fullCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
      }
    }
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    outCanvas.toBlob(resolve, mimeType, mimeType === 'image/png' ? undefined : 0.92)
  );
  if (!blob) {
    throw new Error('Failed to encode exported image.');
  }
  return blob.arrayBuffer();
}
