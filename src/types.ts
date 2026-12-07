export type PointTuple =
  | [number, number, number]
  | [number, number, number, number]; // [x, y, pressure, optional tilt 0..1]

export type PenType = 'ink' | 'ballpoint' | 'pencil' | 'highlighter';

export type ShapeKind = 'arrow' | 'line' | 'rect' | 'ellipse';

export type RedactMode = 'blur' | 'pixelate' | 'solid';

export type EraserMode = 'stroke' | 'partial';

export type ScribbleSensitivity = 'strict' | 'balanced';

export type PaperTemplate = 'blank' | 'lined' | 'grid' | 'dot-grid' | 'cornell';

export type OcrProvider = 'offline-builtin' | 'gemini' | 'openai-compatible' | 'manual';

export type PointerStyle =
  | 'circle'
  | 'dot'
  | 'pen'
  | 'crosshair-figure'
  | 'target'
  | 'diamond'
  | 'default';

export type TextFontFamily =
  | 'sans'
  | 'serif'
  | 'mono'
  | 'handwriting'
  | 'kalam'
  | 'neat'
  | 'script';

export type TextBoxStyle = 'none' | 'pill' | 'sticky' | 'callout';

export type TextAlign = 'left' | 'center' | 'right';

export type ToolbarItemId =
  | 'history'
  | 'presets'
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'style'
  | 'lasso'
  | 'text'
  | 'image'
  | 'shapes'
  | 'redact'
  | 'crop'
  | 'margins'
  | 'template'
  | 'theme'
  | 'pan'
  | 'palm'
  | 'autoExpand'
  | 'ocr'
  | 'fit'
  | 'copy'
  | 'clear';

export interface ToolbarItemConfig {
  id: ToolbarItemId;
  visible: boolean;
}

export const TOOLBAR_ITEM_LABELS: Record<ToolbarItemId, string> = {
  history: 'Undo / Redo',
  presets: 'Pinned pen slots',
  pen: 'Pen tool',
  highlighter: 'Highlighter',
  eraser: 'Eraser',
  style: 'Color & stroke size',
  lasso: 'Select & lasso',
  text: 'Text label',
  image: 'Upload image',
  shapes: 'Shapes (Arrow, Line, Rect, Ellipse)',
  redact: 'Redact / cover box',
  crop: 'Crop canvas / image',
  margins: 'Margins & rotate',
  template: 'Paper template',
  theme: 'Theme ink adaptation (Notes only)',
  pan: 'Pan canvas',
  palm: 'Stylus-only palm rejection',
  autoExpand: 'Auto-expand canvas',
  ocr: 'OCR / text recognition',
  fit: 'Fit to view',
  copy: 'Copy image to clipboard',
  clear: 'Clear canvas',
};

export const DEFAULT_TOOLBAR_ITEMS: ToolbarItemConfig[] = [
  { id: 'history', visible: true },
  { id: 'presets', visible: true },
  { id: 'pen', visible: true },
  { id: 'highlighter', visible: true },
  { id: 'eraser', visible: true },
  { id: 'style', visible: true },
  { id: 'lasso', visible: true },
  { id: 'text', visible: true },
  { id: 'image', visible: true },
  { id: 'shapes', visible: true },
  { id: 'redact', visible: false },
  { id: 'crop', visible: false },
  { id: 'margins', visible: false },
  { id: 'template', visible: true },
  { id: 'theme', visible: false },
  { id: 'pan', visible: false },
  { id: 'palm', visible: false },
  { id: 'autoExpand', visible: false },
  { id: 'ocr', visible: false },
  { id: 'fit', visible: false },
  { id: 'copy', visible: false },
  { id: 'clear', visible: false },
];

export function normalizeToolbarItems(saved?: ToolbarItemConfig[]): ToolbarItemConfig[] {
  const validIds = new Set<ToolbarItemId>(Object.keys(TOOLBAR_ITEM_LABELS) as ToolbarItemId[]);
  const seen = new Set<ToolbarItemId>();
  const out: ToolbarItemConfig[] = [];

  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (item && validIds.has(item.id) && !seen.has(item.id)) {
        seen.add(item.id);
        out.push({ id: item.id, visible: Boolean(item.visible) });
      }
    }
  }

  for (const def of DEFAULT_TOOLBAR_ITEMS) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
      out.push({ ...def });
    }
  }

  return out;
}

export type ToolType =
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'lasso'
  | 'arrow'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'redact'
  | 'crop'
  | 'pan';

export type SaveMode = 'annotated-copy';

export type OpenMode = 'tab' | 'modal';

export type SaveLocationMode = 'obsidian-default' | 'same-folder' | 'custom';

export interface PenPreset {
  id: string;
  label: string;
  tool: 'pen' | 'highlighter';
  penType: PenType;
  color: string;
  size: number;
}

export const DEFAULT_PEN_PRESETS: PenPreset[] = [
  { id: 'preset-1', label: 'Black ink', tool: 'pen', penType: 'ink', color: '#111827', size: 4 },
  { id: 'preset-2', label: 'Red ink', tool: 'pen', penType: 'ink', color: '#ef4444', size: 4 },
  { id: 'preset-3', label: 'Blue ballpoint', tool: 'pen', penType: 'ballpoint', color: '#3b82f6', size: 3 },
  { id: 'preset-4', label: 'Yellow highlighter', tool: 'highlighter', penType: 'highlighter', color: '#fde047', size: 6 },
];

export interface StrokeElement {
  id: string;
  type: 'stroke';
  penType: PenType;
  color: string;
  size: number;
  opacity: number;
  points: PointTuple[];
  simulatePressure: boolean;
}

export interface ShapeElement {
  id: string;
  type: 'shape';
  shape: ShapeKind;
  color: string;
  strokeWidth: number;
  fillColor?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  rotation?: number;
}

export interface BadgeElement {
  id: string;
  type: 'badge';
  x: number;
  y: number;
  number: number;
  color: string;
  textColor: string;
  radius: number;
}

export interface TextElement {
  id: string;
  type: 'text';
  x: number;
  y: number;
  text: string;
  color: string;
  fontSize: number;
  rotation?: number; // radians, around text box center
  bgColor?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  fontFamily?: TextFontFamily;
  align?: TextAlign;
  boxStyle?: TextBoxStyle;
}

export interface RedactElement {
  id: string;
  type: 'redact';
  mode: RedactMode;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  intensity: number;
}

export interface ImageElement {
  id: string;
  type: 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  naturalWidth?: number;
  naturalHeight?: number;
  dataUrl: string;
  rotation?: number;
}

export type CloverElement =
  | StrokeElement
  | ShapeElement
  | BadgeElement
  | TextElement
  | RedactElement
  | ImageElement;

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CloverInkDocument {
  version: 1;
  id: string;
  kind: 'note' | 'image-annotation';
  width: number;
  height: number;
  backgroundColor: string;
  adaptToTheme: boolean;
  paperTemplate?: PaperTemplate;
  exportTemplate?: boolean;
  imageRotation?: 0 | 90 | 180 | 270;
  flipX?: boolean;
  flipY?: boolean;
  margins: Margins;
  crop?: CropRect;
  sourceImagePath?: string;
  backupOriginalPath?: string;
  ocrText?: string;
  ocrUpdatedAt?: number;
  elements: CloverElement[];
  createdAt: number;
  updatedAt: number;
}

export interface CloverInkSettings {
  defaultOpenMode: OpenMode;
  annotatedCopySuffix: string;
  saveLocationMode: SaveLocationMode;
  customSaveFolder: string;
  pastedImageMaxDimension: number;
  defaultPenOnlyMode: boolean;
  defaultAdaptToTheme: boolean;
  defaultPaperTemplate: PaperTemplate;
  defaultExportTemplate: boolean;
  autoExpandCanvas: boolean;
  drawAndHoldSnap: boolean;
  penPresets: PenPreset[];
  toolbarItems: ToolbarItemConfig[];
  toolbarIconSize: number;
  toolbarPosition: 'top' | 'bottom';
  toolbarFloatingPos?: { x: number; y: number } | null;
  pointerStyle: PointerStyle;
  pointerSize: number;
  straightHighlighter: boolean;
  scribbleToErase: boolean;
  scribbleSensitivity: ScribbleSensitivity;
  showImageHoverButton: boolean;
  enableMobileClipboardPaste: boolean;
  simplificationTolerance: number;
  ocrProvider: OcrProvider;
  ocrOfflineLang: string;
  ocrApiKey: string;
  ocrEndpoint: string;
  ocrModel: string;
  ocrLanguageHint: string;
  ocrWriteMarkdownComment: boolean;
  ocrAutoRunOnSave: boolean;
}

export const DEFAULT_SETTINGS: CloverInkSettings = {
  defaultOpenMode: 'tab',
  annotatedCopySuffix: '-annotated',
  saveLocationMode: 'obsidian-default',
  customSaveFolder: 'CloverInk',
  pastedImageMaxDimension: 4096,
  defaultPenOnlyMode: false,
  defaultAdaptToTheme: true,
  defaultPaperTemplate: 'dot-grid',
  defaultExportTemplate: false,
  autoExpandCanvas: true,
  drawAndHoldSnap: true,
  penPresets: DEFAULT_PEN_PRESETS.map((p) => ({ ...p })),
  toolbarItems: DEFAULT_TOOLBAR_ITEMS.map((item) => ({ ...item })),
  toolbarIconSize: 18,
  toolbarPosition: 'top',
  toolbarFloatingPos: null,
  pointerStyle: 'dot',
  pointerSize: 12,
  straightHighlighter: true,
  scribbleToErase: true,
  scribbleSensitivity: 'strict',
  showImageHoverButton: true,
  enableMobileClipboardPaste: true,
  simplificationTolerance: 0,
  ocrProvider: 'offline-builtin',
  ocrOfflineLang: 'eng',
  ocrApiKey: '',
  ocrEndpoint: 'https://api.openai.com/v1/chat/completions',
  ocrModel: 'gemini-2.5-flash',
  ocrLanguageHint: '',
  ocrWriteMarkdownComment: true,
  ocrAutoRunOnSave: false,
};

export function generateId(): string {
  if (
    typeof window !== 'undefined' &&
    typeof window.crypto !== 'undefined' &&
    typeof window.crypto.randomUUID === 'function'
  ) {
    return window.crypto.randomUUID();
  }
  const rand = (): string => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${rand()}${rand()}-${rand()}-4${rand().slice(1)}-${rand()}-${rand()}${rand()}${rand()}`;
}

export function createEmptyDocument(
  kind: 'note' | 'image-annotation',
  width = 1200,
  height = 900,
  adaptToTheme = true,
  paperTemplate: PaperTemplate = 'dot-grid',
  exportTemplate = false
): CloverInkDocument {
  const now = Date.now();
  return {
    version: 1,
    id: generateId(),
    kind,
    width,
    height,
    backgroundColor: 'transparent',
    adaptToTheme: kind === 'note' ? adaptToTheme : false,
    paperTemplate: kind === 'note' ? paperTemplate : 'blank',
    exportTemplate: kind === 'note' ? exportTemplate : false,
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    elements: [],
    createdAt: now,
    updatedAt: now,
  };
}
