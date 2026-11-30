import { App, normalizePath, requestUrl } from 'obsidian';
import { OEM, createWorker } from 'tesseract.js';

const OCR_CACHE_DIR = '.cloverink/ocr';
const WORKER_FILENAME = 'worker.min.js';
const CORE_FILENAME = 'tesseract-core-lstm.wasm.js';

const WORKER_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/worker.min.js';
const CORE_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-lstm.wasm.js';

function parseLangCodes(lang: string): string[] {
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const part of lang.split('+')) {
    const clean = part.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      codes.push(clean);
    }
  }
  return codes.length > 0 ? codes : ['eng'];
}

function getLangUrl(lang: string): string {
  return `https://tessdata.projectnaptha.com/4.0.0_fast/${encodeURIComponent(lang)}.traineddata.gz`;
}

function getLangFilename(lang: string): string {
  return `${lang}.traineddata.gz`;
}

async function ensureOcrDir(app: App): Promise<void> {
  const parts = normalizePath(OCR_CACHE_DIR).split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    if (!(await app.vault.adapter.exists(cur))) {
      await app.vault.adapter.mkdir(cur);
    }
  }
}

async function fetchOrReadCachedAsset(
  app: App,
  fileName: string,
  url: string,
  label: string,
  onProgress?: (msg: string) => void
): Promise<ArrayBuffer> {
  const filePath = normalizePath(`${OCR_CACHE_DIR}/${fileName}`);
  if (await app.vault.adapter.exists(filePath)) {
    return await app.vault.adapter.readBinary(filePath);
  }

  onProgress?.(`Downloading ${label} (one-time offline cache)...`);
  const res = await requestUrl({ url, method: 'GET', throw: false });
  if (res.status < 200 || res.status >= 300 || !res.arrayBuffer) {
    throw new Error(`Failed to download ${label} (HTTP ${res.status}).`);
  }

  await ensureOcrDir(app);
  await app.vault.adapter.writeBinary(filePath, res.arrayBuffer);
  return res.arrayBuffer;
}

export async function getOfflineOcrCacheInfo(
  app: App,
  lang = 'eng'
): Promise<{ cached: boolean; totalBytes: number }> {
  const codes = parseLangCodes(lang);
  const dir = normalizePath(OCR_CACHE_DIR);
  if (!(await app.vault.adapter.exists(dir))) {
    return { cached: false, totalBytes: 0 };
  }

  const needed = [WORKER_FILENAME, CORE_FILENAME, ...codes.map((c) => getLangFilename(c))];
  let allPresent = true;
  for (const name of needed) {
    const p = normalizePath(`${dir}/${name}`);
    if (!(await app.vault.adapter.exists(p))) {
      allPresent = false;
    }
  }

  const listed = await app.vault.adapter.list(dir);
  let totalBytes = 0;
  for (const f of listed.files) {
    const st = await app.vault.adapter.stat(normalizePath(f));
    if (st) totalBytes += st.size;
  }

  return { cached: allPresent, totalBytes };
}

export async function clearOfflineOcrCache(app: App): Promise<void> {
  const dir = normalizePath(OCR_CACHE_DIR);
  if (!(await app.vault.adapter.exists(dir))) return;
  const listed = await app.vault.adapter.list(dir);
  for (const f of listed.files) {
    await app.vault.adapter.remove(normalizePath(f));
  }
}

export async function ensureOfflineOcrAssets(
  app: App,
  lang = 'eng',
  onProgress?: (msg: string) => void
): Promise<{
  workerBytes: ArrayBuffer;
  coreBytes: ArrayBuffer;
  langs: Array<{ code: string; data: Uint8Array }>;
}> {
  const codes = parseLangCodes(lang);
  const coreBytes = await fetchOrReadCachedAsset(
    app,
    CORE_FILENAME,
    CORE_URL,
    'OCR engine (~3.9 MB)',
    onProgress
  );
  const workerBytes = await fetchOrReadCachedAsset(
    app,
    WORKER_FILENAME,
    WORKER_URL,
    'OCR worker (~110 KB)',
    onProgress
  );
  const langs: Array<{ code: string; data: Uint8Array }> = [];
  for (const code of codes) {
    const langBuf = await fetchOrReadCachedAsset(
      app,
      getLangFilename(code),
      getLangUrl(code),
      `language model "${code}" (~4 MB)`,
      onProgress
    );
    langs.push({ code, data: new Uint8Array(langBuf) });
  }
  return {
    workerBytes,
    coreBytes,
    langs,
  };
}

export async function runOfflineTesseractOcr(
  app: App,
  base64Png: string,
  lang = 'eng',
  onProgress?: (msg: string) => void
): Promise<string> {
  const { workerBytes, coreBytes, langs } = await ensureOfflineOcrAssets(
    app,
    lang,
    onProgress
  );

  onProgress?.('Starting offline OCR engine...');
  // Combine core + worker so self.TesseractCore is already defined inside the Blob worker
  const combinedBlob = new Blob([coreBytes, '\n;self.TesseractCore=TesseractCore;\n', workerBytes], {
    type: 'application/javascript',
  });
  const workerBlobUrl = URL.createObjectURL(combinedBlob);

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    worker = await createWorker(
      langs as unknown as string,
      OEM.LSTM_ONLY,
      {
        workerPath: workerBlobUrl,
        workerBlobURL: false,
        cacheMethod: 'none',
        gzip: true,
        logger: (m) => {
          if (m && typeof m.status === 'string') {
            const pct = typeof m.progress === 'number' ? ` (${Math.round(m.progress * 100)}%)` : '';
            onProgress?.(`${m.status}${pct}`);
          }
        },
      }
    );

    const dataUrl = `data:image/png;base64,${base64Png}`;
    const result = await worker.recognize(dataUrl);
    return (result?.data?.text || '').trim();
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // Ignore worker termination errors
      }
    }
    URL.revokeObjectURL(workerBlobUrl);
  }
}
