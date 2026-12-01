import { App, Modal } from 'obsidian';
import {
  ClipboardImageData,
  extractImageFromDataTransfer,
  hasPotentialClipboardImage,
  imageElementToPngBuffer,
  readImageFromSystemClipboard,
} from '../storage/clipboardImage';

export interface ClipboardPasteModalOptions {
  app: App;
  openInEditor: boolean;
  onImageCaptured: (data: ClipboardImageData) => Promise<void>;
}

export class ClipboardPasteModal extends Modal {
  private opts: ClipboardPasteModalOptions;
  private pasteZone!: HTMLElement;
  private statusEl!: HTMLElement;
  private observer: MutationObserver | null = null;
  private handled = false;

  constructor(opts: ClipboardPasteModalOptions) {
    super(opts.app);
    this.opts = opts;
  }

  private async handleCaptured(data: ClipboardImageData): Promise<void> {
    if (this.handled) return;
    this.handled = true;
    this.close();
    await this.opts.onImageCaptured(data);
  }

  private async scanInsertedImages(): Promise<boolean> {
    const imgs = this.pasteZone.querySelectorAll('img');
    for (const img of Array.from(imgs)) {
      if (img.instanceOf(HTMLImageElement)) {
        const data = await imageElementToPngBuffer(img);
        if (data) {
          await this.handleCaptured(data);
          return true;
        }
      }
    }
    return false;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-paste-modal');

    contentEl.createEl('h3', {
      text: this.opts.openInEditor
        ? 'Paste clipboard image to annotate'
        : 'Paste clipboard image into note',
    });
    contentEl.createEl('p', {
      text: 'Tap inside the box below and choose Paste, Ctrl+V, or tap an image from your keyboard clipboard (Samsung Keyboard / Gboard).',
      cls: 'cloverink-paste-desc',
    });

    this.pasteZone = contentEl.createDiv({
      cls: 'cloverink-paste-zone',
      attr: {
        contenteditable: 'true',
        role: 'textbox',
        'aria-label': 'Paste clipboard image here',
      },
    });
    this.pasteZone.createSpan({
      text: 'Tap here to paste image...',
      cls: 'cloverink-paste-placeholder',
    });

    this.statusEl = contentEl.createDiv({ cls: 'cloverink-ocr-status' });

    this.pasteZone.addEventListener('paste', (e) => {
      const dt = e.clipboardData;
      if (hasPotentialClipboardImage(dt)) {
        e.preventDefault();
        void (async () => {
          const data = await extractImageFromDataTransfer(dt);
          if (data) {
            await this.handleCaptured(data);
          } else if (!this.handled) {
            this.statusEl.setText(
              'Could not decode pasted image. Try picking an image or tapping it from your keyboard clipboard.'
            );
          }
        })();
        return;
      }
      // Some Android IMEs insert an <img> element directly into the editable box after paste
      window.requestAnimationFrame(() => {
        void this.scanInsertedImages().then((found) => {
          if (!found && !this.handled) {
            this.statusEl.setText(
              'No image detected in paste. Try tapping the image in your keyboard clipboard or picking a file.'
            );
          }
        });
      });
    });

    this.pasteZone.addEventListener('input', () => {
      void this.scanInsertedImages();
    });

    this.observer = new MutationObserver(() => {
      void this.scanInsertedImages();
    });
    this.observer.observe(this.pasteZone, { childList: true, subtree: true });

    const footer = contentEl.createDiv({ cls: 'cloverink-ocr-footer' });

    const retryBtn = footer.createEl('button', {
      text: 'Read clipboard',
      cls: 'mod-cta',
      attr: { type: 'button' },
    });
    retryBtn.addEventListener('click', () => {
      void (async () => {
        retryBtn.disabled = true;
        this.statusEl.setText('Reading clipboard...');
        try {
          const data = await readImageFromSystemClipboard();
          if (data) {
            await this.handleCaptured(data);
            return;
          }
          this.statusEl.setText(
            'Android WebView blocked direct clipboard read. Tap the box above and use Keyboard Clipboard or long-press Paste.'
          );
        } finally {
          retryBtn.disabled = false;
        }
      })();
    });

    const fileInput = contentEl.createEl('input', {
      type: 'file',
      cls: 'cloverink-hidden-input',
      attr: { accept: 'image/*', 'aria-label': 'Choose image file' },
    });
    fileInput.addEventListener('change', () => {
      void (async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        const mime = file.type.startsWith('image/') ? file.type : 'image/png';
        await this.handleCaptured({ buffer: await file.arrayBuffer(), mimeType: mime });
      })();
    });

    const pickBtn = footer.createEl('button', {
      text: 'Choose image',
      attr: { type: 'button' },
    });
    pickBtn.addEventListener('click', () => {
      fileInput.click();
    });

    const cancelBtn = footer.createEl('button', {
      text: 'Cancel',
      attr: { type: 'button' },
    });
    cancelBtn.addEventListener('click', () => {
      this.close();
    });

    window.setTimeout(() => {
      if (!this.handled) {
        this.pasteZone.focus();
      }
    }, 60);
  }

  onClose(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.contentEl.empty();
  }
}
