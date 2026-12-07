export interface ClipboardImageData {
  buffer: ArrayBuffer;
  mimeType: string;
}

export interface DataTransferSnapshot {
  types: string[];
  files: Array<{ file: File; hintMime: string }>;
  html: string;
  uriList: string;
  plain: string;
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

export function inferImageMimeFromName(name: string): string | null {
  const clean = name.split('?')[0].split('#')[0];
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const ext = clean.slice(dotIdx + 1).toLowerCase();
  return IMAGE_EXT_TO_MIME[ext] || null;
}

/**
 * Identifies common raster/vector image formats by inspecting leading magic bytes.
 * Essential on Android/Samsung WebView where copied screenshot File objects often
 * arrive with empty MIME types ("") and extensionless names ("clip_capture...").
 */
export function detectImageMimeFromBytes(buffer: ArrayBuffer): string | null {
  if (!buffer || buffer.byteLength < 4) return null;
  const b = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 64));

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b.length >= 8 &&
    b[0] === 0x89 &&
    b[1] === 0x50 &&
    b[2] === 0x4e &&
    b[3] === 0x47 &&
    b[4] === 0x0d &&
    b[5] === 0x0a &&
    b[6] === 0x1a &&
    b[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a or GIF89a
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return 'image/gif';
  }

  // WebP: RIFF....WEBP
  if (
    b.length >= 12 &&
    b[0] === 0x52 &&
    b[1] === 0x49 &&
    b[2] === 0x46 &&
    b[3] === 0x46 &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  ) {
    return 'image/webp';
  }

  // BMP: BM
  if (b[0] === 0x42 && b[1] === 0x4d) {
    return 'image/bmp';
  }

  // SVG text check
  let ascii = '';
  for (let i = 0; i < b.length; i++) {
    ascii += String.fromCharCode(b[i]);
  }
  const trimmed = ascii.trimStart().toLowerCase();
  if (trimmed.startsWith('<svg') || (trimmed.startsWith('<?xml') && trimmed.includes('<svg'))) {
    return 'image/svg+xml';
  }

  return null;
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

export function extractFirstUriFromList(uriList: string): string | null {
  if (!uriList) return null;
  const lines = uriList.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Only allows local/in-memory image URIs (data:, blob:, content:, file:, or Capacitor local bridge)
 * so we never make unexpected external network requests when inspecting clipboard text.
 */
export function isLocalImageUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (/^data:image\//i.test(trimmed)) return true;
  if (/^blob:/i.test(trimmed)) return true;
  if (/^content:\/\//i.test(trimmed)) return true;
  if (/^file:\/\//i.test(trimmed)) return true;
  if (/^(?:https?:\/\/localhost(?::\d+)?)?\/_capacitor_(?:file|content)_/i.test(trimmed)) return true;
  return false;
}

/**
 * Detects Samsung One UI / Android screenshot clipboard fallback text labels
 * (for example "clip_capture_..." or "Clip Capture" or a bare "content://..." URI)
 * that Android WebView sometimes pastes when direct long-press Paste strips the binary image.
 */
export function isSamsungClipCaptureStub(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.includes('\n') || trimmed.length > 260) return false;
  if (/^clip[\s_-]*capture[\w\s.-]{0,48}$/i.test(trimmed)) return true;
  if (/^content:\/\/[^\s]+$/i.test(trimmed)) return true;
  if (/^file:\/\/[^\s]+\.(?:png|jpe?g|webp|gif|bmp)$/i.test(trimmed)) return true;
  return false;
}

function readDataTransferString(dt: DataTransfer, type: string): string {
  try {
    return dt.getData(type) || '';
  } catch {
    return '';
  }
}

function isCandidateImageFileType(mime: string): boolean {
  const lower = (mime || '').toLowerCase();
  return lower.startsWith('image/') || lower === '' || lower === 'application/octet-stream';
}

/**
 * Captures DataTransfer files and string payloads synchronously during a paste/beforeinput event
 * before Chromium/Android WebView clears the DataTransfer object on the next microtask.
 */
export function snapshotDataTransfer(dt: DataTransfer | null): DataTransferSnapshot {
  if (!dt) {
    return { types: [], files: [], html: '', uriList: '', plain: '' };
  }

  const files: Array<{ file: File; hintMime: string }> = [];
  const seen = new Set<File>();

  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      const f = dt.files[i];
      if (f && !seen.has(f)) {
        seen.add(f);
        files.push({ file: f, hintMime: f.type || '' });
      }
    }
  }

  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f && !seen.has(f)) {
          seen.add(f);
          files.push({ file: f, hintMime: f.type || item.type || '' });
        }
      }
    }
  }

  return {
    types: dt.types ? Array.from(dt.types) : [],
    files,
    html: readDataTransferString(dt, 'text/html'),
    uriList: readDataTransferString(dt, 'text/uri-list'),
    plain: readDataTransferString(dt, 'text/plain'),
  };
}

/**
 * Synchronous check used inside Obsidian's 'editor-paste' hook before evt.preventDefault().
 */
export function hasPotentialClipboardImage(dt: DataTransfer | null): boolean {
  if (!dt) return false;

  if (dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      const f = dt.files[i];
      if (
        isCandidateImageFileType(f.type) ||
        inferImageMimeFromName(f.name) !== null
      ) {
        return true;
      }
    }
  }

  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file' && isCandidateImageFileType(item.type)) {
        return true;
      }
    }
  }

  const html = readDataTransferString(dt, 'text/html');
  if (html) {
    const src = extractImageUriFromHtml(html);
    if (src && isLocalImageUri(src)) {
      return true;
    }
  }

  const uriList = readDataTransferString(dt, 'text/uri-list');
  const firstUri = extractFirstUriFromList(uriList);
  if (firstUri && isLocalImageUri(firstUri)) {
    return true;
  }

  const plain = readDataTransferString(dt, 'text/plain');
  if (plain && isLocalImageUri(plain.trim())) {
    return true;
  }

  return false;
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
      window.setTimeout(done, 1800);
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
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return null;
    return { buffer: await blob.arrayBuffer(), mimeType: 'image/png' };
  } catch {
    return null;
  }
}

interface CapacitorBridge {
  convertFileSrc?: (filePath: string) => string;
  Plugins?: {
    Clipboard?: {
      read?: () => Promise<{ value?: string; type?: string }>;
    };
  };
}

function getCapacitorBridge(): CapacitorBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
}

async function decodeLocalUriViaImage(uri: string): Promise<ClipboardImageData | null> {
  if (typeof window === 'undefined' || typeof createEl !== 'function') return null;
  const img = createEl('img');
  img.src = uri;
  return await imageElementToPngBuffer(img);
}

export async function loadImageFromLocalUri(uri: string): Promise<ClipboardImageData | null> {
  const trimmed = uri.trim();
  if (!isLocalImageUri(trimmed)) return null;

  if (/^data:image\//i.test(trimmed)) {
    return parseImageDataUrl(trimmed);
  }

  const candidates: string[] = [];
  if (/^(?:file|content):\/\//i.test(trimmed)) {
    const convert = getCapacitorBridge()?.convertFileSrc;
    if (typeof convert === 'function') {
      try {
        const converted = convert(trimmed);
        if (converted) candidates.push(converted);
      } catch {
        // Ignore Capacitor conversion failure
      }
    }
  }
  candidates.push(trimmed);

  for (const candidate of candidates) {
    const decoded = await decodeLocalUriViaImage(candidate);
    if (decoded) return decoded;
  }

  return null;
}

export async function extractImageFromSnapshot(
  snapshot: DataTransferSnapshot
): Promise<ClipboardImageData | null> {
  for (const entry of snapshot.files) {
    const f = entry.file;
    try {
      const buffer = await f.arrayBuffer();
      if (buffer.byteLength === 0) continue;
      const detectedMime =
        (f.type.startsWith('image/') ? f.type : null) ||
        (entry.hintMime.startsWith('image/') ? entry.hintMime : null) ||
        detectImageMimeFromBytes(buffer) ||
        inferImageMimeFromName(f.name);
      if (detectedMime) {
        return { buffer, mimeType: detectedMime };
      }
    } catch {
      // File could not be read; continue trying other candidates
    }
  }

  if (snapshot.html) {
    const src = extractImageUriFromHtml(snapshot.html);
    if (src) {
      const loaded = await loadImageFromLocalUri(src);
      if (loaded) return loaded;
    }
  }

  const firstUri = extractFirstUriFromList(snapshot.uriList);
  if (firstUri) {
    const loaded = await loadImageFromLocalUri(firstUri);
    if (loaded) return loaded;
  }

  if (snapshot.plain) {
    const loaded = await loadImageFromLocalUri(snapshot.plain);
    if (loaded) return loaded;
  }

  return null;
}

export async function extractImageFromDataTransfer(
  dt: DataTransfer | null
): Promise<ClipboardImageData | null> {
  if (!dt) return null;
  const snapshot = snapshotDataTransfer(dt);
  return await extractImageFromSnapshot(snapshot);
}

/**
 * Attempts silent clipboard image reading via the Web Clipboard API (including HTML data URLs
 * and local URIs) and, when running inside Capacitor on mobile/tablet, the native Capacitor plugin.
 */
export async function readImageFromSystemClipboard(): Promise<ClipboardImageData | null> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const buffer = await blob.arrayBuffer();
          const verified = detectImageMimeFromBytes(buffer) || imgType;
          return { buffer, mimeType: verified };
        }
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html');
          const html = await blob.text();
          const src = extractImageUriFromHtml(html);
          if (src) {
            const loaded = await loadImageFromLocalUri(src);
            if (loaded) return loaded;
          }
        }
        if (item.types.includes('text/uri-list')) {
          const blob = await item.getType('text/uri-list');
          const uri = extractFirstUriFromList(await blob.text());
          if (uri) {
            const loaded = await loadImageFromLocalUri(uri);
            if (loaded) return loaded;
          }
        }
        if (item.types.includes('text/plain')) {
          const blob = await item.getType('text/plain');
          const txt = await blob.text();
          const loaded = await loadImageFromLocalUri(txt);
          if (loaded) return loaded;
        }
      }
    } catch {
      // Blocked or unsupported in Android WebView; fall through to Capacitor/IME fallbacks
    }
  }

  const capRead = getCapacitorBridge()?.Plugins?.Clipboard?.read;
  if (typeof capRead === 'function') {
    try {
      const res = await capRead();
      const val = res?.value || '';
      if (val) {
        const direct = await loadImageFromLocalUri(val);
        if (direct) return direct;
        const src = extractImageUriFromHtml(val);
        if (src) {
          const loaded = await loadImageFromLocalUri(src);
          if (loaded) return loaded;
        }
      }
    } catch {
      // Ignore native Capacitor read restrictions
    }
  }

  return null;
}

const PASSTHROUGH_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Decodes an image buffer into natural dimensions and returns a compact, crisp
 * self-contained data URL using high-quality WebP encoding (falling back to
 * original bytes when already smaller, or PNG when WebP encoding is unavailable).
 */
export async function prepareEmbeddedImagePayload(
  buffer: ArrayBuffer,
  mimeType: string,
  maxDimension = 4096
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof window === 'undefined' || typeof createEl !== 'function') return null;

  const normalizedMime = (mimeType || 'image/png').toLowerCase();
  const blob = new Blob([buffer], { type: normalizedMime });
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = createEl('img');
    img.src = objUrl;
    if (!img.complete) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        window.setTimeout(done, 2500);
      });
    }
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (natW <= 0 || natH <= 0) return null;

    const maxSide = Math.max(natW, natH);
    const ratio = maxDimension > 0 && maxSide > maxDimension ? maxDimension / maxSide : 1;
    const outW = Math.max(1, Math.round(natW * ratio));
    const outH = Math.max(1, Math.round(natH * ratio));

    const canvas = createEl('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, outW, outH);

    // Prefer compact WebP (0.92) for sharp text/diagrams at ~55-70% smaller size than PNG
    const webpUrl = canvas.toDataURL('image/webp', 0.92);
    let chosenUrl = webpUrl.startsWith('data:image/webp')
      ? webpUrl
      : canvas.toDataURL('image/png');

    // If not downscaled and original passthrough payload is already smaller, keep original bytes
    if ((maxDimension <= 0 || maxSide <= maxDimension) && PASSTHROUGH_IMAGE_MIMES.has(normalizedMime)) {
      const origUrl = `data:${normalizedMime};base64,${arrayBufferToBase64(buffer)}`;
      if (origUrl.length <= chosenUrl.length) {
        chosenUrl = origUrl;
      }
    }

    return {
      dataUrl: chosenUrl,
      width: outW,
      height: outH,
    };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}
