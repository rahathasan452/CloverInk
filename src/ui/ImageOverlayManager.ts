import { App, MarkdownPostProcessorContext, TFile, setIcon, setTooltip } from 'obsidian';
import type CloverInkPlugin from '../main';
import { isAdaptiveCloverSvg } from '../storage/svgCodec';
import { CloverCanvasEditor } from './CloverCanvasEditor';

const SUPPORTED_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'svg']);

interface ActiveInlineSession {
  editor: CloverCanvasEditor;
  hostEl: HTMLElement;
  imgEl: HTMLImageElement | null;
  actionsEl: HTMLElement | null;
  file: TFile;
}

export class ImageOverlayManager {
  private app: App;
  private plugin: CloverInkPlugin;
  private svgAdaptCache = new Map<string, { mtime: number; adaptive: boolean }>();
  private activeInline = new Map<HTMLElement, ActiveInlineSession>();
  private observer: MutationObserver | null = null;
  private scanTimer: number | null = null;
  private readonly instanceId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  private buttonHandlers = new WeakMap<HTMLElement, () => void>();

  constructor(app: App, plugin: CloverInkPlugin) {
    this.app = app;
    this.plugin = plugin;
  }

  register(): void {
    // Reading View
    this.plugin.registerMarkdownPostProcessor(
      (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
        void this.processContainer(el, ctx.sourcePath);
      }
    );

    // Live Preview observer (only re-scan when new image embeds appear)
    this.observer = new MutationObserver((mutations) => {
      let needsScan = false;
      for (const m of mutations) {
        if (m.addedNodes.length === 0) continue;
        for (const node of Array.from(m.addedNodes)) {
          if (!node.instanceOf(HTMLElement)) continue;
          if (node.closest('.cloverink-inline-host') || node.closest('.cloverink-img-actions')) {
            continue;
          }
          if (
            node.hasClass('image-embed') ||
            node.tagName === 'IMG' ||
            node.querySelector('.image-embed, img')
          ) {
            needsScan = true;
            break;
          }
        }
        if (needsScan) break;
      }
      if (!needsScan) return;
      this.scheduleScan();
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    this.registerCaptureEvents();

    this.plugin.registerEvent(
      this.app.workspace.on('active-leaf-change', () => this.scheduleScan())
    );
    this.plugin.registerEvent(
      this.app.workspace.on('layout-change', () => this.scheduleScan())
    );

    this.scanWorkspaceEmbeds();
  }

  private scheduleScan(): void {
    if (this.scanTimer !== null) {
      window.clearTimeout(this.scanTimer);
    }
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      this.scanWorkspaceEmbeds();
    }, 180);
  }

  private getTargetElement(target: EventTarget | null): Element | null {
    if (!target || typeof target !== 'object') return null;
    if ('closest' in target && typeof (target as Element).closest === 'function') {
      return target as Element;
    }
    if ('parentElement' in target) {
      return (target as Node).parentElement;
    }
    return null;
  }

  private registerCaptureEvents(): void {
    const stopInActions = (e: Event, preventDefault = false) => {
      const targetEl = this.getTargetElement(e.target);
      if (targetEl?.closest('.cloverink-img-actions')) {
        if (preventDefault) {
          e.preventDefault();
        }
        e.stopPropagation();
      }
    };

    this.plugin.registerDomEvent(
      document,
      'pointerdown',
      (e) => stopInActions(e),
      { capture: true }
    );
    this.plugin.registerDomEvent(
      document,
      'mousedown',
      (e) => stopInActions(e, true),
      { capture: true }
    );
    this.plugin.registerDomEvent(
      document,
      'pointerup',
      (e) => stopInActions(e),
      { capture: true }
    );
    this.plugin.registerDomEvent(
      document,
      'mouseup',
      (e) => stopInActions(e),
      { capture: true }
    );
    this.plugin.registerDomEvent(
      document,
      'dblclick',
      (e) => stopInActions(e, true),
      { capture: true }
    );
    this.plugin.registerDomEvent(
      document,
      'click',
      (e) => {
        const targetEl = this.getTargetElement(e.target);
        const btn = targetEl?.closest('.cloverink-img-btn');
        if (!btn || !btn.instanceOf(HTMLElement)) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const handler = this.buttonHandlers.get(btn);
        if (handler) {
          handler();
          return;
        }

        const embedEl = btn.closest('.image-embed, .cloverink-embed-host');
        if (!embedEl || !embedEl.instanceOf(HTMLElement)) return;
        const sourcePath = this.app.workspace.getActiveFile()?.path || '';
        const srcAttr = embedEl.getAttribute('src') || '';
        const imgEl = embedEl.querySelector('img');
        const resolved =
          this.resolveImageFile(srcAttr, sourcePath) ||
          (imgEl ? this.resolveImageFile(imgEl.getAttribute('alt') || '', sourcePath) : null);
        if (!resolved) return;

        const action = btn.getAttribute('data-cloverink-action');
        if (action === 'inline') {
          void this.openInlineEditor(embedEl, resolved, sourcePath);
        } else if (action === 'zoom') {
          this.plugin.openCrispZoomViewer(resolved, sourcePath);
        } else if (action === 'expand') {
          void this.plugin.openCloverEditor(resolved, sourcePath);
        }
      },
      { capture: true }
    );
  }

  private scanWorkspaceEmbeds(): void {
    const activeFile = this.app.workspace.getActiveFile();
    const sourcePath = activeFile?.path || '';
    const embeds = document.querySelectorAll(
      '.markdown-source-view .image-embed, .markdown-preview-view .image-embed, .canvas-node .image-embed'
    );
    embeds.forEach((embedEl) => {
      if (embedEl.instanceOf(HTMLElement)) {
        void this.enhanceEmbedElement(embedEl, sourcePath);
      }
    });
  }

  private async processContainer(container: HTMLElement, sourcePath: string): Promise<void> {
    const embeds = container.querySelectorAll('.image-embed');
    for (const embedEl of Array.from(embeds)) {
      if (embedEl.instanceOf(HTMLElement)) {
        await this.enhanceEmbedElement(embedEl, sourcePath);
      }
    }

    // Direct <img> tags not wrapped in .image-embed
    const imgs = container.querySelectorAll('img');
    for (const img of Array.from(imgs)) {
      if (img.closest('.image-embed') || img.closest('.cloverink-embed-host')) continue;
      const src = img.getAttribute('src') || img.getAttribute('alt') || '';
      const resolved = this.resolveImageFile(src, sourcePath);
      if (resolved) {
        await this.applyAdaptiveSvgClass(img, resolved);
      }
    }
  }

  private async enhanceEmbedElement(embedEl: HTMLElement, sourcePath: string): Promise<void> {
    if (this.activeInline.has(embedEl)) {
      return;
    }

    const srcAttr = embedEl.getAttribute('src') || '';
    const imgEl = embedEl.querySelector('img');
    const file =
      this.resolveImageFile(srcAttr, sourcePath) ||
      (imgEl ? this.resolveImageFile(imgEl.getAttribute('alt') || '', sourcePath) : null);

    if (!file || !SUPPORTED_EXTS.has(file.extension.toLowerCase())) {
      return;
    }

    if (imgEl) {
      await this.applyAdaptiveSvgClass(imgEl, file);
    }

    if (!this.plugin.settings.showImageHoverButton) {
      return;
    }

    embedEl.addClass('cloverink-embed-host');
    const existing = embedEl.querySelector('.cloverink-img-actions');
    if (existing && existing.getAttribute('data-cloverink-instance') === this.instanceId) {
      return;
    }
    if (existing) {
      embedEl.querySelectorAll('.cloverink-img-actions').forEach((node) => node.remove());
    }

    const actions = embedEl.createDiv({
      cls: 'cloverink-img-actions',
      attr: { 'data-cloverink-instance': this.instanceId },
    });

    const resolveLatestFile = () => this.app.vault.getFileByPath(file.path) || file;

    const inlineBtn = actions.createEl('button', {
      cls: 'cloverink-img-btn',
      attr: {
        type: 'button',
        'aria-label': 'Draw inline in note',
        'data-cloverink-action': 'inline',
      },
    });
    setIcon(inlineBtn, 'pen-tool');
    inlineBtn.createSpan({ text: 'Draw' });
    this.buttonHandlers.set(inlineBtn, () => {
      void this.openInlineEditor(
        embedEl,
        resolveLatestFile(),
        sourcePath || this.app.workspace.getActiveFile()?.path
      );
    });

    const zoomBtn = actions.createEl('button', {
      cls: 'cloverink-img-btn',
      attr: {
        type: 'button',
        'aria-label': 'Crisp zoom view',
        'data-cloverink-action': 'zoom',
      },
    });
    setIcon(zoomBtn, 'zoom-in');
    if (!zoomBtn.querySelector('svg')) {
      setIcon(zoomBtn, 'search');
    }
    setTooltip(zoomBtn, 'Crisp zoom view', { delay: 400, placement: 'top' });
    this.buttonHandlers.set(zoomBtn, () => {
      this.plugin.openCrispZoomViewer(
        resolveLatestFile(),
        sourcePath || this.app.workspace.getActiveFile()?.path
      );
    });

    const expandTitle =
      file.extension.toLowerCase() === 'svg'
        ? 'Edit in full editor'
        : 'Annotate in full editor';
    const expandBtn = actions.createEl('button', {
      cls: 'cloverink-img-btn',
      attr: {
        type: 'button',
        'aria-label': expandTitle,
        'data-cloverink-action': 'expand',
      },
    });
    setIcon(expandBtn, 'maximize-2');
    setTooltip(expandBtn, expandTitle, { delay: 400, placement: 'top' });
    this.buttonHandlers.set(expandBtn, () => {
      void this.plugin.openCloverEditor(
        resolveLatestFile(),
        sourcePath || this.app.workspace.getActiveFile()?.path
      );
    });
  }

  async openInlineEditor(
    embedEl: HTMLElement,
    file: TFile,
    sourcePath?: string
  ): Promise<void> {
    if (this.activeInline.has(embedEl)) return;

    const loaded = await this.plugin.storage.loadFromFile(file);
    const imgEl = embedEl.querySelector('img');
    const actionsEl = embedEl.querySelector<HTMLElement>('.cloverink-img-actions');

    if (imgEl) imgEl.addClass('cloverink-hidden-img');
    if (actionsEl) actionsEl.addClass('cloverink-hidden-img');
    embedEl.addClass('cloverink-inline-active');

    const hostEl = embedEl.createDiv({ cls: 'cloverink-inline-host' });
    // Prevent CodeMirror / Obsidian embed handlers from stealing pointer/touch events
    hostEl.addEventListener('mousedown', (e) => e.stopPropagation());
    hostEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    hostEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    hostEl.addEventListener('click', (e) => e.stopPropagation());

    let currentFile = file;

    const editor = new CloverCanvasEditor({
      app: this.app,
      containerEl: hostEl,
      doc: loaded.doc,
      baseImage: loaded.baseImage,
      targetFile: file,
      sourceNotePath: sourcePath,
      settings: this.plugin.settings,
      storage: this.plugin.storage,
      inlineMode: true,
      disposeImage: loaded.dispose,
      onSaveSettings: () => this.plugin.saveSettings(),
      onSaved: (savedFile) => {
        currentFile = savedFile;
        const session = this.activeInline.get(embedEl);
        if (session) {
          session.file = savedFile;
        }
        this.invalidateCache(savedFile.path);
      },
      onExpandToFullEditor: () => {
        this.closeInlineEditor(embedEl);
        void this.plugin.openCloverEditor(currentFile, sourcePath);
      },
      onCloseRequest: () => {
        this.closeInlineEditor(embedEl);
      },
    });

    this.activeInline.set(embedEl, {
      editor,
      hostEl,
      imgEl,
      actionsEl,
      file: currentFile,
    });
  }

  closeInlineEditor(embedEl: HTMLElement): void {
    const session = this.activeInline.get(embedEl);
    if (!session) return;

    session.editor.destroy();
    session.hostEl.remove();
    if (session.imgEl) {
      session.imgEl.removeClass('cloverink-hidden-img');
      const resPath = this.app.vault.getResourcePath(session.file);
      const sep = resPath.includes('?') ? '&' : '?';
      session.imgEl.src = `${resPath}${sep}clover=${Date.now()}`;
      void this.applyAdaptiveSvgClass(session.imgEl, session.file);
    }
    if (session.actionsEl) {
      session.actionsEl.removeClass('cloverink-hidden-img');
    }
    embedEl.removeClass('cloverink-inline-active');
    this.activeInline.delete(embedEl);
  }

  async activateInlineEditorForFile(filePath: string): Promise<boolean> {
    const file = this.app.vault.getFileByPath(filePath);
    if (!file) return false;

    const activePath = this.app.workspace.getActiveFile()?.path || '';
    const embeds = document.querySelectorAll('.image-embed');
    for (const el of Array.from(embeds)) {
      if (!el.instanceOf(HTMLElement)) continue;
      const srcAttr = el.getAttribute('src') || '';
      const imgEl = el.querySelector('img');
      const resolved =
        this.resolveImageFile(srcAttr, activePath) ||
        (imgEl ? this.resolveImageFile(imgEl.getAttribute('alt') || '', activePath) : null);
      if (resolved && resolved.path === file.path) {
        await this.openInlineEditor(el, file, activePath);
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return true;
      }
    }
    return false;
  }

  private resolveImageFile(linkOrSrc: string, sourcePath: string): TFile | null {
    if (!linkOrSrc) return null;
    const clean = linkOrSrc.split('|')[0].split('#')[0].trim();
    const byLink = this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath);
    if (byLink instanceof TFile) return byLink;

    const byPath = this.app.vault.getFileByPath(clean);
    if (byPath instanceof TFile) return byPath;

    return null;
  }

  private async applyAdaptiveSvgClass(imgEl: HTMLImageElement, file: TFile): Promise<void> {
    if (file.extension.toLowerCase() !== 'svg') return;

    const cached = this.svgAdaptCache.get(file.path);
    let adaptive: boolean;

    if (cached && cached.mtime === file.stat.mtime) {
      adaptive = cached.adaptive;
    } else {
      const content = await this.app.vault.cachedRead(file);
      adaptive = isAdaptiveCloverSvg(content);
      this.svgAdaptCache.set(file.path, {
        mtime: file.stat.mtime,
        adaptive,
      });
    }

    imgEl.toggleClass('cloverink-adaptive-svg', adaptive);
  }

  invalidateCache(path: string): void {
    this.svgAdaptCache.delete(path);
    const file = this.app.vault.getFileByPath(path);
    if (!file || !SUPPORTED_EXTS.has(file.extension.toLowerCase())) return;

    const activePath = this.app.workspace.getActiveFile()?.path || '';
    const embeds = document.querySelectorAll('.image-embed');
    for (const embedEl of Array.from(embeds)) {
      if (!embedEl.instanceOf(HTMLElement)) continue;
      if (this.activeInline.has(embedEl)) continue;
      const srcAttr = embedEl.getAttribute('src') || '';
      const imgEl = embedEl.querySelector('img');
      const resolved =
        this.resolveImageFile(srcAttr, activePath) ||
        (imgEl ? this.resolveImageFile(imgEl.getAttribute('alt') || '', activePath) : null);
      if (resolved && resolved.path === file.path && imgEl) {
        const resPath = this.app.vault.getResourcePath(file);
        const sep = resPath.includes('?') ? '&' : '?';
        imgEl.src = `${resPath}${sep}clover=${Date.now()}`;
        void this.applyAdaptiveSvgClass(imgEl, file);
      }
    }
  }

  refreshActiveEditors(): void {
    for (const session of this.activeInline.values()) {
      session.editor.refreshFromSettings();
    }
  }

  destroy(): void {
    for (const [embedEl, session] of Array.from(this.activeInline.entries())) {
      if (session.editor.isDirty()) {
        void session.editor.saveNow();
      }
      this.closeInlineEditor(embedEl);
    }
    this.observer?.disconnect();
    this.observer = null;
    if (this.scanTimer !== null) {
      window.clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    document.querySelectorAll('.cloverink-img-actions').forEach((actionsEl) => {
      const parent = actionsEl.parentElement;
      actionsEl.remove();
      if (parent && parent.instanceOf(HTMLElement)) {
        parent.removeClass('cloverink-embed-host');
      }
    });
  }
}
