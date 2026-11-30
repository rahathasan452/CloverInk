import { App, Modal, TFile } from 'obsidian';
import type CloverInkPlugin from '../main';
import { createEmptyDocument } from '../types';
import { CloverCanvasEditor } from './CloverCanvasEditor';
import { UnsavedChangesModal } from './UnsavedChangesModal';

export class CloverInkModal extends Modal {
  private plugin: CloverInkPlugin;
  private targetFile: TFile | null;
  private sourceNotePath?: string;
  private editor: CloverCanvasEditor | null = null;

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
          this.close();
        },
      }).open();
      return;
    }
    this.close();
  }

  async onOpen(): Promise<void> {
    this.modalEl.addClass('cloverink-modal-container');
    this.contentEl.empty();

    if (this.targetFile) {
      const loaded = await this.plugin.storage.loadFromFile(this.targetFile);
      this.editor = new CloverCanvasEditor({
        app: this.app,
        containerEl: this.contentEl,
        doc: loaded.doc,
        baseImage: loaded.baseImage,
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

  onClose(): void {
    this.editor?.destroy();
    this.editor = null;
    this.contentEl.empty();
  }
}
