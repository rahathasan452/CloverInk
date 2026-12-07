import { App, MarkdownView, TFile, normalizePath } from 'obsidian';
import { exportDocumentToRasterBuffer } from '../engine/renderer';
import { insertPlainTextUnderEmbed, upsertOcrMarkdownComment } from '../ocr/ocrComment';
import {
  CloverInkDocument,
  CloverInkSettings,
  SaveMode,
  createEmptyDocument,
} from '../types';
import { computeSafeInsertPosition, replaceEmbedLinkInMarkdown } from './embedLink';
import {
  EmbeddedOriginalImage,
  embedCloverDataInPng,
  extractCloverDataFromPng,
  extractCloverOriginalFromPng,
} from './pngMetadata';
import { parseCloverDataFromSvg, serializeDocumentToSvg } from './svgCodec';

const MAX_EMBEDDED_ORIGINAL_BYTES = 16 * 1024 * 1024;

export interface LoadedCloverTarget {
  doc: CloverInkDocument;
  baseImage: HTMLImageElement | null;
  originalImage?: EmbeddedOriginalImage | null;
  isExistingCloverFile: boolean;
  dispose: () => void;
}

export interface SaveImageResult {
  file: TFile;
  replacedOriginal: boolean;
  updatedDoc: CloverInkDocument;
}

function getMimeFromExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'svg':
      return 'image/svg+xml';
    case 'png':
    default:
      return 'image/png';
  }
}

function getFolderPath(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

function getBaseNameWithoutExt(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx === -1 ? fileName : fileName.slice(0, idx);
}

function decodeImageBuffer(
  buffer: ArrayBuffer,
  mimeType: string
): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      resolve({
        img,
        revoke: () => URL.revokeObjectURL(url),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image buffer.'));
    };
    img.src = url;
  });
}

export class VaultStorageService {
  private app: App;
  private getSettings: () => CloverInkSettings;

  constructor(app: App, getSettings: () => CloverInkSettings) {
    this.app = app;
    this.getSettings = getSettings;
  }

  async ensureFolderExists(folderPath: string): Promise<void> {
    const clean = normalizePath(folderPath);
    if (!clean || clean === '.' || clean === '/') return;
    const parts = clean.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const exists = await this.app.vault.adapter.exists(current);
      if (!exists) {
        await this.app.vault.adapter.mkdir(current);
      }
    }
  }

  async resolveNewFilePath(
    filename: string,
    sourcePath?: string
  ): Promise<string> {
    const settings = this.getSettings();
    const cleanName = filename.replace(/[\\/:*?"<>|]/g, '-');

    if (settings.saveLocationMode === 'obsidian-default') {
      return await this.app.fileManager.getAvailablePathForAttachment(
        cleanName,
        sourcePath
      );
    }

    let targetFolder = '';
    if (settings.saveLocationMode === 'same-folder' && sourcePath) {
      targetFolder = getFolderPath(sourcePath);
    } else if (settings.saveLocationMode === 'custom') {
      targetFolder = normalizePath(settings.customSaveFolder || 'CloverInk');
    }

    if (targetFolder) {
      await this.ensureFolderExists(targetFolder);
    }

    const base = getBaseNameWithoutExt(cleanName);
    const ext = cleanName.slice(base.length);
    let candidate = normalizePath(
      targetFolder ? `${targetFolder}/${base}${ext}` : `${base}${ext}`
    );
    let counter = 1;
    while (await this.app.vault.adapter.exists(candidate)) {
      candidate = normalizePath(
        targetFolder
          ? `${targetFolder}/${base}-${counter}${ext}`
          : `${base}-${counter}${ext}`
      );
      counter++;
    }
    return candidate;
  }

  async loadFromFile(file: TFile): Promise<LoadedCloverTarget> {
    const ext = file.extension.toLowerCase();

    if (ext === 'svg') {
      const svgText = await this.app.vault.read(file);
      const parsed = parseCloverDataFromSvg(svgText);
      if (parsed) {
        return {
          doc: parsed,
          baseImage: null,
          isExistingCloverFile: true,
          dispose: () => {},
        };
      }
      // Plain SVG without CloverInk data -> treat as image annotation canvas
      const buf = await this.app.vault.readBinary(file);
      const { img, revoke } = await decodeImageBuffer(buf, 'image/svg+xml');
      const doc = createEmptyDocument(
        'image-annotation',
        img.naturalWidth || 1000,
        img.naturalHeight || 800,
        false
      );
      doc.sourceImagePath = file.path;
      return {
        doc,
        baseImage: img,
        originalImage: { bytes: buf, mimeType: 'image/svg+xml' },
        isExistingCloverFile: false,
        dispose: revoke,
      };
    }

    const currentBuf = await this.app.vault.readBinary(file);
    const embeddedDoc = ext === 'png' ? extractCloverDataFromPng(currentBuf) : null;

    if (embeddedDoc) {
      let baseBuf: ArrayBuffer | null = null;
      let baseMime = getMimeFromExtension(ext);

      const embeddedOrig = extractCloverOriginalFromPng(currentBuf);
      if (embeddedOrig && embeddedOrig.bytes.byteLength > 0) {
        baseBuf = embeddedOrig.bytes;
        baseMime = embeddedOrig.mimeType;
      }

      if (!baseBuf && embeddedDoc.backupOriginalPath) {
        const backupExists = await this.app.vault.adapter.exists(
          embeddedDoc.backupOriginalPath
        );
        if (backupExists) {
          baseBuf = await this.app.vault.adapter.readBinary(
            embeddedDoc.backupOriginalPath
          );
          const bExt = embeddedDoc.backupOriginalPath.split('.').pop();
          if (bExt) baseMime = getMimeFromExtension(bExt);
        }
      }

      if (!baseBuf && embeddedDoc.sourceImagePath) {
        const srcFile = this.app.vault.getFileByPath(embeddedDoc.sourceImagePath);
        if (srcFile && srcFile.path !== file.path) {
          baseBuf = await this.app.vault.readBinary(srcFile);
          baseMime = getMimeFromExtension(srcFile.extension);
        }
      }

      if (baseBuf) {
        const { img, revoke } = await decodeImageBuffer(baseBuf, baseMime);
        return {
          doc: embeddedDoc,
          baseImage: img,
          originalImage: { bytes: baseBuf, mimeType: baseMime },
          isExistingCloverFile: true,
          dispose: revoke,
        };
      }

      // Legacy fallback: pre-1.2.27 file missing both embedded clOr chunk and vault original;
      // reset trimmed canvas bounds cleanly so the flattened PNG never stretches or distorts.
      const fallbackMime = getMimeFromExtension(ext);
      const { img, revoke } = await decodeImageBuffer(currentBuf, fallbackMime);
      const resetDoc: CloverInkDocument = {
        ...embeddedDoc,
        width: img.naturalWidth || embeddedDoc.width,
        height: img.naturalHeight || embeddedDoc.height,
        margins: { top: 0, right: 0, bottom: 0, left: 0 },
        imageRotation: 0,
        flipX: false,
        flipY: false,
        elements: [],
      };
      delete resetDoc.crop;
      return {
        doc: resetDoc,
        baseImage: img,
        originalImage: { bytes: currentBuf, mimeType: fallbackMime },
        isExistingCloverFile: true,
        dispose: revoke,
      };
    }

    const mime = getMimeFromExtension(ext);
    const { img, revoke } = await decodeImageBuffer(currentBuf, mime);
    const doc = createEmptyDocument(
      'image-annotation',
      img.naturalWidth || 1200,
      img.naturalHeight || 900,
      false
    );
    doc.sourceImagePath = file.path;

    return {
      doc,
      baseImage: img,
      originalImage: { bytes: currentBuf, mimeType: mime },
      isExistingCloverFile: false,
      dispose: revoke,
    };
  }

  async saveImageBuffer(
    buffer: ArrayBuffer,
    mimeType: string,
    suggestedName: string,
    sourceNotePath?: string
  ): Promise<TFile> {
    const rawExt = (mimeType.split('/')[1] || 'png').split('+')[0].toLowerCase();
    const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
    const path = await this.resolveNewFilePath(`${suggestedName}.${ext}`, sourceNotePath);
    return await this.app.vault.createBinary(path, buffer);
  }

  async loadFromImageBuffer(
    buffer: ArrayBuffer,
    mimeType: string,
    suggestedName: string,
    sourceNotePath?: string
  ): Promise<{ targetFile: TFile; loaded: LoadedCloverTarget }> {
    const targetFile = await this.saveImageBuffer(buffer, mimeType, suggestedName, sourceNotePath);
    const loaded = await this.loadFromFile(targetFile);
    return { targetFile, loaded };
  }

  async saveHandwrittenNote(
    doc: CloverInkDocument,
    existingFile: TFile | null,
    sourceNotePath?: string
  ): Promise<TFile> {
    const updatedDoc: CloverInkDocument = {
      ...doc,
      kind: 'note',
      updatedAt: Date.now(),
    };
    const svgContent = serializeDocumentToSvg(updatedDoc);

    if (existingFile && existingFile.extension.toLowerCase() === 'svg') {
      await this.app.vault.modify(existingFile, svgContent);
      return existingFile;
    }

    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19);
    const path = await this.resolveNewFilePath(
      `CloverInk-${timestamp}.svg`,
      sourceNotePath
    );
    return await this.app.vault.create(path, svgContent);
  }

  private async resolveOriginalImageForSave(
    doc: CloverInkDocument,
    targetFile: TFile,
    explicit?: EmbeddedOriginalImage | null
  ): Promise<EmbeddedOriginalImage | null> {
    if (explicit && explicit.bytes.byteLength > 0) {
      return explicit.bytes.byteLength <= MAX_EMBEDDED_ORIGINAL_BYTES ? explicit : null;
    }

    if (doc.sourceImagePath) {
      const srcFile = this.app.vault.getFileByPath(doc.sourceImagePath);
      if (srcFile && srcFile.path !== targetFile.path) {
        const bytes = await this.app.vault.readBinary(srcFile);
        if (bytes.byteLength <= MAX_EMBEDDED_ORIGINAL_BYTES) {
          return { bytes, mimeType: getMimeFromExtension(srcFile.extension) };
        }
      }
    }

    const isAlreadyCopy = Boolean(doc.sourceImagePath && doc.sourceImagePath !== targetFile.path);
    if (!isAlreadyCopy) {
      const bytes = await this.app.vault.readBinary(targetFile);
      if (bytes.byteLength <= MAX_EMBEDDED_ORIGINAL_BYTES) {
        return { bytes, mimeType: getMimeFromExtension(targetFile.extension) };
      }
    }

    return null;
  }

  async saveAnnotatedImage(
    doc: CloverInkDocument,
    baseImage: HTMLImageElement | null,
    _mode: SaveMode,
    targetFile: TFile,
    sourceNotePath?: string,
    originalImage?: EmbeddedOriginalImage | null
  ): Promise<SaveImageResult> {
    const settings = this.getSettings();
    const updatedDoc: CloverInkDocument = {
      ...doc,
      kind: 'image-annotation',
      updatedAt: Date.now(),
    };
    const origToEmbed = await this.resolveOriginalImageForSave(
      updatedDoc,
      targetFile,
      originalImage
    );

    const suffix = settings.annotatedCopySuffix || '-annotated';
    const isAlreadyCopy =
      updatedDoc.sourceImagePath &&
      updatedDoc.sourceImagePath !== targetFile.path;

    if (isAlreadyCopy && targetFile.extension.toLowerCase() === 'png') {
      const rawPng = await exportDocumentToRasterBuffer(updatedDoc, baseImage, 'image/png');
      const withMeta = embedCloverDataInPng(rawPng, updatedDoc, origToEmbed);
      await this.app.vault.modifyBinary(targetFile, withMeta);
      return { file: targetFile, replacedOriginal: false, updatedDoc };
    }

    if (!updatedDoc.sourceImagePath) {
      updatedDoc.sourceImagePath = targetFile.path;
    }

    const baseName = targetFile.basename.endsWith(suffix)
      ? targetFile.basename
      : `${targetFile.basename}${suffix}`;
    const newPath = await this.resolveNewFilePath(
      `${baseName}.png`,
      sourceNotePath || targetFile.path
    );
    const rawPng = await exportDocumentToRasterBuffer(updatedDoc, baseImage, 'image/png');
    const withMeta = embedCloverDataInPng(rawPng, updatedDoc, origToEmbed);
    const created = await this.app.vault.createBinary(newPath, withMeta);
    return { file: created, replacedOriginal: false, updatedDoc };
  }

  async insertEmbedInActiveNote(
    file: TFile,
    preferredNotePath?: string,
    replaceTargetFile?: TFile
  ): Promise<boolean> {
    let targetView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!targetView && preferredNotePath) {
      const leaves = this.app.workspace.getLeavesOfType('markdown');
      for (const leaf of leaves) {
        const v = leaf.view;
        if (v instanceof MarkdownView && v.file?.path === preferredNotePath) {
          targetView = v;
          break;
        }
      }
    }

    if (replaceTargetFile) {
      if (replaceTargetFile.path === file.path) {
        return true;
      }
      const noteFile =
        targetView?.file || (await this.findTargetNoteFile(preferredNotePath, replaceTargetFile));
      if (!noteFile) return false;

      const newEmbed = `!${this.app.fileManager.generateMarkdownLink(file, noteFile.path)}`;
      const matchingEditor =
        targetView && targetView.file?.path === noteFile.path ? targetView.editor : null;
      const content = matchingEditor
        ? matchingEditor.getValue()
        : await this.app.vault.read(noteFile);
      const replaced = replaceEmbedLinkInMarkdown(
        content,
        replaceTargetFile.name,
        replaceTargetFile.path,
        newEmbed,
        noteFile.path
      );
      if (!replaced.matched) {
        return false;
      }
      if (matchingEditor && replaced.lineIndex >= 0) {
        matchingEditor.setLine(replaced.lineIndex, replaced.updatedLine);
      } else {
        await this.app.vault.modify(noteFile, replaced.content);
      }
      return true;
    }

    if (!targetView || !targetView.file) return false;

    const notePath = targetView.file.path;
    const newEmbed = `!${this.app.fileManager.generateMarkdownLink(file, notePath)}`;
    const editor = targetView.editor;
    if (editor) {
      const cursor = editor.getCursor();
      const pos = computeSafeInsertPosition(
        editor.getValue(),
        cursor.line,
        targetView.getMode() === 'preview'
      );
      if (pos.appendToEnd) {
        const lastIdx = Math.max(0, editor.lineCount() - 1);
        const lastText = editor.getLine(lastIdx) || '';
        editor.replaceRange(
          lastText.trim().length > 0 ? `\n\n${newEmbed}\n` : `${newEmbed}\n`,
          { line: lastIdx, ch: lastText.length }
        );
      } else if (pos.line !== cursor.line) {
        editor.replaceRange(`\n${newEmbed}\n`, { line: pos.line, ch: 0 });
      } else {
        editor.replaceRange(`\n${newEmbed}\n`, cursor);
      }
      return true;
    }

    return false;
  }

  private async findTargetNoteFile(
    preferredNotePath?: string,
    embedFile?: TFile | null
  ): Promise<TFile | null> {
    if (preferredNotePath) {
      const f = this.app.vault.getFileByPath(preferredNotePath);
      if (f && f.extension.toLowerCase() === 'md') {
        return f;
      }
    }

    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active?.file && active.file.extension.toLowerCase() === 'md') {
      return active.file;
    }

    if (embedFile) {
      const mdLeaves = this.app.workspace.getLeavesOfType('markdown');
      for (const leaf of mdLeaves) {
        if (leaf.view instanceof MarkdownView && leaf.view.file) {
          const text = await this.app.vault.cachedRead(leaf.view.file);
          if (text.includes(embedFile.name)) {
            return leaf.view.file;
          }
        }
      }
    }

    return null;
  }

  async syncOcrCommentInNote(
    imageFile: TFile,
    ocrText: string,
    preferredNotePath?: string
  ): Promise<boolean> {
    const noteFile = await this.findTargetNoteFile(preferredNotePath, imageFile);
    if (!noteFile) {
      return false;
    }

    const content = await this.app.vault.read(noteFile);
    const updated = upsertOcrMarkdownComment(
      content,
      imageFile.name,
      imageFile.path,
      ocrText
    );
    if (updated === content) {
      return false;
    }
    await this.app.vault.modify(noteFile, updated);
    return true;
  }

  async insertPlainTextInNote(
    text: string,
    preferredNotePath?: string,
    targetFile?: TFile | null
  ): Promise<boolean> {
    const clean = text.trim();
    if (!clean) return false;

    const noteFile = await this.findTargetNoteFile(preferredNotePath, targetFile);
    if (noteFile && targetFile) {
      const content = await this.app.vault.read(noteFile);
      const updated = insertPlainTextUnderEmbed(
        content,
        targetFile.name,
        targetFile.path,
        clean
      );
      if (updated !== content) {
        await this.app.vault.modify(noteFile, updated);
        return true;
      }
    }

    let targetView = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!targetView && preferredNotePath) {
      const leaves = this.app.workspace.getLeavesOfType('markdown');
      for (const leaf of leaves) {
        if (leaf.view instanceof MarkdownView && leaf.view.file?.path === preferredNotePath) {
          targetView = leaf.view;
          break;
        }
      }
    }
    if (targetView?.editor) {
      const cursor = targetView.editor.getCursor();
      targetView.editor.replaceRange(`\n${clean}\n`, cursor);
      return true;
    }
    if (noteFile) {
      const content = await this.app.vault.read(noteFile);
      const trimmed = content.replace(/\s+$/, '');
      const appended = trimmed ? `${trimmed}\n\n${clean}\n` : `${clean}\n`;
      await this.app.vault.modify(noteFile, appended);
      return true;
    }
    return false;
  }

  async inspectVaultCleanup(): Promise<{
    unusedOriginals: TFile[];
    unusedOriginalBytes: number;
    legacyBackupPaths: string[];
    legacyBackupBytes: number;
  }> {
    const referencedPaths = new Set<string>();
    const resolvedLinks = this.app.metadataCache.resolvedLinks;
    for (const sourceKey of Object.keys(resolvedLinks)) {
      const targets = resolvedLinks[sourceKey];
      if (!targets) continue;
      for (const destPath of Object.keys(targets)) {
        referencedPaths.add(destPath);
      }
    }

    const allFiles = this.app.vault.getFiles();
    for (const vf of allFiles) {
      if (vf.extension.toLowerCase() !== 'canvas') continue;
      try {
        const txt = await this.app.vault.cachedRead(vf);
        const parsed = JSON.parse(txt) as {
          nodes?: Array<{ file?: string; text?: string }>;
        };
        if (Array.isArray(parsed?.nodes)) {
          const addCanvasRef = (rawTarget: string) => {
            const clean = rawTarget.split('|')[0].split('#')[0].trim();
            if (!clean) return;
            const resolved = this.app.metadataCache.getFirstLinkpathDest(clean, vf.path);
            referencedPaths.add(resolved ? resolved.path : normalizePath(clean));
          };
          for (const node of parsed.nodes) {
            if (typeof node.file === 'string' && node.file) {
              referencedPaths.add(normalizePath(node.file));
            }
            if (typeof node.text === 'string' && node.text) {
              for (const m of node.text.matchAll(/!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) {
                addCanvasRef(m[1]);
              }
              for (const m of node.text.matchAll(/!\[[^\]]*\]\((<?)([^)>]+)(>?)\)/g)) {
                addCanvasRef(m[2]);
              }
            }
          }
        }
      } catch {
        // Ignore malformed canvas JSON
      }
    }

    const unusedMap = new Map<string, TFile>();
    const protectedLegacyBackups = new Set<string>();
    const protectedLegacySources = new Set<string>();
    for (const vf of allFiles) {
      if (vf.extension.toLowerCase() !== 'png') continue;
      try {
        const buf = await this.app.vault.readBinary(vf);
        const doc = extractCloverDataFromPng(buf);
        const orig = extractCloverOriginalFromPng(buf);
        if (!doc) continue;
        if (!orig) {
          if (doc.backupOriginalPath) {
            protectedLegacyBackups.add(normalizePath(doc.backupOriginalPath));
          }
          if (doc.sourceImagePath) {
            protectedLegacySources.add(normalizePath(doc.sourceImagePath));
          }
          continue;
        }
        if (!doc.sourceImagePath) continue;
        const srcFile = this.app.vault.getFileByPath(doc.sourceImagePath);
        if (!srcFile || srcFile.path === vf.path) continue;
        if (!referencedPaths.has(srcFile.path)) {
          unusedMap.set(srcFile.path, srcFile);
        }
      } catch {
        // Skip unreadable PNGs
      }
    }
    for (const protectedPath of protectedLegacySources) {
      unusedMap.delete(protectedPath);
    }

    const unusedOriginals = Array.from(unusedMap.values());
    let unusedOriginalBytes = 0;
    for (const f of unusedOriginals) {
      unusedOriginalBytes += f.stat.size;
    }

    const legacyBackupPaths: string[] = [];
    let legacyBackupBytes = 0;
    const legacyDir = normalizePath('.cloverink/originals');
    if (await this.app.vault.adapter.exists(legacyDir)) {
      const listed = await this.app.vault.adapter.list(legacyDir);
      for (const p of listed.files) {
        const norm = normalizePath(p);
        if (protectedLegacyBackups.has(norm)) continue;
        legacyBackupPaths.push(norm);
        const st = await this.app.vault.adapter.stat(norm);
        if (st) legacyBackupBytes += st.size;
      }
    }

    return {
      unusedOriginals,
      unusedOriginalBytes,
      legacyBackupPaths,
      legacyBackupBytes,
    };
  }

  async runVaultCleanup(): Promise<{
    trashedOriginals: number;
    removedBackups: number;
    freedBytes: number;
  }> {
    const info = await this.inspectVaultCleanup();
    let trashedOriginals = 0;
    let removedBackups = 0;
    let freedBytes = 0;

    for (const file of info.unusedOriginals) {
      try {
        const size = file.stat.size;
        await this.app.fileManager.trashFile(file);
        trashedOriginals++;
        freedBytes += size;
      } catch {
        // Ignore individual file errors
      }
    }

    for (const p of info.legacyBackupPaths) {
      try {
        const st = await this.app.vault.adapter.stat(p);
        await this.app.vault.adapter.remove(p);
        removedBackups++;
        if (st) freedBytes += st.size;
      } catch {
        // Ignore individual backup removal errors
      }
    }

    return { trashedOriginals, removedBackups, freedBytes };
  }
}
