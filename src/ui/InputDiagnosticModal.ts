import { App, Modal, Notice, Platform } from 'obsidian';
import {
  detectImageMimeFromBytes,
  snapshotDataTransfer,
} from '../storage/clipboardImage';

function bytesToHexPrefix(buf: ArrayBuffer, maxBytes = 12): string {
  const view = new Uint8Array(buf, 0, Math.min(buf.byteLength, maxBytes));
  const hex: string[] = [];
  for (let i = 0; i < view.length; i++) {
    hex.push(view[i].toString(16).padStart(2, '0'));
  }
  return hex.join(' ');
}

function clipText(raw: string, maxLen = 120): string {
  const single = raw.replace(/\r?\n/g, '\\n');
  if (single.length <= maxLen) return single;
  return `${single.slice(0, maxLen)}... (${raw.length} chars)`;
}

export class InputDiagnosticModal extends Modal {
  private statusBadgeEl!: HTMLElement;
  private telemetryEl!: HTMLElement;
  private logAreaEl!: HTMLTextAreaElement;
  private lines: string[] = [];
  private penDetected = false;
  private sideButtonSignals: string[] = [];
  private lastMoveSig = '';
  private lastMoveLogAt = 0;

  private boundKeyDown: ((e: KeyboardEvent) => void) | null = null;
  private boundKeyUp: ((e: KeyboardEvent) => void) | null = null;

  constructor(app: App) {
    super(app);
  }

  private appendLog(line: string): void {
    const stamp = new Date().toISOString().slice(11, 23);
    this.lines.push(`[${stamp}] ${line}`);
    if (this.lines.length > 100) {
      this.lines = this.lines.slice(-100);
    }
    if (this.logAreaEl) {
      this.logAreaEl.value = this.lines.join('\n');
      this.logAreaEl.scrollTop = this.logAreaEl.scrollHeight;
    }
  }

  private recordSideButtonSignal(label: string): void {
    if (!this.sideButtonSignals.includes(label)) {
      this.sideButtonSignals.push(label);
    }
  }

  private updateTelemetry(e: PointerEvent): void {
    if (e.pointerType === 'pen') {
      this.penDetected = true;
      this.statusBadgeEl.setText('S-Pen detected (pointerType: pen)');
      this.statusBadgeEl.removeClass('cloverink-diag-badge-idle');
      this.statusBadgeEl.addClass('cloverink-diag-badge-ok');
    } else if (!this.penDetected) {
      this.statusBadgeEl.setText(`Input detected: ${e.pointerType || 'unknown'} (try touching with S-Pen)`);
    }

    if (e.button !== 0 || (e.buttons & ~1) !== 0) {
      this.recordSideButtonSignal(
        `${e.type}(type=${e.pointerType},btn=${e.button},btns=${e.buttons})`
      );
    }

    const sideText =
      this.sideButtonSignals.length > 0
        ? `YES (${this.sideButtonSignals.join(', ')})`
        : 'none yet';

    this.telemetryEl.setText(
      `type: ${e.pointerType} | button: ${e.button} | buttons: ${e.buttons} | pressure: ${e.pressure.toFixed(2)} | tilt: ${e.tiltX},${e.tiltY} | side-button: ${sideText}`
    );
  }

  private formatPointerEvent(e: PointerEvent): string {
    return `${e.type} type=${e.pointerType} btn=${e.button} btns=${e.buttons} p=${e.pressure.toFixed(2)} tilt=${e.tiltX},${e.tiltY} primary=${e.isPrimary}`;
  }

  private inspectTransferEvent(eventName: string, dt: DataTransfer | null): void {
    const snap = snapshotDataTransfer(dt);
    this.appendLog(
      `${eventName}: types=[${snap.types.join(', ')}] files=${snap.files.length} plain="${clipText(snap.plain, 90)}"`
    );
    if (snap.html) {
      this.appendLog(`  html="${clipText(snap.html, 140)}"`);
    }
    if (snap.uriList) {
      this.appendLog(`  uri-list="${clipText(snap.uriList, 120)}"`);
    }
    if (snap.files.length > 0) {
      void (async () => {
        for (let i = 0; i < snap.files.length; i++) {
          const { file, hintMime } = snap.files[i];
          try {
            const buf = await file.arrayBuffer();
            const magic = detectImageMimeFromBytes(buf);
            const hex = bytesToHexPrefix(buf, 12);
            this.appendLog(
              `  file[${i}]: name="${file.name}" type="${file.type}" hint="${hintMime}" size=${file.size} magic=${magic || 'none'} hex=${hex}`
            );
          } catch (err) {
            this.appendLog(
              `  file[${i}]: name="${file.name}" read-error=${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      })();
    }
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-diag-modal');

    contentEl.createEl('h3', { text: 'CloverInk S-Pen & clipboard verifier' });
    contentEl.createEl('p', {
      text: 'Verify what pointer events your S-Pen (and side button) emit inside Obsidian, and inspect what your tablet puts on the clipboard when copying a screenshot.',
      cls: 'cloverink-paste-desc',
    });

    this.statusBadgeEl = contentEl.createDiv({
      text: 'Waiting for S-Pen or touch input...',
      cls: 'cloverink-diag-badge cloverink-diag-badge-idle',
    });

    this.telemetryEl = contentEl.createDiv({
      text: 'type: - | button: - | buttons: - | pressure: - | tilt: -,- | side-button: none yet',
      cls: 'cloverink-diag-telemetry',
    });

    const pad = contentEl.createDiv({
      cls: 'cloverink-diag-pad',
      attr: {
        role: 'region',
        'aria-label': 'S-Pen verification pad',
      },
    });
    pad.createDiv({
      text: 'S-Pen test pad: 1) Hover S-Pen here  2) Click side button while hovering  3) Hold side button & touch pad  4) Touch with finger',
      cls: 'cloverink-diag-pad-hint',
    });

    pad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.updateTelemetry(e);
      this.appendLog(this.formatPointerEvent(e));
    });

    pad.addEventListener('pointermove', (e) => {
      this.updateTelemetry(e);
      const inContact = e.pressure > 0 || (e.buttons & 1) !== 0;
      const sig = `${e.pointerType}|${e.button}|${e.buttons}|${inContact ? 1 : 0}`;
      const now = Date.now();
      const hasExtraButton = (e.buttons & ~1) !== 0;
      if (sig !== this.lastMoveSig || (hasExtraButton && now - this.lastMoveLogAt > 400)) {
        this.lastMoveSig = sig;
        this.lastMoveLogAt = now;
        this.appendLog(this.formatPointerEvent(e));
      }
    });

    pad.addEventListener('pointerup', (e) => {
      this.updateTelemetry(e);
      this.appendLog(this.formatPointerEvent(e));
    });

    pad.addEventListener('pointercancel', (e) => {
      this.updateTelemetry(e);
      this.appendLog(this.formatPointerEvent(e));
    });

    pad.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.recordSideButtonSignal(`contextmenu(btn=${e.button})`);
      this.appendLog(`contextmenu btn=${e.button} btns=${e.buttons}`);
    });

    pad.addEventListener('auxclick', (e) => {
      e.preventDefault();
      this.recordSideButtonSignal(`auxclick(btn=${e.button})`);
      this.appendLog(`auxclick btn=${e.button} btns=${e.buttons}`);
    });

    this.boundKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return;
      this.recordSideButtonSignal(`keydown(${e.key})`);
      this.appendLog(`keydown key="${e.key}" code="${e.code}"`);
    };
    this.boundKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return;
      this.appendLog(`keyup key="${e.key}" code="${e.code}"`);
    };
    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);

    contentEl.createDiv({
      text: 'Clipboard / screenshot inspector (paste a copied screenshot here):',
      cls: 'cloverink-diag-section-label',
    });

    const pasteBox = contentEl.createDiv({
      cls: 'cloverink-diag-paste-box',
      attr: {
        contenteditable: 'true',
        role: 'textbox',
        'aria-label': 'Clipboard diagnostic paste area',
      },
    });
    pasteBox.createSpan({
      text: 'Tap here & paste screenshot (try both long-press Paste and Samsung Keyboard clipboard)...',
      cls: 'cloverink-paste-placeholder',
    });

    pasteBox.addEventListener('paste', (e) => {
      this.inspectTransferEvent('paste', e.clipboardData);
    });

    pasteBox.addEventListener('beforeinput', (e) => {
      if (e.dataTransfer) {
        this.inspectTransferEvent(`beforeinput(${e.inputType})`, e.dataTransfer);
      } else if (e.inputType.includes('Paste') || e.inputType.includes('Replacement')) {
        this.appendLog(`beforeinput(${e.inputType}): dataTransfer=null data="${clipText(e.data || '', 80)}"`);
      }
    });

    this.logAreaEl = contentEl.createEl('textarea', {
      cls: 'cloverink-diag-log',
      attr: {
        readonly: 'true',
        rows: '8',
        'aria-label': 'Diagnostic event log',
      },
    });

    this.appendLog(
      `Env: mobile=${Platform.isMobile} android=${Platform.isAndroidApp} ios=${Platform.isIosApp} ua="${clipText(navigator.userAgent, 100)}"`
    );

    const footer = contentEl.createDiv({ cls: 'cloverink-ocr-footer' });

    const inspectApiBtn = footer.createEl('button', {
      text: 'Inspect Clipboard API',
      attr: { type: 'button' },
    });
    inspectApiBtn.addEventListener('click', () => {
      void (async () => {
        if (!navigator.clipboard?.read) {
          this.appendLog('clipboard.read(): not available in this WebView');
          return;
        }
        try {
          const items = await navigator.clipboard.read();
          this.appendLog(`clipboard.read(): ${items.length} item(s)`);
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            this.appendLog(`  item[${i}].types=[${item.types.join(', ')}]`);
            for (const t of item.types) {
              try {
                const blob = await item.getType(t);
                if (t.startsWith('text/')) {
                  this.appendLog(`    ${t}="${clipText(await blob.text(), 110)}"`);
                } else {
                  const buf = await blob.arrayBuffer();
                  this.appendLog(
                    `    ${t} size=${blob.size} magic=${detectImageMimeFromBytes(buf) || 'none'} hex=${bytesToHexPrefix(buf, 12)}`
                  );
                }
              } catch (err) {
                this.appendLog(
                  `    ${t} error=${err instanceof Error ? err.message : String(err)}`
                );
              }
            }
          }
        } catch (err) {
          this.appendLog(
            `clipboard.read() blocked: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`
          );
        }
      })();
    });

    const copyBtn = footer.createEl('button', {
      text: 'Copy log',
      cls: 'mod-cta',
      attr: { type: 'button' },
    });
    copyBtn.addEventListener('click', () => {
      void (async () => {
        try {
          await navigator.clipboard.writeText(this.lines.join('\n'));
          new Notice('Copied diagnostic log to clipboard.');
        } catch {
          this.logAreaEl.select();
          new Notice('Select and copy the log text above.');
        }
      })();
    });

    const clearBtn = footer.createEl('button', {
      text: 'Clear',
      attr: { type: 'button' },
    });
    clearBtn.addEventListener('click', () => {
      this.lines = [];
      this.sideButtonSignals = [];
      this.logAreaEl.value = '';
      pasteBox.empty();
      pasteBox.createSpan({
        text: 'Tap here & paste screenshot (try both long-press Paste and Samsung Keyboard clipboard)...',
        cls: 'cloverink-paste-placeholder',
      });
    });

    const closeBtn = footer.createEl('button', {
      text: 'Close',
      attr: { type: 'button' },
    });
    closeBtn.addEventListener('click', () => {
      this.close();
    });
  }

  onClose(): void {
    if (this.boundKeyDown) {
      window.removeEventListener('keydown', this.boundKeyDown);
      this.boundKeyDown = null;
    }
    if (this.boundKeyUp) {
      window.removeEventListener('keyup', this.boundKeyUp);
      this.boundKeyUp = null;
    }
    this.contentEl.empty();
  }
}
