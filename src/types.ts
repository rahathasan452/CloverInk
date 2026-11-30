export type PointTuple = [number, number, number]; // [x, y, pressure]

export type PenType = 'ink' | 'ballpoint' | 'pencil' | 'highlighter';

export type ShapeKind = 'arrow' | 'line' | 'rect' | 'ellipse';

export type RedactMode = 'blur' | 'pixelate' | 'solid';

export type EraserMode = 'stroke' | 'partial';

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
  margins: Margins;
  crop?: CropRect;
  sourceImagePath?: string;
  backupOriginalPath?: string;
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
  toolbarPosition: 'top' | 'bottom';
  showImageHoverButton: boolean;
  simplificationTolerance: number;
}

export const DEFAULT_SETTINGS: CloverInkSettings = {
  defaultOpenMode: 'tab',
  defaultSaveMode: 'annotated-copy',
  annotatedCopySuffix: '-annotated',
  saveLocationMode: 'obsidian-default',
  customSaveFolder: 'CloverInk',
  backupFolder: '.cloverink/originals',
  defaultPenOnlyMode: true,
  defaultAdaptToTheme: true,
  toolbarPosition: 'top',
  showImageHoverButton: true,
  simplificationTolerance: 0.4,
};

export function generateId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const rand = (): string => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${rand()}${rand()}-${rand()}-4${rand().slice(1)}-${rand()}-${rand()}${rand()}${rand()}`;
}

export function createEmptyDocument(
  kind: 'note' | 'image-annotation',
  width = 1200,
  height = 900,
  adaptToTheme = true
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
    margins: { top: 0, right: 0, bottom: 0, left: 0 },
    elements: [],
    createdAt: now,
    updatedAt: now,
  };
}
