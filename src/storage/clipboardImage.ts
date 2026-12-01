export interface ClipboardImageData {
  buffer: ArrayBuffer;
  mimeType: string;
}

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

function inferImageMimeFromName(name: string): string | null {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return IMAGE_EXT_TO_MIME[ext] || null;
}

export function parseImageDataUrl(raw: string): ClipboardImageData | null {
  const trimmed = raw.trim();
  const m = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+)(?:;[a-zA-Z0-9=_-]+)*;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;

  const mimeType = m[1].toLowerCase();
  const b64 = m[2].replace(/\s+/g, '');
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return { buffer: bytes.buffer, mimeType };
  } catch {
    return null;
  }
}

export function extractImageUriFromHtml(html: string): string | null {
  if (!html) return null;
  const imgMatch = html.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const rawSrc = (imgMatch?.[1] || imgMatch?.[2] || '').trim();
  if (!rawSrc) return null;
  return rawSrc.replace(/&amp;/gi, '&');
}

function readDataTransferString(dt: DataTransfer, type: string): string {
  try {
    return dt.getData(type) || '';
  } catch {
    return '';
  }
}

/**
 * Synchronous check used inside Obsidian's 'editor-paste' hook before evt.preventDefault().
 */
export function hasPotentialClipboardImage(dt: DataTransfer | null): boolean {
  if (!dt) return false;

  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      const f = dt.files[i];
      if (f.type.startsWith('image/') || inferImageMimeFromName(f.name) !== null) {
        return true;
      }
    }
  }

  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file' && (item.type.startsWith('image/') || item.type === '')) {
        if (item.type.startsWith('image/')) return true;
        const f = item.getAsFile();
        if (f && (f.type.startsWith('image/') || inferImageMimeFromName(f.name) !== null)) {
          return true;
        }
      }
    }
  }

  const html = readDataTransferString(dt, 'text/html');
  if (html) {
    const src = extractImageUriFromHtml(html);
    if (src && /^data:image\//i.test(src)) {
      return true;
    }
  }

  const plain = readDataTransferString(dt, 'text/plain');
  if (plain && /^data:image\//i.test(plain.trim())) {
    return true;
  }

  return false;
}

export async function extractImageFromDataTransfer(
  dt: DataTransfer | null
): Promise<ClipboardImageData | null> {
  if (!dt) return null;

  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      const f = dt.files[i];
      const mime = f.type.startsWith('image/') ? f.type : inferImageMimeFromName(f.name);
      if (mime) {
        return { buffer: await f.arrayBuffer(), mimeType: mime };
      }
    }
  }

  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) {
          const mime = f.type.startsWith('image/')
            ? f.type
            : item.type.startsWith('image/')
              ? item.type
              : inferImageMimeFromName(f.name);
          if (mime) {
            return { buffer: await f.arrayBuffer(), mimeType: mime };
          }
        }
      }
    }
  }

  const html = readDataTransferString(dt, 'text/html');
  if (html) {
    const src = extractImageUriFromHtml(html);
    if (src) {
      const parsed = parseImageDataUrl(src);
      if (parsed) return parsed;
    }
  }

  const plain = readDataTransferString(dt, 'text/plain');
  if (plain) {
    const parsed = parseImageDataUrl(plain);
    if (parsed) return parsed;
  }

  return null;
}

/**
 * Converts a decoded <img> element (such as an Android IME content:// or blob: image)
 * into a PNG ArrayBuffer via an offscreen canvas.
 */
export async function imageElementToPngBuffer(
  img: HTMLImageElement
): Promise<ClipboardImageData | null> {
  const src = img.getAttribute('src') || img.src || '';
  if (!src) return null;

  if (/^data:image\//i.test(src)) {
    const parsed = parseImageDataUrl(src);
    if (parsed) return parsed;
  }

  if (!img.complete) {
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      window.setTimeout(done, 1500);
    });
  }

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (w <= 0 || h <= 0) return null;

  const canvas = createEl('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return { buffer: await blob.arrayBuffer(), mimeType: 'image/png' };
  } catch {
    return null;
  }
}

interface CapacitorClipboardPlugin {
  read?: () => Promise<{ value?: string; type?: string }>;
}

/**
 * Attempts silent clipboard image reading via the Web Clipboard API (including HTML data URLs)
 * and, when running inside Capacitor on mobile/tablet, the native Capacitor Clipboard plugin.
 */
export async function readImageFromSystemClipboard(): Promise<ClipboardImageData | null> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          return { buffer: await blob.arrayBuffer(), mimeType: imgType };
        }
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html');
          const html = await blob.text();
          const src = extractImageUriFromHtml(html);
          if (src) {
            const parsed = parseImageDataUrl(src);
            if (parsed) return parsed;
          }
        }
        if (item.types.includes('text/plain')) {
          const blob = await item.getType('text/plain');
          const txt = await blob.text();
          const parsed = parseImageDataUrl(txt);
          if (parsed) return parsed;
        }
      }
    } catch {
      // Blocked or unsupported in Android WebView; fall through to Capacitor/IME fallbacks
    }
  }

  const cap = (
    window as unknown as {
      Capacitor?: { Plugins?: { Clipboard?: CapacitorClipboardPlugin } };
    }
  ).Capacitor;
  const capRead = cap?.Plugins?.Clipboard?.read;
  if (typeof capRead === 'function') {
    try {
      const res = await capRead();
      const val = res?.value || '';
      if (val) {
        const direct = parseImageDataUrl(val);
        if (direct) return direct;
        const src = extractImageUriFromHtml(val);
        if (src) {
          const parsed = parseImageDataUrl(src);
          if (parsed) return parsed;
        }
      }
    } catch {
      // Ignore native Capacitor read restrictions
    }
  }

  return null;
}
