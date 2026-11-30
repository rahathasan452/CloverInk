import { App, Notice, TFile, setIcon } from 'obsidian';
import {
  cloneElement,
  eraseStrokePartially,
  getSelectionBounds,
  hitTestElement,
  recolorElement,
  scaleElement,
  selectElementsInLasso,
  simplifyPoints,
  translateElement,
} from '../engine/geometry';
import { HistoryManager } from '../engine/history';
import { getDocumentCanvasSize, renderDocumentToCanvas } from '../engine/renderer';
import { VaultStorageService } from '../storage/vaultStorage';
import {
  CloverElement,
  CloverInkDocument,
  CloverInkSettings,
  CropRect,
  EraserMode,
  Margins,
  PenType,
  PointTuple,
  RedactMode,
  SaveMode,
  ToolType,
  generateId,
} from '../types';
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
  onSaved?: (file: TFile, updatedDoc: CloverInkDocument, mode?: SaveMode) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onCloseRequest?: () => void;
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
  private onSaved?: (file: TFile, updatedDoc: CloverInkDocument, mode?: SaveMode) => void;
  private onDirtyChange?: (dirty: boolean) => void;
  private onCloseRequest?: () => void;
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
  private textInputOverlayEl: HTMLElement | null = null;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;
  private palmBtn!: HTMLButtonElement;
  private themeBtn: HTMLButtonElement | null = null;
  private toolButtons = new Map<string, HTMLButtonElement>();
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
  private dragSelectionMode: 'none' | 'move' | 'scale' = 'none';
  private scaleCornerIndex = -1;
  private dragStartDoc: { x: number; y: number } | null = null;
  private preTransformDoc: CloverInkDocument | null = null;
  private scaleOriginBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;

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
    this.onSaved = options.onSaved;
    this.onDirtyChange = options.onDirtyChange;
    this.onCloseRequest = options.onCloseRequest;
    this.disposeImage = options.disposeImage;

    this.penOnlyMode = options.settings.defaultPenOnlyMode;
    this.history = new HistoryManager(this.doc, 100);
    if (this.doc.kind === 'image-annotation') {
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

  private setDirty(next: boolean): void {
    if (this.dirty !== next) {
      this.dirty = next;
      this.onDirtyChange?.(next);
    }
    this.updateSaveIndicator();
  }

  private commitDocumentChange(nextDoc: CloverInkDocument): void {
    this.doc = nextDoc;
    this.doc.updatedAt = Date.now();
    this.history.push(this.doc);
    this.setDirty(true);
    this.updateUndoRedoButtons();
    this.requestRender();
  }

  private buildUI(): void {
    this.rootEl.empty();
    this.rootEl.addClass('cloverink-editor-root');
    if (this.settings.toolbarPosition === 'bottom') {
      this.rootEl.addClass('cloverink-toolbar-bottom');
    }

    this.toolbarEl = this.rootEl.createDiv({ cls: 'cloverink-toolbar' });
    this.canvasWrapEl = this.rootEl.createDiv({ cls: 'cloverink-canvas-wrap' });

    this.canvas = this.canvasWrapEl.createEl('canvas', { cls: 'cloverink-canvas' });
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

    this.buildToolbar();
    this.buildSelectionBar();
    this.buildCropBar();
    this.updateUndoRedoButtons();
    this.updateToolButtonStates();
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

    // History group
    const histGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    this.undoBtn = this.createToolBtn(histGroup, 'undo-2', 'Undo (Ctrl+Z / 2-finger tap)', () =>
      this.undo()
    );
    this.redoBtn = this.createToolBtn(histGroup, 'redo-2', 'Redo (Ctrl+Shift+Z / 3-finger tap)', () =>
      this.redo()
    );

    // Drawing tools
    const drawGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    this.createToolBtn(
      drawGroup,
      'pen-tool',
      'Pen (tap again for nib style)',
      (btn) => {
        if (this.activeTool === 'pen') {
          this.togglePopover('pen', btn, (el) => this.renderPenPopover(el));
        } else {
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
        this.setActiveTool('highlighter');
        this.closePopover();
      },
      'highlighter'
    );

    this.createToolBtn(
      drawGroup,
      'eraser',
      'Eraser (tap again for Stroke / Partial mode)',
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
      'Lasso Select (Move, Scale, Recolor)',
      () => {
        this.setActiveTool('lasso');
        this.closePopover();
      },
      'lasso'
    );

    // Annotation callouts
    const annGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    this.createToolBtn(
      annGroup,
      'shapes',
      'Shapes (Arrow, Line, Rect, Ellipse)',
      (btn) => {
        this.togglePopover('shapes', btn, (el) => this.renderShapesPopover(el));
      },
      'shapes'
    );

    this.createToolBtn(
      annGroup,
      'circle-dot',
      'Numbered Step Badge',
      () => {
        this.setActiveTool('badge');
        this.closePopover();
      },
      'badge'
    );

    this.createToolBtn(
      annGroup,
      'type',
      'Text Label',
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
        'Redact / Blur / Pixelate (tap again for mode)',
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
        'Crop Image',
        () => {
          this.setActiveTool('crop');
          this.closePopover();
        },
        'crop'
      );

      this.createToolBtn(
        annGroup,
        'maximize-2',
        'Expand Canvas Margins',
        (btn) => {
          this.togglePopover('margins', btn, (el) => this.renderMarginsPopover(el));
        },
        'margins'
      );
    }

    // Color & stroke size
    const styleGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    const colorBtn = styleGroup.createEl('button', {
      cls: 'cloverink-btn cloverink-color-trigger',
      attr: { title: 'Color & Stroke Size', type: 'button' },
    });
    const dot = colorBtn.createSpan({ cls: 'cloverink-color-dot' });
    dot.style.backgroundColor = this.getActiveColor();
    colorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePopover('style', colorBtn, (el) => this.renderStylePopover(el, dot));
    });

    // View & Palm Rejection
    const viewGroup = tb.createDiv({ cls: 'cloverink-btn-group' });
    this.createToolBtn(
      viewGroup,
      'hand',
      'Pan Canvas',
      () => {
        this.setActiveTool('pan');
        this.closePopover();
      },
      'pan'
    );

    this.palmBtn = this.createToolBtn(
      viewGroup,
      'pen-line',
      'Palm Rejection: Stylus Only (fingers pan/zoom)',
      () => {
        this.penOnlyMode = !this.penOnlyMode;
        this.updatePalmButton();
        new Notice(
          this.penOnlyMode
            ? 'Stylus-Only mode ON (fingers pan & zoom)'
            : 'Pen + Touch mode ON (1-finger draws)'
        );
      }
    );
    this.updatePalmButton();

    if (this.doc.kind === 'note') {
      this.themeBtn = this.createToolBtn(
        viewGroup,
        'contrast',
        'Toggle Dark/Light Theme Ink Adaptation',
        () => {
          const next = { ...this.doc, adaptToTheme: !this.doc.adaptToTheme };
          this.commitDocumentChange(next);
          this.updateThemeButton();
        }
      );
      this.updateThemeButton();
    }

    this.createToolBtn(viewGroup, 'scan', 'Fit to View', () => this.fitToView());

    // Save & Actions
    const saveGroup = tb.createDiv({ cls: 'cloverink-btn-group cloverink-save-group' });
    this.saveBtn = saveGroup.createEl('button', {
      cls: 'cloverink-btn cloverink-save-btn mod-cta',
      attr: { title: 'Save (Ctrl+S)', type: 'button' },
    });
    setIcon(this.saveBtn, 'save');
    this.saveBtn.createSpan({ text: 'Save', cls: 'cloverink-save-label' });
    this.saveBtn.addEventListener('click', () => {
      void this.handleDefaultSave();
    });

    if (this.doc.kind === 'image-annotation') {
      this.createToolBtn(saveGroup, 'chevron-down', 'Save Options (Copy / Overwrite / Bake)', () => {
        this.openSaveOptionsModal();
      });
    }

    if (this.onCloseRequest) {
      this.createToolBtn(saveGroup, 'x', 'Close Editor', () => {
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
      text: 'Apply Crop',
      cls: 'cloverink-mini-btn mod-cta',
    });
    applyBtn.addEventListener('click', () => {
      if (this.cropDraft && this.cropDraft.width > 10 && this.cropDraft.height > 10) {
        this.commitDocumentChange({ ...this.doc, crop: { ...this.cropDraft } });
      }
      this.cropDraft = null;
      this.setActiveTool('pen');
    });

    const resetBtn = bar.createEl('button', { text: 'Reset Crop', cls: 'cloverink-mini-btn' });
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
    this.palmBtn.setAttribute(
      'title',
      this.penOnlyMode
        ? 'Palm Rejection ON: Stylus draws, fingers pan/zoom'
        : 'Palm Rejection OFF: 1-finger touch draws'
    );
  }

  private updateThemeButton(): void {
    if (!this.themeBtn) return;
    this.themeBtn.toggleClass('is-active', this.doc.adaptToTheme);
    this.themeBtn.setAttribute(
      'title',
      this.doc.adaptToTheme
        ? 'Theme ink adaptation ON (adapts to Dark/Light mode)'
        : 'Theme ink adaptation OFF (fixed colors)'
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
      btn.toggleClass('is-active', key === this.activeTool || isShapeTool);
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
    const left = Math.max(8, Math.min(rootRect.width - 250, btnRect.left - rootRect.left));
    this.popoverEl.style.left = `${left}px`;
    if (this.settings.toolbarPosition === 'bottom') {
      this.popoverEl.style.top = 'auto';
      this.popoverEl.style.bottom = `${rootRect.bottom - btnRect.top + 8}px`;
    } else {
      this.popoverEl.style.bottom = 'auto';
      this.popoverEl.style.top = `${btnRect.bottom - rootRect.top + 8}px`;
    }
  }

  private closePopover(): void {
    this.openPopoverKey = null;
    this.popoverEl.addClass('is-hidden');
  }

  private renderPenPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Pen Style', cls: 'cloverink-pop-title' });
    const list = el.createDiv({ cls: 'cloverink-pop-row' });
    const types: { id: PenType; label: string }[] = [
      { id: 'ink', label: 'Fountain Ink' },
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
    el.createDiv({ text: 'Eraser Mode', cls: 'cloverink-pop-title' });
    const row = el.createDiv({ cls: 'cloverink-pop-row' });
    const modes: { id: EraserMode; label: string }[] = [
      { id: 'partial', label: 'Partial (Split)' },
      { id: 'stroke', label: 'Whole Stroke' },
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
    el.createDiv({ text: `Size: ${this.eraserRadius}px`, cls: 'cloverink-pop-sub' });
    const slider = el.createEl('input', {
      type: 'range',
      attr: { min: '6', max: '40', step: '2', value: String(this.eraserRadius) },
    });
    slider.addEventListener('input', () => {
      this.eraserRadius = Number(slider.value);
    });
  }

  private renderShapesPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Annotation Shape', cls: 'cloverink-pop-title' });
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
    el.createDiv({ text: 'Redaction Style', cls: 'cloverink-pop-title' });
    const row = el.createDiv({ cls: 'cloverink-pop-row' });
    const modes: { id: RedactMode; label: string }[] = [
      { id: 'pixelate', label: 'Pixelate' },
      { id: 'blur', label: 'Blur' },
      { id: 'solid', label: 'Solid Black' },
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

  private renderMarginsPopover(el: HTMLElement): void {
    el.createDiv({ text: 'Expandable Canvas Margins (px)', cls: 'cloverink-pop-title' });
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
      text: 'Reset All Margins to 0',
      cls: 'cloverink-mini-btn cloverink-full-btn',
    });
    resetBtn.addEventListener('click', () => {
      this.updateMargins({ top: 0, right: 0, bottom: 0, left: 0 });
      this.closePopover();
    });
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
      text: isHl ? 'Highlighter Color' : 'Ink Color & Size',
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
      text: `Stroke Size: ${this.strokeSize}px`,
      cls: 'cloverink-pop-sub',
    });
    const slider = el.createEl('input', {
      type: 'range',
      attr: { min: '1', max: '24', step: '1', value: String(this.strokeSize) },
    });
    slider.addEventListener('input', () => {
      this.strokeSize = Number(slider.value);
      sizeLabel.setText(`Stroke Size: ${this.strokeSize}px`);
    });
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
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.rootEl.addEventListener('click', this.onRootClick);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  }

  private onRootClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && !this.popoverEl.contains(target) && !this.toolbarEl.contains(target)) {
      this.closePopover();
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.destroyed) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space') {
      this.spacePressed = true;
    }

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void this.handleDefaultSave();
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
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.spacePressed = false;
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
    const pad = 28;
    const scaleX = (rect.width - pad * 2) / docSize.width;
    const scaleY = (rect.height - pad * 2) / docSize.height;
    this.scale = Math.max(0.15, Math.min(3, Math.min(scaleX, scaleY)));
    this.offsetX = (rect.width - docSize.width * this.scale) / 2;
    this.offsetY = (rect.height - docSize.height * this.scale) / 2;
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
    this.requestRender();
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.closePopover();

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
        // Cancel any single-touch drawing if a second finger lands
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
        // 1-finger touch pans in Stylus-Only mode
        this.lastPanScreen = { x: e.clientX, y: e.clientY };
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Middle-click or Space+click or explicit Pan tool
    if (e.button === 1 || this.spacePressed || this.activeTool === 'pan') {
      this.isMousePanning = true;
      this.lastPanScreen = { x: e.clientX, y: e.clientY };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0 && e.button !== 5) return;

    // Hardware stylus eraser tail/button
    if (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0)) {
      this.tempHardwareEraserPrevTool = this.activeTool;
      this.activeTool = 'eraser';
    }

    this.activePointerId = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    const pt = this.screenToDoc(e.clientX, e.clientY);
    const pressure = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5;

    if (this.activeTool === 'pen' || this.activeTool === 'highlighter') {
      const isHl = this.activeTool === 'highlighter';
      const penType: PenType = isHl ? 'highlighter' : this.penType;
      const simulatePressure = e.pointerType !== 'pen';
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
      // Check if clicking corner scale handle or inside existing selection box
      if (this.selectedIds.size > 0) {
        const selectedEls = this.doc.elements.filter((el) => this.selectedIds.has(el.id));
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
      const badge: CloverElement = {
        id: generateId(),
        type: 'badge',
        x: pt.x,
        y: pt.y,
        number: nextNum,
        color: this.color,
        textColor: this.color.toLowerCase() === '#ffffff' ? '#111827' : '#ffffff',
        radius: 16,
      };
      this.commitDocumentChange({
        ...this.doc,
        elements: [...this.doc.elements, badge],
      });
      this.activePointerId = null;
      return;
    }

    if (this.activeTool === 'text') {
      this.activePointerId = null;
      this.openInlineTextInput(pt.x, pt.y, e.clientX, e.clientY);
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

      if (this.penOnlyMode && this.lastPanScreen) {
        this.offsetX += e.clientX - this.lastPanScreen.x;
        this.offsetY += e.clientY - this.lastPanScreen.y;
        this.lastPanScreen = { x: e.clientX, y: e.clientY };
        this.requestRender();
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

    if (this.activePointerId !== e.pointerId) return;

    if (
      (this.activeTool === 'pen' || this.activeTool === 'highlighter') &&
      this.draftElement?.type === 'stroke'
    ) {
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
      this.requestRender();
      return;
    }

    const pt = this.screenToDoc(e.clientX, e.clientY);

    if (this.activeTool === 'eraser') {
      this.eraserPath.push([pt.x, pt.y]);
      const seg = this.eraserPath.slice(-2);
      this.applyEraserAtPath(seg);
      return;
    }

    if (this.activeTool === 'lasso') {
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
        // Anchor opposite corner
        const anchorX =
          this.scaleCornerIndex === 0 || this.scaleCornerIndex === 3 ? b.maxX : b.minX;
        const anchorY =
          this.scaleCornerIndex === 0 || this.scaleCornerIndex === 1 ? b.maxY : b.minY;
        const origW = Math.max(10, Math.abs(this.dragStartDoc.x - anchorX));
        const origH = Math.max(10, Math.abs(this.dragStartDoc.y - anchorY));
        const newW = Math.max(10, Math.abs(pt.x - anchorX));
        const newH = Math.max(10, Math.abs(pt.y - anchorY));
        const s = Math.max(0.2, Math.min(5, (newW / origW + newH / origH) / 2));

        this.doc = {
          ...this.preTransformDoc,
          elements: this.preTransformDoc.elements.map((el) =>
            this.selectedIds.has(el.id) ? scaleElement(el, anchorX, anchorY, s, s) : el
          ),
        };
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
      this.lastPanScreen = null;
      return;
    }

    if (this.activePointerId !== e.pointerId) return;
    this.activePointerId = null;

    if (
      (this.activeTool === 'pen' || this.activeTool === 'highlighter') &&
      this.draftElement?.type === 'stroke'
    ) {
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
      this.commitDocumentChange({
        ...this.doc,
        elements: [...this.doc.elements, finalized],
      });
    } else if (this.activeTool === 'eraser') {
      if (this.eraserMutated) {
        this.commitDocumentChange({ ...this.doc });
      }
      this.eraserPath = [];
      this.eraserMutated = false;
      this.preTransformDoc = null;
    } else if (this.activeTool === 'lasso') {
      if (this.dragSelectionMode !== 'none') {
        this.dragSelectionMode = 'none';
        this.dragStartDoc = null;
        this.scaleOriginBounds = null;
        this.preTransformDoc = null;
        this.commitDocumentChange({ ...this.doc });
      } else {
        if (this.lassoPoints.length > 4) {
          const ids = selectElementsInLasso(this.doc.elements, this.lassoPoints);
          this.selectedIds = new Set(ids);
        } else {
          // Single tap selection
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
        this.commitDocumentChange({
          ...this.doc,
          elements: [...this.doc.elements, s],
        });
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
    this.activeTouches.delete(e.pointerId);
    if (this.activePointerId === e.pointerId) {
      this.cancelActiveDrawing();
    }
  };

  private cancelActiveDrawing(): void {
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
    clientY: number
  ): void {
    this.textInputOverlayEl?.remove();
    const wrapRect = this.canvasWrapEl.getBoundingClientRect();
    const overlay = this.canvasWrapEl.createDiv({ cls: 'cloverink-text-overlay' });
    overlay.style.left = `${Math.max(8, Math.min(wrapRect.width - 220, clientX - wrapRect.left))}px`;
    overlay.style.top = `${Math.max(8, Math.min(wrapRect.height - 110, clientY - wrapRect.top))}px`;

    const textarea = overlay.createEl('textarea', {
      cls: 'cloverink-text-area',
      attr: { placeholder: 'Type annotation...', rows: '2' },
    });
    const actions = overlay.createDiv({ cls: 'cloverink-text-actions' });
    let withPill = true;
    const pillToggle = actions.createEl('button', {
      text: 'Pill BG: ON',
      cls: 'cloverink-mini-btn is-active',
    });
    pillToggle.addEventListener('click', () => {
      withPill = !withPill;
      pillToggle.setText(withPill ? 'Pill BG: ON' : 'Pill BG: OFF');
      pillToggle.toggleClass('is-active', withPill);
    });

    const commitText = () => {
      const val = textarea.value.trim();
      overlay.remove();
      this.textInputOverlayEl = null;
      if (val) {
        const el: CloverElement = {
          id: generateId(),
          type: 'text',
          x: docX,
          y: docY,
          text: val,
          color: withPill ? '#111827' : this.color,
          fontSize: Math.max(16, this.strokeSize * 4),
          bgColor: withPill ? 'rgba(255, 255, 255, 0.92)' : undefined,
        };
        this.commitDocumentChange({
          ...this.doc,
          elements: [...this.doc.elements, el],
        });
      }
    };

    const doneBtn = actions.createEl('button', {
      text: 'Add',
      cls: 'cloverink-mini-btn mod-cta',
    });
    doneBtn.addEventListener('click', commitText);

    const cancelBtn = actions.createEl('button', {
      text: 'Cancel',
      cls: 'cloverink-mini-btn',
    });
    cancelBtn.addEventListener('click', () => {
      overlay.remove();
      this.textInputOverlayEl = null;
    });

    textarea.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        commitText();
      } else if (ev.key === 'Escape') {
        overlay.remove();
        this.textInputOverlayEl = null;
      }
    });

    this.textInputOverlayEl = overlay;
    setTimeout(() => textarea.focus(), 10);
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
    requestAnimationFrame(() => {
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

    ctx.restore();
  }

  private async handleDefaultSave(): Promise<void> {
    if (this.doc.kind === 'note') {
      await this.performNoteSave();
      return;
    }
    const mode = this.settings.defaultSaveMode;
    if (mode === 'permanent-overwrite') {
      this.openSaveOptionsModal();
      return;
    }
    await this.performImageSave(mode, mode === 'annotated-copy');
  }

  private openSaveOptionsModal(): void {
    new SaveDialogModal(
      this.app,
      this.settings.defaultSaveMode,
      Boolean(this.sourceNotePath),
      (choice) => {
        void this.performImageSave(choice.mode, choice.updateNoteLink);
      }
    ).open();
  }

  private async performNoteSave(): Promise<void> {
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
      new Notice(`Saved handwritten note: ${saved.name}`);
      this.onSaved?.(saved, this.doc);
    } catch (err) {
      new Notice(`Failed to save note: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async performImageSave(mode: SaveMode, updateNoteLink: boolean): Promise<void> {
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

      const modeLabel =
        mode === 'annotated-copy'
          ? 'annotated copy'
          : mode === 'smart-overwrite'
            ? 'smart overwrite'
            : 'permanent bake';
      new Notice(`Saved (${modeLabel}): ${res.file.name}`);
      this.onSaved?.(res.file, this.doc, mode);
    } catch (err) {
      new Notice(`Failed to save image: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.rootEl.removeEventListener('click', this.onRootClick);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.textInputOverlayEl?.remove();
    this.disposeImage?.();
  }
}
