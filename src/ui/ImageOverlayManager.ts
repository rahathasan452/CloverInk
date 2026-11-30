import { App, MarkdownPostProcessorContext, TFile, setIcon } from 'obsidian';
import type CloverInkPlugin from '../main';
import { isAdaptiveCloverSvg } from '../storage/svgCodec';

const SUPPORTED_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'svg']);

export class ImageOverlayManager {
  private app: App;
  private plugin: CloverInkPlugin;
  private svgAdaptCache = new Map<string, { mtime: number; adaptive: boolean }>();
  private observer: MutationObserver | null = null;
  private scanTimer: number | null = null;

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

    // Live Preview observer
    this.observer = new MutationObserver(() => {
      if (this.scanTimer !== null) {
        window.clearTimeout(this.scanTimer);
      }
      this.scanTimer = window.setTimeout(() => {
        this.scanTimer = null;
        this.scanWorkspaceEmbeds();
      }, 180);
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    this.scanWorkspaceEmbeds();
  }

  private scanWorkspaceEmbeds(): void {
    const activeFile = this.app.workspace.getActiveFile();
    const sourcePath = activeFile?.path || '';
    const embeds = document.querySelectorAll('.markdown-source-view .image-embed');
    embeds.forEach((embedEl) => {
      if (embedEl instanceof HTMLElement) {
        void this.enhanceEmbedElement(embedEl, sourcePath);
      }
    });
  }

  private async processContainer(container: HTMLElement, sourcePath: string): Promise<void> {
    const embeds = container.querySelectorAll('.image-embed');
    for (const embedEl of Array.from(embeds)) {
      if (embedEl instanceof HTMLElement) {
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
    if (embedEl.querySelector('.cloverink-img-btn')) {
      return;
    }

    const btn = embedEl.createEl('button', {
      cls: 'cloverink-img-btn',
      attr: {
        type: 'button',
        title: file.extension.toLowerCase() === 'svg' ? 'Edit in CloverInk' : 'Annotate in CloverInk',
      },
    });
    setIcon(btn, 'pen-tool');
    btn.createSpan({ text: file.extension.toLowerCase() === 'svg' ? 'Edit' : 'Annotate' });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.plugin.openCloverEditor(file, sourcePath || this.app.workspace.getActiveFile()?.path);
    });
  }

  private resolveImageFile(linkOrSrc: string, sourcePath: string): TFile | null {
    if (!linkOrSrc) return null;
    // Direct vault linktext
    const clean = linkOrSrc.split('|')[0].split('#')[0].trim();
    const byLink = this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath);
    if (byLink instanceof TFile) return byLink;

    // Fallback by path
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
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.scanTimer !== null) {
      window.clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
  }
}
