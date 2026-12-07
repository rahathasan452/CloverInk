import { App, Modal } from 'obsidian';

export interface ConfirmActionOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export class ConfirmActionModal extends Modal {
  private readonly opts: ConfirmActionOptions;
  private resolved = false;
  private resolver: (confirmed: boolean) => void = () => {};

  constructor(app: App, opts: ConfirmActionOptions) {
    super(app);
    this.opts = opts;
  }

  public waitForResult(): Promise<boolean> {
    return new Promise((resolve) => {
      this.resolver = resolve;
      this.open();
    });
  }

  private settle(confirmed: boolean): void {
    if (this.resolved) return;
    this.resolved = true;
    this.resolver(confirmed);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-unsaved-modal');

    contentEl.createEl('h3', { text: this.opts.title });
    contentEl.createEl('p', {
      text: this.opts.message,
      cls: 'cloverink-ocr-desc',
    });

    const footer = contentEl.createDiv({ cls: 'cloverink-save-footer' });

    const cancelBtn = footer.createEl('button', {
      text: this.opts.cancelLabel || 'Cancel',
    });
    cancelBtn.addEventListener('click', () => {
      this.settle(false);
      this.close();
    });

    const confirmBtn = footer.createEl('button', {
      text: this.opts.confirmLabel || 'Confirm',
      cls: this.opts.danger ? 'mod-warning' : 'mod-cta',
    });
    confirmBtn.addEventListener('click', () => {
      this.settle(true);
      this.close();
    });
  }

  onClose(): void {
    this.contentEl.empty();
    this.settle(false);
  }
}
