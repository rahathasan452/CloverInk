import { Notice, Plugin, TAbstractFile, TFile } from 'obsidian';
import { exportDocumentForOcrBase64 } from './engine/renderer';
import { isOcrConfigured, runOcrOnBase64Png } from './ocr/ocrService';
import { CloverInkSettingTab } from './settings';
import { VaultStorageService } from './storage/vaultStorage';
import {
  CloverInkSettings,
  DEFAULT_PEN_PRESETS,
  DEFAULT_SETTINGS,
  OpenMode,
  createEmptyDocument,
  normalizeToolbarItems,
} from './types';
import { CloverInkModal } from './ui/CloverInkModal';
import { CloverInkView, VIEW_TYPE_CLOVERINK } from './ui/CloverInkView';
import { ImageOverlayManager } from './ui/ImageOverlayManager';
import { OcrResultModal } from './ui/OcrResultModal';

const ANNOTATABLE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'svg']);

export default class CloverInkPlugin extends Plugin {
  settings: CloverInkSettings = { ...DEFAULT_SETTINGS };
  storage!: VaultStorageService;
  private overlayManager!: ImageOverlayManager;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.storage = new VaultStorageService(this.app, () => this.settings);
    this.overlayManager = new ImageOverlayManager(this.app, this);

    this.registerView(
      VIEW_TYPE_CLOVERINK,
      (leaf) => new CloverInkView(leaf, this)
    );

    this.addSettingTab(new CloverInkSettingTab(this.app, this));

    this.addRibbonIcon('pen-tool', 'CloverInk: New handwritten note', () => {
      void this.openNewHandwrittenNote();
    });

    this.addCommand({
      id: 'new-handwritten-note',
      name: 'New handwritten note',
      callback: () => {
        void this.openNewHandwrittenNote();
      },
    });

    this.addCommand({
      id: 'insert-inline-handwritten-canvas',
      name: 'Insert inline handwritten canvas',
      callback: () => {
        void this.insertInlineHandwrittenCanvas();
      },
    });

    this.addCommand({
      id: 'new-handwritten-note-tab',
      name: 'New handwritten note (workspace tab)',
      callback: () => {
        void this.openNewHandwrittenNote('tab');
      },
    });

    this.addCommand({
      id: 'new-handwritten-note-modal',
      name: 'New handwritten note (popup modal)',
      callback: () => {
        void this.openNewHandwrittenNote('modal');
      },
    });

    this.addCommand({
      id: 'annotate-active-image',
      name: 'Annotate active image file',
      checkCallback: (checking) => {
        const active = this.app.workspace.getActiveFile();
        if (!active || !ANNOTATABLE_EXTS.has(active.extension.toLowerCase())) {
          return false;
        }
        if (!checking) {
          void this.openCloverEditor(active);
        }
        return true;
      },
    });

    this.addCommand({
      id: 'annotate-clipboard-image',
      name: 'Annotate image from clipboard',
      callback: () => {
        void this.annotateClipboardImage();
      },
    });

    this.addCommand({
      id: 'run-ocr-active-file',
      name: 'Run handwriting OCR on active image or note',
      checkCallback: (checking) => {
        const activeView = this.app.workspace.getActiveViewOfType(CloverInkView);
        const activeFile = this.app.workspace.getActiveFile();
        const validFile =
          activeFile && ANNOTATABLE_EXTS.has(activeFile.extension.toLowerCase());
        if (!activeView && !validFile) {
          return false;
        }
        if (!checking) {
          if (activeView) {
            activeView.openOcrModal();
          } else if (activeFile) {
            void this.runOcrOnVaultFile(activeFile);
          }
        }
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file: TAbstractFile) => {
        if (file instanceof TFile && ANNOTATABLE_EXTS.has(file.extension.toLowerCase())) {
          menu.addItem((item) => {
            item
              .setTitle(
                file.extension.toLowerCase() === 'svg'
                  ? 'Edit in CloverInk'
                  : 'Annotate in CloverInk'
              )
              .setIcon('pen-tool')
              .onClick(() => {
                void this.openCloverEditor(file, this.app.workspace.getActiveFile()?.path);
              });
          });
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on('editor-menu', (menu, editor, info) => {
        const line = editor.getLine(editor.getCursor().line) || '';
        const sourcePath = info.file?.path || '';
        const wikiMatch = line.match(/!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/);
        const mdMatch = line.match(/!\[[^\]]*\]\(([^)]+)\)/);
        const linkTarget = wikiMatch?.[1]?.trim() || mdMatch?.[1]?.trim();

        if (linkTarget) {
          const linkedFile =
            this.app.metadataCache.getFirstLinkpathDest(linkTarget, sourcePath) ||
            this.app.vault.getFileByPath(linkTarget);
          if (
            linkedFile instanceof TFile &&
            ANNOTATABLE_EXTS.has(linkedFile.extension.toLowerCase())
          ) {
            menu.addItem((item) => {
              item
                .setTitle(
                  linkedFile.extension.toLowerCase() === 'svg'
                    ? 'CloverInk: Edit handwritten note'
                    : 'CloverInk: Annotate image'
                )
                .setIcon('pen-tool')
                .onClick(() => {
                  void this.openCloverEditor(linkedFile, sourcePath);
                });
            });
          }
        }

        menu.addItem((item) => {
          item
            .setTitle('CloverInk: Insert new handwritten note')
            .setIcon('pen-tool')
            .onClick(() => {
              void this.openNewHandwrittenNote();
            });
        });
      })
    );

    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        if (file instanceof TFile) {
          this.overlayManager.invalidateCache(oldPath);
          const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLOVERINK);
          for (const leaf of leaves) {
            if (leaf.view instanceof CloverInkView) {
              leaf.view.updateRenamedSourcePath(oldPath, file.path);
            }
          }
        }
      })
    );

    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (file instanceof TFile) {
          this.overlayManager.invalidateCache(file.path);
        }
      })
    );

    this.overlayManager.register();
  }

  async openNewHandwrittenNote(overrideMode?: OpenMode): Promise<void> {
    const activeNotePath = this.app.workspace.getActiveFile()?.path;
    await this.openCloverEditor(null, activeNotePath, overrideMode);
  }

  async insertInlineHandwrittenCanvas(): Promise<void> {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile) {
      new Notice('Open a Markdown note first to insert an inline handwritten canvas.');
      return;
    }
    const doc = createEmptyDocument(
      'note',
      1200,
      700,
      this.settings.defaultAdaptToTheme,
      this.settings.defaultPaperTemplate,
      this.settings.defaultExportTemplate
    );
    const saved = await this.storage.saveHandwrittenNote(doc, null, activeFile.path);
    await this.storage.insertEmbedInActiveNote(saved, activeFile.path);
    // Give Live Preview / Reading View a brief moment to render the new image embed
    window.setTimeout(() => {
      void this.overlayManager.activateInlineEditorForFile(saved.path);
    }, 260);
  }

  async openCloverEditor(
    file: TFile | null,
    sourceNotePath?: string,
    overrideMode?: OpenMode
  ): Promise<void> {
    const mode = overrideMode || this.settings.defaultOpenMode;

    if (mode === 'modal') {
      new CloverInkModal(this.app, this, file, sourceNotePath).open();
      return;
    }

    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.setViewState({
      type: VIEW_TYPE_CLOVERINK,
      active: true,
      state: {
        filePath: file?.path,
        sourceNotePath,
        kind: file ? 'image-annotation' : 'note',
      },
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  private async annotateClipboardImage(): Promise<void> {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      new Notice('Clipboard image reading is not supported on this platform.');
      return;
    }

    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const buffer = await blob.arrayBuffer();
          const sourceNotePath = this.app.workspace.getActiveFile()?.path;
          const timestamp = new Date()
            .toISOString()
            .replace(/[:.]/g, '-')
            .slice(0, 19);
          const { targetFile, loaded } = await this.storage.loadFromImageBuffer(
            buffer,
            imgType,
            `CloverInk-Clip-${timestamp}`,
            sourceNotePath
          );
          loaded.dispose();
          if (sourceNotePath) {
            await this.storage.insertEmbedInActiveNote(targetFile, sourceNotePath);
          }
          await this.openCloverEditor(targetFile, sourceNotePath);
          return;
        }
      }
      new Notice('No image found in clipboard.');
    } catch (err) {
      new Notice(
        `Could not read clipboard image: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async runOcrOnVaultFile(file: TFile): Promise<void> {
    const loaded = await this.storage.loadFromFile(file);
    const canRun = isOcrConfigured(this.settings);
    const activeFile = this.app.workspace.getActiveFile();
    const activeMdPath =
      activeFile && activeFile.extension.toLowerCase() === 'md' ? activeFile.path : undefined;

    new OcrResultModal({
      app: this.app,
      initialText: loaded.doc.ocrText || '',
      canRunOcr: canRun,
      autoRunOnOpen: !loaded.doc.ocrText && canRun,
      onRunOcr: async (onProgress) => {
        const b64 = await exportDocumentForOcrBase64(loaded.doc, loaded.baseImage);
        return await runOcrOnBase64Png(this.app, b64, this.settings, onProgress);
      },
      onSaveTranscript: async (text) => {
        const synced = this.settings.ocrWriteMarkdownComment
          ? await this.storage.syncOcrCommentInNote(file, text, activeMdPath)
          : false;

        if (loaded.doc.kind === 'note') {
          const updated = {
            ...loaded.doc,
            ocrText: text,
            ocrUpdatedAt: Date.now(),
          };
          await this.storage.saveHandwrittenNote(updated, file, activeMdPath);
        } else if (loaded.isExistingCloverFile && !synced) {
          const updated = {
            ...loaded.doc,
            ocrText: text,
            ocrUpdatedAt: Date.now(),
          };
          const mode =
            this.settings.defaultSaveMode === 'permanent-overwrite'
              ? 'annotated-copy'
              : this.settings.defaultSaveMode;
          await this.storage.saveAnnotatedImage(updated, loaded.baseImage, mode, file, activeMdPath);
        }
        new Notice('Saved OCR transcript.');
      },
      onInsertIntoNote: async (text) => {
        await this.storage.insertPlainTextInNote(text, activeMdPath, file);
      },
      onCloseCallback: () => loaded.dispose(),
    }).open();
  }

  notifyOpenEditorsToolbarChanged(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLOVERINK);
    for (const leaf of leaves) {
      if (leaf.view instanceof CloverInkView) {
        leaf.view.refreshToolbar();
      }
    }
    this.overlayManager?.refreshActiveEditors();
  }

  onunload(): void {
    this.overlayManager?.destroy();
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<CloverInkSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    if (!Array.isArray(this.settings.penPresets) || this.settings.penPresets.length === 0) {
      this.settings.penPresets = DEFAULT_PEN_PRESETS.map((p) => ({ ...p }));
    }
    this.settings.toolbarItems = normalizeToolbarItems(saved?.toolbarItems);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.notifyOpenEditorsToolbarChanged();
  }
}
