import { App, Modal, Notice, TFile, setIcon, setTooltip } from 'obsidian';
import { ensureCloverFontsLoaded } from '../engine/fonts';
import { getElementBounds } from '../engine/geometry';
import {
  ensureDocumentImagesLoaded,
  exportDocumentToRasterBuffer,
  getDocumentCanvasSize,
  renderDocumentToCanvas,
} from '../engine/renderer';
import type CloverInkPlugin from '../main';
import { CloverInkDocument } from '../types';

interface ActiveTouch {
  x: number;
  y: number;
}

export class CrispZoomModal extends Modal {
  private plugin: CloverInkPlugin;
  private file: TFile;
  private sourceNotePath?: string;

  private cloverDoc: CloverInkDocument | null = null;
  private baseImage: HTMLImageElement | null = null;
  private disposeLoaded: (() => void) | null = null;

  private wrapEl!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private zoomLabelBtn!: HTMLButtonElement;
  private headerBadgeEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private fitFallbackTimer: number | null = null;

  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private rafPending = false;
  private destroyed = false;
  private hasFitted = false;

  private isPanning = false;
  private lastPan: { x: number; y: number } | null = null;
  private activeTouches = new Map<number, ActiveTouch>();
  private lastPinchDist = 0;
  private lastPinchCenter: { x: number; y: number } | null = null;
  private lastTapTime = 0;
  private lastTapPos: { x: number; y: number } | null = null;

  private resizeObserver: ResizeObserver | null = null;

  constructor(app: App, plugin: CloverInkPlugin, file: TFile, sourceNotePath?: string) {
    super(app);
    this.plugin = plugin;
    this.file = file;
    this.sourceNotePath = sourceNotePath;
  }

  async onOpen(): Promise<void> {
    this.destroyed = false;
    this.hasFitted = false;
    this.containerEl.addClass('cloverink-zoom-modal-container');
    this.modalEl.addClass('cloverink-modal-container');
    this.modalEl.addClass('cloverink-zoom-modal');
    this.contentEl.empty();

    const root = this.contentEl.createDiv({ cls: 'cloverink-zoom-root' });
    this.wrapEl = root.createDiv({ cls: 'cloverink-zoom-canvas-wrap' });
    this.canvas = this.wrapEl.createEl('canvas', { cls: 'cloverink-zoom-canvas' });
    this.statusEl = this.wrapEl.createDiv({
      cls: 'cloverink-zoom-status',
      text: 'Loading crisp view…',
    });
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      new Notice('Could not initialize zoom canvas.');
      this.close();
      return;
    }
    this.ctx = ctx;

    this.buildControls(root);
    this.headerBadgeEl = root.createDiv({
      cls: 'cloverink-zoom-title',
      text: this.file.basename,
    });
    this.attachEvents();

    try {
      const loaded = await this.plugin.storage.loadFromFile(this.file);
      if (this.destroyed) {
        loaded.dispose();
        return;
      }
      await ensureDocumentImagesLoaded(loaded.doc);
      if (this.destroyed) {
        loaded.dispose();
        return;
      }
      this.cloverDoc = loaded.doc;
      this.baseImage = loaded.baseImage;
      this.disposeLoaded = loaded.dispose;
      if (this.headerBadgeEl) {
        const size = getDocumentCanvasSize(loaded.doc);
        const w = Math.round(loaded.doc.crop ? loaded.doc.crop.width : size.width);
        const h = Math.round(loaded.doc.crop ? loaded.doc.crop.height : size.height);
        this.headerBadgeEl.setText(`${this.file.basename} · ${w}×${h}`);
      }
      this.statusEl?.remove();
      this.statusEl = null;

      window.requestAnimationFrame(() => {
        if (!this.destroyed) {
          this.fitToView();
        }
      });
      this.fitFallbackTimer = window.setTimeout(() => {
        this.fitFallbackTimer = null;
        if (!this.destroyed && !this.hasFitted) {
          this.fitToView();
        }
      }, 80);

      void ensureCloverFontsLoaded(() => {
        if (!this.destroyed) {
          this.requestRender();
        }
      });
    } catch (err) {
      new Notice(
        `Failed to open crisp zoom view: ${err instanceof Error ? err.message : String(err)}`
      );
      this.close();
    }
  }

  private buildControls(root: HTMLElement): void {
    const bar = root.createDiv({ cls: 'cloverink-zoom-bar' });

    const outBtn = bar.createEl('button', {
      text: '−',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', 'aria-label': 'Zoom out (-)' },
    });
    setTooltip(outBtn, 'Zoom out (-)', { delay: 400, placement: 'top' });
    outBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomByCenter(0.8);
    });

    this.zoomLabelBtn = bar.createEl('button', {
      text: '100%',
      cls: 'cloverink-hud-btn cloverink-hud-zoom-label',
      attr: { type: 'button', 'aria-label': 'Fit to view (0)' },
    });
    setTooltip(this.zoomLabelBtn, 'Fit to view (0)', { delay: 400, placement: 'top' });
    this.zoomLabelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.fitToView();
    });

    const inBtn = bar.createEl('button', {
      text: '+',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', 'aria-label': 'Zoom in (+)' },
    });
    setTooltip(inBtn, 'Zoom in (+)', { delay: 400, placement: 'top' });
    inBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomByCenter(1.25);
    });

    const oneToOneBtn = bar.createEl('button', {
      text: '1:1',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', 'aria-label': 'Actual size 100% (1)' },
    });
    setTooltip(oneToOneBtn, 'Actual size 100% (1)', { delay: 400, placement: 'top' });
    oneToOneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomToActualSize();
    });

    const copyBtn = bar.createEl('button', {
      cls: 'cloverink-hud-btn cloverink-zoom-icon-btn',
      attr: { type: 'button', 'aria-label': 'Copy image' },
    });
    setIcon(copyBtn, 'copy');
    setTooltip(copyBtn, 'Copy image', { delay: 400, placement: 'top' });
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.copyImageToClipboard();
    });

    const editBtn = bar.createEl('button', {
      cls: 'cloverink-hud-btn cloverink-zoom-icon-btn',
      attr: { type: 'button', 'aria-label': 'Edit in CloverInk' },
    });
    setIcon(editBtn, 'pen-tool');
    setTooltip(editBtn, 'Edit in CloverInk', { delay: 400, placement: 'top' });
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetFile = this.file;
      const sourcePath = this.sourceNotePath;
      this.close();
      void this.plugin.openCloverEditor(targetFile, sourcePath);
    });

    const closeBtn = bar.createEl('button', {
      cls: 'cloverink-hud-btn cloverink-zoom-icon-btn',
      attr: { type: 'button', 'aria-label': 'Close viewer (Esc)' },
    });
    setIcon(closeBtn, 'x');
    setTooltip(closeBtn, 'Close viewer (Esc)', { delay: 400, placement: 'top' });
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close();
    });
  }

  private attachEvents(): void {
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.hasFitted && this.cloverDoc) {
        this.fitToView();
      } else {
        this.syncCanvasSize();
        this.requestRender();
      }
    });
    this.resizeObserver.observe(this.wrapEl);

    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      { passive: false }
    );
    this.scope.register([], '=', (e) => {
      e.preventDefault();
      this.zoomByCenter(1.25);
      return false;
    });
    this.scope.register(['Shift'], '=', (e) => {
      e.preventDefault();
      this.zoomByCenter(1.25);
      return false;
    });
    this.scope.register([], '+', (e) => {
      e.preventDefault();
      this.zoomByCenter(1.25);
      return false;
    });
    this.scope.register([], '-', (e) => {
      e.preventDefault();
      this.zoomByCenter(0.8);
      return false;
    });
    this.scope.register([], '0', (e) => {
      e.preventDefault();
      this.fitToView();
      return false;
    });
    this.scope.register([], '1', (e) => {
      e.preventDefault();
      this.zoomToActualSize();
      return false;
    });
  }

  private syncCanvasSize(): void {
    const rect = this.wrapEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private fitToView(): void {
    if (!this.cloverDoc) return;
    this.syncCanvasSize();
    const rect = this.wrapEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this.hasFitted = true;
    const size = getDocumentCanvasSize(this.cloverDoc);
    let minX = 0;
    let minY = 0;
    let maxX = size.width;
    let maxY = size.height;
    for (const el of this.cloverDoc.elements) {
      const b = getElementBounds(el);
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    const contentW = Math.max(1, maxX - minX);
    const contentH = Math.max(1, maxY - minY);
    const pad = 20;
    const scaleX = Math.max(0.1, (rect.width - pad * 2) / contentW);
    const scaleY = Math.max(0.1, (rect.height - pad * 2) / contentH);
    this.scale = Math.max(0.15, Math.min(4, Math.min(scaleX, scaleY)));
    this.offsetX = (rect.width - contentW * this.scale) / 2 - minX * this.scale;
    this.offsetY = (rect.height - contentH * this.scale) / 2 - minY * this.scale;
    this.updateZoomLabel();
    this.requestRender();
  }

  private zoomAt(screenX: number, screenY: number, factor: number): void {
    const nextScale = Math.max(0.15, Math.min(12, this.scale * factor));
    const ratio = nextScale / this.scale;
    this.offsetX = screenX - (screenX - this.offsetX) * ratio;
    this.offsetY = screenY - (screenY - this.offsetY) * ratio;
    this.scale = nextScale;
    this.updateZoomLabel();
    this.requestRender();
  }

  private zoomByCenter(factor: number): void {
    const wrapRect = this.wrapEl.getBoundingClientRect();
    const rect =
      wrapRect.width > 0 && wrapRect.height > 0
        ? wrapRect
        : this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.zoomAt(rect.width / 2, rect.height / 2, factor);
  }

  private updateZoomLabel(): void {
    if (this.zoomLabelBtn) {
      this.zoomLabelBtn.setText(`${Math.round(this.scale * 100)}%`);
    }
  }

  private zoomToActualSize(): void {
    if (!this.cloverDoc) return;
    this.syncCanvasSize();
    const rect = this.wrapEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const size = getDocumentCanvasSize(this.cloverDoc);
    this.scale = 1;
    this.offsetX = (rect.width - size.width) / 2;
    this.offsetY = (rect.height - size.height) / 2;
    this.updateZoomLabel();
    this.requestRender();
  }

  private async copyImageToClipboard(): Promise<void> {
    if (!this.cloverDoc) return;
    if (
      typeof ClipboardItem === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.write
    ) {
      new Notice('Clipboard image copy is unavailable in this environment.');
      return;
    }
    try {
      const buffer = await exportDocumentToRasterBuffer(
        this.cloverDoc,
        this.baseImage,
        'image/png'
      );
      const blob = new Blob([buffer], { type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      new Notice('Image copied to clipboard.');
    } catch (err) {
      new Notice(
        `Could not copy image: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    this.zoomAt(sx, sy, factor);
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activeTouches.size >= 2) {
        this.isPanning = false;
        const pts = Array.from(this.activeTouches.values());
        this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.lastPinchCenter = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        return;
      }
    }

    const now = Date.now();
    const isDoubleTap =
      this.lastTapPos !== null &&
      now - this.lastTapTime < 320 &&
      Math.hypot(e.clientX - this.lastTapPos.x, e.clientY - this.lastTapPos.y) < 20;
    this.lastTapTime = now;
    this.lastTapPos = { x: e.clientX, y: e.clientY };

    if (isDoubleTap) {
      const rect = this.canvas.getBoundingClientRect();
      if (this.scale > 1.35) {
        this.fitToView();
      } else {
        this.zoomAt(e.clientX - rect.left, e.clientY - rect.top, 2.2);
      }
      return;
    }

    this.isPanning = true;
    this.lastPan = { x: e.clientX, y: e.clientY };
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' && this.activeTouches.has(e.pointerId)) {
      this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activeTouches.size >= 2) {
        const pts = Array.from(this.activeTouches.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const center = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        if (this.lastPinchCenter) {
          this.offsetX += center.x - this.lastPinchCenter.x;
          this.offsetY += center.y - this.lastPinchCenter.y;
        }
        if (this.lastPinchDist > 0 && dist > 0) {
          const rect = this.canvas.getBoundingClientRect();
          this.zoomAt(center.x - rect.left, center.y - rect.top, dist / this.lastPinchDist);
        }
        this.lastPinchDist = dist;
        this.lastPinchCenter = center;
        this.requestRender();
        return;
      }
    }

    if (this.isPanning && this.lastPan) {
      this.offsetX += e.clientX - this.lastPan.x;
      this.offsetY += e.clientY - this.lastPan.y;
      this.lastPan = { x: e.clientX, y: e.clientY };
      this.requestRender();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.activeTouches.delete(e.pointerId);
      if (this.activeTouches.size < 2) {
        this.lastPinchDist = 0;
        this.lastPinchCenter = null;
      }
    }
    this.isPanning = false;
    this.lastPan = null;
  };

  private requestRender(): void {
    if (this.rafPending || this.destroyed) return;
    this.rafPending = true;
    window.requestAnimationFrame(() => {
      this.rafPending = false;
      if (!this.destroyed) {
        this.render();
      }
    });
  }

  private render(): void {
    if (!this.cloverDoc) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    ctx.setTransform(
      this.scale * dpr,
      0,
      0,
      this.scale * dpr,
      this.offsetX * dpr,
      this.offsetY * dpr
    );

    const hasImages = this.cloverDoc.elements.some((el) => el.type === 'image');
    const isDarkTheme = document.body.classList.contains('theme-dark');
    const adaptDark = isDarkTheme && (!this.cloverDoc.adaptToTheme || !hasImages);

    renderDocumentToCanvas(ctx, this.cloverDoc, this.baseImage, {
      darkModePreview: adaptDark,
      showPaperGrid:
        this.cloverDoc.kind === 'note' || Boolean(this.cloverDoc.exportTemplate),
      showTransparencyGrid: this.cloverDoc.kind === 'image-annotation',
      transparentBackground: this.cloverDoc.kind === 'image-annotation',
      viewportScale: this.scale,
      onAssetReady: () => this.requestRender(),
    });
    ctx.restore();
  }

  onClose(): void {
    this.destroyed = true;
    if (this.fitFallbackTimer !== null) {
      window.clearTimeout(this.fitFallbackTimer);
      this.fitFallbackTimer = null;
    }
    this.headerBadgeEl = null;
    this.statusEl = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.disposeLoaded?.();
    this.disposeLoaded = null;
    this.cloverDoc = null;
    this.baseImage = null;
    this.contentEl.empty();
  }
}
