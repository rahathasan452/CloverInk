import { ItemView, TFile, ViewStateResult, WorkspaceLeaf } from 'obsidian';
import type CloverInkPlugin from '../main';
import { createEmptyDocument } from '../types';
import { CloverCanvasEditor } from './CloverCanvasEditor';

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

  constructor(leaf: WorkspaceLeaf, plugin: CloverInkPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_CLOVERINK;
  }

  getDisplayText(): string {
    if (this.filePath) {
      const name = this.filePath.split('/').pop() || this.filePath;
      return `CloverInk: ${name}`;
    }
    return 'CloverInk Note';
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
    await this.mountEditor();
  }

  async mountEditor(): Promise<void> {
    this.editor?.destroy();
    this.editor = null;

    let file: TFile | null = null;
    if (this.filePath) {
      file = this.app.vault.getFileByPath(this.filePath);
    }

    if (file) {
      const loaded = await this.plugin.storage.loadFromFile(file);
      this.kind = loaded.doc.kind;
      this.editor = new CloverCanvasEditor({
        app: this.app,
        containerEl: this.contentEl,
        doc: loaded.doc,
        baseImage: loaded.baseImage,
        targetFile: file,
        sourceNotePath: this.sourceNotePath,
        settings: this.plugin.settings,
        storage: this.plugin.storage,
        disposeImage: loaded.dispose,
        onSaveSettings: () => this.plugin.saveSettings(),
        onSaved: (savedFile) => {
          this.filePath = savedFile.path;
          this.refreshTabHeader();
        },
        onCloseRequest: () => {
          this.leaf.detach();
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
          this.filePath = savedFile.path;
          this.refreshTabHeader();
        },
        onCloseRequest: () => {
          this.leaf.detach();
        },
      });
    }
  }

  openOcrModal(): void {
    this.editor?.openOcrModal();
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
    this.editor?.destroy();
    this.editor = null;
  }
}
