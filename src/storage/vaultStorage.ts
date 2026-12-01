import { App, MarkdownView, TFile, normalizePath } from 'obsidian';
import { exportDocumentToRasterBuffer } from '../engine/renderer';
import { insertPlainTextUnderEmbed, upsertOcrMarkdownComment } from '../ocr/ocrComment';
import {
  CloverInkDocument,
  CloverInkSettings,
  SaveMode,
  createEmptyDocument,
} from '../types';
import {
  embedCloverDataInPng,
  extractCloverDataFromPng,
  stripCloverDataFromPng,
} from './pngMetadata';
import { parseCloverDataFromSvg, serializeDocumentToSvg } from './svgCodec';

export interface LoadedCloverTarget {
  doc: CloverInkDocument;
  baseImage: HTMLImageElement | null;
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
    const settings = this.getSettings();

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
        isExistingCloverFile: false,
        dispose: revoke,
      };
    }

    const currentBuf = await this.app.vault.readBinary(file);
    const embeddedDoc = ext === 'png' ? extractCloverDataFromPng(currentBuf) : null;

    if (embeddedDoc) {
      let baseBuf: ArrayBuffer | null = null;
      let baseExt = ext;

      if (embeddedDoc.backupOriginalPath) {
        const backupExists = await this.app.vault.adapter.exists(
          embeddedDoc.backupOriginalPath
        );
        if (backupExists) {
          baseBuf = await this.app.vault.adapter.readBinary(
            embeddedDoc.backupOriginalPath
          );
          const bExt = embeddedDoc.backupOriginalPath.split('.').pop();
          if (bExt) baseExt = bExt;
        }
      }

      if (!baseBuf && embeddedDoc.sourceImagePath) {
        const srcFile = this.app.vault.getFileByPath(embeddedDoc.sourceImagePath);
        if (srcFile && srcFile.path !== file.path) {
          baseBuf = await this.app.vault.readBinary(srcFile);
          baseExt = srcFile.extension;
        }
      }

      if (baseBuf) {
        const { img, revoke } = await decodeImageBuffer(
          baseBuf,
          getMimeFromExtension(baseExt)
        );
        return {
          doc: embeddedDoc,
          baseImage: img,
          isExistingCloverFile: true,
          dispose: revoke,
        };
      }

      // Fallback: original missing; use current raster image as background without duplicating strokes
      const { img, revoke } = await decodeImageBuffer(
        currentBuf,
        getMimeFromExtension(ext)
      );
      return {
        doc: {
          ...embeddedDoc,
          elements: [],
        },
        baseImage: img,
        isExistingCloverFile: true,
        dispose: revoke,
      };
    }

    const { img, revoke } = await decodeImageBuffer(
      currentBuf,
      getMimeFromExtension(ext)
    );
    const doc = createEmptyDocument(
      'image-annotation',
      img.naturalWidth || 1200,
      img.naturalHeight || 900,
      settings.defaultAdaptToTheme
    );
    doc.sourceImagePath = file.path;

    return {
      doc,
      baseImage: img,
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

  async saveAnnotatedImage(
    doc: CloverInkDocument,
    baseImage: HTMLImageElement | null,
    mode: SaveMode,
    targetFile: TFile,
    sourceNotePath?: string
  ): Promise<SaveImageResult> {
    const settings = this.getSettings();
    const updatedDoc: CloverInkDocument = {
      ...doc,
      kind: 'image-annotation',
      updatedAt: Date.now(),
    };

    if (mode === 'annotated-copy') {
      const suffix = settings.annotatedCopySuffix || '-annotated';
      const isAlreadyCopy =
        updatedDoc.sourceImagePath &&
        updatedDoc.sourceImagePath !== targetFile.path;

      if (isAlreadyCopy && targetFile.extension.toLowerCase() === 'png') {
        const rawPng = await exportDocumentToRasterBuffer(updatedDoc, baseImage, 'image/png');
        const withMeta = embedCloverDataInPng(rawPng, updatedDoc);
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
      const withMeta = embedCloverDataInPng(rawPng, updatedDoc);
      const created = await this.app.vault.createBinary(newPath, withMeta);
      return { file: created, replacedOriginal: false, updatedDoc };
    }

    if (mode === 'smart-overwrite') {
      const backupDir = normalizePath(settings.backupFolder || '.cloverink/originals');
      await this.ensureFolderExists(backupDir);

      if (!updatedDoc.backupOriginalPath) {
        const backupPath = normalizePath(
          `${backupDir}/${updatedDoc.id}.${targetFile.extension.toLowerCase()}`
        );
        const origBytes = await this.app.vault.readBinary(targetFile);
        await this.app.vault.adapter.writeBinary(backupPath, origBytes);
        updatedDoc.backupOriginalPath = backupPath;
      }

      let destFile = targetFile;
      if (targetFile.extension.toLowerCase() !== 'png') {
        const parent = targetFile.parent?.path ? `${targetFile.parent.path}/` : '';
        let pngPath = normalizePath(`${parent}${targetFile.basename}.png`);
        let idx = 1;
        while (await this.app.vault.adapter.exists(pngPath)) {
          pngPath = normalizePath(`${parent}${targetFile.basename}-${idx}.png`);
          idx++;
        }
        await this.app.fileManager.renameFile(targetFile, pngPath);
        const renamed = this.app.vault.getFileByPath(pngPath);
        if (renamed) {
          destFile = renamed;
        }
      }

      updatedDoc.sourceImagePath = destFile.path;
      const rawPng = await exportDocumentToRasterBuffer(updatedDoc, baseImage, 'image/png');
      const withMeta = embedCloverDataInPng(rawPng, updatedDoc);
      await this.app.vault.modifyBinary(destFile, withMeta);
      return { file: destFile, replacedOriginal: true, updatedDoc };
    }

    // permanent-overwrite
    if (updatedDoc.backupOriginalPath) {
      const exists = await this.app.vault.adapter.exists(updatedDoc.backupOriginalPath);
      if (exists) {
        await this.app.vault.adapter.remove(updatedDoc.backupOriginalPath);
      }
      delete updatedDoc.backupOriginalPath;
    }

    const ext = targetFile.extension.toLowerCase();
    const mime: 'image/png' | 'image/jpeg' | 'image/webp' =
      ext === 'jpg' || ext === 'jpeg'
        ? 'image/jpeg'
        : ext === 'webp'
          ? 'image/webp'
          : 'image/png';

    const rawBuffer = await exportDocumentToRasterBuffer(updatedDoc, baseImage, mime);
    const cleanBuffer = mime === 'image/png' ? stripCloverDataFromPng(rawBuffer) : rawBuffer;
    await this.app.vault.modifyBinary(targetFile, cleanBuffer);
    return { file: targetFile, replacedOriginal: true, updatedDoc };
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

    if (!targetView || !targetView.file) return false;

    const notePath = targetView.file.path;
    const newEmbed = `!${this.app.fileManager.generateMarkdownLink(file, notePath)}`;

    if (replaceTargetFile && replaceTargetFile.path !== file.path) {
      const oldWiki = `![[${replaceTargetFile.name}]]`;
      const oldFullWiki = `![[${replaceTargetFile.path}]]`;
      const content = await this.app.vault.read(targetView.file);
      let updated = content;
      if (updated.includes(oldFullWiki)) {
        updated = updated.replace(oldFullWiki, newEmbed);
      } else if (updated.includes(oldWiki)) {
        updated = updated.replace(oldWiki, newEmbed);
      } else {
        const escapedName = replaceTargetFile.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const mdRegex = new RegExp(`!\\[[^\\]]*\\]\\([^)]*${escapedName}\\)`, 'g');
        if (mdRegex.test(updated)) {
          updated = updated.replace(mdRegex, newEmbed);
        }
      }
      if (updated !== content) {
        await this.app.vault.modify(targetView.file, updated);
        return true;
      }
    }

    const editor = targetView.editor;
    if (editor) {
      const cursor = editor.getCursor();
      editor.replaceRange(`\n${newEmbed}\n`, cursor);
      return true;
    }

    return false;
  }

  async restoreOriginalFromBackup(
    file: TFile,
    doc: CloverInkDocument
  ): Promise<TFile | null> {
    if (!doc.backupOriginalPath) return null;
    const backupExists = await this.app.vault.adapter.exists(doc.backupOriginalPath);
    if (!backupExists) return null;

    const origBytes = await this.app.vault.adapter.readBinary(doc.backupOriginalPath);
    const backupExt = doc.backupOriginalPath.split('.').pop()?.toLowerCase() || 'png';
    let destFile = file;

    if (file.extension.toLowerCase() !== backupExt) {
      const parent = file.parent?.path ? `${file.parent.path}/` : '';
      let targetPath = normalizePath(`${parent}${file.basename}.${backupExt}`);
      let idx = 1;
      while (await this.app.vault.adapter.exists(targetPath)) {
        targetPath = normalizePath(`${parent}${file.basename}-${idx}.${backupExt}`);
        idx++;
      }
      await this.app.fileManager.renameFile(file, targetPath);
      const renamed = this.app.vault.getFileByPath(targetPath);
      if (renamed) {
        destFile = renamed;
      }
    }

    await this.app.vault.modifyBinary(destFile, origBytes);
    await this.app.vault.adapter.remove(doc.backupOriginalPath);
    return destFile;
  }

  async inspectBackups(): Promise<{
    totalFiles: number;
    totalBytes: number;
    orphanPaths: string[];
  }> {
    const settings = this.getSettings();
    const backupDir = normalizePath(settings.backupFolder || '.cloverink/originals');
    const dirExists = await this.app.vault.adapter.exists(backupDir);
    if (!dirExists) {
      return { totalFiles: 0, totalBytes: 0, orphanPaths: [] };
    }

    const listed = await this.app.vault.adapter.list(backupDir);
    if (listed.files.length === 0) {
      return { totalFiles: 0, totalBytes: 0, orphanPaths: [] };
    }

    const referenced = new Set<string>();
    const allFiles = this.app.vault.getFiles();
    for (const vf of allFiles) {
      if (vf.extension.toLowerCase() !== 'png') continue;
      try {
        const buf = await this.app.vault.readBinary(vf);
        const doc = extractCloverDataFromPng(buf);
        if (doc?.backupOriginalPath) {
          referenced.add(normalizePath(doc.backupOriginalPath));
        }
      } catch {
        // Skip unreadable files
      }
    }

    let totalBytes = 0;
    const orphanPaths: string[] = [];
    for (const p of listed.files) {
      const norm = normalizePath(p);
      const st = await this.app.vault.adapter.stat(norm);
      if (st) totalBytes += st.size;
      if (!referenced.has(norm)) {
        orphanPaths.push(norm);
      }
    }

    return {
      totalFiles: listed.files.length,
      totalBytes,
      orphanPaths,
    };
  }

  async purgeOrphanedBackups(): Promise<{ removedCount: number; freedBytes: number }> {
    const info = await this.inspectBackups();
    let removedCount = 0;
    let freedBytes = 0;

    for (const orphan of info.orphanPaths) {
      try {
        const st = await this.app.vault.adapter.stat(orphan);
        await this.app.vault.adapter.remove(orphan);
        removedCount++;
        if (st) freedBytes += st.size;
      } catch {
        // Ignore individual removal failures
      }
    }

    return { removedCount, freedBytes };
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
}
