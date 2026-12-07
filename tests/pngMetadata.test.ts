import { describe, expect, it } from 'vitest';
import {
  embedCloverDataInPng,
  extractCloverDataFromPng,
  extractCloverOriginalFromPng,
  stripCloverDataFromPng,
} from '../src/storage/pngMetadata';
import { createEmptyDocument } from '../src/types';

function createMinimalValidPng(): ArrayBuffer {
  // Minimal valid PNG: signature + IHDR (1x1 RGBA) + empty IDAT + IEND
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  const makeChunk = (type: string, data: number[]): number[] => {
    const len = data.length;
    const out = [
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
      type.charCodeAt(0),
      type.charCodeAt(1),
      type.charCodeAt(2),
      type.charCodeAt(3),
      ...data,
    ];
    let crc = 0xffffffff;
    for (let i = 4; i < out.length; i++) {
      crc ^= out[i];
      for (let b = 0; b < 8; b++) {
        crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
      }
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    out.push((crc >>> 24) & 0xff, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff);
    return out;
  };

  const ihdr = makeChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  const idat = makeChunk('IDAT', [0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01]);
  const iend = makeChunk('IEND', []);
  return new Uint8Array([...sig, ...ihdr, ...idat, ...iend]).buffer;
}

describe('pngMetadata', () => {
  it('embeds and extracts CloverInk document in PNG iTXt chunk', () => {
    const png = createMinimalValidPng();
    const doc = createEmptyDocument('image-annotation', 800, 600, false);
    doc.sourceImagePath = 'assets/diagram.png';
    doc.elements.push({
      id: 's1',
      type: 'stroke',
      penType: 'ink',
      color: '#ef4444',
      size: 4,
      opacity: 1,
      points: [
        [10, 20, 0.5],
        [40, 50, 0.8],
      ],
      simulatePressure: false,
    });

    const embedded = embedCloverDataInPng(png, doc);
    const extracted = extractCloverDataFromPng(embedded);

    expect(extracted).not.toBeNull();
    expect(extracted?.id).toBe(doc.id);
    expect(extracted?.sourceImagePath).toBe('assets/diagram.png');
    expect(extracted?.elements).toHaveLength(1);
    expect(extracted?.elements[0].id).toBe('s1');
  });

  it('replaces existing cloverInkData chunk without duplicating', () => {
    const png = createMinimalValidPng();
    const doc1 = createEmptyDocument('image-annotation', 400, 300, false);
    const first = embedCloverDataInPng(png, doc1);

    const doc2 = { ...doc1, width: 999 };
    const second = embedCloverDataInPng(first, doc2);
    const extracted = extractCloverDataFromPng(second);

    expect(extracted?.width).toBe(999);
    const text = new TextDecoder('latin1').decode(new Uint8Array(second));
    const matches = text.match(/cloverInkData/g);
    expect(matches).toHaveLength(1);
  });

  it('strips cloverInkData chunk cleanly', () => {
    const png = createMinimalValidPng();
    const doc = createEmptyDocument('image-annotation', 400, 300, false);
    const embedded = embedCloverDataInPng(png, doc);
    const stripped = stripCloverDataFromPng(embedded);

    expect(extractCloverDataFromPng(stripped)).toBeNull();
  });

  it('embeds, extracts, and strips self-contained original image bytes (clOr chunk)', () => {
    const png = createMinimalValidPng();
    const doc = createEmptyDocument('image-annotation', 800, 600, false);
    const origBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).buffer;

    const first = embedCloverDataInPng(png, doc, {
      bytes: origBytes,
      mimeType: 'image/jpeg',
    });
    const extractedDoc = extractCloverDataFromPng(first);
    const extractedOrig = extractCloverOriginalFromPng(first);

    expect(extractedDoc?.id).toBe(doc.id);
    expect(extractedOrig).not.toBeNull();
    expect(extractedOrig?.mimeType).toBe('image/jpeg');
    expect(Array.from(new Uint8Array(extractedOrig!.bytes))).toEqual([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

    // Re-embedding updates original without duplicating clOr chunks
    const nextOrig = new Uint8Array([9, 8, 7]).buffer;
    const second = embedCloverDataInPng(first, doc, {
      bytes: nextOrig,
      mimeType: 'image/webp',
    });
    const extractedOrig2 = extractCloverOriginalFromPng(second);
    expect(extractedOrig2?.mimeType).toBe('image/webp');
    expect(Array.from(new Uint8Array(extractedOrig2!.bytes))).toEqual([9, 8, 7]);
    const text = new TextDecoder('latin1').decode(new Uint8Array(second));
    expect(text.match(/clOr/g)).toHaveLength(1);

    const stripped = stripCloverDataFromPng(second);
    expect(extractCloverDataFromPng(stripped)).toBeNull();
    expect(extractCloverOriginalFromPng(stripped)).toBeNull();
  });

  it('returns null for non-PNG buffers', () => {
    const buf = new TextEncoder().encode('not a png file').buffer;
    expect(extractCloverDataFromPng(buf)).toBeNull();
  });
});
