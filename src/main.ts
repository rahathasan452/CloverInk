import { Notice, Plugin, TAbstractFile, TFile } from 'obsidian';
import { CloverInkSettingTab } from './settings';
import { VaultStorageService } from './storage/vaultStorage';
import { CloverInkSettings, DEFAULT_SETTINGS, OpenMode, createEmptyDocument } from './types';
import { CloverInkModal } from './ui/CloverInkModal';
import { CloverInkView, VIEW_TYPE_CLOVERINK } from './ui/CloverInkView';
import { ImageOverlayManager } from './ui/ImageOverlayManager';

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
    this.app.workspace.revealLeaf(leaf);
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

  onunload(): void {
    this.overlayManager?.destroy();
  }

  async loadSettings(): Promise<void> {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
