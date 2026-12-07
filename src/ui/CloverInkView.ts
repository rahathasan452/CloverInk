import { ItemView, Notice, TFile, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import type CloverInkPlugin from '../main';
import { createEmptyDocument } from '../types';
import { CloverCanvasEditor } from './CloverCanvasEditor';
import { UnsavedChangesModal } from './UnsavedChangesModal';

export const VIEW_TYPE_CLOVERINK = 'cloverink-editor-view';

export interface CloverInkViewState extends Record<string, unknown> {
  filePath?: string;
  sourceNotePath?: string;
  kind?: 'note' | 'image-annotation';
}

export class CloverInkView extends ItemView {
  plugin: CloverInkPlugin;
  private editor: CloverCanvasEditor | null = null;
  private filePath?: string;
  private sourceNotePath?: string;
  private kind: 'note' | 'image-annotation' = 'note';
  private mountSeq = 0;
  private hasMountedFromState = false;
  private dirty = false;
  private discardOnClose = false;

  constructor(leaf: WorkspaceLeaf, plugin: CloverInkPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_CLOVERINK;
  }

  getDisplayText(): string {
    const prefix = this.dirty ? '• ' : '';
    if (this.filePath) {
      const name = this.filePath.split('/').pop() || this.filePath;
      return `${prefix}CloverInk: ${name}`;
    }
    return `${prefix}CloverInk Note`;
  }

  getIcon(): string {
    return 'pen-tool';
  }

  private refreshTabHeader(): void {
    const leafWithHeader = this.leaf as WorkspaceLeaf & { updateHeader?: () => void };
    leafWithHeader.updateHeader?.();
    this.app.workspace.requestSaveLayout();
  }

  async setState(state: CloverInkViewState, result: ViewStateResult): Promise<void> {
    this.filePath = state.filePath;
    this.sourceNotePath = state.sourceNotePath;
    this.kind = state.kind || (state.filePath ? 'image-annotation' : 'note');
    this.hasMountedFromState = true;
    await super.setState(state, result);
    await this.mountEditor();
  }

  getState(): CloverInkViewState {
    return {
      filePath: this.filePath,
      sourceNotePath: this.sourceNotePath,
      kind: this.kind,
    };
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass('cloverink-view-container');
    if (!this.hasMountedFromState && !this.editor) {
      await this.mountEditor();
    }
  }

  private requestClose(): void {
    if (this.editor?.isDirty()) {
      new UnsavedChangesModal({
        app: this.app,
        onSaveAndClose: async () => {
          await this.editor?.saveNow();
          if (!this.editor?.isDirty()) {
            this.leaf.detach();
          }
        },
        onDiscard: () => {
          this.discardOnClose = true;
          this.leaf.detach();
        },
      }).open();
      return;
    }
    this.leaf.detach();
  }

  async mountEditor(): Promise<void> {
    const seq = ++this.mountSeq;
    this.editor?.destroy();
    this.editor = null;
    this.dirty = false;
    this.discardOnClose = false;

    let file: TFile | null = null;
    if (this.filePath) {
      file = this.app.vault.getFileByPath(this.filePath);
    }

    if (file) {
      let loaded;
      try {
        loaded = await this.plugin.storage.loadFromFile(file);
      } catch (err) {
        new Notice(
          `Failed to load file: ${err instanceof Error ? err.message : String(err)}`
        );
        return;
      }
      if (seq !== this.mountSeq) {
        loaded.dispose();
        return;
      }
      this.kind = loaded.doc.kind;
      this.editor = new CloverCanvasEditor({
        app: this.app,
        containerEl: this.contentEl,
        doc: loaded.doc,
        baseImage: loaded.baseImage,
        originalImage: loaded.originalImage,
        targetFile: file,
        sourceNotePath: this.sourceNotePath,
        settings: this.plugin.settings,
        storage: this.plugin.storage,
        disposeImage: loaded.dispose,
        onSaveSettings: () => this.plugin.saveSettings(),
        onDirtyChange: (isDirty) => {
          this.dirty = isDirty;
          this.refreshTabHeader();
        },
        onSaved: (savedFile) => {
          this.filePath = savedFile.path;
          this.dirty = false;
          this.refreshTabHeader();
        },
        onCloseRequest: () => {
          this.requestClose();
        },
      });
    } else {
      if (seq !== this.mountSeq) return;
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
        onDirtyChange: (isDirty) => {
          this.dirty = isDirty;
          this.refreshTabHeader();
        },
        onSaved: (savedFile) => {
          this.filePath = savedFile.path;
          this.dirty = false;
          this.refreshTabHeader();
        },
        onCloseRequest: () => {
          this.requestClose();
        },
      });
    }
  }

  openOcrModal(): void {
    this.editor?.openOcrModal();
  }

  refreshToolbar(): void {
    this.editor?.refreshFromSettings();
  }

  updateRenamedSourcePath(oldPath: string, newPath: string): void {
    if (this.filePath === oldPath) {
      this.filePath = newPath;
      this.refreshTabHeader();
    }
    if (this.editor && this.editor.getDocument().sourceImagePath === oldPath) {
      this.editor.updateSourceImagePath(newPath);
    }
  }

  async onClose(): Promise<void> {
    this.mountSeq++;
    const editor = this.editor;
    this.editor = null;
    if (editor) {
      if (!this.discardOnClose && editor.isDirty()) {
        await editor.saveNow();
      }
      editor.destroy();
    }
  }
}
