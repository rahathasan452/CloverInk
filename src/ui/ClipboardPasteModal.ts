import { App, Modal } from 'obsidian';
import {
  ClipboardImageData,
  extractImageFromSnapshot,
  hasPotentialClipboardImage,
  imageElementToPngBuffer,
  isSamsungClipCaptureStub,
  readImageFromSystemClipboard,
  snapshotDataTransfer,
} from '../storage/clipboardImage';

export interface ClipboardPasteModalOptions {
  app: App;
  openInEditor: boolean;
  initialMessage?: string;
  fallbackText?: string;
  onImageCaptured: (data: ClipboardImageData) => Promise<void>;
  onInsertFallbackText?: (text: string) => void;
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

  private handleIncomingDataTransfer(dt: DataTransfer | null, prevent: () => void): void {
    const snapshot = snapshotDataTransfer(dt);
    const hasPotential = hasPotentialClipboardImage(dt);
    const isStub = !hasPotential && isSamsungClipCaptureStub(snapshot.plain);

    if (hasPotential || isStub) {
      prevent();
      void (async () => {
        const extracted =
          (hasPotential ? await extractImageFromSnapshot(snapshot) : null) ||
          (await readImageFromSystemClipboard());
        if (extracted) {
          await this.handleCaptured(extracted);
          return;
        }
        if (!this.handled) {
          this.statusEl.setText(
            isStub
              ? 'Samsung Paste only sent a text label instead of the screenshot image. Tap the screenshot inside your Samsung Keyboard clipboard bar, or tap Choose image.'
              : 'Could not decode pasted image. Tap the screenshot from your keyboard clipboard bar or tap Choose image.'
          );
        }
      })();
      return;
    }

    // Some Android IMEs insert an <img> element directly into the editable box after paste/beforeinput
    window.requestAnimationFrame(() => {
      void this.scanInsertedImages().then((found) => {
        if (!found && !this.handled) {
          const textNow = (this.pasteZone.textContent || '').trim();
          if (isSamsungClipCaptureStub(textNow)) {
            this.statusEl.setText(
              'Samsung Paste only sent a text label instead of the screenshot image. Tap the screenshot inside your Samsung Keyboard clipboard bar, or tap Choose image.'
            );
          } else {
            this.statusEl.setText(
              'No image detected in paste. Tap the image in your keyboard clipboard bar or tap Choose image.'
            );
          }
        }
      });
    });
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
      text: 'Tap inside the box below, then tap the screenshot in your Samsung Keyboard / Gboard clipboard bar, long-press Paste, or press Ctrl+V.',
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
    if (this.opts.initialMessage) {
      this.statusEl.setText(this.opts.initialMessage);
    }

    this.pasteZone.addEventListener('paste', (e) => {
      this.handleIncomingDataTransfer(e.clipboardData, () => e.preventDefault());
    });

    this.pasteZone.addEventListener('beforeinput', (e) => {
      const dt = e.dataTransfer;
      if (dt && (hasPotentialClipboardImage(dt) || isSamsungClipCaptureStub(dt.getData('text/plain')))) {
        this.handleIncomingDataTransfer(dt, () => e.preventDefault());
      }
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
            'Android WebView blocked direct clipboard read. Tap the box above and pick the screenshot from your keyboard clipboard bar, or tap Choose image.'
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

    if (this.opts.fallbackText && this.opts.onInsertFallbackText) {
      const fallbackText = this.opts.fallbackText;
      const insertFallback = this.opts.onInsertFallbackText;
      const textBtn = footer.createEl('button', {
        text: 'Paste as text',
        attr: { type: 'button' },
      });
      textBtn.addEventListener('click', () => {
        this.handled = true;
        this.close();
        insertFallback(fallbackText);
      });
    }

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
