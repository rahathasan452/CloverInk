import { App, Modal } from 'obsidian';

export interface UnsavedChangesModalOptions {
  app: App;
  onSaveAndClose: () => Promise<void>;
  onDiscard: () => void;
}

export class UnsavedChangesModal extends Modal {
  private opts: UnsavedChangesModalOptions;

  constructor(opts: UnsavedChangesModalOptions) {
    super(opts.app);
    this.opts = opts;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-unsaved-modal');

    contentEl.createEl('h3', { text: 'Unsaved changes' });
    contentEl.createEl('p', {
      text: 'You have unsaved ink strokes or annotations. Save before closing?',
      cls: 'cloverink-ocr-desc',
    });

    const footer = contentEl.createDiv({ cls: 'cloverink-save-footer' });

    const discardBtn = footer.createEl('button', {
      text: 'Discard changes',
      cls: 'mod-warning cloverink-restore-btn',
    });
    discardBtn.addEventListener('click', () => {
      this.close();
      this.opts.onDiscard();
    });

    const cancelBtn = footer.createEl('button', { text: 'Cancel' });
    cancelBtn.addEventListener('click', () => {
      this.close();
    });

    const saveBtn = footer.createEl('button', {
      text: 'Save and close',
      cls: 'mod-cta',
    });
    saveBtn.addEventListener('click', () => {
      void (async () => {
        saveBtn.disabled = true;
        try {
          await this.opts.onSaveAndClose();
          this.close();
        } finally {
          saveBtn.disabled = false;
        }
      })();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
