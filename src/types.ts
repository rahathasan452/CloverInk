export type PointTuple = [number, number, number]; // [x, y, pressure]

export type PenType = 'ink' | 'ballpoint' | 'pencil' | 'highlighter';

export type ShapeKind = 'arrow' | 'line' | 'rect' | 'ellipse';

export type RedactMode = 'blur' | 'pixelate' | 'solid';

export type EraserMode = 'stroke' | 'partial';

export type PaperTemplate = 'blank' | 'lined' | 'grid' | 'dot-grid' | 'cornell';

export type OcrProvider = 'offline-builtin' | 'gemini' | 'openai-compatible' | 'manual';

export type PointerStyle = 'nib-circle' | 'small-dot' | 'pen-icon' | 'crosshair';

export type TextFontFamily = 'sans' | 'serif' | 'mono' | 'handwriting';

export type TextBoxStyle = 'none' | 'pill' | 'sticky' | 'callout';

export type TextAlign = 'left' | 'center' | 'right';

export type ToolType =
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'lasso'
  | 'arrow'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'badge'
  | 'text'
  | 'redact'
  | 'crop'
  | 'pan';

export type SaveMode = 'annotated-copy' | 'smart-overwrite' | 'permanent-overwrite';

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

export type CloverElement =
  | StrokeElement
  | ShapeElement
  | BadgeElement
  | TextElement
  | RedactElement;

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
  defaultSaveMode: SaveMode;
  annotatedCopySuffix: string;
  saveLocationMode: SaveLocationMode;
  customSaveFolder: string;
  backupFolder: string;
  defaultPenOnlyMode: boolean;
  defaultAdaptToTheme: boolean;
  defaultPaperTemplate: PaperTemplate;
  defaultExportTemplate: boolean;
  autoExpandCanvas: boolean;
  drawAndHoldSnap: boolean;
  penPresets: PenPreset[];
  toolbarPosition: 'top' | 'bottom';
  toolbarFloatingPos?: { x: number; y: number } | null;
  pointerStyle: PointerStyle;
  pointerSize: number;
  straightHighlighter: boolean;
  scribbleToErase: boolean;
  showImageHoverButton: boolean;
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
  defaultSaveMode: 'annotated-copy',
  annotatedCopySuffix: '-annotated',
  saveLocationMode: 'obsidian-default',
  customSaveFolder: 'CloverInk',
  backupFolder: '.cloverink/originals',
  defaultPenOnlyMode: false,
  defaultAdaptToTheme: true,
  defaultPaperTemplate: 'dot-grid',
  defaultExportTemplate: false,
  autoExpandCanvas: true,
  drawAndHoldSnap: true,
  penPresets: DEFAULT_PEN_PRESETS.map((p) => ({ ...p })),
  toolbarPosition: 'top',
  toolbarFloatingPos: null,
  pointerStyle: 'nib-circle',
  pointerSize: 7,
  straightHighlighter: true,
  scribbleToErase: true,
  showImageHoverButton: true,
  simplificationTolerance: 0.4,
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
