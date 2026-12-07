import { Editor, MarkdownView, Notice, Platform, Plugin, TAbstractFile, TFile } from 'obsidian';
import { exportDocumentForOcrBase64 } from './engine/renderer';
import { isOcrConfigured, runOcrOnBase64Png } from './ocr/ocrService';
import { CloverInkSettingTab } from './settings';
import {
  ClipboardImageData,
  extractImageFromSnapshot,
  hasPotentialClipboardImage,
  imageElementToPngBuffer,
  isLocalImageUri,
  isSamsungClipCaptureStub,
  readImageFromSystemClipboard,
  snapshotDataTransfer,
} from './storage/clipboardImage';
import { VaultStorageService } from './storage/vaultStorage';
import {
  OpenMode,
  CloverInkSettings,
  DEFAULT_PEN_PRESETS,
  DEFAULT_SETTINGS,
  createEmptyDocument,
  normalizeToolbarItems,
} from './types';
import { CloverInkModal } from './ui/CloverInkModal';
import { CloverInkView, VIEW_TYPE_CLOVERINK } from './ui/CloverInkView';
import { CrispZoomModal } from './ui/CrispZoomModal';
import { ImageOverlayManager } from './ui/ImageOverlayManager';
import { OcrResultModal } from './ui/OcrResultModal';

const ANNOTATABLE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'svg']);

export default class CloverInkPlugin extends Plugin {
  settings: CloverInkSettings = { ...DEFAULT_SETTINGS };
  storage!: VaultStorageService;
  private overlayManager!: ImageOverlayManager;
  private activeModals = new Set<CloverInkModal>();
  private lastMobileImagePasteAt = 0;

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
      id: 'crisp-zoom-active-image',
      name: 'Crisp zoom view for active image',
      checkCallback: (checking) => {
        const active = this.app.workspace.getActiveFile();
        if (!active || !ANNOTATABLE_EXTS.has(active.extension.toLowerCase())) {
          return false;
        }
        if (!checking) {
          this.openCrispZoomViewer(active);
        }
        return true;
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
          menu.addItem((item) => {
            item
              .setTitle('Crisp zoom view')
              .setIcon('zoom-in')
              .onClick(() => {
                this.openCrispZoomViewer(file, this.app.workspace.getActiveFile()?.path);
              });
          });
        } else if (file instanceof TFile && file.extension.toLowerCase() === 'md') {
          menu.addItem((item) => {
            item
              .setTitle('CloverInk: Insert inline handwritten note')
              .setIcon('pen-tool')
              .onClick(() => {
                void this.insertInlineHandwrittenCanvas(file);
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
            menu.addItem((item) => {
              item
                .setTitle('CloverInk: Crisp zoom view')
                .setIcon('zoom-in')
                .onClick(() => {
                  this.openCrispZoomViewer(linkedFile, sourcePath);
                });
            });
          }
        }

        menu.addItem((item) => {
          item
            .setTitle('CloverInk: Insert inline handwritten note')
            .setIcon('pen-tool')
            .onClick(() => {
              void this.insertInlineHandwrittenCanvas(info.file ?? undefined, editor);
            });
        });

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
      this.app.workspace.on('editor-paste', (evt, editor, info) => {
        if (evt.defaultPrevented || !this.settings.enableMobileClipboardPaste) return;
        if (!Platform.isMobile) return;
        const dt = evt.clipboardData;
        const hasPotential = hasPotentialClipboardImage(dt);
        const snapshot = snapshotDataTransfer(dt);
        const isClipStub = !hasPotential && isSamsungClipCaptureStub(snapshot.plain);
        if (!hasPotential && !isClipStub) return;

        if (Date.now() - this.lastMobileImagePasteAt < 350) {
          evt.preventDefault();
          return;
        }
        this.lastMobileImagePasteAt = Date.now();
        evt.preventDefault();
        void this.handleMobileDataTransferImage(snapshot, hasPotential, isClipStub, editor, info.file?.path);
      })
    );

    // Android Gboard / IME InputConnection.commitContent often fires beforeinput instead of paste
    this.registerDomEvent(
      document,
      'beforeinput',
      (evt: InputEvent) => {
        if (evt.defaultPrevented || !Platform.isMobile || !this.settings.enableMobileClipboardPaste) {
          return;
        }
        const targetNode = evt.target as Node | null;
        const targetEl =
          targetNode && targetNode.instanceOf(HTMLElement) ? targetNode : targetNode?.parentElement;
        if (!targetEl) return;
        if (
          targetEl.closest('.cloverink-direct-text-input') ||
          targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA'
        ) {
          return;
        }
        const cmContent = targetEl.closest('.markdown-source-view .cm-content');
        if (!cmContent || !cmContent.instanceOf(HTMLElement)) return;

        const mdView = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!mdView?.editor) return;
        const editor = mdView.editor;
        const sourceNotePath = mdView.file?.path;

        const dt = evt.dataTransfer;
        const hasPotential = hasPotentialClipboardImage(dt);
        const snapshot = snapshotDataTransfer(dt);
        const isClipStub = !hasPotential && isSamsungClipCaptureStub(snapshot.plain);

        if (hasPotential || isClipStub) {
          if (Date.now() - this.lastMobileImagePasteAt < 350) {
            evt.preventDefault();
            evt.stopPropagation();
            return;
          }
          this.lastMobileImagePasteAt = Date.now();
          evt.preventDefault();
          evt.stopPropagation();
          void this.handleMobileDataTransferImage(
            snapshot,
            hasPotential,
            isClipStub,
            editor,
            sourceNotePath
          );
          return;
        }

        // Some Gboard versions inject a transient local <img> directly into .cm-content after beforeinput
        const inputType = evt.inputType || '';
        if (
          inputType === 'insertFromPaste' ||
          inputType === 'insertReplacementText' ||
          inputType === 'insertContent' ||
          inputType === 'insertFromDrop'
        ) {
          window.requestAnimationFrame(() => {
            const imgs = cmContent.querySelectorAll('img');
            for (const img of Array.from(imgs)) {
              if (!img.instanceOf(HTMLImageElement)) continue;
              if (img.closest('.image-embed') || img.closest('.cloverink-inline-host')) continue;
              const src = img.getAttribute('src') || img.src || '';
              if (!isLocalImageUri(src)) continue;
              void imageElementToPngBuffer(img).then(async (data) => {
                if (!data) return;
                img.remove();
                this.lastMobileImagePasteAt = Date.now();
                await this.saveAndInsertClipboardImage(data, editor, sourceNotePath, false);
              });
              break;
            }
          });
        }
      },
      { capture: true }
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

  async insertInlineHandwrittenCanvas(
    targetMdFile?: TFile,
    explicitEditor?: Editor
  ): Promise<void> {
    const activeFile = targetMdFile || this.app.workspace.getActiveFile();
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
    if (explicitEditor) {
      const embed = `!${this.app.fileManager.generateMarkdownLink(saved, activeFile.path)}`;
      explicitEditor.replaceSelection(`${embed}\n`);
    } else {
      await this.storage.insertEmbedInActiveNote(saved, activeFile.path);
    }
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

  openCrispZoomViewer(file: TFile, sourceNotePath?: string): void {
    const latestFile = this.app.vault.getFileByPath(file.path) || file;
    window.setTimeout(() => {
      try {
        new CrispZoomModal(this.app, this, latestFile, sourceNotePath).open();
      } catch (err) {
        new Notice(
          `Failed to open crisp zoom view: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }, 0);
  }

  private async handleMobileDataTransferImage(
    snapshot: ReturnType<typeof snapshotDataTransfer>,
    hasPotential: boolean,
    isClipStub: boolean,
    editor: Editor,
    sourceNotePath?: string
  ): Promise<void> {
    const data =
      (hasPotential ? await extractImageFromSnapshot(snapshot) : null) ||
      (await readImageFromSystemClipboard());
    if (data) {
      await this.saveAndInsertClipboardImage(data, editor, sourceNotePath, false);
      return;
    }
    if (isClipStub) {
      new Notice('Could not read screenshot image from keyboard clipboard.');
      return;
    }
    if (snapshot.plain) {
      editor.replaceSelection(snapshot.plain);
    } else {
      new Notice('Could not read pasted clipboard image.');
    }
  }

  private async saveAndInsertClipboardImage(
    data: ClipboardImageData,
    targetEditor?: Editor | null,
    sourceNotePath?: string,
    openInEditor = false
  ): Promise<void> {
    const resolvedNotePath = sourceNotePath || this.app.workspace.getActiveFile()?.path;
    const timestamp = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .slice(0, 19);
    const savedFile = await this.storage.saveImageBuffer(
      data.buffer,
      data.mimeType,
      `CloverInk-Clip-${timestamp}`,
      resolvedNotePath
    );

    if (targetEditor && resolvedNotePath) {
      const embed = `!${this.app.fileManager.generateMarkdownLink(savedFile, resolvedNotePath)}`;
      targetEditor.replaceSelection(`${embed}\n`);
    } else if (resolvedNotePath) {
      await this.storage.insertEmbedInActiveNote(savedFile, resolvedNotePath);
    }

    new Notice(`Pasted clipboard image: ${savedFile.name}`);
    if (openInEditor) {
      await this.openCloverEditor(savedFile, resolvedNotePath);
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
          await this.storage.saveAnnotatedImage(
            updated,
            loaded.baseImage,
            'annotated-copy',
            file,
            activeMdPath,
            loaded.originalImage
          );
        }
        new Notice('Saved OCR transcript.');
      },
      onInsertIntoNote: async (text) => {
        await this.storage.insertPlainTextInNote(text, activeMdPath, file);
      },
      onCloseCallback: () => loaded.dispose(),
    }).open();
  }

  registerModal(modal: CloverInkModal): void {
    this.activeModals.add(modal);
  }

  unregisterModal(modal: CloverInkModal): void {
    this.activeModals.delete(modal);
  }

  notifyOpenEditorsToolbarChanged(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLOVERINK);
    for (const leaf of leaves) {
      if (leaf.view instanceof CloverInkView) {
        leaf.view.refreshToolbar();
      }
    }
    for (const modal of this.activeModals) {
      modal.refreshToolbar();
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
    } else {
      const validPenTypes = new Set(['ink', 'ballpoint', 'pencil', 'highlighter']);
      this.settings.penPresets = this.settings.penPresets.map((p) => {
        const penType = validPenTypes.has(p.penType) ? p.penType : 'ink';
        return {
          ...p,
          penType,
          tool: penType === 'highlighter' ? 'highlighter' : 'pen',
        };
      });
    }
    if (
      typeof this.settings.pastedImageMaxDimension !== 'number' ||
      !Number.isFinite(this.settings.pastedImageMaxDimension) ||
      this.settings.pastedImageMaxDimension < 0
    ) {
      this.settings.pastedImageMaxDimension = DEFAULT_SETTINGS.pastedImageMaxDimension;
    }
    if (
      this.settings.scribbleSensitivity !== 'strict' &&
      this.settings.scribbleSensitivity !== 'balanced'
    ) {
      this.settings.scribbleSensitivity = DEFAULT_SETTINGS.scribbleSensitivity;
    }
    this.settings.toolbarItems = normalizeToolbarItems(saved?.toolbarItems);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.notifyOpenEditorsToolbarChanged();
  }
}
