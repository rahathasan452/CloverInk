import { App, Modal, Notice, TFile } from 'obsidian';
import type CloverInkPlugin from '../main';
import { createEmptyDocument } from '../types';
import { CloverCanvasEditor } from './CloverCanvasEditor';
import { UnsavedChangesModal } from './UnsavedChangesModal';

export class CloverInkModal extends Modal {
  private plugin: CloverInkPlugin;
  private targetFile: TFile | null;
  private sourceNotePath?: string;
  private editor: CloverCanvasEditor | null = null;
  private closed = false;
  private discardOnClose = false;

  constructor(
    app: App,
    plugin: CloverInkPlugin,
    targetFile: TFile | null,
    sourceNotePath?: string
  ) {
    super(app);
    this.plugin = plugin;
    this.targetFile = targetFile;
    this.sourceNotePath = sourceNotePath;
  }

  private requestClose(): void {
    if (this.editor?.isDirty()) {
      new UnsavedChangesModal({
        app: this.app,
        onSaveAndClose: async () => {
          await this.editor?.saveNow();
          if (!this.editor?.isDirty()) {
            this.close();
          }
        },
        onDiscard: () => {
          this.discardOnClose = true;
          this.close();
        },
      }).open();
      return;
    }
    this.close();
  }

  async onOpen(): Promise<void> {
    this.closed = false;
    this.discardOnClose = false;
    this.plugin.registerModal(this);
    this.modalEl.addClass('cloverink-modal-container');
    this.contentEl.empty();
    this.scope.register([], 'Escape', () => {
      this.requestClose();
      return false;
    });

    if (this.targetFile) {
      try {
        const loaded = await this.plugin.storage.loadFromFile(this.targetFile);
        if (this.closed) {
          loaded.dispose();
          return;
        }
        this.editor = new CloverCanvasEditor({
          app: this.app,
          containerEl: this.contentEl,
          doc: loaded.doc,
          baseImage: loaded.baseImage,
          originalImage: loaded.originalImage,
          targetFile: this.targetFile,
          sourceNotePath: this.sourceNotePath,
          settings: this.plugin.settings,
          storage: this.plugin.storage,
          disposeImage: loaded.dispose,
          onSaveSettings: () => this.plugin.saveSettings(),
          onSaved: (savedFile) => {
            this.targetFile = savedFile;
          },
          onCloseRequest: () => {
            this.requestClose();
          },
        });
      } catch (err) {
        new Notice(
          `Failed to open file: ${err instanceof Error ? err.message : String(err)}`
        );
        this.close();
      }
    } else {
      const doc = createEmptyDocument(
        'note',
        1200,
        900,
        this.plugin.settings.defaultAdaptToTheme,
        this.plugin.settings.defaultPaperTemplate,
        this.plugin.settings.defaultExportTemplate
      );
      this.editor = new CloverCanvasEditor({
        app: this.app,
        containerEl: this.contentEl,
        doc,
        baseImage: null,
        targetFile: null,
        sourceNotePath: this.sourceNotePath,
        settings: this.plugin.settings,
        storage: this.plugin.storage,
        onSaveSettings: () => this.plugin.saveSettings(),
        onSaved: (savedFile) => {
          this.targetFile = savedFile;
        },
        onCloseRequest: () => {
          this.requestClose();
        },
      });
    }
  }

  refreshToolbar(): void {
    this.editor?.refreshFromSettings();
  }

  onClose(): void {
    this.closed = true;
    this.plugin.unregisterModal(this);
    const editor = this.editor;
    this.editor = null;
    if (editor && !this.discardOnClose && editor.isDirty()) {
      void editor.saveNow().finally(() => {
        editor.destroy();
        this.contentEl.empty();
      });
      return;
    }
    editor?.destroy();
    this.contentEl.empty();
  }
}
