import { App, Modal, Notice } from 'obsidian';

export interface OcrResultModalOptions {
  app: App;
  initialText: string;
  canRunOcr: boolean;
  autoRunOnOpen: boolean;
  onRunOcr: (onProgress: (msg: string) => void) => Promise<string>;
  onSaveTranscript: (text: string) => Promise<void>;
  onInsertIntoNote?: (text: string) => Promise<void>;
  onCloseCallback?: () => void;
}

export class OcrResultModal extends Modal {
  private opts: OcrResultModalOptions;
  private textarea!: HTMLTextAreaElement;
  private statusEl!: HTMLElement;
  private runBtn!: HTMLButtonElement;
  private running = false;
  private closed = false;

  constructor(opts: OcrResultModalOptions) {
    super(opts.app);
    this.opts = opts;
  }

  onOpen(): void {
    this.closed = false;
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-ocr-modal');

    contentEl.createEl('h3', { text: 'OCR text recognition (image and handwriting)' });
    contentEl.createEl('p', {
      text: 'Recognized text can be inserted directly under the image in your Markdown note or saved as a hidden %% search comment beneath the embed.',
      cls: 'cloverink-ocr-desc',
    });

    this.statusEl = contentEl.createDiv({ cls: 'cloverink-ocr-status' });

    this.textarea = contentEl.createEl('textarea', {
      cls: 'cloverink-ocr-textarea',
      attr: {
        rows: '10',
        placeholder: 'Recognized or manually typed handwriting transcript...',
      },
    });
    this.textarea.value = this.opts.initialText;

    const footer = contentEl.createDiv({ cls: 'cloverink-ocr-footer' });

    this.runBtn = footer.createEl('button', {
      text: this.opts.initialText ? 'Re-run OCR' : 'Run OCR',
    });
    if (!this.opts.canRunOcr) {
      this.runBtn.setText('OCR provider not configured');
      this.runBtn.disabled = true;
    }
    this.runBtn.addEventListener('click', () => {
      void this.executeOcr();
    });

    const copyBtn = footer.createEl('button', { text: 'Copy text' });
    copyBtn.addEventListener('click', () => {
      void (async () => {
        const val = this.textarea.value.trim();
        if (!val) {
          new Notice('No text to copy.');
          return;
        }
        await navigator.clipboard.writeText(val);
        new Notice('Copied transcript to clipboard.');
      })();
    });

    if (this.opts.onInsertIntoNote) {
      const insertBtn = footer.createEl('button', { text: 'Insert under image in note' });
      insertBtn.addEventListener('click', () => {
        void (async () => {
          const val = this.textarea.value.trim();
          if (!val) {
            new Notice('No text to insert.');
            return;
          }
          await this.opts.onInsertIntoNote?.(val);
          new Notice('Inserted OCR text under image in note.');
        })();
      });
    }

    const saveBtn = footer.createEl('button', {
      text: 'Save hidden search comment',
      cls: 'mod-cta',
    });
    saveBtn.addEventListener('click', () => {
      void (async () => {
        saveBtn.disabled = true;
        try {
          await this.opts.onSaveTranscript(this.textarea.value.trim());
          this.close();
        } finally {
          saveBtn.disabled = false;
        }
      })();
    });

    if (this.opts.autoRunOnOpen && this.opts.canRunOcr) {
      void this.executeOcr();
    }
  }

  private async executeOcr(): Promise<void> {
    if (this.running || this.closed) return;
    this.running = true;
    this.runBtn.disabled = true;
    this.statusEl.setText('Recognizing handwriting...');
    try {
      const text = await this.opts.onRunOcr((msg) => {
        if (!this.closed) {
          this.statusEl.setText(msg);
        }
      });
      if (this.closed) return;
      this.textarea.value = text;
      this.statusEl.setText(
        text ? 'Recognition complete. Review and save to search index.' : 'No text detected.'
      );
    } catch (err) {
      if (this.closed) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.statusEl.setText(`OCR failed: ${msg}`);
      new Notice(`OCR failed: ${msg}`);
    } finally {
      this.running = false;
      if (!this.closed) {
        this.runBtn.disabled = !this.opts.canRunOcr;
      }
    }
  }

  onClose(): void {
    this.closed = true;
    this.contentEl.empty();
    this.opts.onCloseCallback?.();
  }
}
