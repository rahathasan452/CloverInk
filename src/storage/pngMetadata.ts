import { CloverInkDocument } from '../types';

export interface EmbeddedOriginalImage {
  bytes: ArrayBuffer;
  mimeType: string;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CLOVER_KEYWORD = 'cloverInkData';
const CLOVER_ORIG_CHUNK = 'clOr';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

interface PngChunk {
  type: string;
  data: Uint8Array;
  raw: Uint8Array;
}

function parsePngChunks(bytes: Uint8Array): PngChunk[] | null {
  if (!isPngSignature(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('latin1');
  const chunks: PngChunk[] = [];
  let offset = 8;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const totalChunkLen = 12 + length;
    if (offset + totalChunkLen > bytes.length) {
      return null;
    }
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const raw = bytes.subarray(offset, offset + totalChunkLen);
    chunks.push({ type, data, raw });
    offset += totalChunkLen;
    if (type === 'IEND') break;
  }

  return chunks;
}

function isCloverItxtChunk(chunk: PngChunk): boolean {
  if (chunk.type !== 'iTXt') return false;
  const keywordBytes = new TextEncoder().encode(CLOVER_KEYWORD);
  if (chunk.data.length <= keywordBytes.length) return false;
  for (let i = 0; i < keywordBytes.length; i++) {
    if (chunk.data[i] !== keywordBytes[i]) return false;
  }
  return chunk.data[keywordBytes.length] === 0;
}

function buildCloverItxtChunk(jsonText: string): Uint8Array {
  const encoder = new TextEncoder();
  const keywordBytes = encoder.encode(CLOVER_KEYWORD);
  const textBytes = encoder.encode(jsonText);

  // keyword + \0 + compressionFlag(0) + compressionMethod(0) + langTag(\0) + translatedKeyword(\0) + text
  const dataLen = keywordBytes.length + 5 + textBytes.length;
  const raw = new Uint8Array(12 + dataLen);
  const view = new DataView(raw.buffer);

  view.setUint32(0, dataLen, false);
  raw[4] = 105; // 'i'
  raw[5] = 84;  // 'T'
  raw[6] = 88;  // 'X'
  raw[7] = 116; // 't'

  let pos = 8;
  raw.set(keywordBytes, pos);
  pos += keywordBytes.length;
  raw[pos++] = 0; // null terminator for keyword
  raw[pos++] = 0; // compression flag = 0 (uncompressed)
  raw[pos++] = 0; // compression method = 0
  raw[pos++] = 0; // empty language tag + null
  raw[pos++] = 0; // empty translated keyword + null
  raw.set(textBytes, pos);

  const crc = crc32(raw.subarray(4, 8 + dataLen));
  view.setUint32(8 + dataLen, crc, false);
  return raw;
}

function isCloverOriginalChunk(chunk: PngChunk): boolean {
  return chunk.type === CLOVER_ORIG_CHUNK;
}

function buildCloverOriginalChunk(orig: EmbeddedOriginalImage): Uint8Array {
  const mimeBytes = new TextEncoder().encode(orig.mimeType || 'image/png');
  const origBytes = new Uint8Array(orig.bytes);
  const dataLen = mimeBytes.length + 1 + origBytes.length;
  const raw = new Uint8Array(12 + dataLen);
  const view = new DataView(raw.buffer);

  view.setUint32(0, dataLen, false);
  raw[4] = CLOVER_ORIG_CHUNK.charCodeAt(0);
  raw[5] = CLOVER_ORIG_CHUNK.charCodeAt(1);
  raw[6] = CLOVER_ORIG_CHUNK.charCodeAt(2);
  raw[7] = CLOVER_ORIG_CHUNK.charCodeAt(3);

  raw.set(mimeBytes, 8);
  raw[8 + mimeBytes.length] = 0;
  raw.set(origBytes, 8 + mimeBytes.length + 1);

  const crc = crc32(raw.subarray(4, 8 + dataLen));
  view.setUint32(8 + dataLen, crc, false);
  return raw;
}

function concatPngChunks(chunks: Uint8Array[]): ArrayBuffer {
  let total = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const out = new Uint8Array(total);
  out.set(PNG_SIGNATURE, 0);
  let offset = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out.buffer;
}

export function embedCloverDataInPng(
  pngBuffer: ArrayBuffer,
  doc: CloverInkDocument,
  originalImage?: EmbeddedOriginalImage | null
): ArrayBuffer {
  const bytes = new Uint8Array(pngBuffer);
  const chunks = parsePngChunks(bytes);
  if (!chunks) {
    throw new Error('Cannot embed CloverInk metadata: invalid PNG data.');
  }

  const itxtChunk = buildCloverItxtChunk(JSON.stringify(doc));
  const origChunk =
    originalImage && originalImage.bytes.byteLength > 0
      ? buildCloverOriginalChunk(originalImage)
      : null;
  const outChunks: Uint8Array[] = [];
  let inserted = false;

  for (const chunk of chunks) {
    if (isCloverItxtChunk(chunk) || isCloverOriginalChunk(chunk)) {
      continue;
    }
    if (chunk.type === 'IEND' && !inserted) {
      outChunks.push(itxtChunk);
      if (origChunk) {
        outChunks.push(origChunk);
      }
      inserted = true;
    }
    outChunks.push(chunk.raw);
  }

  if (!inserted) {
    outChunks.push(itxtChunk);
    if (origChunk) {
      outChunks.push(origChunk);
    }
  }

  return concatPngChunks(outChunks);
}

export function extractCloverOriginalFromPng(
  pngBuffer: ArrayBuffer
): EmbeddedOriginalImage | null {
  const bytes = new Uint8Array(pngBuffer);
  const chunks = parsePngChunks(bytes);
  if (!chunks) return null;

  for (const chunk of chunks) {
    if (!isCloverOriginalChunk(chunk)) continue;
    const data = chunk.data;
    const nulIdx = data.indexOf(0);
    if (nulIdx <= 0 || nulIdx + 1 >= data.length) return null;
    const mimeType = new TextDecoder('utf-8').decode(data.subarray(0, nulIdx));
    const slice = data.subarray(nulIdx + 1);
    const copy = new Uint8Array(slice.length);
    copy.set(slice);
    return {
      bytes: copy.buffer,
      mimeType: mimeType || 'image/png',
    };
  }

  return null;
}

export function extractCloverDataFromPng(pngBuffer: ArrayBuffer): CloverInkDocument | null {
  const bytes = new Uint8Array(pngBuffer);
  const chunks = parsePngChunks(bytes);
  if (!chunks) return null;

  for (const chunk of chunks) {
    if (!isCloverItxtChunk(chunk)) continue;
    const data = chunk.data;
    const keywordLen = CLOVER_KEYWORD.length;
    // Skip keyword + \0 + compFlag + compMethod
    let pos = keywordLen + 3;
    if (pos >= data.length) return null;
    // Skip language tag (\0 terminated)
    while (pos < data.length && data[pos] !== 0) pos++;
    pos++;
    // Skip translated keyword (\0 terminated)
    while (pos < data.length && data[pos] !== 0) pos++;
    pos++;
    if (pos > data.length) return null;

    try {
      const jsonStr = new TextDecoder('utf-8').decode(data.subarray(pos));
      const parsed = JSON.parse(jsonStr) as CloverInkDocument;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.elements)) {
        return parsed;
      }
    } catch {
      return null;
    }
  }

  return null;
}

export function stripCloverDataFromPng(pngBuffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(pngBuffer);
  const chunks = parsePngChunks(bytes);
  if (!chunks) return pngBuffer;

  const filtered = chunks
    .filter((c) => !isCloverItxtChunk(c) && !isCloverOriginalChunk(c))
    .map((c) => c.raw);
  return concatPngChunks(filtered);
}
