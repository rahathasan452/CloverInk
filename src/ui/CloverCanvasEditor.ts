import { App, Notice, TFile, setIcon, setTooltip } from 'obsidian';
import { TEXT_FONT_OPTIONS, ensureCloverFontsLoaded } from '../engine/fonts';
import {
  cloneElement,
  eraseStrokePartially,
  flipDocument,
  getElementBounds,
  getElementBoundsCached,
  getSelectionBounds,
  getSelectionFrameGeometry,
  getTextBoxGeometry,
  hitTestElement,
  recolorElement,
  reorderElements,
  resolveCanvasFontFamily,
  rotateDocument90,
  rotateElement,
  rotatePoint,
  scaleElement,
  selectElementsInLasso,
  simplifyPoints,
  straightenHighlighterPoints,
  translateElement,
} from '../engine/geometry';
import { HistoryManager } from '../engine/history';
import {
  computeInitialInlineHeight,
  computeInlineDocShrinkHeight,
  computeInlineVerticalExpansion,
  computeInlineVerticalShrink,
  computeNoteCanvasAutoExpand,
  computeViewportOnWrapResize,
} from '../engine/inlineLayout';
import {
  adaptColorForDarkPreview,
  exportDocumentForOcrBase64,
  exportDocumentToRasterBuffer,
  getDocumentCanvasSize,
  renderDocumentToCanvas,
} from '../engine/renderer';
import { isScribbleEraseGesture, recognizeSmartShape } from '../engine/shapeRecognition';
import {
  TextListKind,
  detectActiveListKind,
  handleTextListEnter,
  toggleTextList,
} from '../engine/textList';
import { isOcrConfigured, runOcrOnBase64Png } from '../ocr/ocrService';
import {
  extractImageFromSnapshot,
  hasPotentialClipboardImage,
  isSamsungClipCaptureStub,
  prepareEmbeddedImagePayload,
  readImageFromSystemClipboard,
  snapshotDataTransfer,
} from '../storage/clipboardImage';
import { EmbeddedOriginalImage } from '../storage/pngMetadata';
import { VaultStorageService } from '../storage/vaultStorage';
import {
  CloverElement,
  CloverInkDocument,
  CloverInkSettings,
  CropRect,
  EraserMode,
  ImageElement,
  Margins,
  PaperTemplate,
  PenPreset,
  PenType,
  PointTuple,
  RedactMode,
  SaveMode,
  ShapeElement,
  TextAlign,
  TextBoxStyle,
  TextElement,
  TextFontFamily,
  ToolType,
  ToolbarItemId,
  generateId,
  normalizeToolbarItems,
} from '../types';
import { ConfirmActionModal } from './ConfirmActionModal';
import { OcrResultModal } from './OcrResultModal';

export interface CloverCanvasEditorOptions {
  app: App;
  containerEl: HTMLElement;
  doc: CloverInkDocument;
  baseImage: HTMLImageElement | null;
  originalImage?: EmbeddedOriginalImage | null;
  targetFile: TFile | null;
  sourceNotePath?: string;
  settings: CloverInkSettings;
  storage: VaultStorageService;
  inlineMode?: boolean;
  onSaved?: (file: TFile, updatedDoc: CloverInkDocument, mode?: SaveMode) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onCloseRequest?: () => void;
  onExpandToFullEditor?: () => void;
  onSaveSettings?: () => Promise<void>;
  disposeImage?: () => void;
}

interface TouchPoint {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
}

const COLOR_SWATCHES = [
  '#111827',
  '#ef4444',
  '#f59e0b',
  '#10b981',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#ffffff',
];

export class CloverCanvasEditor {
  private app: App;
  private rootEl: HTMLElement;
  private doc: CloverInkDocument;
  private baseImage: HTMLImageElement | null;
  private originalImage: EmbeddedOriginalImage | null;
  private targetFile: TFile | null;
  private sourceNotePath?: string;
  private settings: CloverInkSettings;
  private storage: VaultStorageService;
  private inlineMode: boolean;
  private onSaved?: (file: TFile, updatedDoc: CloverInkDocument, mode?: SaveMode) => void;
  private onDirtyChange?: (dirty: boolean) => void;
  private onCloseRequest?: () => void;
  private onExpandToFullEditor?: () => void;
  private onSaveSettings?: () => Promise<void>;
  private disposeImage?: () => void;

  private history: HistoryManager<CloverInkDocument>;
  private dirty = false;
  private isSaving = false;
  private destroyed = false;

  // Tool state
  private activeTool: ToolType = 'pen';
  private penType: PenType = 'ink';
  private eraserMode: EraserMode = 'partial';
  private redactMode: RedactMode = 'pixelate';
  private color = '#111827';
  private highlighterColor = '#fde047';
  private strokeSize = 4;
  private eraserRadius = 14;
  private penOnlyMode: boolean;
  private userToggledPalmMode = false;
  private activePresetId: string | null = null;
  private hoverDocPos: { x: number; y: number } | null = null;
  private toolbarCollapsed = false;

  // Viewport transform
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private hasUserAdjustedViewport = false;
  private inlineHeightAutoExpanded = false;
  private lastWrapWidth = 0;
  private lastWrapHeight = 0;

  // DOM refs
  private toolbarEl!: HTMLElement;
  private toolbarTrackEl: HTMLElement | null = null;
  private tbScrollLeftBtn: HTMLButtonElement | null = null;
  private tbScrollRightBtn: HTMLButtonElement | null = null;
  private canvasWrapEl!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private popoverEl!: HTMLElement;
  private selectionBarEl!: HTMLElement;
  private cropBarEl!: HTMLElement;
  private snapHintEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private hudZoomBtn!: HTMLButtonElement;
  private hudModeBadge!: HTMLElement;
  private inlineOverlayEl: HTMLElement | null = null;
  private inlineTextBarEl: HTMLElement | null = null;
  private editingTextId: string | null = null;
  private commitActiveTextEdit: (() => void) | null = null;
  private syncActiveTextEditPos: (() => void) | null = null;
  private activeTextModified = false;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;
  private palmBtn: HTMLButtonElement | null = null;
  private themeBtn: HTMLButtonElement | null = null;
  private autoExpandBtn: HTMLButtonElement | null = null;
  private colorDotEl: HTMLElement | null = null;
  private sizeLabelEl: HTMLElement | null = null;
  private collapseBtn: HTMLButtonElement | null = null;
  private toolButtons = new Map<string, HTMLButtonElement>();
  private presetButtons = new Map<string, HTMLButtonElement>();
  private openPopoverKey: string | null = null;

  // Active interaction state
  private activePointerId: number | null = null;
  private inlineScrollTarget: HTMLElement | null = null;
  private currentStrokePoints: PointTuple[] = [];
  private draftElement: CloverElement | null = null;
  private eraserPath: [number, number][] = [];
  private pendingEraserPts: [number, number][] = [];
  private lastErasedPt: [number, number] | null = null;
  private eraserMutated = false;
  private lassoPoints: [number, number][] = [];
  private selectedIds = new Set<string>();
  private dragSelectionMode: 'none' | 'move' | 'scale' | 'rotate' | 'endpoint' = 'none';
  private scaleCornerIndex = -1;
  private endpointIndex: 0 | 1 = 0;
  private dragStartDoc: { x: number; y: number } | null = null;
  private preTransformDoc: CloverInkDocument | null = null;
  private scaleOriginBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  private rotateOriginCenter: { x: number; y: number } | null = null;
  private rotateStartAngle = 0;
  private rotateInitialRad = 0;
  private scaleTextOrigin: {
    cx: number;
    cy: number;
    startDist: number;
    fontSize: number;
    x: number;
    y: number;
  } | null = null;
  private scaleBoxOrigin: {
    cx: number;
    cy: number;
    startDist: number;
    origWidth: number;
    origHeight: number;
  } | null = null;

  // Draw & Hold shape snap
  private holdTimer: number | null = null;
  private holdAnchorScreen: { x: number; y: number } | null = null;
  private snappedShapeFromHold: ShapeElement | null = null;
  private snapHintTimer: number | null = null;

  // Double-tap / double-click tracking
  private lastTapTime = 0;
  private lastTapScreen: { x: number; y: number } | null = null;

  // Crop interaction
  private cropDraft: CropRect | null = null;
  private cropDragStart: { x: number; y: number } | null = null;

  // Panning / Touch gestures
  private isMousePanning = false;
  private spacePressed = false;
  private lastPanScreen: { x: number; y: number } | null = null;
  private activeTouches = new Map<number, TouchPoint>();
  private maxTouchesInGesture = 0;
  private gestureMoved = false;
  private lastPinchDist = 0;
  private lastPinchCenter: { x: number; y: number } | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private rafPending = false;

  constructor(options: CloverCanvasEditorOptions) {
    this.app = options.app;
    this.rootEl = options.containerEl;
    this.doc = options.doc;
    this.baseImage = options.baseImage;
    this.originalImage = options.originalImage ?? null;
    this.targetFile = options.targetFile;
    this.sourceNotePath = options.sourceNotePath;
    this.settings = options.settings;
    this.storage = options.storage;
    this.inlineMode = Boolean(options.inlineMode);
    this.onSaved = options.onSaved;
    this.onDirtyChange = options.onDirtyChange;
    this.onCloseRequest = options.onCloseRequest;
    this.onExpandToFullEditor = options.onExpandToFullEditor;
    this.onSaveSettings = options.onSaveSettings;
    this.disposeImage = options.disposeImage;

    this.penOnlyMode = options.settings.defaultPenOnlyMode;
    this.history = new HistoryManager(this.doc, 100);

    if (this.settings.penPresets.length > 0) {
      const first =
        this.doc.kind === 'image-annotation'
          ? this.settings.penPresets[1] || this.settings.penPresets[0]
          : this.settings.penPresets[0];
      this.applyPenPreset(first, false);
    } else if (this.doc.kind === 'image-annotation') {
      this.color = '#ef4444';
    }

    this.buildUI();
    this.attachEvents();
    this.fitToView();
    this.requestRender();
    window.requestAnimationFrame(() => {
      if (this.destroyed) return;
      if (this.inlineMode) {
        const hostWidth = this.rootEl.getBoundingClientRect().width;
        const tbHeight = this.toolbarEl?.getBoundingClientRect().height || 48;
        const size = getDocumentCanvasSize(this.doc);
        const initH = computeInitialInlineHeight(
          size.width,
          size.height,
          hostWidth,
          tbHeight + 16,
          window.innerHeight || 800
        );
        if (initH !== 380) {
          this.rootEl.setCssStyles({ height: `${initH}px` });
        }
      }
      if (!this.hasUserAdjustedViewport) {
        this.fitToView();
      }
      this.updateToolbarScrollControls();
    });
    void ensureCloverFontsLoaded(() => {
      if (!this.destroyed) {
        this.requestRender();
      }
    });
  }

  public isDirty(): boolean {
    return this.dirty || (this.commitActiveTextEdit !== null && this.activeTextModified);
  }

  public getDocument(): CloverInkDocument {
    return this.doc;
  }

  public updateSourceImagePath(newPath: string): void {
    this.doc.sourceImagePath = newPath;
  }

  public async saveNow(): Promise<void> {
    if (this.commitActiveTextEdit) {
      this.commitActiveTextEdit();
    }
    if (this.doc.kind === 'note') {
      await this.performNoteSave(false);
    } else if (this.dirty) {
      await this.performImageSave(true, false);
    }
  }

  private setDirty(next: boolean): void {
    if (this.dirty !== next) {
      this.dirty = next;
      this.onDirtyChange?.(next);
    }
    this.updateSaveIndicator();
  }

  private maybeAutoExpandCanvas(doc: CloverInkDocument, addedOrUpdated?: CloverElement): CloverInkDocument {
    if (!this.settings.autoExpandCanvas) {
      return doc;
    }
    const b = addedOrUpdated ? getElementBounds(addedOrUpdated) : getSelectionBounds(doc.elements);
    if (!b) {
      return doc;
    }

    if (doc.kind === 'note') {
      const expanded = computeNoteCanvasAutoExpand({
        docWidth: doc.width,
        docHeight: doc.height,
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY,
        edgePad: this.inlineMode ? 48 : 80,
        step: 240,
      });
      if (!expanded) {
        return doc;
      }

      const { addLeft, addTop, nextWidth, nextHeight } = expanded;
      const shiftedElements =
        addLeft === 0 && addTop === 0
          ? doc.elements
          : doc.elements.map((el) => translateElement(el, addLeft, addTop));
      const shiftedCrop =
        doc.crop && (addLeft !== 0 || addTop !== 0)
          ? { ...doc.crop, x: doc.crop.x + addLeft, y: doc.crop.y + addTop }
          : doc.crop;

      if (addLeft !== 0 || addTop !== 0) {
        this.offsetX -= addLeft * this.scale;
        this.offsetY -= addTop * this.scale;
      }

      return {
        ...doc,
        width: nextWidth,
        height: nextHeight,
        elements: shiftedElements,
        crop: shiftedCrop,
      };
    }

    // Auto-expand margins around annotated images when writing near/past any edge
    const totalW = doc.margins.left + doc.width + doc.margins.right;
    const totalH = doc.margins.top + doc.height + doc.margins.bottom;
    const edgePad = 36;
    const step = 180;

    const addLeft = b.minX < edgePad ? Math.ceil((edgePad - b.minX + step) / step) * step : 0;
    const addTop = b.minY < edgePad ? Math.ceil((edgePad - b.minY + step) / step) * step : 0;
    const addRight =
      b.maxX > totalW - edgePad ? Math.ceil((b.maxX - (totalW - edgePad) + step) / step) * step : 0;
    const addBottom =
      b.maxY > totalH - edgePad ? Math.ceil((b.maxY - (totalH - edgePad) + step) / step) * step : 0;

    if (addLeft === 0 && addTop === 0 && addRight === 0 && addBottom === 0) {
      return doc;
    }

    const nextMargins: Margins = {
      top: doc.margins.top + addTop,
      right: doc.margins.right + addRight,
      bottom: doc.margins.bottom + addBottom,
      left: doc.margins.left + addLeft,
    };

    const shiftedElements =
      addLeft === 0 && addTop === 0
        ? doc.elements
        : doc.elements.map((el) => translateElement(el, addLeft, addTop));

    const shiftedCrop =
      doc.crop && (addLeft !== 0 || addTop !== 0)
        ? { ...doc.crop, x: doc.crop.x + addLeft, y: doc.crop.y + addTop }
        : doc.crop;

    if (addLeft !== 0 || addTop !== 0) {
      this.offsetX -= addLeft * this.scale;
      this.offsetY -= addTop * this.scale;
    }

    return {
      ...doc,
      margins: nextMargins,
      elements: shiftedElements,
      crop: shiftedCrop,
    };
  }

  private maybeAutoExpandInlineHost(docMaxY: number): void {
    if (!this.inlineMode || this.doc.kind !== 'note' || !this.settings.autoExpandCanvas) {
      return;
    }
    const hostRect = this.rootEl.getBoundingClientRect();
    const wrapRect = this.canvasWrapEl.getBoundingClientRect();
    if (hostRect.height <= 0 || wrapRect.height <= 0) return;

    const bottomScreenY = this.offsetY + docMaxY * this.scale;
    const nextHostH = computeInlineVerticalExpansion(
      hostRect.height,
      wrapRect.height,
      bottomScreenY
    );
    if (nextHostH === null) return;

    this.inlineHeightAutoExpanded = true;
    this.rootEl.setCssStyles({ height: `${nextHostH}px` });
    this.syncCanvasSize();
    this.requestRender();

    const updatedHostRect = this.rootEl.getBoundingClientRect();
    const overflowBottom = updatedHostRect.bottom - ((window.innerHeight || 800) - 24);
    if (overflowBottom > 0) {
      const scroller = this.findScrollableNoteContainer();
      if (scroller) {
        scroller.scrollTop += Math.min(overflowBottom, 200);
      }
    }
  }

  private getContentMaxY(doc: CloverInkDocument): number {
    let maxY = 0;
    for (const el of doc.elements) {
      const b = getElementBoundsCached(el);
      if (b.maxY > maxY) {
        maxY = b.maxY;
      }
    }
    return maxY;
  }

  private maybeAutoShrinkInlineHost(): void {
    if (!this.inlineMode || this.doc.kind !== 'note' || !this.settings.autoExpandCanvas) {
      return;
    }
    const hostRect = this.rootEl.getBoundingClientRect();
    const wrapRect = this.canvasWrapEl.getBoundingClientRect();
    if (hostRect.height <= 0 || wrapRect.height <= 0) return;

    const contentMaxY = this.getContentMaxY(this.doc);
    const contentBottomScreenY = contentMaxY > 0 ? this.offsetY + contentMaxY * this.scale : 0;
    const nextHostH = computeInlineVerticalShrink(
      hostRect.height,
      wrapRect.height,
      contentBottomScreenY
    );
    if (nextHostH === null) return;

    if (nextHostH <= 380) {
      this.inlineHeightAutoExpanded = false;
    }
    this.rootEl.setCssStyles({ height: `${nextHostH}px` });
    this.syncCanvasSize();
    this.requestRender();
  }

  private commitDocumentChange(nextDoc: CloverInkDocument, expandedFor?: CloverElement): void {
    let finalDoc = this.maybeAutoExpandCanvas(nextDoc, expandedFor);
    if (this.inlineMode && finalDoc.kind === 'note' && this.settings.autoExpandCanvas && !expandedFor) {
      const shrunkH = computeInlineDocShrinkHeight(finalDoc.height, this.getContentMaxY(finalDoc));
      if (shrunkH < finalDoc.height) {
        finalDoc = { ...finalDoc, height: shrunkH };
      }
    }
    this.doc = finalDoc;
    this.doc.updatedAt = Date.now();
    this.history.push(this.doc);
    this.setDirty(true);
    this.updateUndoRedoButtons();
    const finalExpanded = expandedFor
      ? finalDoc.elements.find((e) => e.id === expandedFor.id) || expandedFor
      : undefined;
    if (finalExpanded) {
      this.maybeAutoExpandInlineHost(getElementBounds(finalExpanded).maxY);
    } else if (this.inlineMode && this.doc.kind === 'note' && this.settings.autoExpandCanvas) {
      const contentMaxY = this.getContentMaxY(this.doc);
      if (contentMaxY > 0) {
        this.maybeAutoExpandInlineHost(contentMaxY);
      }
      this.maybeAutoShrinkInlineHost();
    }
    this.requestRender();
  }

  private applyPenPreset(preset: PenPreset, updateDom = true): void {
    this.activePresetId = preset.id;
    this.activeTool = preset.tool;
    this.penType = preset.penType;
    this.strokeSize = preset.size;
    if (preset.tool === 'highlighter') {
      this.highlighterColor = preset.color;
    } else {
      this.color = preset.color;
    }
    if (updateDom) {
      if (this.colorDotEl) {
        this.colorDotEl.setCssStyles({ backgroundColor: preset.color });
      }
      if (this.sizeLabelEl) {
        this.sizeLabelEl.setText(`${preset.size}px`);
      }
      this.updateToolButtonStates();
      this.updatePresetButtonStates();
      this.syncCanvasCursor();
    }
  }

  private buildUI(): void {
    this.rootEl.empty();
    this.rootEl.addClass('cloverink-editor-root');
    if (this.inlineMode) {
      this.rootEl.addClass('cloverink-inline-mode');
    }
    this.rootEl.toggleClass('cloverink-toolbar-bottom', this.settings.toolbarPosition === 'bottom');

    this.canvasWrapEl = this.rootEl.createDiv({
      cls: 'cloverink-canvas-wrap',
      attr: {
        tabindex: '0',
      },
    });

    this.toolbarEl = this.rootEl.createDiv({
      cls: this.inlineMode ? 'cloverink-toolbar' : 'cloverink-toolbar cloverink-floating-pill',
    });

    this.canvas = this.canvasWrapEl.createEl('canvas', { cls: 'cloverink-canvas' });
    this.applyToolbarIconSize();
    this.syncCanvasCursor();

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize 2D canvas.');
    }
    this.ctx = ctx;

    this.popoverEl = this.rootEl.createDiv({ cls: 'cloverink-popover is-hidden' });
    this.selectionBarEl = this.canvasWrapEl.createDiv({
      cls: 'cloverink-floating-bar is-hidden',
    });
    this.cropBarEl = this.canvasWrapEl.createDiv({
      cls: 'cloverink-floating-bar is-hidden',
    });
    this.snapHintEl = this.canvasWrapEl.createDiv({
      cls: 'cloverink-snap-hint is-hidden',
    });
    this.hudEl = this.canvasWrapEl.createDiv({ cls: 'cloverink-hud' });

    if (this.inlineMode) {
      this.buildInlineResizeHandle();
    }

    this.buildToolbar();
    this.buildSelectionBar();
    this.buildCropBar();
    this.buildHud();
    this.updateUndoRedoButtons();
    this.updateToolButtonStates();
    this.updatePresetButtonStates();
    this.updatePalmButton();
    this.updateThemeButton();
    this.updateAutoExpandButton();
    this.updateHud();
    if (!this.inlineMode) {
      window.requestAnimationFrame(() => this.applyFloatingToolbarPosition());
    }
  }

  private buildHud(): void {
    const hud = this.hudEl;
    hud.empty();

    const zoomOutBtn = hud.createEl('button', {
      text: '−',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', 'aria-label': 'Zoom out (-)' },
    });
    zoomOutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomByCenter(0.85);
    });

    this.hudZoomBtn = hud.createEl('button', {
      text: '100%',
      cls: 'cloverink-hud-btn cloverink-hud-zoom-label',
      attr: { type: 'button', 'aria-label': 'Fit to view (0)' },
    });
    this.hudZoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.fitToView();
    });

    const zoomInBtn = hud.createEl('button', {
      text: '+',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', 'aria-label': 'Zoom in (+)' },
    });
    zoomInBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomByCenter(1.18);
    });

    this.hudModeBadge = hud.createEl('button', {
      cls: 'cloverink-hud-btn cloverink-hud-mode',
      attr: { type: 'button', 'aria-label': 'Toggle stylus-only palm rejection' },
    });
    this.hudModeBadge.addEventListener('click', (e) => {
      e.stopPropagation();
      this.userToggledPalmMode = true;
      this.penOnlyMode = !this.penOnlyMode;
      this.updatePalmButton();
      this.updateHud();
    });
  }

  private zoomByCenter(factor: number): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.zoomAt(rect.width / 2, rect.height / 2, factor);
  }

  private updateHud(): void {
    if (this.hudZoomBtn) {
      this.hudZoomBtn.setText(`${Math.round(this.scale * 100)}%`);
    }
    if (this.hudModeBadge) {
      this.hudModeBadge.setText(this.penOnlyMode ? 'Stylus only' : 'Touch + pen');
    }
  }

  private applyToolbarIconSize(): void {
    const iconPx = Math.max(14, Math.min(28, Math.round(this.settings.toolbarIconSize || 18)));
    const btnPx = iconPx + 16;
    this.rootEl.setCssProps({
      '--cloverink-icon-size': `${iconPx}px`,
      '--cloverink-btn-size': `${btnPx}px`,
    });
  }

  private isCustomPointerTool(): boolean {
    return (
      this.activeTool === 'pen' ||
      this.activeTool === 'highlighter' ||
      this.activeTool === 'arrow' ||
      this.activeTool === 'line' ||
      this.activeTool === 'rect' ||
      this.activeTool === 'ellipse' ||
      this.activeTool === 'redact' ||
      this.activeTool === 'crop'
    );
  }

  private findScrollableNoteContainer(): HTMLElement | null {
    let cur = this.rootEl.parentElement;
    while (cur) {
      if (cur.hasClass('cm-scroller') || cur.hasClass('markdown-preview-view')) {
        return cur;
      }
      const style = window.getComputedStyle(cur);
      if (
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        cur.scrollHeight > cur.clientHeight
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  private syncCanvasCursor(): void {
    if (!this.canvas) return;
    this.canvas.removeClass(
      'cloverink-cursor-grab',
      'cloverink-cursor-grabbing',
      'cloverink-cursor-select',
      'cloverink-cursor-text',
      'cloverink-cursor-eraser',
      'cloverink-cursor-none'
    );
    if (this.isMousePanning || this.spacePressed) {
      this.canvas.addClass('cloverink-cursor-grabbing');
    } else if (this.activeTool === 'pan') {
      this.canvas.addClass('cloverink-cursor-grab');
    } else if (this.activeTool === 'lasso') {
      this.canvas.addClass('cloverink-cursor-select');
    } else if (this.activeTool === 'text') {
      this.canvas.addClass('cloverink-cursor-text');
    } else if (
      this.activeTool === 'eraser' ||
      (this.settings.pointerStyle !== 'default' && this.isCustomPointerTool())
    ) {
      this.canvas.addClass('cloverink-cursor-none');
    }
  }

  private buildInlineResizeHandle(): void {
    const handle = this.rootEl.createDiv({
      cls: 'cloverink-inline-resize-handle',
      attr: { 'aria-label': 'Drag to resize inline canvas height' },
    });
    handle.createSpan({ cls: 'cloverink-resize-pill' });

    let startY = 0;
    let startH = 380;

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      const nextH = Math.max(220, Math.min(2400, startH + (ev.clientY - startY)));
      this.rootEl.setCssStyles({ height: `${nextH}px` });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      startY = ev.clientY;
      startH = this.rootEl.getBoundingClientRect().height || 380;
      try {
        handle.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    // Block Obsidian Android pull-down command palette gesture while dragging resize bar
    handle.addEventListener(
      'touchstart',
      (ev) => {
        ev.stopPropagation();
      },
      { passive: true }
    );
    handle.addEventListener(
      'touchmove',
      (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      },
      { passive: false }
    );
    handle.addEventListener('touchend', (ev) => ev.stopPropagation());
    handle.addEventListener('touchcancel', (ev) => ev.stopPropagation());
  }

  private setSafeIcon(el: HTMLElement, icon: string, fallback?: string): void {
    el.empty();
    setIcon(el, icon);
    if (!el.querySelector('svg') && fallback) {
      setIcon(el, fallback);
    }
  }

  private createToolBtn(
    parent: HTMLElement,
    icon: string,
    label: string,
    onClick: (btn: HTMLButtonElement) => void,
    key?: string,
    fallbackIcon?: string
  ): HTMLButtonElement {
    const btn = parent.createEl('button', {
      cls: 'cloverink-btn',
      attr: { 'aria-label': label, type: 'button' },
    });
    this.setSafeIcon(btn, icon, fallbackIcon);
    setTooltip(btn, label, { delay: 450, placement: 'top' });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick(btn);
    });
    if (key) {
      this.toolButtons.set(key, btn);
    }
    return btn;
  }

  private isToolbarItemApplicable(id: ToolbarItemId): boolean {
    if (id === 'presets') return this.settings.penPresets.length > 0;
    if (id === 'theme') {
      return this.doc.kind !== 'image-annotation';
    }
    return true;
  }

  public refreshFromSettings(): void {
    if (this.destroyed || !this.toolbarEl) return;
    this.closePopover();
    this.rootEl.toggleClass('cloverink-toolbar-bottom', this.settings.toolbarPosition === 'bottom');
    this.applyToolbarIconSize();
    this.buildToolbar();
    if (this.activePresetId) {
      const matchedPreset = this.settings.penPresets.find((p) => p.id === this.activePresetId);
      if (matchedPreset) {
        this.applyPenPreset(matchedPreset, true);
      }
    }
    this.updateUndoRedoButtons();
    this.updateToolButtonStates();
    this.updatePresetButtonStates();
    this.updatePalmButton();
    this.updateThemeButton();
    this.updateAutoExpandButton();
    this.updateSaveIndicator();
    this.syncCanvasCursor();
    if (!this.inlineMode) {
      window.requestAnimationFrame(() => {
        this.applyFloatingToolbarPosition();
        this.clampFloatingToolbar();
      });
    }
    this.requestRender();
  }

  public refreshToolbar(): void {
    this.refreshFromSettings();
  }

  private buildToolbar(): void {
    const tb = this.toolbarEl;
    tb.empty();
    this.toolButtons.clear();
    this.presetButtons.clear();
    this.palmBtn = null;
    this.themeBtn = null;
    this.autoExpandBtn = null;
    this.colorDotEl = null;
    this.sizeLabelEl = null;

    if (!this.inlineMode) {
      const dragHandle = tb.createDiv({
        cls: 'cloverink-drag-handle',
        attr: { 'aria-label': 'Drag to move toolbar (double-click to reset)' },
      });
      this.setSafeIcon(dragHandle, 'grip-vertical');
      setTooltip(dragHandle, 'Drag to move toolbar (double-click to reset)', { delay: 450, placement: 'top' });
      this.attachToolbarDrag(dragHandle);
    }

    this.tbScrollLeftBtn = tb.createEl('button', {
      cls: 'cloverink-tb-scroll-btn is-left is-hidden',
      attr: { type: 'button', 'aria-label': 'Scroll toolbar left' },
    });
    this.setSafeIcon(this.tbScrollLeftBtn, 'chevron-left');
    setTooltip(this.tbScrollLeftBtn, 'Scroll toolbar left', { delay: 450, placement: 'top' });

    const track = tb.createDiv({ cls: 'cloverink-toolbar-track' });
    this.toolbarTrackEl = track;
    track.addEventListener(
      'touchstart',
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );
    track.addEventListener(
      'touchmove',
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );
    track.addEventListener(
      'wheel',
      (e) => {
        if (track.scrollWidth > track.clientWidth + 2 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          track.scrollLeft += e.deltaY;
        }
      },
      { passive: false }
    );
    track.addEventListener('scroll', () => {
      this.updateToolbarScrollControls();
    });

    this.tbScrollLeftBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const step = Math.max(120, Math.round(track.clientWidth * 0.65));
      track.scrollBy({ left: -step, behavior: 'smooth' });
    });

    const orderedItems = normalizeToolbarItems(this.settings.toolbarItems).filter((item) =>
      this.isToolbarItemApplicable(item.id)
    );
    const visibleItems = orderedItems.filter((item) => item.visible);

    let activeGroup: HTMLElement | null = null;
    const ensureMainGroup = (): HTMLElement => {
      if (!activeGroup) {
        activeGroup = track.createDiv({ cls: 'cloverink-btn-group' });
      }
      return activeGroup;
    };

    for (const item of visibleItems) {
      switch (item.id) {
        case 'history': {
          activeGroup = null;
          const histGroup = track.createDiv({ cls: 'cloverink-btn-group' });
          this.undoBtn = this.createToolBtn(histGroup, 'undo-2', 'Undo (Ctrl+Z or 2-finger tap)', () =>
            this.undo()
          );
          this.redoBtn = this.createToolBtn(histGroup, 'redo-2', 'Redo (Ctrl+Shift+Z or 3-finger tap)', () =>
            this.redo()
          );
          break;
        }
        case 'presets': {
          activeGroup = null;
          const presetGroup = track.createDiv({ cls: 'cloverink-btn-group cloverink-preset-group' });
          for (const preset of this.settings.penPresets) {
            const pLabel = `${preset.label} (${preset.size}px)`;
            const pBtn = presetGroup.createEl('button', {
              cls: 'cloverink-btn cloverink-preset-btn',
              attr: { type: 'button', 'aria-label': pLabel },
            });
            setTooltip(pBtn, pLabel, { delay: 450, placement: 'top' });
            const dot = pBtn.createSpan({ cls: 'cloverink-preset-dot' });
            dot.setCssStyles({ backgroundColor: preset.color });
            if (preset.tool === 'highlighter') {
              dot.addClass('is-highlighter');
            }
            pBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              this.applyPenPreset(preset, true);
              this.closePopover();
            });
            this.presetButtons.set(preset.id, pBtn);
          }
          break;
        }
        case 'pen': {
          this.createToolBtn(
            ensureMainGroup(),
            'pen-tool',
            'Pen (P, tap again for nib style)',
            (btn) => {
              if (this.activeTool === 'pen') {
                this.togglePopover('pen', btn, (el) => this.renderPenPopover(el));
              } else {
                this.activePresetId = null;
                this.updatePresetButtonStates();
                this.setActiveTool('pen');
                this.closePopover();
              }
            },
            'pen'
          );
          break;
        }
        case 'highlighter': {
          this.createToolBtn(
            ensureMainGroup(),
            'highlighter',
            'Highlighter (H)',
            () => {
              this.activePresetId = null;
              this.updatePresetButtonStates();
              this.setActiveTool('highlighter');
              this.closePopover();
            },
            'highlighter',
            'edit-2'
          );
          break;
        }
        case 'eraser': {
          this.createToolBtn(
            ensureMainGroup(),
            'eraser',
            'Eraser (E, tap again for mode and size)',
            (btn) => {
              if (this.activeTool === 'eraser') {
                this.togglePopover('eraser', btn, (el) => this.renderEraserPopover(el));
              } else {
                this.setActiveTool('eraser');
                this.closePopover();
              }
            },
            'eraser'
          );
          break;
        }
        case 'style': {
          const drawGroup = ensureMainGroup();
          const sizeBtn = drawGroup.createEl('button', {
            cls: 'cloverink-btn cloverink-color-trigger',
            attr: { 'aria-label': 'Color and stroke size', type: 'button' },
          });
          setTooltip(sizeBtn, 'Color and stroke size', { delay: 450, placement: 'top' });
          const dot = sizeBtn.createSpan({ cls: 'cloverink-color-dot' });
          dot.setCssStyles({ backgroundColor: this.getActiveColor() });
          this.colorDotEl = dot;
          this.sizeLabelEl = sizeBtn.createSpan({
            text: `${this.strokeSize}px`,
            cls: 'cloverink-size-pill',
          });
          sizeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.togglePopover('style', sizeBtn, (el) => this.renderStylePopover(el, dot));
          });
          break;
        }
        case 'lasso': {
          this.createToolBtn(
            ensureMainGroup(),
            'lasso',
            'Select and lasso (L)',
            () => {
              this.setActiveTool('lasso');
              this.closePopover();
            },
            'lasso',
            'mouse-pointer'
          );
          break;
        }
        case 'text': {
          this.createToolBtn(
            ensureMainGroup(),
            'type',
            'Text label (T, double-tap existing text to edit)',
            () => {
              this.setActiveTool('text');
              this.closePopover();
            },
            'text'
          );
          break;
        }
        case 'image': {
          this.createToolBtn(
            ensureMainGroup(),
            'image-plus',
            'Upload image to canvas',
            () => {
              this.closePopover();
              this.openInsertImageFilePicker();
            },
            undefined,
            'image'
          );
          break;
        }
        case 'shapes': {
          this.createToolBtn(
            ensureMainGroup(),
            'shapes',
            'Shapes (Arrow, Line, Rectangle, Ellipse)',
            (btn) => {
              this.togglePopover('shapes', btn, (el) => this.renderShapesPopover(el));
            },
            'shapes'
          );
          break;
        }
        case 'redact': {
          this.createToolBtn(
            ensureMainGroup(),
            'eye-off',
            'Redact (pixelate, blur, or solid)',
            (btn) => {
              if (this.activeTool === 'redact') {
                this.togglePopover('redact', btn, (el) => this.renderRedactPopover(el));
              } else {
                this.setActiveTool('redact');
                this.closePopover();
              }
            },
            'redact'
          );
          break;
        }
        case 'crop': {
          this.createToolBtn(
            ensureMainGroup(),
            'crop',
            'Crop image (C)',
            () => {
              this.setActiveTool('crop');
              this.closePopover();
            },
            'crop'
          );
          break;
        }
        case 'margins': {
          this.createToolBtn(
            ensureMainGroup(),
            'maximize-2',
            'Expandable margins and rotate / flip',
            (btn) => {
              this.togglePopover('margins', btn, (el) => this.renderMarginsAndTransformPopover(el));
            }
          );
          break;
        }
        case 'template': {
          this.createToolBtn(
            ensureMainGroup(),
            'grid',
            'Paper template',
            (btn) => {
              this.togglePopover('template', btn, (el) => this.renderTemplatePopover(el));
            }
          );
          break;
        }
        case 'theme': {
          this.themeBtn = this.createToolBtn(
            ensureMainGroup(),
            'contrast',
            'Toggle dark and light mode ink adaptation',
            () => {
              this.commitDocumentChange({ ...this.doc, adaptToTheme: !this.doc.adaptToTheme });
              this.updateThemeButton();
            }
          );
          break;
        }
        case 'pan': {
          this.createToolBtn(
            ensureMainGroup(),
            'hand',
            'Pan canvas (or hold Space)',
            () => {
              this.setActiveTool('pan');
              this.closePopover();
            },
            'pan'
          );
          break;
        }
        case 'palm': {
          this.palmBtn = this.createToolBtn(
            ensureMainGroup(),
            'pen-line',
            'Stylus-only palm rejection',
            () => {
              this.userToggledPalmMode = true;
              this.penOnlyMode = !this.penOnlyMode;
              this.updatePalmButton();
              this.updateHud();
            },
            undefined,
            'edit-3'
          );
          break;
        }
        case 'autoExpand': {
          this.autoExpandBtn = this.createToolBtn(
            ensureMainGroup(),
            'unfold-vertical',
            'Auto-expand canvas',
            () => {
              this.settings.autoExpandCanvas = !this.settings.autoExpandCanvas;
              this.updateAutoExpandButton();
              this.showSnapHint(this.settings.autoExpandCanvas ? 'Auto-expand: on' : 'Auto-expand: off');
              void this.onSaveSettings?.();
            },
            undefined,
            'arrow-up-down'
          );
          break;
        }
        case 'ocr': {
          this.createToolBtn(
            ensureMainGroup(),
            'scan-text',
            'OCR text recognition',
            () => {
              this.closePopover();
              this.openOcrModal();
            },
            undefined,
            'file-text'
          );
          break;
        }
        case 'fit': {
          this.createToolBtn(ensureMainGroup(), 'scan', 'Fit to view (0)', () => {
            this.fitToView();
            this.closePopover();
          });
          break;
        }
        case 'copy': {
          this.createToolBtn(ensureMainGroup(), 'copy', 'Copy image to clipboard', () => {
            this.closePopover();
            void this.copyImageToClipboard();
          });
          break;
        }
        case 'clear': {
          this.createToolBtn(ensureMainGroup(), 'trash-2', 'Clear canvas', () => {
            this.closePopover();
            void this.clearCanvas();
          });
          break;
        }
      }
    }

    this.tbScrollRightBtn = tb.createEl('button', {
      cls: 'cloverink-tb-scroll-btn is-right is-hidden',
      attr: { type: 'button', 'aria-label': 'Scroll toolbar right' },
    });
    this.setSafeIcon(this.tbScrollRightBtn, 'chevron-right');
    setTooltip(this.tbScrollRightBtn, 'Scroll toolbar right', { delay: 450, placement: 'top' });
    this.tbScrollRightBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const step = Math.max(120, Math.round(track.clientWidth * 0.65));
      track.scrollBy({ left: step, behavior: 'smooth' });
    });

    const pinned = tb.createDiv({ cls: 'cloverink-toolbar-pinned' });

    // Overflow "More (...)" menu keeps toolbar strictly single-line
    const moreItems = orderedItems.filter((item) => !item.visible);
    if (moreItems.length > 0) {
      const moreGroup = pinned.createDiv({ cls: 'cloverink-btn-group' });
      this.createToolBtn(
        moreGroup,
        'more-horizontal',
        'More tools and actions',
        (btn) => {
          this.togglePopover('more', btn, (el) => this.renderMorePopover(el, btn));
        },
        'more'
      );
    }

    // Save & Actions
    const saveGroup = pinned.createDiv({ cls: 'cloverink-btn-group cloverink-save-group' });
    const saveLabel = this.inlineMode ? 'Save and close inline canvas' : 'Save (Ctrl+S)';
    this.saveBtn = saveGroup.createEl('button', {
      cls: 'cloverink-btn cloverink-save-btn mod-cta',
      attr: { 'aria-label': saveLabel, type: 'button' },
    });
    this.setSafeIcon(this.saveBtn, this.inlineMode ? 'check' : 'save');
    setTooltip(this.saveBtn, saveLabel, { delay: 450, placement: 'top' });
    this.saveBtn.createSpan({
      text: this.inlineMode ? 'Done' : 'Save',
      cls: 'cloverink-save-label',
    });
    this.saveBtn.addEventListener('click', () => {
      void this.handleDefaultSave(this.inlineMode);
    });

    if (this.inlineMode && this.onExpandToFullEditor) {
      this.createToolBtn(saveGroup, 'external-link', 'Open in full editor', () => {
        void this.saveNow().then(() => {
          this.onExpandToFullEditor?.();
        });
      });
    }

    if (!this.inlineMode) {
      this.collapseBtn = this.createToolBtn(
        saveGroup,
        this.toolbarCollapsed ? 'chevron-down' : 'chevron-up',
        this.toolbarCollapsed ? 'Expand toolbar' : 'Collapse toolbar (Zen mode)',
        () => this.toggleToolbarCollapse()
      );
      this.collapseBtn.addClass('cloverink-collapse-btn');
    }

    if (this.onCloseRequest) {
      this.createToolBtn(
        saveGroup,
        'x',
        this.inlineMode ? 'Cancel without saving' : 'Close editor',
        () => {
          this.onCloseRequest?.();
        }
      );
    }

    window.requestAnimationFrame(() => this.updateToolbarScrollControls());
  }

  private updateToolbarScrollControls(): void {
    const track = this.toolbarTrackEl;
    if (!track || !this.toolbarEl) return;
    const overflow = track.scrollWidth > track.clientWidth + 2;
    const canLeft = overflow && track.scrollLeft > 2;
    const canRight = overflow && track.scrollLeft + track.clientWidth < track.scrollWidth - 2;
    this.toolbarEl.toggleClass('has-overflow', overflow);
    this.tbScrollLeftBtn?.toggleClass('is-hidden', !canLeft);
    this.tbScrollRightBtn?.toggleClass('is-hidden', !canRight);
  }

  private toggleToolbarCollapse(): void {
    this.toolbarCollapsed = !this.toolbarCollapsed;
    this.toolbarEl.toggleClass('is-collapsed', this.toolbarCollapsed);
    if (this.collapseBtn) {
      this.collapseBtn.empty();
      setIcon(this.collapseBtn, this.toolbarCollapsed ? 'chevron-down' : 'chevron-up');
      this.collapseBtn.setAttribute(
        'aria-label',
        this.toolbarCollapsed ? 'Expand toolbar' : 'Collapse toolbar (Zen mode)'
      );
    }
    this.closePopover();
    window.requestAnimationFrame(() => this.clampFloatingToolbar());
  }

  private applyFloatingToolbarPosition(): void {
    if (this.inlineMode || !this.toolbarEl) return;
    const rootRect = this.rootEl.getBoundingClientRect();
    const tbRect = this.toolbarEl.getBoundingClientRect();
    if (rootRect.width <= 0 || rootRect.height <= 0) return;

    const saved = this.settings.toolbarFloatingPos;
    let x: number;
    let y: number;

    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      x = saved.x;
      y = saved.y;
    } else {
      x = Math.max(8, (rootRect.width - tbRect.width) / 2);
      y =
        this.settings.toolbarPosition === 'bottom'
          ? Math.max(8, rootRect.height - tbRect.height - 12)
          : 10;
    }

    this.toolbarEl.setCssStyles({
      left: `${Math.max(8, Math.min(rootRect.width - tbRect.width - 8, x))}px`,
      top: `${Math.max(8, Math.min(rootRect.height - tbRect.height - 8, y))}px`,
    });
  }

  private clampFloatingToolbar(): void {
    if (this.inlineMode || !this.toolbarEl) return;
    if (!this.settings.toolbarFloatingPos) {
      this.applyFloatingToolbarPosition();
      return;
    }
    const rootRect = this.rootEl.getBoundingClientRect();
    const tbRect = this.toolbarEl.getBoundingClientRect();
    if (rootRect.width <= 0 || rootRect.height <= 0) return;
    const curLeft = tbRect.left - rootRect.left;
    const curTop = tbRect.top - rootRect.top;
    const maxLeft = Math.max(8, rootRect.width - tbRect.width - 8);
    const maxTop = Math.max(8, rootRect.height - tbRect.height - 8);
    this.toolbarEl.setCssStyles({
      left: `${Math.max(8, Math.min(maxLeft, curLeft))}px`,
      top: `${Math.max(8, Math.min(maxTop, curTop))}px`,
    });
  }

  private attachToolbarDrag(handle: HTMLElement): void {
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;
    let dragged = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.hypot(dx, dy) > 3) dragged = true;
      const rootRect = this.rootEl.getBoundingClientRect();
      const tbRect = this.toolbarEl.getBoundingClientRect();
      const nextX = Math.max(8, Math.min(rootRect.width - tbRect.width - 8, origLeft + dx));
      const nextY = Math.max(8, Math.min(rootRect.height - tbRect.height - 8, origTop + dy));
      this.toolbarEl.setCssStyles({ left: `${nextX}px`, top: `${nextY}px` });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (dragged) {
        const rootRect = this.rootEl.getBoundingClientRect();
        const tbRect = this.toolbarEl.getBoundingClientRect();
        this.settings.toolbarFloatingPos = {
          x: Math.round(tbRect.left - rootRect.left),
          y: Math.round(tbRect.top - rootRect.top),
        };
        void this.onSaveSettings?.();
      }
    };

    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.closePopover();
      const rootRect = this.rootEl.getBoundingClientRect();
      const tbRect = this.toolbarEl.getBoundingClientRect();
      startX = ev.clientX;
      startY = ev.clientY;
      origLeft = tbRect.left - rootRect.left;
      origTop = tbRect.top - rootRect.top;
      dragged = false;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    handle.addEventListener(
      'touchstart',
      (ev) => {
        ev.stopPropagation();
      },
      { passive: true }
    );
    handle.addEventListener(
      'touchmove',
      (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      },
      { passive: false }
    );
    handle.addEventListener('touchend', (ev) => ev.stopPropagation());

    handle.addEventListener('dblclick', (ev) => {
      ev.stopPropagation();
      this.settings.toolbarFloatingPos = null;
      this.applyFloatingToolbarPosition();
      void this.onSaveSettings?.();
    });
  }

  private getSingleSelectedText(): TextElement | null {
    if (this.selectedIds.size !== 1) return null;
    const only = this.doc.elements.find((el) => this.selectedIds.has(el.id));
    return only && only.type === 'text' ? only : null;
  }

  private buildSelectionBar(): void {
    const bar = this.selectionBarEl;
    bar.empty();

    const singleText = this.getSingleSelectedText();
    const onlySelected =
      this.selectedIds.size === 1
        ? this.doc.elements.find((el) => this.selectedIds.has(el.id))
        : null;
    const isOnlyImages =
      this.selectedIds.size > 0 &&
      this.doc.elements
        .filter((el) => this.selectedIds.has(el.id))
        .every((el) => el.type === 'image');

    if (singleText) {
      const editBtn = bar.createEl('button', { text: 'Edit text', cls: 'cloverink-mini-btn mod-cta' });
      editBtn.addEventListener('click', () => {
        const current = this.getSingleSelectedText();
        if (current) {
          this.openInlineTextInput(current.x, current.y, current);
        }
      });
    }

    if (
      onlySelected &&
      (onlySelected.type === 'text' ||
        onlySelected.type === 'shape' ||
        onlySelected.type === 'image') &&
      onlySelected.rotation &&
      Math.abs(onlySelected.rotation) > 0.01
    ) {
      const resetRotBtn = bar.createEl('button', { text: '0°', cls: 'cloverink-mini-btn' });
      resetRotBtn.addEventListener('click', () => {
        this.commitDocumentChange({
          ...this.doc,
          elements: this.doc.elements.map((el) =>
            el.id === onlySelected.id &&
            (el.type === 'text' || el.type === 'shape' || el.type === 'image')
              ? { ...el, rotation: 0 }
              : el
          ),
        });
        this.updateSelectionBar();
      });
    }

    if (!isOnlyImages) {
      const colorInput = bar.createEl('input', {
        type: 'color',
        value: singleText ? singleText.color : this.color,
        cls: 'cloverink-inline-color',
        attr: { 'aria-label': 'Recolor selected' },
      });
      colorInput.addEventListener('change', () => {
        this.recolorSelected(colorInput.value);
      });
    }

    if (this.doc.elements.length > 1) {
      bar.createSpan({ cls: 'cloverink-bar-sep' });

      const frontBtn = bar.createEl('button', {
        cls: 'cloverink-mini-btn cloverink-mini-icon-btn',
        attr: { type: 'button', 'aria-label': 'Bring selection to front' },
      });
      this.setSafeIcon(frontBtn, 'arrow-up-to-line', 'chevrons-up');
      setTooltip(frontBtn, 'Bring to front', { delay: 400, placement: 'top' });
      frontBtn.addEventListener('click', () => this.reorderSelection('front'));

      const backBtn = bar.createEl('button', {
        cls: 'cloverink-mini-btn cloverink-mini-icon-btn',
        attr: { type: 'button', 'aria-label': 'Send selection to back' },
      });
      this.setSafeIcon(backBtn, 'arrow-down-to-line', 'chevrons-down');
      setTooltip(backBtn, 'Send to back', { delay: 400, placement: 'top' });
      backBtn.addEventListener('click', () => this.reorderSelection('back'));
    }

    bar.createSpan({ cls: 'cloverink-bar-sep' });

    const dupBtn = bar.createEl('button', {
      cls: 'cloverink-mini-btn cloverink-mini-icon-btn',
      attr: { type: 'button', 'aria-label': 'Duplicate (Ctrl+D)' },
    });
    this.setSafeIcon(dupBtn, 'copy');
    setTooltip(dupBtn, 'Duplicate (Ctrl+D)', { delay: 400, placement: 'top' });
    dupBtn.addEventListener('click', () => this.duplicateSelected());

    const delBtn = bar.createEl('button', {
      cls: 'cloverink-mini-btn cloverink-mini-icon-btn is-danger',
      attr: { type: 'button', 'aria-label': 'Delete (Del)' },
    });
    this.setSafeIcon(delBtn, 'trash-2');
    setTooltip(delBtn, 'Delete (Del)', { delay: 400, placement: 'top' });
    delBtn.addEventListener('click', () => this.deleteSelected());

    const clearBtn = bar.createEl('button', {
      cls: 'cloverink-mini-btn cloverink-mini-icon-btn',
      attr: { type: 'button', 'aria-label': 'Deselect (Esc)' },
    });
    this.setSafeIcon(clearBtn, 'check');
    setTooltip(clearBtn, 'Deselect (Esc)', { delay: 400, placement: 'top' });
    clearBtn.addEventListener('click', () => {
      this.selectedIds.clear();
      this.updateSelectionBar();
      this.requestRender();
    });
  }

  private buildCropBar(): void {
    const bar = this.cropBarEl;
    bar.empty();
    bar.createSpan({ text: 'Drag on canvas to set crop region', cls: 'cloverink-bar-hint' });

    const applyBtn = bar.createEl('button', {
      text: 'Apply crop',
      cls: 'cloverink-mini-btn mod-cta',
    });
    applyBtn.addEventListener('click', () => {
      if (this.cropDraft && this.cropDraft.width > 10 && this.cropDraft.height > 10) {
        this.commitDocumentChange({ ...this.doc, crop: { ...this.cropDraft } });
      }
      this.cropDraft = null;
      this.setActiveTool('pen');
    });

    const resetBtn = bar.createEl('button', { text: 'Reset crop', cls: 'cloverink-mini-btn' });
    resetBtn.addEventListener('click', () => {
      this.cropDraft = null;
      const next = { ...this.doc };
      delete next.crop;
      this.commitDocumentChange(next);
      this.requestRender();
    });

    const cancelBtn = bar.createEl('button', { text: 'Cancel', cls: 'cloverink-mini-btn' });
    cancelBtn.addEventListener('click', () => {
      this.cropDraft = null;
      this.setActiveTool('pen');
    });
  }

  private updateSelectionBar(): void {
    if (this.selectedIds.size > 0) {
      this.buildSelectionBar();
      this.selectionBarEl.removeClass('is-hidden');
    } else {
      this.selectionBarEl.addClass('is-hidden');
    }
  }

  private updateCropBar(): void {
    if (this.activeTool === 'crop') {
      this.cropBarEl.removeClass('is-hidden');
    } else {
      this.cropBarEl.addClass('is-hidden');
    }
  }

  private updateUndoRedoButtons(): void {
    this.undoBtn.disabled = !this.history.canUndo();
    this.redoBtn.disabled = !this.history.canRedo();
  }

  private updatePalmButton(): void {
    if (!this.palmBtn) return;
    const label = this.penOnlyMode
      ? 'Palm rejection on: stylus draws, fingers pan and zoom'
      : 'Palm rejection off: 1-finger touch draws';
    this.palmBtn.toggleClass('is-active', this.penOnlyMode);
    this.palmBtn.setAttribute('aria-pressed', String(this.penOnlyMode));
    this.palmBtn.setAttribute('aria-label', label);
    setTooltip(this.palmBtn, label, { delay: 450, placement: 'top' });
  }

  private updateThemeButton(): void {
    if (!this.themeBtn) return;
    const label = this.doc.adaptToTheme
      ? 'Theme ink adaptation on (adapts to dark and light mode)'
      : 'Theme ink adaptation off (fixed colors)';
    this.themeBtn.toggleClass('is-active', this.doc.adaptToTheme);
    this.themeBtn.setAttribute('aria-pressed', String(this.doc.adaptToTheme));
    this.themeBtn.setAttribute('aria-label', label);
    setTooltip(this.themeBtn, label, { delay: 450, placement: 'top' });
  }

  private updateAutoExpandButton(): void {
    if (!this.autoExpandBtn) return;
    const label = this.settings.autoExpandCanvas
      ? 'Auto-expand canvas: on'
      : 'Auto-expand canvas: off';
    this.autoExpandBtn.toggleClass('is-active', this.settings.autoExpandCanvas);
    this.autoExpandBtn.setAttribute('aria-pressed', String(this.settings.autoExpandCanvas));
    this.autoExpandBtn.setAttribute('aria-label', label);
    setTooltip(this.autoExpandBtn, label, { delay: 450, placement: 'top' });
  }

  private updateSaveIndicator(): void {
    this.saveBtn.toggleClass('has-unsaved', this.isDirty());
  }

  private setActiveTool(tool: ToolType): void {
    if (this.commitActiveTextEdit) {
      this.commitActiveTextEdit();
    }
    this.activeTool = tool;
    const keepSingleText = tool === 'text' && this.getSingleSelectedText() !== null;
    if (tool !== 'lasso' && !keepSingleText && this.selectedIds.size > 0) {
      this.selectedIds.clear();
      this.updateSelectionBar();
    }
    this.updateCropBar();
    this.updateToolButtonStates();
    this.syncCanvasCursor();
    this.requestRender();
  }

  private updateToolButtonStates(): void {
    for (const [key, btn] of this.toolButtons.entries()) {
      const isShapeTool =
        key === 'shapes' &&
        (this.activeTool === 'arrow' ||
          this.activeTool === 'line' ||
          this.activeTool === 'rect' ||
          this.activeTool === 'ellipse');
      const active = key === this.activeTool || isShapeTool;
      btn.toggleClass('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  private updatePresetButtonStates(): void {
    for (const [id, btn] of this.presetButtons.entries()) {
      const active = id === this.activePresetId;
      btn.toggleClass('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  private togglePopover(
    key: string,
    anchorBtn: HTMLElement,
    builder: (el: HTMLElement) => void
  ): void {
    if (this.openPopoverKey === key && !this.popoverEl.hasClass('is-hidden')) {
      this.closePopover();
      return;
    }
    this.openPopoverKey = key;
    this.popoverEl.empty();
    this.popoverEl.toggleClass('is-icon-menu', key === 'more');
    builder(this.popoverEl);
    this.popoverEl.removeClass('is-hidden');

    const rootRect = this.rootEl.getBoundingClientRect();
    const btnRect = anchorBtn.getBoundingClientRect();
    const popRect = this.popoverEl.getBoundingClientRect();
    const maxAvailW = Math.max(180, rootRect.width - 16);
    const popW = Math.min(maxAvailW, Math.max(200, popRect.width || 260));
    const popH = popRect.height || 260;
    const left = Math.max(8, Math.min(rootRect.width - popW - 8, btnRect.left - rootRect.left));
    const spaceBelow = rootRect.bottom - btnRect.bottom;
    const spaceAbove = btnRect.top - rootRect.top;
    const placeAbove = spaceBelow < popH + 16 && spaceAbove > spaceBelow;
    const availH = Math.max(120, Math.floor((placeAbove ? spaceAbove : spaceBelow) - 16));

    if (placeAbove) {
      this.popoverEl.setCssStyles({
        left: `${left}px`,
        top: 'auto',
        bottom: `${Math.max(8, rootRect.bottom - btnRect.top + 8)}px`,
        maxHeight: `${availH}px`,
      });
    } else {
      this.popoverEl.setCssStyles({
        left: `${left}px`,
        bottom: 'auto',
        top: `${Math.max(8, btnRect.bottom - rootRect.top + 8)}px`,
        maxHeight: `${availH}px`,
      });
    }
  }

  private closePopover(): void {
    this.openPopoverKey = null;
    this.popoverEl.removeClass('is-icon-menu');
    this.popoverEl.addClass('is-hidden');
  }

  private renderPenPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Pen style', cls: 'cloverink-pop-title' });
    const list = el.createDiv({ cls: 'cloverink-pop-row' });
    const types: { id: PenType; label: string }[] = [
      { id: 'ink', label: 'Fountain ink' },
      { id: 'ballpoint', label: 'Ballpoint' },
      { id: 'pencil', label: 'Pencil' },
    ];
    for (const t of types) {
      const b = list.createEl('button', {
        text: t.label,
        cls: `cloverink-chip ${this.penType === t.id ? 'is-active' : ''}`,
      });
      b.addEventListener('click', () => {
        this.penType = t.id;
        this.setActiveTool('pen');
        this.closePopover();
      });
    }
  }

  private renderEraserPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Eraser mode', cls: 'cloverink-pop-title' });
    const row = el.createDiv({ cls: 'cloverink-pop-row' });
    const modes: { id: EraserMode; label: string }[] = [
      { id: 'partial', label: 'Partial (split)' },
      { id: 'stroke', label: 'Whole stroke' },
    ];
    for (const m of modes) {
      const b = row.createEl('button', {
        text: m.label,
        cls: `cloverink-chip ${this.eraserMode === m.id ? 'is-active' : ''}`,
      });
      b.addEventListener('click', () => {
        this.eraserMode = m.id;
        this.setActiveTool('eraser');
        this.closePopover();
      });
    }
    const eraserSizeLabel = el.createDiv({
      text: `Size: ${this.eraserRadius}px`,
      cls: 'cloverink-pop-sub',
    });
    const slider = el.createEl('input', {
      type: 'range',
      attr: {
        min: '6',
        max: '40',
        step: '2',
        value: String(this.eraserRadius),
        'aria-label': 'Eraser size',
      },
    });
    slider.addEventListener('input', () => {
      this.eraserRadius = Number(slider.value);
      eraserSizeLabel.setText(`Size: ${this.eraserRadius}px`);
    });
  }

  private renderShapesPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Annotation shape', cls: 'cloverink-pop-title' });
    const row = el.createDiv({ cls: 'cloverink-pop-row' });
    const shapes: { id: ToolType; label: string }[] = [
      { id: 'arrow', label: 'Arrow' },
      { id: 'line', label: 'Line' },
      { id: 'rect', label: 'Rectangle' },
      { id: 'ellipse', label: 'Ellipse' },
    ];
    for (const s of shapes) {
      const b = row.createEl('button', {
        text: s.label,
        cls: `cloverink-chip ${this.activeTool === s.id ? 'is-active' : ''}`,
      });
      b.addEventListener('click', () => {
        this.setActiveTool(s.id);
        this.closePopover();
      });
    }
  }

  private renderRedactPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Redaction style', cls: 'cloverink-pop-title' });
    const row = el.createDiv({ cls: 'cloverink-pop-row' });
    const modes: { id: RedactMode; label: string }[] = [
      { id: 'pixelate', label: 'Pixelate' },
      { id: 'blur', label: 'Blur' },
      { id: 'solid', label: 'Solid black' },
    ];
    for (const m of modes) {
      const b = row.createEl('button', {
        text: m.label,
        cls: `cloverink-chip ${this.redactMode === m.id ? 'is-active' : ''}`,
      });
      b.addEventListener('click', () => {
        this.redactMode = m.id;
        this.setActiveTool('redact');
        this.closePopover();
      });
    }
  }

  private renderTemplatePopover(el: HTMLElement): void {
    el.empty();
    el.createDiv({ text: 'Paper template', cls: 'cloverink-pop-title' });
    const row = el.createDiv({ cls: 'cloverink-pop-row' });
    const templates: { id: PaperTemplate; label: string }[] = [
      { id: 'blank', label: 'Blank' },
      { id: 'dot-grid', label: 'Dot grid' },
      { id: 'lined', label: 'Lined' },
      { id: 'grid', label: 'Grid' },
      { id: 'cornell', label: 'Cornell' },
    ];
    const current =
      this.doc.paperTemplate || (this.doc.kind === 'image-annotation' ? 'blank' : 'dot-grid');
    for (const t of templates) {
      const b = row.createEl('button', {
        text: t.label,
        cls: `cloverink-chip ${current === t.id ? 'is-active' : ''}`,
      });
      b.addEventListener('click', () => {
        this.commitDocumentChange({ ...this.doc, paperTemplate: t.id });
        this.renderTemplatePopover(el);
      });
    }

    const exportText =
      this.doc.kind === 'image-annotation'
        ? 'Include template in saved image'
        : 'Include template in saved SVG';
    const exportLabel = el.createEl('label', { cls: 'cloverink-pop-check' });
    const cb = exportLabel.createEl('input', {
      type: 'checkbox',
      attr: { 'aria-label': exportText },
    });
    cb.checked = Boolean(this.doc.exportTemplate);
    exportLabel.createSpan({ text: exportText });
    cb.addEventListener('change', () => {
      this.commitDocumentChange({ ...this.doc, exportTemplate: cb.checked });
    });
  }

  private renderMarginsAndTransformPopover(el: HTMLElement): void {
    const isImage = this.doc.kind === 'image-annotation';
    el.createDiv({
      text: isImage ? 'Rotate and flip image' : 'Rotate canvas',
      cls: 'cloverink-pop-title',
    });
    const tRow = el.createDiv({ cls: 'cloverink-pop-row cloverink-transform-row' });

    const ccwBtn = tRow.createEl('button', { text: 'Rotate -90°', cls: 'cloverink-chip' });
    ccwBtn.addEventListener('click', () => this.rotateCanvas90(-90));

    const cwBtn = tRow.createEl('button', { text: 'Rotate +90°', cls: 'cloverink-chip' });
    cwBtn.addEventListener('click', () => this.rotateCanvas90(90));

    if (isImage) {
      const rot = this.doc.imageRotation || 0;
      const visualFlipX = rot === 90 || rot === 270 ? Boolean(this.doc.flipY) : Boolean(this.doc.flipX);
      const visualFlipY = rot === 90 || rot === 270 ? Boolean(this.doc.flipX) : Boolean(this.doc.flipY);

      const flipXBtn = tRow.createEl('button', {
        text: 'Flip H',
        cls: `cloverink-chip ${visualFlipX ? 'is-active' : ''}`,
      });
      flipXBtn.addEventListener('click', () => {
        this.commitDocumentChange(flipDocument(this.doc, 'x'));
        el.empty();
        this.renderMarginsAndTransformPopover(el);
      });

      const flipYBtn = tRow.createEl('button', {
        text: 'Flip V',
        cls: `cloverink-chip ${visualFlipY ? 'is-active' : ''}`,
      });
      flipYBtn.addEventListener('click', () => {
        this.commitDocumentChange(flipDocument(this.doc, 'y'));
        el.empty();
        this.renderMarginsAndTransformPopover(el);
      });
    }

    el.createDiv({ text: 'Expandable canvas margins (px)', cls: 'cloverink-pop-title' });
    const grid = el.createDiv({ cls: 'cloverink-margins-grid' });
    const sides: (keyof Margins)[] = ['top', 'right', 'bottom', 'left'];

    for (const side of sides) {
      const row = grid.createDiv({ cls: 'cloverink-margin-row' });
      row.createSpan({ text: side.toUpperCase(), cls: 'cloverink-margin-label' });
      const input = row.createEl('input', {
        type: 'number',
        attr: { min: '0', max: '2000', step: '20', value: String(this.doc.margins[side]) },
        cls: 'cloverink-margin-input',
      });
      input.addEventListener('change', () => {
        const val = Math.max(0, Math.min(2000, Number(input.value) || 0));
        this.updateMargins({ ...this.doc.margins, [side]: val });
      });
      const plusBtn = row.createEl('button', { text: '+120', cls: 'cloverink-mini-btn' });
      plusBtn.addEventListener('click', () => {
        const nextVal = this.doc.margins[side] + 120;
        input.value = String(nextVal);
        this.updateMargins({ ...this.doc.margins, [side]: nextVal });
      });
    }

    const resetBtn = el.createEl('button', {
      text: 'Reset all margins to 0',
      cls: 'cloverink-mini-btn cloverink-full-btn',
    });
    resetBtn.addEventListener('click', () => {
      this.updateMargins({ top: 0, right: 0, bottom: 0, left: 0 });
      this.closePopover();
    });
  }

  private rotateCanvas90(delta: 90 | -90): void {
    this.commitDocumentChange(rotateDocument90(this.doc, delta));
    this.fitToView();
  }

  private updateMargins(nextMargins: Margins): void {
    const dx = nextMargins.left - this.doc.margins.left;
    const dy = nextMargins.top - this.doc.margins.top;

    const shiftedElements =
      dx === 0 && dy === 0
        ? this.doc.elements
        : this.doc.elements.map((el) => translateElement(el, dx, dy));

    const shiftedCrop =
      this.doc.crop && (dx !== 0 || dy !== 0)
        ? {
            ...this.doc.crop,
            x: this.doc.crop.x + dx,
            y: this.doc.crop.y + dy,
          }
        : this.doc.crop;

    this.commitDocumentChange({
      ...this.doc,
      margins: nextMargins,
      elements: shiftedElements,
      crop: shiftedCrop,
    });
    this.offsetX -= dx * this.scale;
    this.offsetY -= dy * this.scale;
    this.requestRender();
  }

  private renderStylePopover(el: HTMLElement, dotEl: HTMLElement): void {
    el.empty();
    const isHl = this.activeTool === 'highlighter';
    el.createDiv({
      text: isHl ? 'Highlighter color' : 'Ink color and size',
      cls: 'cloverink-pop-title',
    });

    const swatches = el.createDiv({ cls: 'cloverink-swatches' });
    const palette = isHl
      ? ['#fde047', '#86efac', '#93c5fd', '#f9a8d4', '#fdba74']
      : COLOR_SWATCHES;

    for (const c of palette) {
      const sw = swatches.createEl('button', {
        cls: `cloverink-swatch ${this.getActiveColor() === c ? 'is-active' : ''}`,
        attr: { type: 'button', 'aria-label': `Color ${c}` },
      });
      sw.setCssStyles({ backgroundColor: c });
      sw.addEventListener('click', () => {
        if (isHl) {
          this.highlighterColor = c;
        } else {
          this.color = c;
        }
        dotEl.setCssStyles({ backgroundColor: c });
        this.closePopover();
      });
    }

    const custom = swatches.createEl('input', {
      type: 'color',
      value: this.getActiveColor(),
      cls: 'cloverink-swatch-picker',
      attr: { 'aria-label': 'Custom color picker' },
    });
    custom.addEventListener('input', () => {
      if (isHl) {
        this.highlighterColor = custom.value;
      } else {
        this.color = custom.value;
      }
      dotEl.setCssStyles({ backgroundColor: custom.value });
    });

    el.createDiv({ text: 'Stroke size (px)', cls: 'cloverink-pop-sub' });
    const sizeRow = el.createDiv({ cls: 'cloverink-pop-row cloverink-size-row' });
    const quickSizes = [
      { label: 'S', val: 2 },
      { label: 'M', val: 4 },
      { label: 'L', val: 8 },
      { label: 'XL', val: 14 },
    ];
    const sizeInput = sizeRow.createEl('input', {
      type: 'number',
      cls: 'cloverink-font-input',
      attr: {
        min: '1',
        max: '36',
        value: String(this.strokeSize),
        'aria-label': 'Exact stroke size in pixels',
      },
    });
    const slider = el.createEl('input', {
      type: 'range',
      attr: {
        min: '1',
        max: '36',
        step: '1',
        value: String(this.strokeSize),
        'aria-label': 'Stroke size',
      },
    });

    const applySize = (val: number) => {
      const clamped = Math.max(1, Math.min(36, Math.round(val) || 4));
      this.strokeSize = clamped;
      sizeInput.value = String(clamped);
      slider.value = String(clamped);
      this.sizeLabelEl?.setText(`${clamped}px`);
    };

    for (const qs of quickSizes) {
      const qb = sizeRow.createEl('button', {
        text: qs.label,
        cls: `cloverink-chip ${this.strokeSize === qs.val ? 'is-active' : ''}`,
        attr: { type: 'button', 'aria-label': `${qs.val}px` },
      });
      qb.addEventListener('click', () => {
        applySize(qs.val);
        this.renderStylePopover(el, dotEl);
      });
    }

    sizeInput.addEventListener('change', () => {
      applySize(Number(sizeInput.value));
    });
    slider.addEventListener('input', () => {
      applySize(Number(slider.value));
    });

    if (this.activePresetId) {
      const savePresetBtn = el.createEl('button', {
        text: 'Update pinned preset slot',
        cls: 'cloverink-mini-btn cloverink-full-btn',
      });
      savePresetBtn.addEventListener('click', () => {
        void (async () => {
          const preset = this.settings.penPresets.find((p) => p.id === this.activePresetId);
          if (preset) {
            preset.color = this.getActiveColor();
            preset.size = this.strokeSize;
            preset.tool = isHl ? 'highlighter' : 'pen';
            preset.penType = isHl ? 'highlighter' : this.penType;
            const btn = this.presetButtons.get(preset.id);
            const pDot = btn?.querySelector<HTMLElement>('.cloverink-preset-dot');
            if (pDot) pDot.setCssStyles({ backgroundColor: preset.color });
            await this.onSaveSettings?.();
            new Notice('Updated pinned pen preset.');
          }
          this.closePopover();
        })();
      });
    }
  }

  private renderMorePopover(el: HTMLElement, anchorBtn: HTMLElement): void {
    el.empty();
    const hiddenItems = normalizeToolbarItems(this.settings.toolbarItems).filter(
      (item) => !item.visible && this.isToolbarItemApplicable(item.id)
    );

    const toolIds = new Set<ToolbarItemId>([
      'pen',
      'highlighter',
      'eraser',
      'style',
      'lasso',
      'text',
      'image',
      'shapes',
      'redact',
      'crop',
      'margins',
      'template',
      'theme',
    ]);
    const toolItems = hiddenItems.filter((i) => toolIds.has(i.id));
    const actionItems = hiddenItems.filter((i) => !toolIds.has(i.id));

    const makeMoreItem = (
      grid: HTMLElement,
      icon: string,
      label: string,
      onClick: () => void,
      active = false,
      danger = false,
      fallbackIcon?: string
    ) => {
      const b = grid.createEl('button', {
        cls: `cloverink-more-item ${active ? 'is-active' : ''} ${danger ? 'is-danger' : ''}`,
        attr: { type: 'button', 'aria-label': label, 'aria-pressed': String(active) },
      });
      this.setSafeIcon(b, icon, fallbackIcon);
      setTooltip(b, label, { delay: 450, placement: 'top' });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    };

    if (toolItems.length > 0) {
      el.createDiv({ text: 'Annotation tools', cls: 'cloverink-pop-title' });
      const toolsGrid = el.createDiv({ cls: 'cloverink-more-grid' });

      for (const item of toolItems) {
        switch (item.id) {
          case 'pen':
            makeMoreItem(
              toolsGrid,
              'pen-tool',
              'Pen',
              () => this.togglePopover('pen', anchorBtn, (sub) => this.renderPenPopover(sub)),
              this.activeTool === 'pen'
            );
            break;
          case 'highlighter':
            makeMoreItem(
              toolsGrid,
              'highlighter',
              'Highlighter',
              () => {
                this.setActiveTool('highlighter');
                this.closePopover();
              },
              this.activeTool === 'highlighter',
              false,
              'edit-2'
            );
            break;
          case 'eraser':
            makeMoreItem(
              toolsGrid,
              'eraser',
              'Eraser',
              () => this.togglePopover('eraser', anchorBtn, (sub) => this.renderEraserPopover(sub)),
              this.activeTool === 'eraser'
            );
            break;
          case 'style':
            makeMoreItem(
              toolsGrid,
              'palette',
              `Color & ${this.strokeSize}px`,
              () => {
                const dotTarget = this.colorDotEl || anchorBtn;
                this.togglePopover('style', anchorBtn, (sub) => this.renderStylePopover(sub, dotTarget));
              }
            );
            break;
          case 'lasso':
            makeMoreItem(
              toolsGrid,
              'lasso',
              'Select / Lasso',
              () => {
                this.setActiveTool('lasso');
                this.closePopover();
              },
              this.activeTool === 'lasso',
              false,
              'mouse-pointer'
            );
            break;
          case 'text':
            makeMoreItem(
              toolsGrid,
              'type',
              'Text',
              () => {
                this.setActiveTool('text');
                this.closePopover();
              },
              this.activeTool === 'text'
            );
            break;
          case 'image':
            makeMoreItem(
              toolsGrid,
              'image-plus',
              'Upload image to canvas',
              () => {
                this.closePopover();
                this.openInsertImageFilePicker();
              },
              false,
              false,
              'image'
            );
            break;
          case 'shapes':
            makeMoreItem(
              toolsGrid,
              'arrow-up-right',
              'Arrow',
              () => {
                this.setActiveTool('arrow');
                this.closePopover();
              },
              this.activeTool === 'arrow'
            );
            makeMoreItem(
              toolsGrid,
              'minus',
              'Line',
              () => {
                this.setActiveTool('line');
                this.closePopover();
              },
              this.activeTool === 'line'
            );
            makeMoreItem(
              toolsGrid,
              'square',
              'Rectangle',
              () => {
                this.setActiveTool('rect');
                this.closePopover();
              },
              this.activeTool === 'rect'
            );
            makeMoreItem(
              toolsGrid,
              'circle',
              'Ellipse',
              () => {
                this.setActiveTool('ellipse');
                this.closePopover();
              },
              this.activeTool === 'ellipse'
            );
            break;
          case 'redact':
            makeMoreItem(
              toolsGrid,
              'eye-off',
              'Redact',
              () => {
                this.togglePopover('redact', anchorBtn, (sub) => this.renderRedactPopover(sub));
              },
              this.activeTool === 'redact'
            );
            break;
          case 'crop':
            makeMoreItem(
              toolsGrid,
              'crop',
              'Crop',
              () => {
                this.setActiveTool('crop');
                this.closePopover();
              },
              this.activeTool === 'crop'
            );
            break;
          case 'margins':
            makeMoreItem(toolsGrid, 'maximize-2', 'Margins / rotate', () => {
              this.togglePopover('margins', anchorBtn, (sub) =>
                this.renderMarginsAndTransformPopover(sub)
              );
            });
            break;
          case 'template':
            makeMoreItem(toolsGrid, 'grid', 'Template', () => {
              this.togglePopover('template', anchorBtn, (sub) => this.renderTemplatePopover(sub));
            });
            break;
          case 'theme':
            makeMoreItem(
              toolsGrid,
              'contrast',
              this.doc.adaptToTheme ? 'Theme ink: on' : 'Theme ink: off',
              () => {
                const nextAdapt = !this.doc.adaptToTheme;
                this.commitDocumentChange({ ...this.doc, adaptToTheme: nextAdapt });
                this.updateThemeButton();
                this.showSnapHint(nextAdapt ? 'Theme ink: on' : 'Theme ink: off');
                this.renderMorePopover(el, anchorBtn);
              },
              this.doc.adaptToTheme
            );
            break;
        }
      }
    }

    if (actionItems.length > 0) {
      el.createDiv({
        text: 'Canvas and actions',
        cls: toolItems.length > 0 ? 'cloverink-pop-title cloverink-pop-sep' : 'cloverink-pop-title',
      });
      const actGrid = el.createDiv({ cls: 'cloverink-more-grid' });

      for (const item of actionItems) {
        switch (item.id) {
          case 'history':
            makeMoreItem(actGrid, 'undo-2', 'Undo', () => {
              this.undo();
              this.closePopover();
            });
            makeMoreItem(actGrid, 'redo-2', 'Redo', () => {
              this.redo();
              this.closePopover();
            });
            break;
          case 'presets':
            for (const preset of this.settings.penPresets) {
              const pLabel = `${preset.label} (${preset.size}px)`;
              const pBtn = actGrid.createEl('button', {
                cls: `cloverink-more-item ${this.activePresetId === preset.id ? 'is-active' : ''}`,
                attr: {
                  type: 'button',
                  'aria-label': pLabel,
                  'aria-pressed': String(this.activePresetId === preset.id),
                },
              });
              const dot = pBtn.createSpan({ cls: 'cloverink-preset-dot' });
              dot.setCssStyles({ backgroundColor: preset.color });
              if (preset.tool === 'highlighter') {
                dot.addClass('is-highlighter');
              }
              setTooltip(pBtn, pLabel, { delay: 450, placement: 'top' });
              pBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.applyPenPreset(preset, true);
                this.closePopover();
              });
            }
            break;
          case 'pan':
            makeMoreItem(
              actGrid,
              'hand',
              'Pan canvas',
              () => {
                this.setActiveTool('pan');
                this.closePopover();
              },
              this.activeTool === 'pan'
            );
            break;
          case 'palm':
            makeMoreItem(
              actGrid,
              'pen-line',
              this.penOnlyMode ? 'Stylus only: on' : 'Stylus only: off',
              () => {
                this.userToggledPalmMode = true;
                this.penOnlyMode = !this.penOnlyMode;
                this.updatePalmButton();
                this.updateHud();
                this.showSnapHint(this.penOnlyMode ? 'Stylus only: on' : 'Stylus only: off');
                this.renderMorePopover(el, anchorBtn);
              },
              this.penOnlyMode,
              false,
              'edit-3'
            );
            break;
          case 'autoExpand':
            makeMoreItem(
              actGrid,
              'unfold-vertical',
              this.settings.autoExpandCanvas ? 'Auto-expand canvas: on' : 'Auto-expand canvas: off',
              () => {
                this.settings.autoExpandCanvas = !this.settings.autoExpandCanvas;
                this.updateAutoExpandButton();
                this.showSnapHint(
                  this.settings.autoExpandCanvas ? 'Auto-expand: on' : 'Auto-expand: off'
                );
                void this.onSaveSettings?.();
                this.renderMorePopover(el, anchorBtn);
              },
              this.settings.autoExpandCanvas,
              false,
              'arrow-up-down'
            );
            break;
          case 'ocr':
            makeMoreItem(
              actGrid,
              'scan-text',
              'OCR / text recognition',
              () => {
                this.closePopover();
                this.openOcrModal();
              },
              false,
              false,
              'file-text'
            );
            break;
          case 'fit':
            makeMoreItem(actGrid, 'scan', 'Fit view', () => {
              this.fitToView();
              this.closePopover();
            });
            break;
          case 'copy':
            makeMoreItem(actGrid, 'copy', 'Copy image', () => {
              this.closePopover();
              void this.copyImageToClipboard();
            });
            break;
          case 'clear':
            makeMoreItem(
              actGrid,
              'trash-2',
              'Clear canvas',
              () => {
                this.closePopover();
                void this.clearCanvas();
              },
              false,
              true
            );
            break;
        }
      }
    }
  }

  private async copyImageToClipboard(): Promise<void> {
    if (
      typeof navigator.clipboard?.write !== 'function' ||
      typeof ClipboardItem === 'undefined'
    ) {
      new Notice('Clipboard image copying is not supported on this platform.');
      return;
    }
    try {
      const buf = await exportDocumentToRasterBuffer(this.doc, this.baseImage, 'image/png');
      const blob = new Blob([buf], { type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      new Notice('Copied annotated image to clipboard.');
    } catch (err) {
      new Notice(
        `Could not copy image: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async clearCanvas(): Promise<void> {
    const hasMargins =
      this.doc.margins.top > 0 ||
      this.doc.margins.right > 0 ||
      this.doc.margins.bottom > 0 ||
      this.doc.margins.left > 0;
    if (this.doc.elements.length === 0 && !hasMargins && !this.doc.crop) {
      new Notice('Canvas is already empty.');
      return;
    }
    const confirmed = await new ConfirmActionModal(this.app, {
      title: 'Clear canvas',
      message:
        'Clear all annotations, margins, and crop from this canvas? You can still press Undo to restore.',
      confirmLabel: 'Clear canvas',
      danger: true,
    }).waitForResult();
    if (!confirmed || this.destroyed) return;

    const prevMargins = { ...this.doc.margins };
    this.selectedIds.clear();
    this.cropDraft = null;
    this.updateSelectionBar();
    const clearedDoc: CloverInkDocument = {
      ...this.doc,
      elements: [],
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
    };
    delete clearedDoc.crop;
    this.commitDocumentChange(clearedDoc);
    if (this.doc.kind === 'image-annotation' && hasMargins) {
      if (!this.hasUserAdjustedViewport) {
        this.fitToView();
      } else {
        this.offsetX += prevMargins.left * this.scale;
        this.offsetY += prevMargins.top * this.scale;
        this.requestRender();
      }
    }
    new Notice('Canvas cleared (press Undo to restore).');
  }

  private getActiveColor(): string {
    return this.activeTool === 'highlighter' ? this.highlighterColor : this.color;
  }

  private attachEvents(): void {
    this.resizeObserver = new ResizeObserver(() => {
      const rect = this.canvasWrapEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        this.syncCanvasSize();
        const res = computeViewportOnWrapResize({
          prevWidth: this.lastWrapWidth,
          prevHeight: this.lastWrapHeight,
          nextWidth: rect.width,
          nextHeight: rect.height,
          hasUserAdjustedViewport: this.hasUserAdjustedViewport,
          inlineHeightAutoExpanded: this.inlineHeightAutoExpanded,
          offsetX: this.offsetX,
          offsetY: this.offsetY,
        });
        this.lastWrapWidth = rect.width;
        this.lastWrapHeight = rect.height;
        if (res.action === 'fit') {
          this.fitToView();
        } else if (res.action === 'shift-x') {
          this.offsetX = res.offsetX;
          this.requestRender();
        } else {
          this.requestRender();
        }
      }
      this.clampFloatingToolbar();
      this.updateToolbarScrollControls();
    });
    this.resizeObserver.observe(this.canvasWrapEl);
    this.resizeObserver.observe(this.toolbarEl);

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        e.stopPropagation();
      },
      { passive: true }
    );
    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      { passive: false }
    );

    this.popoverEl.addEventListener('click', (e) => e.stopPropagation());
    this.rootEl.addEventListener('click', this.onRootClick);
    this.rootEl.addEventListener('beforeinput', this.onRootBeforeInput, { capture: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('paste', this.onWindowPaste, true);
    window.addEventListener('resize', this.onWindowResize);
  }

  private openInsertImageFilePicker(): void {
    this.rootEl.querySelectorAll('.cloverink-hidden-image-picker').forEach((el) => el.remove());
    const fileInput = this.rootEl.createEl('input', {
      type: 'file',
      cls: 'cloverink-hidden-input cloverink-hidden-image-picker',
      attr: { accept: 'image/*', 'aria-label': 'Choose image to insert' },
    });
    fileInput.addEventListener('change', () => {
      void (async () => {
        const f = fileInput.files?.[0];
        fileInput.remove();
        if (!f) return;
        const mime = f.type.startsWith('image/') ? f.type : 'image/png';
        const buf = await f.arrayBuffer();
        await this.insertImageBufferOnCanvas(buf, mime);
      })();
    });
    fileInput.click();
  }

  private async insertImageBufferOnCanvas(buffer: ArrayBuffer, mimeType: string): Promise<void> {
    const maxDim =
      typeof this.settings.pastedImageMaxDimension === 'number'
        ? this.settings.pastedImageMaxDimension
        : 4096;
    const payload = await prepareEmbeddedImagePayload(buffer, mimeType, maxDim);
    if (!payload) {
      new Notice('Could not decode image.');
      return;
    }

    const wrapRect = this.canvasWrapEl.getBoundingClientRect();
    const docSize = getDocumentCanvasSize(this.doc);
    const viewW = (wrapRect.width || 600) / Math.max(0.2, this.scale);
    const viewH = (wrapRect.height || 400) / Math.max(0.2, this.scale);
    const maxTargetW = Math.min(docSize.width * 0.88, Math.max(180, viewW * 0.65, docSize.width * 0.45));
    const maxTargetH = Math.min(docSize.height * 0.88, Math.max(140, viewH * 0.65, docSize.height * 0.45));
    const fitRatio = Math.min(1, maxTargetW / payload.width, maxTargetH / payload.height);
    const w = Math.max(48, Math.round(payload.width * fitRatio));
    const h = Math.max(48, Math.round(payload.height * fitRatio));

    const centerDoc =
      wrapRect.width > 0 && wrapRect.height > 0
        ? this.screenToDoc(wrapRect.left + wrapRect.width / 2, wrapRect.top + wrapRect.height / 2)
        : { x: docSize.width / 2, y: docSize.height / 2 };

    const imageEl: ImageElement = {
      id: generateId(),
      type: 'image',
      x: Math.round(centerDoc.x - w / 2),
      y: Math.round(centerDoc.y - h / 2),
      width: w,
      height: h,
      naturalWidth: payload.width,
      naturalHeight: payload.height,
      dataUrl: payload.dataUrl,
      rotation: 0,
    };

    this.activeTool = 'lasso';
    this.selectedIds = new Set([imageEl.id]);
    this.updateToolButtonStates();
    this.syncCanvasCursor();
    this.commitDocumentChange(
      {
        ...this.doc,
        elements: [...this.doc.elements, imageEl],
      },
      imageEl
    );
    this.updateSelectionBar();
  }

  private handleCanvasClipboardDataTransfer(
    dt: DataTransfer | null,
    target: EventTarget | null,
    prevent: () => void
  ): boolean {
    if (!this.isEditorActiveForShortcuts()) return false;
    const tag = (target as { tagName?: string } | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return false;
    const targetNode = target as Node | null;
    const targetEl =
      targetNode && targetNode.instanceOf(HTMLElement) ? targetNode : targetNode?.parentElement;
    if (targetEl?.isContentEditable && !targetEl.closest('.cloverink-editor-root')) return false;

    const hasPotential = hasPotentialClipboardImage(dt);
    const snapshot = snapshotDataTransfer(dt);
    const isStub = !hasPotential && isSamsungClipCaptureStub(snapshot.plain);
    if (!hasPotential && !isStub) return false;

    prevent();
    void (async () => {
      const data =
        (hasPotential ? await extractImageFromSnapshot(snapshot) : null) ||
        (await readImageFromSystemClipboard());
      if (data) {
        await this.insertImageBufferOnCanvas(data.buffer, data.mimeType);
      } else {
        new Notice('Could not read pasted clipboard image.');
      }
    })();
    return true;
  }

  private onRootBeforeInput = (e: InputEvent): void => {
    this.handleCanvasClipboardDataTransfer(e.dataTransfer, e.target, () => {
      e.preventDefault();
      e.stopPropagation();
    });
  };

  private onWindowPaste = (e: ClipboardEvent): void => {
    this.handleCanvasClipboardDataTransfer(e.clipboardData, e.target, () => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    });
  };

  private onPointerLeave = (): void => {
    if (this.hoverDocPos) {
      this.hoverDocPos = null;
      this.requestRender();
    }
  };

  private onRootClick = (e: MouseEvent): void => {
    const target = e.target as Node | null;
    if (target && !this.popoverEl.contains(target) && !this.toolbarEl.contains(target)) {
      this.closePopover();
    }
  };

  private onWindowResize = (): void => {
    if (this.destroyed) return;
    this.closePopover();
    this.clampFloatingToolbar();
    this.updateToolbarScrollControls();
  };

  private isEditorActiveForShortcuts(): boolean {
    if (this.destroyed || !this.rootEl.isConnected) return false;
    const rect = this.rootEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    if (this.rootEl.contains(document.activeElement)) return true;
    if (this.inlineMode) return false;
    return Boolean(
      this.rootEl.closest('.modal-container') ||
        this.rootEl.closest('.workspace-leaf.mod-active')
    );
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.isEditorActiveForShortcuts()) return;
    const tag = (e.target as { tagName?: string } | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (!this.spacePressed) {
        this.spacePressed = true;
        this.syncCanvasCursor();
      }
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && key === 'y') {
      e.preventDefault();
      this.redo();
      return;
    }
    if (mod && key === 's') {
      e.preventDefault();
      void this.handleDefaultSave(false);
      return;
    }
    if (mod && key === 'd' && this.selectedIds.size > 0) {
      e.preventDefault();
      this.duplicateSelected();
      return;
    }
    if (mod && key === 'a') {
      e.preventDefault();
      if (this.doc.elements.length > 0) {
        this.selectedIds = new Set(this.doc.elements.map((el) => el.id));
        this.setActiveTool('lasso');
        this.updateSelectionBar();
        this.requestRender();
      }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedIds.size > 0) {
      e.preventDefault();
      this.deleteSelected();
      return;
    }
    if (
      !mod &&
      !e.altKey &&
      this.selectedIds.size > 0 &&
      (e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight')
    ) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      this.nudgeSelected(dx, dy);
      return;
    }
    if (e.key === 'Escape') {
      this.closePopover();
      if (this.selectedIds.size > 0) {
        this.selectedIds.clear();
        this.updateSelectionBar();
        this.requestRender();
      }
      return;
    }

    if (mod || e.altKey) return;

    if (key === 'p') {
      this.setActiveTool('pen');
    } else if (key === 'h') {
      this.setActiveTool('highlighter');
    } else if (key === 'e') {
      this.setActiveTool('eraser');
    } else if (key === 'l') {
      this.setActiveTool('lasso');
    } else if (key === 't') {
      this.setActiveTool('text');
    } else if (key === 'c') {
      this.setActiveTool('crop');
    } else if (key === '0') {
      this.fitToView();
    } else if (e.key === '+' || e.key === '=') {
      this.zoomByCenter(1.18);
    } else if (e.key === '-') {
      this.zoomByCenter(0.85);
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.spacePressed = false;
      this.syncCanvasCursor();
    }
  };

  private syncCanvasSize(): void {
    const rect = this.canvasWrapEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  public fitToView(): void {
    this.syncCanvasSize();
    const rect = this.canvasWrapEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    this.hasUserAdjustedViewport = false;
    this.lastWrapWidth = rect.width;
    this.lastWrapHeight = rect.height;

    const docSize = getDocumentCanvasSize(this.doc);
    const pad = this.inlineMode
      ? Math.min(10, Math.max(4, Math.floor(rect.width * 0.025)))
      : Math.min(28, Math.max(8, Math.floor(rect.width * 0.04)));
    const scaleX = Math.max(0.1, (rect.width - pad * 2) / docSize.width);
    const scaleY = Math.max(0.1, (rect.height - pad * 2) / docSize.height);
    this.scale = Math.max(0.15, Math.min(3, Math.min(scaleX, scaleY)));
    this.offsetX = (rect.width - docSize.width * this.scale) / 2;
    this.offsetY = (rect.height - docSize.height * this.scale) / 2;
    this.updateHud();
    this.requestRender();
  }

  private screenToDoc(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.offsetX) / this.scale,
      y: (clientY - rect.top - this.offsetY) / this.scale,
    };
  }

  private onWheel = (e: WheelEvent): void => {
    // Let normal page scroll happen on inline mode unless zooming with Ctrl/Cmd
    if (this.inlineMode && !e.ctrlKey && !e.metaKey) {
      return;
    }
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
      this.zoomAt(sx, sy, zoomFactor);
    } else {
      this.hasUserAdjustedViewport = true;
      this.offsetX -= e.deltaX;
      this.offsetY -= e.deltaY;
      this.requestRender();
    }
  };

  private zoomAt(screenX: number, screenY: number, factor: number): void {
    this.hasUserAdjustedViewport = true;
    const nextScale = Math.max(0.1, Math.min(8, this.scale * factor));
    const ratio = nextScale / this.scale;
    this.offsetX = screenX - (screenX - this.offsetX) * ratio;
    this.offsetY = screenY - (screenY - this.offsetY) * ratio;
    this.scale = nextScale;
    this.updateHud();
    this.requestRender();
  }

  private clearHoldTimer(): void {
    if (this.holdTimer !== null) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    this.holdAnchorScreen = null;
  }

  private scheduleHoldCheck(clientX: number, clientY: number): void {
    if (!this.settings.drawAndHoldSnap || this.activeTool !== 'pen' || this.snappedShapeFromHold) {
      return;
    }
    if (
      this.holdAnchorScreen &&
      Math.hypot(clientX - this.holdAnchorScreen.x, clientY - this.holdAnchorScreen.y) < 6 &&
      this.holdTimer !== null
    ) {
      return;
    }

    this.clearHoldTimer();
    this.holdAnchorScreen = { x: clientX, y: clientY };
    this.holdTimer = window.setTimeout(() => {
      this.holdTimer = null;
      if (this.destroyed || this.activeTool !== 'pen' || this.currentStrokePoints.length < 8) {
        return;
      }
      const shape = recognizeSmartShape(
        this.currentStrokePoints,
        this.color,
        Math.max(2, this.strokeSize)
      );
      if (shape) {
        this.snappedShapeFromHold = shape;
        this.draftElement = shape;
        this.showSnapHint(`Snapped to ${shape.shape}`);
        this.requestRender();
      }
    }, 420);
  }

  private showSnapHint(text: string): void {
    this.snapHintEl.setText(text);
    this.snapHintEl.removeClass('is-hidden');
    if (this.snapHintTimer !== null) {
      window.clearTimeout(this.snapHintTimer);
    }
    this.snapHintTimer = window.setTimeout(() => {
      this.snapHintEl.addClass('is-hidden');
    }, 1100);
  }

  private computePointerTilt(ev: PointerEvent): number {
    if (ev.pointerType !== 'pen') return 0;
    const tx = ev.tiltX || 0;
    const ty = ev.tiltY || 0;
    if (tx === 0 && ty === 0) return 0;
    return Math.min(1, Math.hypot(tx, ty) / 65);
  }

  private tryStartSelectionHandleInteraction(
    pt: { x: number; y: number },
    onlySingleText = false
  ): boolean {
    if (this.selectedIds.size === 0) return false;
    const selectedEls = this.doc.elements.filter((el) => this.selectedIds.has(el.id));
    if (selectedEls.length === 0) return false;

    const invScale = 1 / Math.max(0.2, this.scale);
    const frame = getSelectionFrameGeometry(selectedEls, invScale);
    if (!frame) return false;
    if (onlySingleText && !frame.singleText) return false;

    // 1. Top circular rotation knob (works for ALL selected objects & drawings)
    const [rx, ry] = frame.rotateHandle;
    if (Math.hypot(pt.x - rx, pt.y - ry) <= 18 / this.scale) {
      this.dragSelectionMode = 'rotate';
      this.rotateOriginCenter = { x: frame.cx, y: frame.cy };
      this.rotateStartAngle = Math.atan2(pt.y - frame.cy, pt.x - frame.cx);
      this.rotateInitialRad = frame.rotation;
      this.dragStartDoc = pt;
      this.preTransformDoc = this.history.getCurrent();
      return true;
    }

    // 2. 4 corner resize handles
    const cornerIdx = frame.corners.findIndex(
      ([cx, cy]) => Math.hypot(pt.x - cx, pt.y - cy) <= 16 / this.scale
    );
    if (cornerIdx !== -1) {
      this.dragSelectionMode = 'scale';
      this.scaleCornerIndex = cornerIdx;
      this.dragStartDoc = pt;
      this.preTransformDoc = this.history.getCurrent();

      if (frame.singleText) {
        this.scaleTextOrigin = {
          cx: frame.cx,
          cy: frame.cy,
          startDist: Math.max(12, Math.hypot(pt.x - frame.cx, pt.y - frame.cy)),
          fontSize: frame.singleText.fontSize,
          x: frame.singleText.x,
          y: frame.singleText.y,
        };
        this.scaleBoxOrigin = null;
        this.scaleOriginBounds = null;
      } else if (selectedEls.length === 1 && selectedEls[0].type === 'image') {
        const imgEl = selectedEls[0];
        this.scaleBoxOrigin = {
          cx: frame.cx,
          cy: frame.cy,
          startDist: Math.max(16, Math.hypot(pt.x - frame.cx, pt.y - frame.cy)),
          origWidth: imgEl.width,
          origHeight: imgEl.height,
        };
        this.scaleTextOrigin = null;
        this.scaleOriginBounds = null;
      } else {
        this.scaleTextOrigin = null;
        this.scaleBoxOrigin = null;
        this.scaleOriginBounds = getSelectionBounds(selectedEls);
      }
      return true;
    }

    // 3. Inside selection box -> move
    const [lx, ly] = frame.rotation
      ? rotatePoint(pt.x, pt.y, frame.cx, frame.cy, -frame.rotation)
      : [pt.x, pt.y];
    const insideFrame =
      lx >= frame.minX &&
      lx <= frame.minX + frame.width &&
      ly >= frame.minY &&
      ly <= frame.minY + frame.height;
    if (insideFrame || selectedEls.some((el) => hitTestElement(el, pt.x, pt.y, 8 / this.scale))) {
      this.dragSelectionMode = 'move';
      this.dragStartDoc = pt;
      this.preTransformDoc = this.history.getCurrent();
      return true;
    }

    return false;
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.closePopover();
    if (!this.rootEl.contains(document.activeElement)) {
      this.canvasWrapEl.focus({ preventScroll: true });
    }

    // If an inline direct text input is open, tapping anywhere on the canvas commits it cleanly
    if (this.commitActiveTextEdit) {
      this.commitActiveTextEdit();
      return;
    }

    // Auto-enable Stylus-Only palm rejection the first time a real stylus touches the canvas
    if (e.pointerType === 'pen' && !this.penOnlyMode && !this.userToggledPalmMode) {
      this.penOnlyMode = true;
      this.updatePalmButton();
      this.updateHud();
      this.showSnapHint('Stylus detected: palm rejection on');
    }

    // Multi-touch gesture tracking
    if (e.pointerType === 'touch') {
      this.activeTouches.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
      });
      if (this.activeTouches.size > this.maxTouchesInGesture) {
        this.maxTouchesInGesture = this.activeTouches.size;
      }
      if (this.activeTouches.size === 1) {
        this.gestureMoved = false;
      }

      if (this.activeTouches.size >= 2) {
        this.cancelActiveDrawing();
        const pts = Array.from(this.activeTouches.values());
        this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.lastPinchCenter = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        return;
      }

      if (this.penOnlyMode) {
        this.lastPanScreen = { x: e.clientX, y: e.clientY };
        this.inlineScrollTarget = this.inlineMode ? this.findScrollableNoteContainer() : null;
        try {
          this.canvas.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if capture is unavailable
        }
        return;
      }
    }

    if (e.button === 1 || this.spacePressed || this.activeTool === 'pan') {
      this.isMousePanning = true;
      this.syncCanvasCursor();
      this.lastPanScreen = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0) {
      return;
    }

    // Double-tap / double-click check for direct editing of Text elements
    const now = Date.now();
    const isDoubleTap =
      this.lastTapScreen !== null &&
      now - this.lastTapTime < 340 &&
      Math.hypot(e.clientX - this.lastTapScreen.x, e.clientY - this.lastTapScreen.y) < 18;
    this.lastTapTime = now;
    this.lastTapScreen = { x: e.clientX, y: e.clientY };

    const pt = this.screenToDoc(e.clientX, e.clientY);
    this.hoverDocPos = pt;

    if (isDoubleTap && (this.activeTool === 'lasso' || this.activeTool === 'text')) {
      const hitText = [...this.doc.elements]
        .reverse()
        .find((el): el is TextElement => el.type === 'text' && hitTestElement(el, pt.x, pt.y, 12 / this.scale));
      if (hitText) {
        this.openInlineTextInput(hitText.x, hitText.y, hitText);
        return;
      }
    }

    this.activePointerId = e.pointerId;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if capture is unavailable
    }
    const pressure = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;
    const tilt = this.computePointerTilt(e);

    if (this.activeTool === 'pen' || this.activeTool === 'highlighter') {
      const isHl = this.activeTool === 'highlighter';
      const penType: PenType = isHl ? 'highlighter' : this.penType;
      const simulatePressure = e.pointerType !== 'pen';
      this.snappedShapeFromHold = null;
      this.currentStrokePoints = [
        penType === 'pencil' && tilt > 0.05 ? [pt.x, pt.y, pressure, tilt] : [pt.x, pt.y, pressure],
      ];
      this.draftElement = {
        id: generateId(),
        type: 'stroke',
        penType,
        color: this.getActiveColor(),
        size: this.strokeSize,
        opacity: isHl ? 0.38 : 1,
        points: this.currentStrokePoints,
        simulatePressure,
      };
      this.scheduleHoldCheck(e.clientX, e.clientY);
      this.requestRender();
      return;
    }

    if (this.activeTool === 'eraser') {
      this.eraserPath = [[pt.x, pt.y]];
      this.pendingEraserPts = [[pt.x, pt.y]];
      this.lastErasedPt = [pt.x, pt.y];
      this.eraserMutated = false;
      this.preTransformDoc = this.history.getCurrent();
      this.flushPendingEraser();
      this.requestRender();
      return;
    }

    if (this.activeTool === 'lasso') {
      if (this.selectedIds.size > 0) {
        const selectedEls = this.doc.elements.filter((el) => this.selectedIds.has(el.id));

        // Direct endpoint handle dragging for single line/arrow
        if (
          selectedEls.length === 1 &&
          selectedEls[0].type === 'shape' &&
          (selectedEls[0].shape === 'line' || selectedEls[0].shape === 'arrow')
        ) {
          const s = selectedEls[0];
          const hitR = 14 / this.scale;
          if (Math.hypot(pt.x - s.x1, pt.y - s.y1) <= hitR) {
            this.dragSelectionMode = 'endpoint';
            this.endpointIndex = 0;
            this.dragStartDoc = pt;
            this.preTransformDoc = this.history.getCurrent();
            return;
          }
          if (Math.hypot(pt.x - s.x2, pt.y - s.y2) <= hitR) {
            this.dragSelectionMode = 'endpoint';
            this.endpointIndex = 1;
            this.dragStartDoc = pt;
            this.preTransformDoc = this.history.getCurrent();
            return;
          }
        }

        if (this.tryStartSelectionHandleInteraction(pt)) {
          return;
        }
      }

      // Direct hit on an unselected object -> select and allow immediate drag
      const directHit = [...this.doc.elements]
        .reverse()
        .find((el) => hitTestElement(el, pt.x, pt.y, 10 / this.scale));
      if (directHit) {
        this.selectedIds = new Set([directHit.id]);
        this.updateSelectionBar();
        this.dragSelectionMode = 'move';
        this.dragStartDoc = pt;
        this.preTransformDoc = this.history.getCurrent();
        this.requestRender();
        return;
      }

      this.dragSelectionMode = 'none';
      this.lassoPoints = [[pt.x, pt.y]];
      this.requestRender();
      return;
    }

    if (
      this.activeTool === 'arrow' ||
      this.activeTool === 'line' ||
      this.activeTool === 'rect' ||
      this.activeTool === 'ellipse'
    ) {
      this.draftElement = {
        id: generateId(),
        type: 'shape',
        shape: this.activeTool,
        color: this.color,
        strokeWidth: Math.max(2, this.strokeSize),
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      };
      this.requestRender();
      return;
    }

    if (this.activeTool === 'redact') {
      this.draftElement = {
        id: generateId(),
        type: 'redact',
        mode: this.redactMode,
        x: pt.x,
        y: pt.y,
        width: 0,
        height: 0,
        color: '#111827',
        intensity: 14,
      };
      this.requestRender();
      return;
    }

    if (this.activeTool === 'text') {
      // Allow moving, resizing, and rotating a selected text element directly while in Text mode
      if (this.tryStartSelectionHandleInteraction(pt, true)) {
        return;
      }

      const existing = [...this.doc.elements]
        .reverse()
        .find((el): el is TextElement => el.type === 'text' && hitTestElement(el, pt.x, pt.y, 10 / this.scale));
      if (existing) {
        this.selectedIds = new Set([existing.id]);
        this.updateSelectionBar();
        this.dragSelectionMode = 'move';
        this.dragStartDoc = pt;
        this.preTransformDoc = this.history.getCurrent();
        this.requestRender();
        return;
      }

      if (this.selectedIds.size > 0) {
        this.selectedIds.clear();
        this.updateSelectionBar();
        this.requestRender();
      }
      this.activePointerId = null;
      this.openInlineTextInput(pt.x, pt.y);
      return;
    }

    if (this.activeTool === 'crop') {
      this.cropDragStart = pt;
      this.cropDraft = { x: pt.x, y: pt.y, width: 0, height: 0 };
      this.requestRender();
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' && this.activeTouches.has(e.pointerId)) {
      const t = this.activeTouches.get(e.pointerId)!;
      t.x = e.clientX;
      t.y = e.clientY;
      if (Math.hypot(t.x - t.startX, t.y - t.startY) > 14) {
        this.gestureMoved = true;
      }

      if (this.activeTouches.size >= 2) {
        const pts = Array.from(this.activeTouches.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const center = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2,
        };
        if (this.lastPinchCenter) {
          this.hasUserAdjustedViewport = true;
          this.offsetX += center.x - this.lastPinchCenter.x;
          this.offsetY += center.y - this.lastPinchCenter.y;
        }
        if (this.lastPinchDist > 0) {
          const rect = this.canvas.getBoundingClientRect();
          this.zoomAt(center.x - rect.left, center.y - rect.top, dist / this.lastPinchDist);
        }
        this.lastPinchDist = dist;
        this.lastPinchCenter = center;
        this.requestRender();
        return;
      }

      if (this.penOnlyMode && this.lastPanScreen) {
        if (this.inlineMode) {
          if (this.inlineScrollTarget) {
            this.inlineScrollTarget.scrollTop -= e.clientY - this.lastPanScreen.y;
          }
          this.lastPanScreen = { x: e.clientX, y: e.clientY };
        } else {
          this.hasUserAdjustedViewport = true;
          this.offsetX += e.clientX - this.lastPanScreen.x;
          this.offsetY += e.clientY - this.lastPanScreen.y;
          this.lastPanScreen = { x: e.clientX, y: e.clientY };
          this.requestRender();
        }
        return;
      }
    }

    if (this.isMousePanning && this.lastPanScreen) {
      this.hasUserAdjustedViewport = true;
      this.offsetX += e.clientX - this.lastPanScreen.x;
      this.offsetY += e.clientY - this.lastPanScreen.y;
      this.lastPanScreen = { x: e.clientX, y: e.clientY };
      this.requestRender();
      return;
    }

    if (e.pointerType !== 'touch') {
      this.hoverDocPos = this.screenToDoc(e.clientX, e.clientY);
      if (
        this.activePointerId === null &&
        (this.activeTool === 'eraser' ||
          (this.settings.pointerStyle !== 'default' && this.isCustomPointerTool()))
      ) {
        this.requestRender();
      }
    } else if (this.activePointerId === e.pointerId) {
      this.hoverDocPos = this.screenToDoc(e.clientX, e.clientY);
    }

    if (this.activePointerId !== e.pointerId) return;

    if (
      (this.activeTool === 'pen' || this.activeTool === 'highlighter') &&
      this.draftElement
    ) {
      if (this.snappedShapeFromHold) {
        const pt = this.screenToDoc(e.clientX, e.clientY);
        if (this.snappedShapeFromHold.shape === 'line' || this.snappedShapeFromHold.shape === 'arrow') {
          this.snappedShapeFromHold = {
            ...this.snappedShapeFromHold,
            x2: pt.x,
            y2: pt.y,
          };
          this.draftElement = this.snappedShapeFromHold;
          this.requestRender();
        }
        return;
      }

      if (this.draftElement.type === 'stroke') {
        const coalesced =
          typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
        const events = coalesced.length > 0 ? coalesced : [e];
        for (const ev of events) {
          const pt = this.screenToDoc(ev.clientX, ev.clientY);
          const pressure = ev.pointerType === 'pen' ? ev.pressure || 0.5 : 0.5;
          const evTilt = this.computePointerTilt(ev);
          this.currentStrokePoints.push(
            this.draftElement.penType === 'pencil' && evTilt > 0.05
              ? [pt.x, pt.y, pressure, evTilt]
              : [pt.x, pt.y, pressure]
          );
        }
        this.draftElement = {
          ...this.draftElement,
          points: this.currentStrokePoints,
        };
        this.scheduleHoldCheck(e.clientX, e.clientY);
        this.requestRender();
        return;
      }
    }

    const pt = this.screenToDoc(e.clientX, e.clientY);

    if (this.activeTool === 'eraser') {
      const coalesced =
        typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
      const events = coalesced.length > 0 ? coalesced : [e];
      const minStep = 1.5 / Math.max(0.25, this.scale);
      for (const ev of events) {
        const cpt = this.screenToDoc(ev.clientX, ev.clientY);
        const lastQueued =
          this.pendingEraserPts.length > 0
            ? this.pendingEraserPts[this.pendingEraserPts.length - 1]
            : this.lastErasedPt;
        if (
          !lastQueued ||
          Math.hypot(cpt.x - lastQueued[0], cpt.y - lastQueued[1]) >= minStep
        ) {
          this.pendingEraserPts.push([cpt.x, cpt.y]);
        }
      }
      this.hoverDocPos = pt;
      this.requestRender();
      return;
    }

    if (this.activeTool === 'lasso' || (this.activeTool === 'text' && this.dragSelectionMode !== 'none')) {
      if (this.dragSelectionMode === 'rotate' && this.rotateOriginCenter && this.preTransformDoc) {
        const { x: cx, y: cy } = this.rotateOriginCenter;
        const curAngle = Math.atan2(pt.y - cy, pt.x - cx);
        let nextTotalRad = this.rotateInitialRad + (curAngle - this.rotateStartAngle);
        while (nextTotalRad > Math.PI) nextTotalRad -= Math.PI * 2;
        while (nextTotalRad < -Math.PI) nextTotalRad += Math.PI * 2;

        let deg = (nextTotalRad * 180) / Math.PI;
        if (e.shiftKey) {
          deg = Math.round(deg / 15) * 15;
          nextTotalRad = (deg * Math.PI) / 180;
        } else {
          // Gentle magnetic snap near 0°, ±45°, ±90°, ±135°, ±180°
          const nearest45 = Math.round(deg / 45) * 45;
          if (Math.abs(deg - nearest45) <= 3.5) {
            deg = nearest45;
            nextTotalRad = (deg * Math.PI) / 180;
          }
        }

        const deltaRad = nextTotalRad - this.rotateInitialRad;
        this.doc = {
          ...this.preTransformDoc,
          elements: this.preTransformDoc.elements.map((el) =>
            this.selectedIds.has(el.id) ? rotateElement(el, cx, cy, deltaRad) : el
          ),
        };
        this.showSnapHint(`${Math.round(deg)}°`);
        this.requestRender();
        return;
      }

      if (this.dragSelectionMode === 'scale' && this.scaleTextOrigin && this.preTransformDoc) {
        const { cx, cy, startDist, fontSize: origFontSize } = this.scaleTextOrigin;
        const curDist = Math.hypot(pt.x - cx, pt.y - cy);
        const ratio = Math.max(0.25, Math.min(6, curDist / startDist));
        const nextFontSize = Math.max(10, Math.min(220, Math.round(origFontSize * ratio)));

        this.doc = {
          ...this.preTransformDoc,
          elements: this.preTransformDoc.elements.map((el) => {
            if (!this.selectedIds.has(el.id) || el.type !== 'text') return el;
            const resized: TextElement = { ...el, fontSize: nextFontSize };
            const nextGeom = getTextBoxGeometry(resized);
            // Keep rotated text centered on its original center while resizing
            return {
              ...resized,
              x: resized.x + (cx - nextGeom.cx),
              y: resized.y + (cy - nextGeom.cy),
            };
          }),
        };
        this.showSnapHint(`${nextFontSize}px`);
        this.requestRender();
        return;
      }

      if (this.dragSelectionMode === 'scale' && this.scaleBoxOrigin && this.preTransformDoc) {
        const { cx, cy, startDist, origWidth, origHeight } = this.scaleBoxOrigin;
        const curDist = Math.hypot(pt.x - cx, pt.y - cy);
        const ratio = Math.max(0.1, Math.min(8, curDist / startDist));
        const nextW = Math.max(24, origWidth * ratio);
        const nextH = Math.max(24, origHeight * ratio);

        this.doc = {
          ...this.preTransformDoc,
          elements: this.preTransformDoc.elements.map((el) =>
            this.selectedIds.has(el.id) && el.type === 'image'
              ? {
                  ...el,
                  x: cx - nextW / 2,
                  y: cy - nextH / 2,
                  width: nextW,
                  height: nextH,
                }
              : el
          ),
        };
        this.requestRender();
        return;
      }

      if (this.dragSelectionMode === 'endpoint' && this.preTransformDoc) {
        this.doc = {
          ...this.preTransformDoc,
          elements: this.preTransformDoc.elements.map((el) => {
            if (!this.selectedIds.has(el.id) || el.type !== 'shape') return el;
            return this.endpointIndex === 0
              ? { ...el, x1: pt.x, y1: pt.y }
              : { ...el, x2: pt.x, y2: pt.y };
          }),
        };
        this.requestRender();
        return;
      }

      if (this.dragSelectionMode === 'move' && this.dragStartDoc && this.preTransformDoc) {
        const dx = pt.x - this.dragStartDoc.x;
        const dy = pt.y - this.dragStartDoc.y;
        this.doc = {
          ...this.preTransformDoc,
          elements: this.preTransformDoc.elements.map((el) =>
            this.selectedIds.has(el.id) ? translateElement(el, dx, dy) : el
          ),
        };
        this.requestRender();
        return;
      }

      if (
        this.dragSelectionMode === 'scale' &&
        this.dragStartDoc &&
        this.preTransformDoc &&
        this.scaleOriginBounds
      ) {
        const b = this.scaleOriginBounds;
        const anchorX =
          this.scaleCornerIndex === 0 || this.scaleCornerIndex === 3 ? b.maxX : b.minX;
        const anchorY =
          this.scaleCornerIndex === 0 || this.scaleCornerIndex === 1 ? b.maxY : b.minY;
        const origW = Math.max(10, Math.abs(this.dragStartDoc.x - anchorX));
        const origH = Math.max(10, Math.abs(this.dragStartDoc.y - anchorY));
        const newW = Math.max(10, Math.abs(pt.x - anchorX));
        const newH = Math.max(10, Math.abs(pt.y - anchorY));

        // Direct aspect-independent resize for single rect/ellipse/redact
        const singleSelected =
          this.selectedIds.size === 1
            ? this.preTransformDoc.elements.find((el) => this.selectedIds.has(el.id))
            : null;
        if (
          singleSelected &&
          !(singleSelected.type === 'shape' && singleSelected.rotation) &&
          (singleSelected.type === 'redact' ||
            (singleSelected.type === 'shape' &&
              (singleSelected.shape === 'rect' || singleSelected.shape === 'ellipse')))
        ) {
          const sx = Math.max(0.15, Math.min(8, newW / origW));
          const sy = Math.max(0.15, Math.min(8, newH / origH));
          this.doc = {
            ...this.preTransformDoc,
            elements: this.preTransformDoc.elements.map((el) => {
              if (el.id !== singleSelected.id) return el;
              if (el.type === 'shape') {
                return {
                  ...el,
                  x1: anchorX + (el.x1 - anchorX) * sx,
                  y1: anchorY + (el.y1 - anchorY) * sy,
                  x2: anchorX + (el.x2 - anchorX) * sx,
                  y2: anchorY + (el.y2 - anchorY) * sy,
                };
              }
              return scaleElement(el, anchorX, anchorY, sx, sy);
            }),
          };
        } else {
          const s = Math.max(0.2, Math.min(5, (newW / origW + newH / origH) / 2));
          this.doc = {
            ...this.preTransformDoc,
            elements: this.preTransformDoc.elements.map((el) =>
              this.selectedIds.has(el.id) ? scaleElement(el, anchorX, anchorY, s, s) : el
            ),
          };
        }
        this.requestRender();
        return;
      }

      this.lassoPoints.push([pt.x, pt.y]);
      this.requestRender();
      return;
    }

    if (this.draftElement?.type === 'shape') {
      let x2 = pt.x;
      let y2 = pt.y;
      if (e.shiftKey) {
        const dx = x2 - this.draftElement.x1;
        const dy = y2 - this.draftElement.y1;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        x2 = this.draftElement.x1 + Math.sign(dx || 1) * side;
        y2 = this.draftElement.y1 + Math.sign(dy || 1) * side;
      }
      this.draftElement = { ...this.draftElement, x2, y2 };
      this.requestRender();
      return;
    }

    if (this.draftElement?.type === 'redact') {
      this.draftElement = {
        ...this.draftElement,
        width: pt.x - this.draftElement.x,
        height: pt.y - this.draftElement.y,
      };
      this.requestRender();
      return;
    }

    if (this.activeTool === 'crop' && this.cropDragStart) {
      const x = Math.min(this.cropDragStart.x, pt.x);
      const y = Math.min(this.cropDragStart.y, pt.y);
      const width = Math.abs(pt.x - this.cropDragStart.x);
      const height = Math.abs(pt.y - this.cropDragStart.y);
      this.cropDraft = { x, y, width, height };
      this.requestRender();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.clearHoldTimer();

    if (e.pointerType === 'touch' && this.activeTouches.has(e.pointerId)) {
      const t = this.activeTouches.get(e.pointerId)!;
      const elapsed = Date.now() - t.startTime;
      this.activeTouches.delete(e.pointerId);

      if (this.activeTouches.size === 0) {
        if (!this.gestureMoved && elapsed < 280) {
          if (this.maxTouchesInGesture === 2) {
            this.undo();
          } else if (this.maxTouchesInGesture === 3) {
            this.redo();
          }
        }
        this.maxTouchesInGesture = 0;
        this.lastPinchDist = 0;
        this.lastPinchCenter = null;
        this.lastPanScreen = null;
        this.inlineScrollTarget = null;
      }
      if (this.penOnlyMode) return;
    }

    if (e.pointerType === 'touch') {
      this.hoverDocPos = null;
    }

    if (this.isMousePanning) {
      this.isMousePanning = false;
      this.syncCanvasCursor();
      this.lastPanScreen = null;
      return;
    }

    if (this.activePointerId !== e.pointerId) return;
    this.activePointerId = null;

    if (this.activeTool === 'pen' || this.activeTool === 'highlighter') {
      if (this.snappedShapeFromHold) {
        const finalizedShape = this.snappedShapeFromHold;
        this.snappedShapeFromHold = null;
        this.draftElement = null;
        this.currentStrokePoints = [];
        this.commitDocumentChange(
          {
            ...this.doc,
            elements: [...this.doc.elements, finalizedShape],
          },
          finalizedShape
        );
      } else if (this.draftElement?.type === 'stroke') {
        const rawPoints = this.currentStrokePoints;
        this.draftElement = null;
        this.currentStrokePoints = [];

        // Scribble-to-erase gesture check on Pen strokes
        if (
          this.activeTool === 'pen' &&
          this.settings.scribbleToErase &&
          isScribbleEraseGesture(rawPoints)
        ) {
          let sMinX = Infinity;
          let sMinY = Infinity;
          let sMaxX = -Infinity;
          let sMaxY = -Infinity;
          for (const [px, py] of rawPoints) {
            if (px < sMinX) sMinX = px;
            if (py < sMinY) sMinY = py;
            if (px > sMaxX) sMaxX = px;
            if (py > sMaxY) sMaxY = py;
          }
          const hitIds = new Set<string>();
          for (const el of this.doc.elements) {
            const b = getElementBounds(el);
            const overlapsBox =
              b.maxX >= sMinX && b.minX <= sMaxX && b.maxY >= sMinY && b.minY <= sMaxY;
            if (!overlapsBox) continue;
            if (rawPoints.some(([px, py]) => hitTestElement(el, px, py, 14 / this.scale))) {
              hitIds.add(el.id);
            }
          }
          if (hitIds.size > 0) {
            this.showSnapHint('Scribble erased');
            this.commitDocumentChange({
              ...this.doc,
              elements: this.doc.elements.filter((el) => !hitIds.has(el.id)),
            });
            return;
          }
        }

        let processedPoints = simplifyPoints(
          rawPoints,
          this.settings.simplificationTolerance
        );
        if (this.activeTool === 'highlighter' && this.settings.straightHighlighter) {
          processedPoints = straightenHighlighterPoints(
            processedPoints.length > 0 ? processedPoints : rawPoints
          );
        }

        const finalized: CloverElement = {
          ...((this.doc && {
            id: generateId(),
            type: 'stroke',
            penType: this.activeTool === 'highlighter' ? 'highlighter' : this.penType,
            color: this.getActiveColor(),
            size: this.strokeSize,
            opacity: this.activeTool === 'highlighter' ? 0.38 : 1,
            points: processedPoints.length > 0 ? processedPoints : rawPoints,
            simulatePressure: e.pointerType !== 'pen',
          }) as CloverElement),
        };
        this.commitDocumentChange(
          {
            ...this.doc,
            elements: [...this.doc.elements, finalized],
          },
          finalized
        );
      }
    } else if (this.activeTool === 'eraser') {
      this.flushPendingEraser();
      if (this.eraserMutated) {
        this.commitDocumentChange({ ...this.doc });
      }
      this.eraserPath = [];
      this.pendingEraserPts = [];
      this.lastErasedPt = null;
      this.eraserMutated = false;
      this.preTransformDoc = null;
    } else if (
      this.activeTool === 'lasso' ||
      (this.activeTool === 'text' && this.dragSelectionMode !== 'none')
    ) {
      if (this.dragSelectionMode !== 'none') {
        const movedSomething =
          this.dragStartDoc !== null &&
          (this.dragSelectionMode === 'endpoint' ||
            this.dragSelectionMode === 'scale' ||
            this.dragSelectionMode === 'rotate' ||
            Math.hypot(
              this.screenToDoc(e.clientX, e.clientY).x - this.dragStartDoc.x,
              this.screenToDoc(e.clientX, e.clientY).y - this.dragStartDoc.y
            ) > 2);
        this.dragSelectionMode = 'none';
        this.dragStartDoc = null;
        this.scaleOriginBounds = null;
        this.scaleTextOrigin = null;
        this.scaleBoxOrigin = null;
        this.rotateOriginCenter = null;
        this.preTransformDoc = null;
        if (movedSomething) {
          this.commitDocumentChange({ ...this.doc });
          this.updateSelectionBar();
        } else {
          this.requestRender();
        }
      } else if (this.activeTool === 'lasso') {
        if (this.lassoPoints.length > 4) {
          const ids = selectElementsInLasso(this.doc.elements, this.lassoPoints);
          this.selectedIds = new Set(ids);
        } else {
          const pt = this.screenToDoc(e.clientX, e.clientY);
          const hit = [...this.doc.elements]
            .reverse()
            .find((el) => hitTestElement(el, pt.x, pt.y, 12 / this.scale));
          this.selectedIds = hit ? new Set([hit.id]) : new Set();
        }
        this.lassoPoints = [];
        this.updateSelectionBar();
        this.requestRender();
      }
    } else if (this.draftElement?.type === 'shape') {
      const s = this.draftElement;
      this.draftElement = null;
      if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 4) {
        this.commitDocumentChange(
          {
            ...this.doc,
            elements: [...this.doc.elements, s],
          },
          s
        );
      } else {
        this.requestRender();
      }
    } else if (this.draftElement?.type === 'redact') {
      const r = this.draftElement;
      this.draftElement = null;
      const norm = {
        ...r,
        x: Math.min(r.x, r.x + r.width),
        y: Math.min(r.y, r.y + r.height),
        width: Math.abs(r.width),
        height: Math.abs(r.height),
      };
      if (norm.width > 6 && norm.height > 6) {
        this.commitDocumentChange({
          ...this.doc,
          elements: [...this.doc.elements, norm],
        });
      } else {
        this.requestRender();
      }
    } else if (this.activeTool === 'crop') {
      this.cropDragStart = null;
      this.requestRender();
    }
  };

  private onPointerCancel = (e: PointerEvent): void => {
    this.clearHoldTimer();
    this.activeTouches.delete(e.pointerId);
    if (this.activeTouches.size === 0) {
      this.inlineScrollTarget = null;
    }
    if (e.pointerType === 'touch') {
      this.hoverDocPos = null;
    }
    if (this.activePointerId === e.pointerId) {
      this.cancelActiveDrawing();
    }
  };

  private cancelActiveDrawing(): void {
    this.clearHoldTimer();
    this.snappedShapeFromHold = null;
    this.activePointerId = null;
    this.draftElement = null;
    this.currentStrokePoints = [];
    this.lassoPoints = [];
    this.eraserPath = [];
    this.pendingEraserPts = [];
    this.lastErasedPt = null;
    this.inlineScrollTarget = null;
    if (this.preTransformDoc) {
      this.doc = this.preTransformDoc;
      this.preTransformDoc = null;
    }
    this.dragSelectionMode = 'none';
    this.scaleTextOrigin = null;
    this.scaleBoxOrigin = null;
    this.rotateOriginCenter = null;
    this.requestRender();
  }

  private flushPendingEraser(): void {
    if (this.pendingEraserPts.length === 0) return;
    const batch = this.lastErasedPt
      ? [this.lastErasedPt, ...this.pendingEraserPts]
      : this.pendingEraserPts.slice();
    this.lastErasedPt = batch[batch.length - 1];
    this.pendingEraserPts = [];
    this.applyEraserAtPath(batch);
  }

  private applyEraserAtPath(path: [number, number][]): void {
    if (path.length === 0) return;
    const radius = this.eraserRadius / Math.max(0.3, this.scale);
    let eMinX = Infinity;
    let eMinY = Infinity;
    let eMaxX = -Infinity;
    let eMaxY = -Infinity;
    for (let i = 0; i < path.length; i++) {
      const px = path[i][0];
      const py = path[i][1];
      if (px < eMinX) eMinX = px;
      if (py < eMinY) eMinY = py;
      if (px > eMaxX) eMaxX = px;
      if (py > eMaxY) eMaxY = py;
    }
    eMinX -= radius + 24;
    eMinY -= radius + 24;
    eMaxX += radius + 24;
    eMaxY += radius + 24;

    let changed = false;
    const nextElements: CloverElement[] = [];

    for (const el of this.doc.elements) {
      const b = getElementBoundsCached(el);
      if (b.maxX < eMinX || b.minX > eMaxX || b.maxY < eMinY || b.minY > eMaxY) {
        nextElements.push(el);
        continue;
      }

      if (this.eraserMode === 'partial' && el.type === 'stroke') {
        const split = eraseStrokePartially(el, path, radius);
        if (split.length !== 1 || split[0] !== el) {
          changed = true;
        }
        nextElements.push(...split);
      } else {
        const hit = path.some(([px, py]) => hitTestElement(el, px, py, radius));
        if (hit) {
          changed = true;
        } else {
          nextElements.push(el);
        }
      }
    }

    if (changed) {
      this.eraserMutated = true;
      this.doc = { ...this.doc, elements: nextElements };
      this.requestRender();
    }
  }

  private getDefaultTextFontSize(): number {
    const maxDim = Math.max(this.doc.width, this.doc.height);
    return Math.max(24, Math.min(48, Math.round(maxDim * 0.024)));
  }

  private cleanupInlineTextEditor(): void {
    this.inlineOverlayEl?.remove();
    this.inlineOverlayEl = null;
    this.inlineTextBarEl?.remove();
    this.inlineTextBarEl = null;
    this.commitActiveTextEdit = null;
    this.syncActiveTextEditPos = null;
    this.activeTextModified = false;
    this.updateSaveIndicator();
    if (this.editingTextId) {
      this.editingTextId = null;
      this.requestRender();
    }
  }

  private openInlineTextInput(
    docX: number,
    docY: number,
    existing?: TextElement
  ): void {
    this.cleanupInlineTextEditor();

    let fontSize = existing ? existing.fontSize : this.getDefaultTextFontSize();
    let fontWeight: 'normal' | 'bold' = existing?.fontWeight || 'normal';
    let fontStyle: 'normal' | 'italic' = existing?.fontStyle || 'normal';
    let fontFamily: TextFontFamily = existing?.fontFamily || 'sans';
    let align: TextAlign = existing?.align || 'left';
    let boxStyle: TextBoxStyle =
      existing?.boxStyle || (existing?.bgColor ? 'pill' : 'none');
    let textColor = existing ? existing.color : this.color;
    const rotation = existing?.rotation || 0;

    if (existing) {
      this.editingTextId = existing.id;
      this.selectedIds.clear();
      this.updateSelectionBar();
      this.requestRender();
    }

    // Direct transparent/WYSIWYG textarea right on top of the image/canvas (no popup modal box)
    const textarea = this.canvasWrapEl.createEl('textarea', {
      cls: 'cloverink-direct-text-input',
      attr: {
        placeholder: 'Type here...',
        rows: '1',
        spellcheck: 'false',
        'aria-label': 'Direct canvas text input',
      },
    });
    if (existing) {
      textarea.value = existing.text;
    }

    // Compact single-row floating format pill hovering neatly above the text cursor
    const bar = this.canvasWrapEl.createDiv({ cls: 'cloverink-direct-text-bar' });
    bar.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    bar.addEventListener('touchstart', (ev) => ev.stopPropagation(), { passive: true });
    bar.addEventListener('touchmove', (ev) => ev.stopPropagation(), { passive: true });
    bar.addEventListener(
      'wheel',
      (ev) => {
        if (bar.scrollWidth > bar.clientWidth + 2 && Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
          ev.preventDefault();
          bar.scrollLeft += ev.deltaY;
        }
      },
      { passive: false }
    );
    textarea.addEventListener('pointerdown', (ev) => ev.stopPropagation());

    const syncDirectTextStyle = () => {
      const wrapRect = this.canvasWrapEl.getBoundingClientRect();
      const scaledFont = Math.max(12, fontSize * this.scale);
      const padX =
        (boxStyle === 'sticky' || boxStyle === 'callout' ? 12 : boxStyle === 'pill' ? 8 : 4) *
        this.scale;
      const padY =
        (boxStyle === 'sticky' || boxStyle === 'callout' ? 10 : boxStyle === 'pill' ? 5 : 2) *
        this.scale;

      const screenX = this.offsetX + docX * this.scale - padX;
      const screenY = this.offsetY + docY * this.scale - padY;

      const bg =
        boxStyle === 'sticky'
          ? '#fef08a'
          : boxStyle === 'callout'
            ? 'rgba(255, 255, 255, 0.96)'
            : boxStyle === 'pill'
              ? 'rgba(255, 255, 255, 0.92)'
              : 'transparent';
      const isDarkPreview =
        document.body.classList.contains('theme-dark') &&
        this.doc.adaptToTheme &&
        this.doc.kind === 'note';
      const displayColor =
        boxStyle === 'sticky'
          ? '#111827'
          : boxStyle === 'callout' || boxStyle === 'pill'
            ? textColor
            : adaptColorForDarkPreview(textColor, isDarkPreview);

      const lines = (textarea.value || 'Type here...').split('\n');
      const maxChars = Math.max(6, ...lines.map((l) => l.length));
      const estW = Math.max(
        90,
        Math.min(wrapRect.width - 24, maxChars * scaledFont * 0.68 + padX * 2 + 24)
      );

      textarea.setCssStyles({
        left: `${Math.max(4, Math.min(wrapRect.width - 100, screenX))}px`,
        top: `${Math.max(4, Math.min(wrapRect.height - 44, screenY))}px`,
        width: `${Math.round(estW)}px`,
        fontSize: `${scaledFont}px`,
        lineHeight: '1.3',
        fontWeight: fontWeight === 'bold' ? '700' : '400',
        fontStyle,
        fontFamily: resolveCanvasFontFamily(fontFamily),
        textAlign: align,
        color: displayColor,
        backgroundColor: bg,
        padding: `${Math.round(padY)}px ${Math.round(padX)}px`,
        transform: rotation ? `rotate(${rotation}rad)` : 'none',
      });

      textarea.setCssStyles({ height: 'auto' });
      const nextH = Math.max(Math.ceil(scaledFont * 1.3 + padY * 2), textarea.scrollHeight);
      textarea.setCssStyles({ height: `${nextH}px` });

      if (
        this.inlineMode &&
        this.doc.kind === 'note' &&
        wrapRect.height > 0 &&
        screenY + nextH > wrapRect.height - 64
      ) {
        this.maybeAutoExpandInlineHost(docY + nextH / Math.max(0.2, this.scale));
      }

      const updatedWrap = this.canvasWrapEl.getBoundingClientRect();
      const barRect = bar.getBoundingClientRect();
      const barW = Math.min(Math.max(160, updatedWrap.width - 16), barRect.width || 320);
      const barH = barRect.height || 38;
      const barLeft = Math.max(8, Math.min(updatedWrap.width - barW - 8, screenX));
      const barTop =
        screenY - barH - 10 >= 8
          ? screenY - barH - 10
          : Math.min(updatedWrap.height - barH - 8, screenY + nextH + 10);
      bar.setCssStyles({
        left: `${Math.round(barLeft)}px`,
        top: `${Math.round(barTop)}px`,
      });
    };

    const markTextModified = () => {
      if (!this.activeTextModified) {
        this.activeTextModified = true;
        this.updateSaveIndicator();
      }
    };

    const decBtn = bar.createEl('button', {
      text: 'A-',
      cls: 'cloverink-mini-btn',
      attr: { type: 'button', 'aria-label': 'Decrease font size' },
    });
    decBtn.addEventListener('click', () => {
      fontSize = Math.max(10, Math.round(fontSize * 0.85));
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const incBtn = bar.createEl('button', {
      text: 'A+',
      cls: 'cloverink-mini-btn',
      attr: { type: 'button', 'aria-label': 'Increase font size' },
    });
    incBtn.addEventListener('click', () => {
      fontSize = Math.min(180, Math.round(fontSize * 1.18));
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const boldBtn = bar.createEl('button', {
      text: 'B',
      cls: `cloverink-mini-btn cloverink-bold-btn ${fontWeight === 'bold' ? 'is-active' : ''}`,
      attr: { type: 'button', 'aria-label': 'Bold' },
    });
    boldBtn.addEventListener('click', () => {
      fontWeight = fontWeight === 'bold' ? 'normal' : 'bold';
      boldBtn.toggleClass('is-active', fontWeight === 'bold');
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const italicBtn = bar.createEl('button', {
      text: 'I',
      cls: `cloverink-mini-btn cloverink-italic-btn ${fontStyle === 'italic' ? 'is-active' : ''}`,
      attr: { type: 'button', 'aria-label': 'Italic' },
    });
    italicBtn.addEventListener('click', () => {
      fontStyle = fontStyle === 'italic' ? 'normal' : 'italic';
      italicBtn.toggleClass('is-active', fontStyle === 'italic');
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const formatAlignLabel = (a: TextAlign): string =>
      a === 'left' ? 'Left' : a === 'center' ? 'Center' : 'Right';
    const alignBtn = bar.createEl('button', {
      text: formatAlignLabel(align),
      cls: 'cloverink-mini-btn',
      attr: { type: 'button', 'aria-label': 'Text alignment' },
    });
    setTooltip(alignBtn, 'Cycle alignment (Left / Center / Right)', {
      delay: 400,
      placement: 'top',
    });
    alignBtn.addEventListener('click', () => {
      align = align === 'left' ? 'center' : align === 'center' ? 'right' : 'left';
      alignBtn.setText(formatAlignLabel(align));
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const bulletBtn = bar.createEl('button', {
      text: '•',
      cls: 'cloverink-mini-btn',
      attr: { type: 'button', 'aria-label': 'Bullet list' },
    });
    const numberedBtn = bar.createEl('button', {
      text: '1.',
      cls: 'cloverink-mini-btn',
      attr: { type: 'button', 'aria-label': 'Numbered list' },
    });

    const syncListButtons = () => {
      const kind = detectActiveListKind(textarea.value, textarea.selectionStart ?? textarea.value.length);
      bulletBtn.toggleClass('is-active', kind === 'bullet');
      numberedBtn.toggleClass('is-active', kind === 'numbered');
    };

    const applyListToggle = (kind: TextListKind) => {
      const res = toggleTextList(
        textarea.value,
        textarea.selectionStart ?? textarea.value.length,
        textarea.selectionEnd ?? textarea.value.length,
        kind
      );
      textarea.value = res.value;
      textarea.focus();
      textarea.setSelectionRange(res.selectionStart, res.selectionEnd);
      markTextModified();
      syncListButtons();
      syncDirectTextStyle();
    };

    bulletBtn.addEventListener('click', () => applyListToggle('bullet'));
    numberedBtn.addEventListener('click', () => applyListToggle('numbered'));

    const fontSelect = bar.createEl('select', {
      cls: 'cloverink-mini-select',
      attr: { 'aria-label': 'Font family' },
    });
    for (const f of TEXT_FONT_OPTIONS) {
      const opt = fontSelect.createEl('option', { text: f.label, attr: { value: f.id } });
      if (f.id === fontFamily) opt.selected = true;
    }
    fontSelect.addEventListener('change', () => {
      fontFamily = fontSelect.value as TextFontFamily;
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const boxSelect = bar.createEl('select', {
      cls: 'cloverink-mini-select',
      attr: { 'aria-label': 'Box style' },
    });
    const boxes: { id: TextBoxStyle; label: string }[] = [
      { id: 'none', label: 'No box' },
      { id: 'pill', label: 'Pill' },
      { id: 'sticky', label: 'Sticky' },
      { id: 'callout', label: 'Callout' },
    ];
    for (const b of boxes) {
      const opt = boxSelect.createEl('option', { text: b.label, attr: { value: b.id } });
      if (b.id === boxStyle) opt.selected = true;
    }
    boxSelect.addEventListener('change', () => {
      boxStyle = boxSelect.value as TextBoxStyle;
      markTextModified();
      syncDirectTextStyle();
      textarea.focus();
    });

    const colorInput = bar.createEl('input', {
      type: 'color',
      value: textColor,
      cls: 'cloverink-inline-color',
      attr: { 'aria-label': 'Text color' },
    });
    colorInput.addEventListener('input', () => {
      textColor = colorInput.value;
      markTextModified();
      syncDirectTextStyle();
    });

    const commitText = () => {
      const val = textarea.value.replace(/\s+$/, '');
      this.cleanupInlineTextEditor();
      const bgColor =
        boxStyle === 'sticky'
          ? '#fef08a'
          : boxStyle === 'callout'
            ? 'rgba(255, 255, 255, 0.96)'
            : boxStyle === 'pill'
              ? 'rgba(255, 255, 255, 0.92)'
              : undefined;

      if (existing) {
        if (!val.trim()) {
          this.selectedIds.clear();
          this.updateSelectionBar();
          this.commitDocumentChange({
            ...this.doc,
            elements: this.doc.elements.filter((e) => e.id !== existing.id),
          });
        } else {
          const updated: TextElement = {
            ...existing,
            text: val,
            fontSize,
            fontWeight,
            fontStyle,
            fontFamily,
            align,
            boxStyle,
            color: textColor,
            bgColor,
            rotation,
          };
          this.selectedIds = new Set([updated.id]);
          this.updateSelectionBar();
          this.commitDocumentChange(
            {
              ...this.doc,
              elements: this.doc.elements.map((e) => (e.id === existing.id ? updated : e)),
            },
            updated
          );
        }
      } else if (val.trim()) {
        const el: TextElement = {
          id: generateId(),
          type: 'text',
          x: docX,
          y: docY,
          text: val,
          color: textColor,
          fontSize,
          rotation: 0,
          fontWeight,
          fontStyle,
          fontFamily,
          align,
          boxStyle,
          bgColor,
        };
        this.selectedIds = new Set([el.id]);
        this.updateSelectionBar();
        this.commitDocumentChange(
          {
            ...this.doc,
            elements: [...this.doc.elements, el],
          },
          el
        );
      }
    };

    const doneBtn = bar.createEl('button', {
      text: '✓',
      cls: 'cloverink-mini-btn mod-cta',
      attr: { type: 'button', 'aria-label': 'Finish typing' },
    });
    doneBtn.addEventListener('click', commitText);

    textarea.addEventListener('input', () => {
      markTextModified();
      syncListButtons();
      syncDirectTextStyle();
    });
    textarea.addEventListener('keyup', syncListButtons);
    textarea.addEventListener('click', syncListButtons);
    textarea.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        commitText();
      } else if (ev.key === 'Enter' && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        const next = handleTextListEnter(
          textarea.value,
          textarea.selectionStart ?? textarea.value.length,
          textarea.selectionEnd ?? textarea.value.length
        );
        if (next) {
          ev.preventDefault();
          textarea.value = next.value;
          textarea.setSelectionRange(next.cursor, next.cursor);
          markTextModified();
          syncListButtons();
          syncDirectTextStyle();
        }
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        this.cleanupInlineTextEditor();
      }
    });

    this.inlineOverlayEl = textarea;
    this.inlineTextBarEl = bar;
    this.commitActiveTextEdit = commitText;
    this.syncActiveTextEditPos = syncDirectTextStyle;
    syncListButtons();
    syncDirectTextStyle();
    window.setTimeout(() => {
      syncDirectTextStyle();
      textarea.focus();
      if (existing) {
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      }
    }, 10);
  }

  private recolorSelected(newColor: string): void {
    if (this.selectedIds.size === 0) return;
    this.commitDocumentChange({
      ...this.doc,
      elements: this.doc.elements.map((el) =>
        this.selectedIds.has(el.id) ? recolorElement(el, newColor) : el
      ),
    });
  }

  private duplicateSelected(): void {
    if (this.selectedIds.size === 0) return;
    const clones: CloverElement[] = [];
    const nextIds = new Set<string>();
    for (const el of this.doc.elements) {
      if (this.selectedIds.has(el.id)) {
        const c = cloneElement(el, 24, 24);
        clones.push(c);
        nextIds.add(c.id);
      }
    }
    this.selectedIds = nextIds;
    this.commitDocumentChange({
      ...this.doc,
      elements: [...this.doc.elements, ...clones],
    });
  }

  private reorderSelection(direction: 'front' | 'back'): void {
    if (this.selectedIds.size === 0 || this.doc.elements.length < 2) return;
    this.commitDocumentChange({
      ...this.doc,
      elements: reorderElements(this.doc.elements, this.selectedIds, direction),
    });
    this.updateSelectionBar();
  }

  private nudgeSelected(dx: number, dy: number): void {
    if (this.selectedIds.size === 0 || (dx === 0 && dy === 0)) return;
    this.commitDocumentChange({
      ...this.doc,
      elements: this.doc.elements.map((el) =>
        this.selectedIds.has(el.id) ? translateElement(el, dx, dy) : el
      ),
    });
  }

  private deleteSelected(): void {
    if (this.selectedIds.size === 0) return;
    this.commitDocumentChange({
      ...this.doc,
      elements: this.doc.elements.filter((el) => !this.selectedIds.has(el.id)),
    });
    this.selectedIds.clear();
    this.updateSelectionBar();
  }

  public undo(): void {
    const prev = this.history.undo();
    if (!prev) return;
    this.doc = prev;
    this.selectedIds.clear();
    this.updateSelectionBar();
    this.updateUndoRedoButtons();
    this.setDirty(!this.history.isAtSavedState());
    if (this.inlineMode && this.doc.kind === 'note' && this.settings.autoExpandCanvas) {
      const maxY = this.getContentMaxY(this.doc);
      if (maxY > 0) this.maybeAutoExpandInlineHost(maxY);
      this.maybeAutoShrinkInlineHost();
    }
    this.requestRender();
  }

  public redo(): void {
    const next = this.history.redo();
    if (!next) return;
    this.doc = next;
    this.selectedIds.clear();
    this.updateSelectionBar();
    this.updateUndoRedoButtons();
    this.setDirty(!this.history.isAtSavedState());
    if (this.inlineMode && this.doc.kind === 'note' && this.settings.autoExpandCanvas) {
      const maxY = this.getContentMaxY(this.doc);
      if (maxY > 0) this.maybeAutoExpandInlineHost(maxY);
      this.maybeAutoShrinkInlineHost();
    }
    this.requestRender();
  }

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
    this.flushPendingEraser();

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

    const isDarkTheme = document.body.classList.contains('theme-dark');

    renderDocumentToCanvas(ctx, this.doc, this.baseImage, {
      selectedIds: this.selectedIds,
      editingElementId: this.editingTextId,
      lassoPoints: this.lassoPoints.length > 1 ? this.lassoPoints : undefined,
      draftElement: this.draftElement,
      cropPreview: this.cropDraft,
      showCropOverlay: this.activeTool === 'crop',
      darkModePreview: isDarkTheme,
      showPaperGrid: true,
      transparentBackground: this.doc.kind === 'image-annotation',
      viewportScale: this.scale,
      onAssetReady: () => this.requestRender(),
    });

    if (this.hoverDocPos && !this.isMousePanning && !this.spacePressed) {
      if (this.activeTool === 'eraser') {
        const inv = 1 / Math.max(0.2, this.scale);
        const r = this.eraserRadius / Math.max(0.3, this.scale);
        ctx.save();
        ctx.strokeStyle = isDarkTheme ? 'rgba(248, 250, 252, 0.82)' : 'rgba(15, 23, 42, 0.78)';
        ctx.lineWidth = 1.5 * inv;
        ctx.setLineDash([4 * inv, 3 * inv]);
        ctx.beginPath();
        ctx.arc(this.hoverDocPos.x, this.hoverDocPos.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (this.settings.pointerStyle !== 'default' && this.isCustomPointerTool()) {
        this.drawCustomPointer(ctx, this.hoverDocPos.x, this.hoverDocPos.y, isDarkTheme);
      }
    }

    ctx.restore();
    this.syncActiveTextEditPos?.();
  }

  private drawCustomPointer(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    isDarkTheme: boolean
  ): void {
    const inv = 1 / Math.max(0.2, this.scale);
    const sz = Math.max(4, Math.min(32, this.settings.pointerSize || 12)) * inv;
    const style = this.settings.pointerStyle;
    const activeColor = this.getActiveColor();
    const halo = isDarkTheme ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.9)';

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (style === 'circle') {
      const r = sz * 0.5;
      ctx.strokeStyle = halo;
      ctx.lineWidth = 3 * inv;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 1.6 * inv;
      ctx.stroke();

      ctx.fillStyle = activeColor;
      ctx.beginPath();
      ctx.arc(x, y, 1.3 * inv, 0, Math.PI * 2);
      ctx.fill();
    } else if (style === 'dot') {
      const r = sz * 0.45;
      ctx.fillStyle = activeColor;
      ctx.strokeStyle = halo;
      ctx.lineWidth = 1.6 * inv;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (style === 'pen') {
      const nibLen = sz * 1.35;
      ctx.translate(x, y);
      ctx.rotate(-Math.PI / 4);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(nibLen * 0.55, -nibLen * 0.24);
      ctx.lineTo(nibLen * 0.9, -nibLen * 0.18);
      ctx.lineTo(nibLen * 0.9, nibLen * 0.18);
      ctx.lineTo(nibLen * 0.55, nibLen * 0.24);
      ctx.closePath();
      ctx.fillStyle = activeColor;
      ctx.strokeStyle = halo;
      ctx.lineWidth = 1.5 * inv;
      ctx.fill();
      ctx.stroke();

      // Nib slit & breather dot
      ctx.strokeStyle = halo;
      ctx.lineWidth = 1.1 * inv;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(nibLen * 0.45, 0);
      ctx.stroke();
    } else if (style === 'crosshair-figure') {
      const arm = sz * 0.65;
      const gap = sz * 0.16;
      const drawCross = () => {
        ctx.beginPath();
        ctx.moveTo(x - arm, y);
        ctx.lineTo(x - gap, y);
        ctx.moveTo(x + gap, y);
        ctx.lineTo(x + arm, y);
        ctx.moveTo(x, y - arm);
        ctx.lineTo(x, y - gap);
        ctx.moveTo(x, y + gap);
        ctx.lineTo(x, y + arm);
        ctx.stroke();
      };
      ctx.strokeStyle = halo;
      ctx.lineWidth = 3 * inv;
      drawCross();
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 1.5 * inv;
      drawCross();
    } else if (style === 'target') {
      const r = sz * 0.45;
      const inner = sz * 0.3;
      const outer = sz * 0.72;
      const drawTarget = () => {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.moveTo(x - outer, y);
        ctx.lineTo(x - inner, y);
        ctx.moveTo(x + inner, y);
        ctx.lineTo(x + outer, y);
        ctx.moveTo(x, y - outer);
        ctx.lineTo(x, y - inner);
        ctx.moveTo(x, y + inner);
        ctx.lineTo(x, y + outer);
        ctx.stroke();
      };
      ctx.strokeStyle = halo;
      ctx.lineWidth = 2.8 * inv;
      drawTarget();
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 1.5 * inv;
      drawTarget();
      ctx.fillStyle = activeColor;
      ctx.beginPath();
      ctx.arc(x, y, 1.3 * inv, 0, Math.PI * 2);
      ctx.fill();
    } else if (style === 'diamond') {
      const r = sz * 0.52;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.strokeStyle = halo;
      ctx.lineWidth = 3 * inv;
      ctx.stroke();
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = 1.6 * inv;
      ctx.stroke();
      ctx.fillStyle = activeColor;
      ctx.beginPath();
      ctx.arc(x, y, 1.3 * inv, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  public openOcrModal(): void {
    const canRun = isOcrConfigured(this.settings);
    new OcrResultModal({
      app: this.app,
      initialText: this.doc.ocrText || '',
      canRunOcr: canRun,
      autoRunOnOpen: !this.doc.ocrText && canRun,
      onRunOcr: async (onProgress) => {
        const b64 = await exportDocumentForOcrBase64(this.doc, this.baseImage);
        return await runOcrOnBase64Png(this.app, b64, this.settings, onProgress);
      },
      onSaveTranscript: async (text) => {
        this.doc = {
          ...this.doc,
          ocrText: text,
          ocrUpdatedAt: Date.now(),
        };
        this.history.push(this.doc);
        const synced =
          this.targetFile && this.settings.ocrWriteMarkdownComment
            ? await this.storage.syncOcrCommentInNote(
                this.targetFile,
                text,
                this.sourceNotePath
              )
            : false;
        if (this.dirty || this.doc.kind === 'note' || !synced) {
          await this.handleDefaultSave(false, true);
        } else {
          this.history.markSaved();
          this.setDirty(false);
        }
        new Notice('Saved OCR search comment.');
      },
      onInsertIntoNote: async (text) => {
        await this.storage.insertPlainTextInNote(
          text,
          this.sourceNotePath,
          this.targetFile
        );
      },
    }).open();
  }

  private async runAutoOcrAfterSave(savedFile: TFile): Promise<void> {
    if (!this.settings.ocrAutoRunOnSave || !isOcrConfigured(this.settings)) {
      return;
    }
    try {
      const b64 = await exportDocumentForOcrBase64(this.doc, this.baseImage);
      const text = await runOcrOnBase64Png(this.app, b64, this.settings);
      if (!text) return;
      this.doc = {
        ...this.doc,
        ocrText: text,
        ocrUpdatedAt: Date.now(),
      };
      if (this.doc.kind === 'note') {
        await this.storage.saveHandwrittenNote(this.doc, savedFile, this.sourceNotePath);
      } else {
        await this.storage.saveAnnotatedImage(
          this.doc,
          this.baseImage,
          'annotated-copy',
          savedFile,
          this.sourceNotePath,
          this.originalImage
        );
      }
      if (this.settings.ocrWriteMarkdownComment) {
        await this.storage.syncOcrCommentInNote(savedFile, text, this.sourceNotePath);
      }
    } catch (err) {
      new Notice(`Auto OCR skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async handleDefaultSave(closeAfter: boolean, skipAutoOcr = false): Promise<void> {
    if (this.commitActiveTextEdit) {
      this.commitActiveTextEdit();
    }
    if (this.doc.kind === 'note') {
      await this.performNoteSave(closeAfter, skipAutoOcr);
      return;
    }
    await this.performImageSave(true, closeAfter, skipAutoOcr);
  }

  private async performNoteSave(closeAfter: boolean, skipAutoOcr = false): Promise<void> {
    if (this.isSaving) return;
    this.isSaving = true;
    if (this.saveBtn) this.saveBtn.disabled = true;
    try {
      const isNew = !this.targetFile;
      const saved = await this.storage.saveHandwrittenNote(
        this.doc,
        this.targetFile,
        this.sourceNotePath
      );
      this.targetFile = saved;
      this.doc.updatedAt = Date.now();
      this.history.markSaved();
      this.setDirty(false);
      let embeddedInNote = true;
      if (isNew) {
        embeddedInNote = await this.storage.insertEmbedInActiveNote(saved, this.sourceNotePath);
      }
      if (this.doc.ocrText && this.settings.ocrWriteMarkdownComment) {
        await this.storage.syncOcrCommentInNote(saved, this.doc.ocrText, this.sourceNotePath);
      }
      if (!skipAutoOcr) {
        await this.runAutoOcrAfterSave(saved);
      }
      if (isNew && !embeddedInNote) {
        new Notice(
          `Saved note to ${saved.path} (no active Markdown note open to embed into)`,
          6000
        );
      } else {
        new Notice(`Saved handwritten note: ${saved.name}`);
      }
      this.onSaved?.(saved, this.doc);
      if (closeAfter) {
        this.onCloseRequest?.();
      }
    } catch (err) {
      new Notice(`Failed to save note: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.isSaving = false;
      if (this.saveBtn) this.saveBtn.disabled = false;
    }
  }

  private async performImageSave(
    updateNoteLink: boolean,
    closeAfter: boolean,
    skipAutoOcr = false
  ): Promise<void> {
    if (this.isSaving) return;
    if (!this.targetFile) {
      new Notice('No target image file to save.');
      return;
    }
    this.isSaving = true;
    if (this.saveBtn) this.saveBtn.disabled = true;
    try {
      const scrollHost = this.inlineMode
        ? this.rootEl.closest('.cm-scroller, .markdown-preview-view')
        : null;
      const savedScrollTop = scrollHost ? scrollHost.scrollTop : null;
      const originalFile = this.targetFile;
      const res = await this.storage.saveAnnotatedImage(
        this.doc,
        this.baseImage,
        'annotated-copy',
        originalFile,
        this.sourceNotePath,
        this.originalImage
      );
      this.doc = res.updatedDoc;
      this.targetFile = res.file;
      this.history.markSaved();
      this.setDirty(false);

      if (!skipAutoOcr) {
        await this.runAutoOcrAfterSave(res.file);
      }

      this.onSaved?.(res.file, this.doc, 'annotated-copy');
      if (closeAfter) {
        this.onCloseRequest?.();
      }

      const createdNewCopy = res.file.path !== originalFile.path;
      let linkUpdated = false;
      if (updateNoteLink && createdNewCopy) {
        linkUpdated = await this.storage.insertEmbedInActiveNote(
          res.file,
          this.sourceNotePath,
          originalFile
        );
      }
      if (this.doc.ocrText && this.settings.ocrWriteMarkdownComment) {
        await this.storage.syncOcrCommentInNote(res.file, this.doc.ocrText, this.sourceNotePath);
      }

      if (scrollHost && savedScrollTop !== null) {
        window.requestAnimationFrame(() => {
          scrollHost.scrollTop = savedScrollTop;
        });
      }

      if (createdNewCopy) {
        new Notice(
          linkUpdated
            ? `Saved ${res.file.name} (note updated; original kept untouched)`
            : `Saved annotated copy: ${res.file.name} (original ${originalFile.name} kept untouched)`
        );
      } else {
        new Notice(`Saved: ${res.file.name}`);
      }
    } catch (err) {
      new Notice(`Failed to save image: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.isSaving = false;
      if (this.saveBtn) this.saveBtn.disabled = false;
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearHoldTimer();
    if (this.snapHintTimer !== null) {
      window.clearTimeout(this.snapHintTimer);
    }
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.rootEl.removeEventListener('click', this.onRootClick);
    this.rootEl.removeEventListener('beforeinput', this.onRootBeforeInput, { capture: true });
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('paste', this.onWindowPaste, true);
    window.removeEventListener('resize', this.onWindowResize);
    this.cleanupInlineTextEditor();
    this.disposeImage?.();
  }
}
