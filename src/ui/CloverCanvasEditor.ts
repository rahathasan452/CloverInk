import { App, Notice, TFile, setIcon } from 'obsidian';
import {
  cloneElement,
  eraseStrokePartially,
  getElementBounds,
  getSelectionBounds,
  hitTestElement,
  recolorElement,
  scaleElement,
  selectElementsInLasso,
  simplifyPoints,
  translateElement,
} from '../engine/geometry';
import { HistoryManager } from '../engine/history';
import {
  exportDocumentForOcrBase64,
  getDocumentCanvasSize,
  renderDocumentToCanvas,
} from '../engine/renderer';
import { recognizeSmartShape } from '../engine/shapeRecognition';
import { isOcrConfigured, runOcrOnBase64Png } from '../ocr/ocrService';
import { VaultStorageService } from '../storage/vaultStorage';
import {
  BadgeElement,
  CloverElement,
  CloverInkDocument,
  CloverInkSettings,
  CropRect,
  EraserMode,
  Margins,
  PaperTemplate,
  PenPreset,
  PenType,
  PointTuple,
  RedactMode,
  SaveMode,
  ShapeElement,
  TextElement,
  ToolType,
  generateId,
} from '../types';
import { OcrResultModal } from './OcrResultModal';
import { SaveDialogModal } from './SaveDialogModal';

export interface CloverCanvasEditorOptions {
  app: App;
  containerEl: HTMLElement;
  doc: CloverInkDocument;
  baseImage: HTMLImageElement | null;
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

  // Viewport transform
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;

  // DOM refs
  private toolbarEl!: HTMLElement;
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
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;
  private palmBtn!: HTMLButtonElement;
  private themeBtn: HTMLButtonElement | null = null;
  private colorDotEl: HTMLElement | null = null;
  private toolButtons = new Map<string, HTMLButtonElement>();
  private presetButtons = new Map<string, HTMLButtonElement>();
  private openPopoverKey: string | null = null;

  // Active interaction state
  private activePointerId: number | null = null;
  private tempHardwareEraserPrevTool: ToolType | null = null;
  private currentStrokePoints: PointTuple[] = [];
  private draftElement: CloverElement | null = null;
  private eraserPath: [number, number][] = [];
  private eraserMutated = false;
  private lassoPoints: [number, number][] = [];
  private selectedIds = new Set<string>();
  private dragSelectionMode: 'none' | 'move' | 'scale' | 'endpoint' = 'none';
  private scaleCornerIndex = -1;
  private endpointIndex: 0 | 1 = 0;
  private dragStartDoc: { x: number; y: number } | null = null;
  private preTransformDoc: CloverInkDocument | null = null;
  private scaleOriginBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;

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
  }

  public isDirty(): boolean {
    return this.dirty;
  }

  public getDocument(): CloverInkDocument {
    return this.doc;
  }

  public updateSourceImagePath(newPath: string): void {
    this.doc.sourceImagePath = newPath;
  }

  public async saveNow(): Promise<void> {
    if (this.doc.kind === 'note') {
      await this.performNoteSave(false);
    } else if (this.dirty) {
      const mode =
        this.settings.defaultSaveMode === 'permanent-overwrite'
          ? 'annotated-copy'
          : this.settings.defaultSaveMode;
      await this.performImageSave(mode, mode === 'annotated-copy', false);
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
    if (doc.kind !== 'note' || !this.settings.autoExpandCanvas || !addedOrUpdated) {
      return doc;
    }
    const b = getElementBounds(addedOrUpdated);
    let nextW = doc.width;
    let nextH = doc.height;
    if (b.maxX > nextW - 100) {
      nextW = Math.ceil((b.maxX + 400) / 400) * 400;
    }
    if (b.maxY > nextH - 100) {
      nextH = Math.ceil((b.maxY + 400) / 400) * 400;
    }
    if (nextW !== doc.width || nextH !== doc.height) {
      return { ...doc, width: nextW, height: nextH };
    }
    return doc;
  }

  private commitDocumentChange(nextDoc: CloverInkDocument, expandedFor?: CloverElement): void {
    const finalDoc = this.maybeAutoExpandCanvas(nextDoc, expandedFor);
    this.doc = finalDoc;
    this.doc.updatedAt = Date.now();
    this.history.push(this.doc);
    this.setDirty(true);
    this.updateUndoRedoButtons();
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
        this.colorDotEl.style.backgroundColor = preset.color;
      }
      this.updateToolButtonStates();
      this.updatePresetButtonStates();
    }
  }

  private buildUI(): void {
    this.rootEl.empty();
    this.rootEl.addClass('cloverink-editor-root');
    if (this.inlineMode) {
      this.rootEl.addClass('cloverink-inline-mode');
    } else if (this.settings.toolbarPosition === 'bottom') {
      this.rootEl.addClass('cloverink-toolbar-bottom');
    }

    this.toolbarEl = this.rootEl.createDiv({ cls: 'cloverink-toolbar' });
    this.canvasWrapEl = this.rootEl.createDiv({
      cls: 'cloverink-canvas-wrap',
      attr: {
        tabindex: '0',
        role: 'application',
        'aria-label': 'CloverInk drawing canvas',
      },
    });

    this.canvas = this.canvasWrapEl.createEl('canvas', { cls: 'cloverink-canvas' });
    this.syncCanvasTouchAction();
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
    this.updateHud();
  }

  private buildHud(): void {
    const hud = this.hudEl;
    hud.empty();

    const zoomOutBtn = hud.createEl('button', {
      text: '−',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', title: 'Zoom out (-)', 'aria-label': 'Zoom out' },
    });
    zoomOutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomByCenter(0.85);
    });

    this.hudZoomBtn = hud.createEl('button', {
      text: '100%',
      cls: 'cloverink-hud-btn cloverink-hud-zoom-label',
      attr: { type: 'button', title: 'Fit to view (0)', 'aria-label': 'Fit to view' },
    });
    this.hudZoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.fitToView();
    });

    const zoomInBtn = hud.createEl('button', {
      text: '+',
      cls: 'cloverink-hud-btn',
      attr: { type: 'button', title: 'Zoom in (+)', 'aria-label': 'Zoom in' },
    });
    zoomInBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.zoomByCenter(1.18);
    });

    this.hudModeBadge = hud.createSpan({ cls: 'cloverink-hud-mode' });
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

  private syncCanvasCursor(): void {
    if (!this.canvas) return;
    this.canvas.removeClass(
      'cloverink-cursor-grab',
      'cloverink-cursor-grabbing',
      'cloverink-cursor-select',
      'cloverink-cursor-text',
      'cloverink-cursor-eraser'
    );
    if (this.isMousePanning || this.spacePressed) {
      this.canvas.addClass('cloverink-cursor-grabbing');
    } else if (this.activeTool === 'pan') {
      this.canvas.addClass('cloverink-cursor-grab');
    } else if (this.activeTool === 'lasso') {
      this.canvas.addClass('cloverink-cursor-select');
    } else if (this.activeTool === 'text') {
      this.canvas.addClass('cloverink-cursor-text');
    } else if (this.activeTool === 'eraser') {
      this.canvas.addClass('cloverink-cursor-eraser');
    }
  }

  private syncCanvasTouchAction(): void {
    // In inline mode with palm rejection ON, 1-finger vertical touch scrolls the Markdown note
    this.canvas.toggleClass('cloverink-touch-pan-y', this.inlineMode && this.penOnlyMode);
  }

  private buildInlineResizeHandle(): void {
    const handle = this.rootEl.createDiv({
      cls: 'cloverink-inline-resize-handle',
      attr: { title: 'Drag to resize inline canvas height' },
    });
    handle.createSpan({ cls: 'cloverink-resize-pill' });

    let startY = 0;
    let startH = 380;

    const onMove = (ev: PointerEvent) => {
      const nextH = Math.max(220, Math.min(850, startH + (ev.clientY - startY)));
      this.rootEl.style.height = `${nextH}px`;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      startY = ev.clientY;
      startH = this.rootEl.getBoundingClientRect().height || 380;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
  }

  private createToolBtn(
    parent: HTMLElement,
    icon: string,
    title: string,
    onClick: (btn: HTMLButtonElement) => void,
    key?: string
  ): HTMLButtonElement {
    const btn = parent.createEl('button', {
      cls: 'cloverink-btn',
      attr: { title, 'aria-label': title, type: 'button' },
    });
    setIcon(btn, icon);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick(btn);
    });
    if (key) {
      this.toolButtons.set(key, btn);
    }
    return btn;
  }

  private buildToolbar(): void {
    const tb = this.toolbarEl;
    tb.empty();
    this.toolButtons.clear();
    this.presetButtons.clear();

    // History group
    const histGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    this.undoBtn = this.createToolBtn(histGroup, 'undo-2', 'Undo (Ctrl+Z or 2-finger tap)', () =>
      this.undo()
    );
    this.redoBtn = this.createToolBtn(histGroup, 'redo-2', 'Redo (Ctrl+Shift+Z or 3-finger tap)', () =>
      this.redo()
    );

    // Pinned favorite pen presets
    if (this.settings.penPresets.length > 0) {
      const presetGroup = tb.createDiv({ cls: 'cloverink-btn-group cloverink-preset-group' });
      for (const preset of this.settings.penPresets) {
        const pBtn = presetGroup.createEl('button', {
          cls: 'cloverink-btn cloverink-preset-btn',
          attr: { type: 'button', title: `${preset.label} (${preset.size}px)` },
        });
        const dot = pBtn.createSpan({ cls: 'cloverink-preset-dot' });
        dot.style.backgroundColor = preset.color;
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
    }

    // Core drawing tools
    const drawGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    this.createToolBtn(
      drawGroup,
      'pen-tool',
      'Pen (tap again for nib style)',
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

    this.createToolBtn(
      drawGroup,
      'highlighter',
      'Highlighter',
      () => {
        this.activePresetId = null;
        this.updatePresetButtonStates();
        this.setActiveTool('highlighter');
        this.closePopover();
      },
      'highlighter'
    );

    this.createToolBtn(
      drawGroup,
      'eraser',
      'Eraser (tap again for partial or stroke mode)',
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

    this.createToolBtn(
      drawGroup,
      'lasso',
      'Select and lasso (tap to edit, drag to move or resize)',
      () => {
        this.setActiveTool('lasso');
        this.closePopover();
      },
      'lasso'
    );

    // Callouts & image tools (full toolbar shows all; inline mode stays compact)
    if (!this.inlineMode) {
      const annGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
      this.createToolBtn(
        annGroup,
        'shapes',
        'Shapes (arrow, line, rectangle, ellipse)',
        (btn) => {
          this.togglePopover('shapes', btn, (el) => this.renderShapesPopover(el));
        },
        'shapes'
      );

      this.createToolBtn(
        annGroup,
        'circle-dot',
        'Numbered step badge',
        () => {
          this.setActiveTool('badge');
          this.closePopover();
        },
        'badge'
      );

      this.createToolBtn(
        annGroup,
        'type',
        'Text label (double-tap existing text to edit)',
        () => {
          this.setActiveTool('text');
          this.closePopover();
        },
        'text'
      );

      if (this.doc.kind === 'image-annotation') {
        this.createToolBtn(
          annGroup,
          'eye-off',
          'Redact, blur, or pixelate (tap again for style)',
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

        this.createToolBtn(
          annGroup,
          'crop',
          'Crop image',
          () => {
            this.setActiveTool('crop');
            this.closePopover();
          },
          'crop'
        );

        this.createToolBtn(
          annGroup,
          'maximize-2',
          'Expand margins, rotate, or flip image',
          (btn) => {
            this.togglePopover('margins', btn, (el) => this.renderMarginsAndTransformPopover(el));
          },
          'margins'
        );
      }
    }

    // Color & stroke size
    const styleGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    const colorBtn = styleGroup.createEl('button', {
      cls: 'cloverink-btn cloverink-color-trigger',
      attr: { title: 'Color and stroke size', type: 'button' },
    });
    const dot = colorBtn.createSpan({ cls: 'cloverink-color-dot' });
    dot.style.backgroundColor = this.getActiveColor();
    this.colorDotEl = dot;
    colorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('style', colorBtn, (el) => this.renderStylePopover(el, dot));
    });

    // View, Templates, Palm Rejection
    const viewGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    if (!this.inlineMode) {
      this.createToolBtn(
        viewGroup,
        'hand',
        'Pan canvas',
        () => {
          this.setActiveTool('pan');
          this.closePopover();
        },
        'pan'
      );
    }

    this.palmBtn = this.createToolBtn(
      viewGroup,
      'pen-line',
      'Palm rejection: stylus only',
      () => {
        this.userToggledPalmMode = true;
        this.penOnlyMode = !this.penOnlyMode;
        this.updatePalmButton();
        this.syncCanvasTouchAction();
        this.updateHud();
        new Notice(
          this.penOnlyMode
            ? 'Stylus-only mode on (fingers pan and zoom)'
            : 'Pen and touch mode on (1-finger draws)'
        );
      }
    );
    this.updatePalmButton();

    if (this.doc.kind === 'note') {
      this.createToolBtn(
        viewGroup,
        'grid',
        'Paper template (blank, lined, grid, dot grid, Cornell)',
        (btn) => {
          this.togglePopover('template', btn, (el) => this.renderTemplatePopover(el));
        },
        'template'
      );

      this.themeBtn = this.createToolBtn(
        viewGroup,
        'contrast',
        'Toggle dark and light theme ink adaptation',
        () => {
          const next = { ...this.doc, adaptToTheme: !this.doc.adaptToTheme };
          this.commitDocumentChange(next);
          this.updateThemeButton();
        }
      );
      this.updateThemeButton();
    }

    this.createToolBtn(viewGroup, 'scan', 'Fit to view', () => this.fitToView());

    this.createToolBtn(viewGroup, 'scan-text', 'Recognize handwriting (OCR)', () => {
      this.openOcrModal();
    });

    // Save & Actions
    const saveGroup = tb.createDiv({ cls: 'cloverink-btn-group cloverink-save-group' });
    this.saveBtn = saveGroup.createEl('button', {
      cls: 'cloverink-btn cloverink-save-btn mod-cta',
      attr: { title: this.inlineMode ? 'Save and close inline canvas' : 'Save (Ctrl+S)', type: 'button' },
    });
    setIcon(this.saveBtn, this.inlineMode ? 'check' : 'save');
    this.saveBtn.createSpan({
      text: this.inlineMode ? 'Done' : 'Save',
      cls: 'cloverink-save-label',
    });
    this.saveBtn.addEventListener('click', () => {
      void this.handleDefaultSave(this.inlineMode);
    });

    if (this.doc.kind === 'image-annotation' && !this.inlineMode) {
      this.createToolBtn(saveGroup, 'chevron-down', 'Save options (copy, overwrite, bake, restore)', () => {
        this.openSaveOptionsModal();
      });
    }

    if (this.inlineMode && this.onExpandToFullEditor) {
      this.createToolBtn(saveGroup, 'external-link', 'Open in full editor', () => {
        void this.saveNow().then(() => {
          this.onExpandToFullEditor?.();
        });
      });
    }

    if (this.onCloseRequest && !this.inlineMode) {
      this.createToolBtn(saveGroup, 'x', 'Close editor', () => {
        this.onCloseRequest?.();
      });
    }
  }

  private buildSelectionBar(): void {
    const bar = this.selectionBarEl;
    bar.empty();

    const colorInput = bar.createEl('input', {
      type: 'color',
      value: this.color,
      cls: 'cloverink-inline-color',
      attr: { title: 'Recolor selected' },
    });
    colorInput.addEventListener('change', () => {
      this.recolorSelected(colorInput.value);
    });

    const dupBtn = bar.createEl('button', { text: 'Duplicate', cls: 'cloverink-mini-btn' });
    dupBtn.addEventListener('click', () => this.duplicateSelected());

    const delBtn = bar.createEl('button', {
      text: 'Delete',
      cls: 'cloverink-mini-btn is-danger',
    });
    delBtn.addEventListener('click', () => this.deleteSelected());

    const clearBtn = bar.createEl('button', { text: 'Done', cls: 'cloverink-mini-btn' });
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
    this.palmBtn.toggleClass('is-active', this.penOnlyMode);
    this.palmBtn.setAttribute('aria-pressed', String(this.penOnlyMode));
    this.palmBtn.setAttribute(
      'title',
      this.penOnlyMode
        ? 'Palm rejection on: stylus draws, fingers pan and zoom'
        : 'Palm rejection off: 1-finger touch draws'
    );
  }

  private updateThemeButton(): void {
    if (!this.themeBtn) return;
    this.themeBtn.toggleClass('is-active', this.doc.adaptToTheme);
    this.themeBtn.setAttribute('aria-pressed', String(this.doc.adaptToTheme));
    this.themeBtn.setAttribute(
      'title',
      this.doc.adaptToTheme
        ? 'Theme ink adaptation on (adapts to dark and light mode)'
        : 'Theme ink adaptation off (fixed colors)'
    );
  }

  private updateSaveIndicator(): void {
    this.saveBtn.toggleClass('has-unsaved', this.dirty);
  }

  private setActiveTool(tool: ToolType): void {
    this.activeTool = tool;
    if (tool !== 'lasso' && this.selectedIds.size > 0) {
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
    builder(this.popoverEl);
    this.popoverEl.removeClass('is-hidden');

    const rootRect = this.rootEl.getBoundingClientRect();
    const btnRect = anchorBtn.getBoundingClientRect();
    const left = Math.max(8, Math.min(rootRect.width - 260, btnRect.left - rootRect.left));
    if (this.settings.toolbarPosition === 'bottom' && !this.inlineMode) {
      this.popoverEl.setCssStyles({
        left: `${left}px`,
        top: 'auto',
        bottom: `${rootRect.bottom - btnRect.top + 8}px`,
      });
    } else {
      this.popoverEl.setCssStyles({
        left: `${left}px`,
        bottom: 'auto',
        top: `${btnRect.bottom - rootRect.top + 8}px`,
      });
    }
  }

  private closePopover(): void {
    this.openPopoverKey = null;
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
    const current = this.doc.paperTemplate || 'dot-grid';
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

    const exportLabel = el.createEl('label', { cls: 'cloverink-pop-check' });
    const cb = exportLabel.createEl('input', {
      type: 'checkbox',
      attr: { 'aria-label': 'Include template in saved SVG' },
    });
    cb.checked = Boolean(this.doc.exportTemplate);
    exportLabel.createSpan({ text: 'Include template in saved SVG' });
    cb.addEventListener('change', () => {
      this.commitDocumentChange({ ...this.doc, exportTemplate: cb.checked });
    });
  }

  private renderMarginsAndTransformPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Rotate and flip image', cls: 'cloverink-pop-title' });
    const tRow = el.createDiv({ cls: 'cloverink-pop-row cloverink-transform-row' });

    const ccwBtn = tRow.createEl('button', { text: 'Rotate -90°', cls: 'cloverink-chip' });
    ccwBtn.addEventListener('click', () => this.rotateImage(-90));

    const cwBtn = tRow.createEl('button', { text: 'Rotate +90°', cls: 'cloverink-chip' });
    cwBtn.addEventListener('click', () => this.rotateImage(90));

    const flipXBtn = tRow.createEl('button', {
      text: 'Flip H',
      cls: `cloverink-chip ${this.doc.flipX ? 'is-active' : ''}`,
    });
    flipXBtn.addEventListener('click', () => {
      this.commitDocumentChange({ ...this.doc, flipX: !this.doc.flipX });
      flipXBtn.toggleClass('is-active', Boolean(this.doc.flipX));
    });

    const flipYBtn = tRow.createEl('button', {
      text: 'Flip V',
      cls: `cloverink-chip ${this.doc.flipY ? 'is-active' : ''}`,
    });
    flipYBtn.addEventListener('click', () => {
      this.commitDocumentChange({ ...this.doc, flipY: !this.doc.flipY });
      flipYBtn.toggleClass('is-active', Boolean(this.doc.flipY));
    });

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

  private rotateImage(delta: 90 | -90): void {
    const nextRot = (((this.doc.imageRotation || 0) + delta + 360) % 360) as 0 | 90 | 180 | 270;
    const nextDoc: CloverInkDocument = {
      ...this.doc,
      imageRotation: nextRot,
      width: this.doc.height,
      height: this.doc.width,
    };
    delete nextDoc.crop;
    this.commitDocumentChange(nextDoc);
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
        attr: { type: 'button', title: c },
      });
      sw.style.backgroundColor = c;
      sw.addEventListener('click', () => {
        if (isHl) {
          this.highlighterColor = c;
        } else {
          this.color = c;
        }
        dotEl.style.backgroundColor = c;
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
      dotEl.style.backgroundColor = custom.value;
    });

    const sizeLabel = el.createDiv({
      text: `Stroke size: ${this.strokeSize}px`,
      cls: 'cloverink-pop-sub',
    });
    const slider = el.createEl('input', {
      type: 'range',
      attr: {
        min: '1',
        max: '24',
        step: '1',
        value: String(this.strokeSize),
        'aria-label': 'Stroke size',
      },
    });
    slider.addEventListener('input', () => {
      this.strokeSize = Number(slider.value);
      sizeLabel.setText(`Stroke size: ${this.strokeSize}px`);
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

  private getActiveColor(): string {
    return this.activeTool === 'highlighter' ? this.highlighterColor : this.color;
  }

  private attachEvents(): void {
    this.resizeObserver = new ResizeObserver(() => {
      this.syncCanvasSize();
      this.requestRender();
    });
    this.resizeObserver.observe(this.canvasWrapEl);

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.rootEl.addEventListener('click', this.onRootClick);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private onPointerLeave = (): void => {
    if (this.hoverDocPos) {
      this.hoverDocPos = null;
      if (this.activeTool === 'eraser') {
        this.requestRender();
      }
    }
  };

  private onRootClick = (e: MouseEvent): void => {
    const target = e.target as Node | null;
    if (target && !this.popoverEl.contains(target) && !this.toolbarEl.contains(target)) {
      this.closePopover();
    }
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

    if (e.code === 'Space' && !this.spacePressed) {
      this.spacePressed = true;
      this.syncCanvasCursor();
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
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedIds.size > 0) {
      e.preventDefault();
      this.deleteSelected();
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
    } else if (key === 't' && !this.inlineMode) {
      this.setActiveTool('text');
    } else if (key === 'b' && !this.inlineMode) {
      this.setActiveTool('badge');
    } else if (key === 'c' && this.doc.kind === 'image-annotation' && !this.inlineMode) {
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

    const docSize = getDocumentCanvasSize(this.doc);
    const pad = this.inlineMode ? 12 : 28;
    const scaleX = (rect.width - pad * 2) / docSize.width;
    const scaleY = (rect.height - pad * 2) / docSize.height;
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
      this.offsetX -= e.deltaX;
      this.offsetY -= e.deltaY;
      this.requestRender();
    }
  };

  private zoomAt(screenX: number, screenY: number, factor: number): void {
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

  private onPointerDown = (e: PointerEvent): void => {
    this.closePopover();

    // Auto-enable Stylus-Only palm rejection the first time a real stylus touches the canvas
    if (e.pointerType === 'pen' && !this.penOnlyMode && !this.userToggledPalmMode) {
      this.penOnlyMode = true;
      this.updatePalmButton();
      this.syncCanvasTouchAction();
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
        // In inline mode, touch-action: pan-y lets the note scroll naturally
        if (!this.inlineMode) {
          this.lastPanScreen = { x: e.clientX, y: e.clientY };
          this.canvas.setPointerCapture(e.pointerId);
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

    if (e.button !== 0 && e.button !== 5) return;

    // Double-tap / double-click check for direct editing of Text or Badge elements
    const now = Date.now();
    const isDoubleTap =
      this.lastTapScreen !== null &&
      now - this.lastTapTime < 340 &&
      Math.hypot(e.clientX - this.lastTapScreen.x, e.clientY - this.lastTapScreen.y) < 18;
    this.lastTapTime = now;
    this.lastTapScreen = { x: e.clientX, y: e.clientY };

    const pt = this.screenToDoc(e.clientX, e.clientY);

    if (isDoubleTap && (this.activeTool === 'lasso' || this.activeTool === 'text' || this.activeTool === 'badge')) {
      const hitText = [...this.doc.elements]
        .reverse()
        .find((el): el is TextElement => el.type === 'text' && hitTestElement(el, pt.x, pt.y, 12 / this.scale));
      if (hitText) {
        this.openInlineTextInput(hitText.x, hitText.y, e.clientX, e.clientY, hitText);
        return;
      }
      const hitBadge = [...this.doc.elements]
        .reverse()
        .find((el): el is BadgeElement => el.type === 'badge' && hitTestElement(el, pt.x, pt.y, 12 / this.scale));
      if (hitBadge) {
        this.openInlineBadgeInput(hitBadge, e.clientX, e.clientY);
        return;
      }
    }

    // Hardware stylus eraser tail/button
    if (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0)) {
      this.tempHardwareEraserPrevTool = this.activeTool;
      this.activeTool = 'eraser';
    }

    this.activePointerId = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    const pressure = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;

    if (this.activeTool === 'pen' || this.activeTool === 'highlighter') {
      const isHl = this.activeTool === 'highlighter';
      const penType: PenType = isHl ? 'highlighter' : this.penType;
      const simulatePressure = e.pointerType !== 'pen';
      this.snappedShapeFromHold = null;
      this.currentStrokePoints = [[pt.x, pt.y, pressure]];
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
      this.eraserMutated = false;
      this.preTransformDoc = this.history.getCurrent();
      this.applyEraserAtPath([[pt.x, pt.y]]);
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

        const bounds = getSelectionBounds(selectedEls);
        if (bounds) {
          const pad = 6 / this.scale;
          const bx = bounds.minX - pad;
          const by = bounds.minY - pad;
          const bw = bounds.maxX - bounds.minX + pad * 2;
          const bh = bounds.maxY - bounds.minY + pad * 2;
          const corners: [number, number][] = [
            [bx, by],
            [bx + bw, by],
            [bx + bw, by + bh],
            [bx, by + bh],
          ];
          const hitRadius = 14 / this.scale;
          const cornerIdx = corners.findIndex(
            ([cx, cy]) => Math.hypot(pt.x - cx, pt.y - cy) <= hitRadius
          );
          if (cornerIdx !== -1) {
            this.dragSelectionMode = 'scale';
            this.scaleCornerIndex = cornerIdx;
            this.scaleOriginBounds = bounds;
            this.dragStartDoc = pt;
            this.preTransformDoc = this.history.getCurrent();
            return;
          }
          if (pt.x >= bx && pt.x <= bx + bw && pt.y >= by && pt.y <= by + bh) {
            this.dragSelectionMode = 'move';
            this.dragStartDoc = pt;
            this.preTransformDoc = this.history.getCurrent();
            return;
          }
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

    if (this.activeTool === 'badge') {
      const nextNum =
        this.doc.elements.reduce(
          (max, el) => (el.type === 'badge' && el.number > max ? el.number : max),
          0
        ) + 1;
      const badge: BadgeElement = {
        id: generateId(),
        type: 'badge',
        x: pt.x,
        y: pt.y,
        number: nextNum,
        color: this.color,
        textColor: this.color.toLowerCase() === '#ffffff' ? '#111827' : '#ffffff',
        radius: 16,
      };
      this.commitDocumentChange(
        {
          ...this.doc,
          elements: [...this.doc.elements, badge],
        },
        badge
      );
      this.activePointerId = null;
      return;
    }

    if (this.activeTool === 'text') {
      this.activePointerId = null;
      const existing = [...this.doc.elements]
        .reverse()
        .find((el): el is TextElement => el.type === 'text' && hitTestElement(el, pt.x, pt.y, 10 / this.scale));
      if (existing) {
        this.openInlineTextInput(existing.x, existing.y, e.clientX, e.clientY, existing);
      } else {
        this.openInlineTextInput(pt.x, pt.y, e.clientX, e.clientY);
      }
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

      if (this.penOnlyMode && !this.inlineMode && this.lastPanScreen) {
        this.offsetX += e.clientX - this.lastPanScreen.x;
        this.offsetY += e.clientY - this.lastPanScreen.y;
        this.lastPanScreen = { x: e.clientX, y: e.clientY };
        this.requestRender();
        return;
      }

      if (this.penOnlyMode && this.inlineMode) {
        return;
      }
    }

    if (this.isMousePanning && this.lastPanScreen) {
      this.offsetX += e.clientX - this.lastPanScreen.x;
      this.offsetY += e.clientY - this.lastPanScreen.y;
      this.lastPanScreen = { x: e.clientX, y: e.clientY };
      this.requestRender();
      return;
    }

    if (this.activeTool === 'eraser' && e.pointerType !== 'touch') {
      this.hoverDocPos = this.screenToDoc(e.clientX, e.clientY);
      if (this.activePointerId === null) {
        this.requestRender();
      }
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
          this.currentStrokePoints.push([pt.x, pt.y, pressure]);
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
      this.eraserPath.push([pt.x, pt.y]);
      const seg = this.eraserPath.slice(-2);
      this.applyEraserAtPath(seg);
      return;
    }

    if (this.activeTool === 'lasso') {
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
      }
      if (this.penOnlyMode) return;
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
        const simplified = simplifyPoints(
          this.currentStrokePoints,
          this.settings.simplificationTolerance
        );
        const finalized: CloverElement = {
          ...this.draftElement,
          points: simplified.length > 0 ? simplified : this.currentStrokePoints,
        };
        this.draftElement = null;
        this.currentStrokePoints = [];
        this.commitDocumentChange(
          {
            ...this.doc,
            elements: [...this.doc.elements, finalized],
          },
          finalized
        );
      }
    } else if (this.activeTool === 'eraser') {
      if (this.eraserMutated) {
        this.commitDocumentChange({ ...this.doc });
      }
      this.eraserPath = [];
      this.eraserMutated = false;
      this.preTransformDoc = null;
    } else if (this.activeTool === 'lasso') {
      if (this.dragSelectionMode !== 'none') {
        const movedSomething =
          this.dragStartDoc !== null &&
          (this.dragSelectionMode === 'endpoint' ||
            this.dragSelectionMode === 'scale' ||
            Math.hypot(
              this.screenToDoc(e.clientX, e.clientY).x - this.dragStartDoc.x,
              this.screenToDoc(e.clientX, e.clientY).y - this.dragStartDoc.y
            ) > 2);
        this.dragSelectionMode = 'none';
        this.dragStartDoc = null;
        this.scaleOriginBounds = null;
        this.preTransformDoc = null;
        if (movedSomething) {
          this.commitDocumentChange({ ...this.doc });
        } else {
          this.requestRender();
        }
      } else {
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

    if (this.tempHardwareEraserPrevTool) {
      this.activeTool = this.tempHardwareEraserPrevTool;
      this.tempHardwareEraserPrevTool = null;
      this.updateToolButtonStates();
    }
  };

  private onPointerCancel = (e: PointerEvent): void => {
    this.clearHoldTimer();
    this.activeTouches.delete(e.pointerId);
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
    if (this.preTransformDoc) {
      this.doc = this.preTransformDoc;
      this.preTransformDoc = null;
    }
    this.dragSelectionMode = 'none';
    this.requestRender();
  }

  private applyEraserAtPath(path: [number, number][]): void {
    if (path.length === 0) return;
    const radius = this.eraserRadius / Math.max(0.3, this.scale);
    let changed = false;
    const nextElements: CloverElement[] = [];

    for (const el of this.doc.elements) {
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

  private openInlineTextInput(
    docX: number,
    docY: number,
    clientX: number,
    clientY: number,
    existing?: TextElement
  ): void {
    this.inlineOverlayEl?.remove();
    const wrapRect = this.canvasWrapEl.getBoundingClientRect();
    const overlay = this.canvasWrapEl.createDiv({ cls: 'cloverink-text-overlay' });
    overlay.style.left = `${Math.max(8, Math.min(wrapRect.width - 230, clientX - wrapRect.left))}px`;
    overlay.style.top = `${Math.max(8, Math.min(wrapRect.height - 130, clientY - wrapRect.top))}px`;

    const textarea = overlay.createEl('textarea', {
      cls: 'cloverink-text-area',
      attr: { placeholder: 'Type annotation...', rows: '2' },
    });
    if (existing) {
      textarea.value = existing.text;
    }

    let fontSize = existing ? existing.fontSize : Math.max(16, this.strokeSize * 4);
    let withPill = existing ? Boolean(existing.bgColor) : true;

    const actions = overlay.createDiv({ cls: 'cloverink-text-actions' });
    const pillToggle = actions.createEl('button', {
      text: withPill ? 'Pill: on' : 'Pill: off',
      cls: `cloverink-mini-btn ${withPill ? 'is-active' : ''}`,
    });
    pillToggle.addEventListener('click', () => {
      withPill = !withPill;
      pillToggle.setText(withPill ? 'Pill: on' : 'Pill: off');
      pillToggle.toggleClass('is-active', withPill);
    });

    const sizeInput = actions.createEl('input', {
      type: 'number',
      cls: 'cloverink-font-input',
      attr: { min: '10', max: '72', value: String(Math.round(fontSize)), title: 'Font size' },
    });
    sizeInput.addEventListener('change', () => {
      fontSize = Math.max(10, Math.min(72, Number(sizeInput.value) || 18));
    });

    const commitText = () => {
      const val = textarea.value.trim();
      overlay.remove();
      this.inlineOverlayEl = null;
      if (existing) {
        if (!val) {
          this.commitDocumentChange({
            ...this.doc,
            elements: this.doc.elements.filter((e) => e.id !== existing.id),
          });
        } else {
          const updated: TextElement = {
            ...existing,
            text: val,
            fontSize,
            color: withPill ? '#111827' : existing.color,
            bgColor: withPill ? 'rgba(255, 255, 255, 0.92)' : undefined,
          };
          this.commitDocumentChange(
            {
              ...this.doc,
              elements: this.doc.elements.map((e) => (e.id === existing.id ? updated : e)),
            },
            updated
          );
        }
      } else if (val) {
        const el: TextElement = {
          id: generateId(),
          type: 'text',
          x: docX,
          y: docY,
          text: val,
          color: withPill ? '#111827' : this.color,
          fontSize,
          bgColor: withPill ? 'rgba(255, 255, 255, 0.92)' : undefined,
        };
        this.commitDocumentChange(
          {
            ...this.doc,
            elements: [...this.doc.elements, el],
          },
          el
        );
      }
    };

    const doneBtn = actions.createEl('button', {
      text: existing ? 'Update' : 'Add',
      cls: 'cloverink-mini-btn mod-cta',
    });
    doneBtn.addEventListener('click', commitText);

    const cancelBtn = actions.createEl('button', {
      text: 'Cancel',
      cls: 'cloverink-mini-btn',
    });
    cancelBtn.addEventListener('click', () => {
      overlay.remove();
      this.inlineOverlayEl = null;
    });

    textarea.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        commitText();
      } else if (ev.key === 'Escape') {
        overlay.remove();
        this.inlineOverlayEl = null;
      }
    });

    this.inlineOverlayEl = overlay;
    window.setTimeout(() => textarea.focus(), 10);
  }

  private openInlineBadgeInput(
    badge: BadgeElement,
    clientX: number,
    clientY: number
  ): void {
    this.inlineOverlayEl?.remove();
    const wrapRect = this.canvasWrapEl.getBoundingClientRect();
    const overlay = this.canvasWrapEl.createDiv({ cls: 'cloverink-text-overlay' });
    overlay.style.left = `${Math.max(8, Math.min(wrapRect.width - 180, clientX - wrapRect.left))}px`;
    overlay.style.top = `${Math.max(8, Math.min(wrapRect.height - 90, clientY - wrapRect.top))}px`;

    overlay.createDiv({ text: 'Edit step number', cls: 'cloverink-pop-title' });
    const numInput = overlay.createEl('input', {
      type: 'number',
      attr: { min: '1', max: '999', value: String(badge.number) },
      cls: 'cloverink-margin-input',
    });
    const actions = overlay.createDiv({ cls: 'cloverink-text-actions' });
    const apply = () => {
      const val = Math.max(1, Math.min(999, Math.round(Number(numInput.value) || badge.number)));
      overlay.remove();
      this.inlineOverlayEl = null;
      this.commitDocumentChange({
        ...this.doc,
        elements: this.doc.elements.map((e) =>
          e.id === badge.id ? { ...badge, number: val } : e
        ),
      });
    };
    actions.createEl('button', { text: 'Update', cls: 'cloverink-mini-btn mod-cta' }).addEventListener('click', apply);
    actions.createEl('button', { text: 'Cancel', cls: 'cloverink-mini-btn' }).addEventListener('click', () => {
      overlay.remove();
      this.inlineOverlayEl = null;
    });
    numInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') apply();
      if (ev.key === 'Escape') {
        overlay.remove();
        this.inlineOverlayEl = null;
      }
    });
    this.inlineOverlayEl = overlay;
    window.setTimeout(() => numInput.focus(), 10);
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
    this.setDirty(true);
    this.requestRender();
  }

  public redo(): void {
    const next = this.history.redo();
    if (!next) return;
    this.doc = next;
    this.selectedIds.clear();
    this.updateSelectionBar();
    this.updateUndoRedoButtons();
    this.setDirty(true);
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
      lassoPoints: this.lassoPoints.length > 1 ? this.lassoPoints : undefined,
      draftElement: this.draftElement,
      cropPreview: this.cropDraft,
      showCropOverlay: this.activeTool === 'crop',
      darkModePreview: isDarkTheme,
      showPaperGrid: true,
      viewportScale: this.scale,
    });

    // Live eraser radius preview ring
    if (this.activeTool === 'eraser' && this.hoverDocPos) {
      const r = this.eraserRadius / Math.max(0.3, this.scale);
      ctx.save();
      ctx.strokeStyle = isDarkTheme ? 'rgba(248, 250, 252, 0.78)' : 'rgba(15, 23, 42, 0.72)';
      ctx.lineWidth = 1.5 / Math.max(0.2, this.scale);
      ctx.setLineDash([4 / Math.max(0.2, this.scale), 3 / Math.max(0.2, this.scale)]);
      ctx.beginPath();
      ctx.arc(this.hoverDocPos.x, this.hoverDocPos.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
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
      onRunOcr: async () => {
        const b64 = await exportDocumentForOcrBase64(this.doc, this.baseImage);
        return await runOcrOnBase64Png(b64, this.settings);
      },
      onSaveTranscript: async (text) => {
        this.doc = {
          ...this.doc,
          ocrText: text,
          ocrUpdatedAt: Date.now(),
        };
        this.history.push(this.doc);
        await this.handleDefaultSave(false, true);
        if (this.targetFile && this.settings.ocrWriteMarkdownComment) {
          await this.storage.syncOcrCommentInNote(
            this.targetFile,
            text,
            this.sourceNotePath
          );
        }
        new Notice('Saved handwriting transcript to search index.');
      },
      onInsertIntoNote: async (text) => {
        await this.storage.insertPlainTextInNote(text, this.sourceNotePath);
      },
    }).open();
  }

  private async runAutoOcrAfterSave(savedFile: TFile): Promise<void> {
    if (!this.settings.ocrAutoRunOnSave || !isOcrConfigured(this.settings)) {
      return;
    }
    try {
      const b64 = await exportDocumentForOcrBase64(this.doc, this.baseImage);
      const text = await runOcrOnBase64Png(b64, this.settings);
      if (!text) return;
      this.doc = {
        ...this.doc,
        ocrText: text,
        ocrUpdatedAt: Date.now(),
      };
      if (this.doc.kind === 'note') {
        await this.storage.saveHandwrittenNote(this.doc, savedFile, this.sourceNotePath);
      } else {
        const mode =
          this.settings.defaultSaveMode === 'permanent-overwrite'
            ? 'annotated-copy'
            : this.settings.defaultSaveMode;
        await this.storage.saveAnnotatedImage(
          this.doc,
          this.baseImage,
          mode,
          savedFile,
          this.sourceNotePath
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
    if (this.doc.kind === 'note') {
      await this.performNoteSave(closeAfter, skipAutoOcr);
      return;
    }
    const mode = this.settings.defaultSaveMode;
    if (mode === 'permanent-overwrite' && !closeAfter) {
      this.openSaveOptionsModal();
      return;
    }
    const safeMode = closeAfter && mode === 'permanent-overwrite' ? 'annotated-copy' : mode;
    await this.performImageSave(safeMode, safeMode === 'annotated-copy', closeAfter, skipAutoOcr);
  }

  private openSaveOptionsModal(): void {
    new SaveDialogModal(
      this.app,
      this.settings.defaultSaveMode,
      Boolean(this.sourceNotePath),
      (choice) => {
        void this.performImageSave(choice.mode, choice.updateNoteLink, false);
      },
      Boolean(this.doc.backupOriginalPath),
      () => {
        void this.performRestoreOriginal();
      }
    ).open();
  }

  private async performRestoreOriginal(): Promise<void> {
    if (!this.targetFile || !this.doc.backupOriginalPath) return;
    try {
      const restoredFile = await this.storage.restoreOriginalFromBackup(this.targetFile, this.doc);
      if (!restoredFile) {
        new Notice('Original backup file could not be found.');
        return;
      }
      this.disposeImage?.();
      const loaded = await this.storage.loadFromFile(restoredFile);
      this.targetFile = restoredFile;
      this.doc = loaded.doc;
      this.baseImage = loaded.baseImage;
      this.disposeImage = loaded.dispose;
      this.history.reset(this.doc);
      this.selectedIds.clear();
      this.updateSelectionBar();
      this.updateUndoRedoButtons();
      this.setDirty(false);
      this.fitToView();
      new Notice(`Restored original image: ${restoredFile.name}`);
      this.onSaved?.(restoredFile, this.doc);
    } catch (err) {
      new Notice(`Failed to restore original: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async performNoteSave(closeAfter: boolean, skipAutoOcr = false): Promise<void> {
    try {
      const isNew = !this.targetFile;
      const saved = await this.storage.saveHandwrittenNote(
        this.doc,
        this.targetFile,
        this.sourceNotePath
      );
      this.targetFile = saved;
      this.doc.updatedAt = Date.now();
      this.setDirty(false);
      if (isNew) {
        await this.storage.insertEmbedInActiveNote(saved, this.sourceNotePath);
      }
      if (this.doc.ocrText && this.settings.ocrWriteMarkdownComment) {
        await this.storage.syncOcrCommentInNote(saved, this.doc.ocrText, this.sourceNotePath);
      }
      if (!skipAutoOcr) {
        await this.runAutoOcrAfterSave(saved);
      }
      new Notice(`Saved handwritten note: ${saved.name}`);
      this.onSaved?.(saved, this.doc);
      if (closeAfter) {
        this.onCloseRequest?.();
      }
    } catch (err) {
      new Notice(`Failed to save note: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async performImageSave(
    mode: SaveMode,
    updateNoteLink: boolean,
    closeAfter: boolean,
    skipAutoOcr = false
  ): Promise<void> {
    if (!this.targetFile) {
      new Notice('No target image file to save.');
      return;
    }
    try {
      const originalFile = this.targetFile;
      const res = await this.storage.saveAnnotatedImage(
        this.doc,
        this.baseImage,
        mode,
        originalFile,
        this.sourceNotePath
      );
      this.doc = res.updatedDoc;
      this.targetFile = res.file;
      this.setDirty(false);

      if (mode === 'annotated-copy' && updateNoteLink && res.file.path !== originalFile.path) {
        await this.storage.insertEmbedInActiveNote(
          res.file,
          this.sourceNotePath,
          originalFile
        );
      }
      if (this.doc.ocrText && this.settings.ocrWriteMarkdownComment && mode !== 'permanent-overwrite') {
        await this.storage.syncOcrCommentInNote(res.file, this.doc.ocrText, this.sourceNotePath);
      }
      if (!skipAutoOcr && mode !== 'permanent-overwrite') {
        await this.runAutoOcrAfterSave(res.file);
      }

      const modeLabel =
        mode === 'annotated-copy'
          ? 'annotated copy'
          : mode === 'smart-overwrite'
            ? 'smart overwrite'
            : 'permanent bake';
      new Notice(`Saved (${modeLabel}): ${res.file.name}`);
      this.onSaved?.(res.file, this.doc, mode);
      if (closeAfter) {
        this.onCloseRequest?.();
      }
    } catch (err) {
      new Notice(`Failed to save image: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  public destroy(): void {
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
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.inlineOverlayEl?.remove();
    this.disposeImage?.();
  }
}
