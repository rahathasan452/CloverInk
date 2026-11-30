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

  constructor(opts: OcrResultModalOptions) {
    super(opts.app);
    this.opts = opts;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-ocr-modal');

    contentEl.createEl('h3', { text: 'Handwriting OCR and search transcript' });
    contentEl.createEl('p', {
      text: 'Recognized text is saved inside document metadata and optionally indexed as a hidden %% comment beneath your embed for Obsidian global search.',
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
      const insertBtn = footer.createEl('button', { text: 'Insert as note text' });
      insertBtn.addEventListener('click', () => {
        void (async () => {
          const val = this.textarea.value.trim();
          if (!val) {
            new Notice('No text to insert.');
            return;
          }
          await this.opts.onInsertIntoNote?.(val);
          new Notice('Inserted transcript into note.');
        })();
      });
    }

    const saveBtn = footer.createEl('button', {
      text: 'Save to search index',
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
    if (this.running) return;
    this.running = true;
    this.runBtn.disabled = true;
    this.statusEl.setText('Recognizing handwriting...');
    try {
      const text = await this.opts.onRunOcr((msg) => {
        this.statusEl.setText(msg);
      });
      this.textarea.value = text;
      this.statusEl.setText(
        text ? 'Recognition complete. Review and save to search index.' : 'No text detected.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.statusEl.setText(`OCR failed: ${msg}`);
      new Notice(`OCR failed: ${msg}`);
    } finally {
      this.running = false;
      this.runBtn.disabled = !this.opts.canRunOcr;
    }
  }

  onClose(): void {
    this.contentEl.empty();
    this.opts.onCloseCallback?.();
  }
}
