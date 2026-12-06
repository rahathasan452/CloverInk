import { describe, expect, it } from 'vitest';
import {
  arrayBufferToBase64,
  detectImageMimeFromBytes,
  extractImageFromDataTransfer,
  extractImageUriFromHtml,
  hasPotentialClipboardImage,
  isLocalImageUri,
  isSamsungClipCaptureStub,
  parseImageDataUrl,
} from '../src/storage/clipboardImage';

// Minimal 1x1 transparent PNG in base64
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

describe('clipboardImage', () => {
  it('parses base64 data:image URLs into ArrayBuffer and MIME type', () => {
    const parsed = parseImageDataUrl(`data:image/png;base64,${TINY_PNG_B64}`);
    expect(parsed).not.toBeNull();
    expect(parsed?.mimeType).toBe('image/png');
    const bytes = new Uint8Array(parsed!.buffer);
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
    expect(bytes[2]).toBe(0x4e);
    expect(bytes[3]).toBe(0x47);
  });

  it('rejects non-image data URLs', () => {
    expect(parseImageDataUrl('data:text/plain;base64,SGVsbG8=')).toBeNull();
    expect(parseImageDataUrl('https://example.com/pic.png')).toBeNull();
  });

  it('detects image MIME types from raw magic bytes', () => {
    expect(detectImageMimeFromBytes(b64ToBytes(TINY_PNG_B64).buffer)).toBe('image/png');
    expect(detectImageMimeFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer)).toBe(
      'image/jpeg'
    );
    expect(
      detectImageMimeFromBytes(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]).buffer
      )
    ).toBe('image/webp');
    expect(detectImageMimeFromBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38]).buffer)).toBe(
      'image/gif'
    );
    expect(
      detectImageMimeFromBytes(new TextEncoder().encode('clip_capture_20261201').buffer)
    ).toBeNull();
  });

  it('extracts Samsung-style extensionless empty-MIME screenshot File via magic bytes', async () => {
    const pngBytes = b64ToBytes(TINY_PNG_B64);
    const fakeFile = {
      name: 'clip_capture_20261201',
      type: '',
      size: pngBytes.byteLength,
      arrayBuffer: async () => pngBytes.buffer,
    } as unknown as File;

    const dt = {
      types: ['Files', 'text/plain'],
      files: [fakeFile],
      items: [{ kind: 'file', type: '', getAsFile: () => fakeFile }],
      getData: (type: string) => (type === 'text/plain' ? 'clip_capture_20261201' : ''),
    } as unknown as DataTransfer;

    expect(hasPotentialClipboardImage(dt)).toBe(true);
    const extracted = await extractImageFromDataTransfer(dt);
    expect(extracted).not.toBeNull();
    expect(extracted?.mimeType).toBe('image/png');
    expect(extracted?.buffer.byteLength).toBe(pngBytes.byteLength);
  });

  it('identifies Samsung clip_capture text stubs without flagging normal prose', () => {
    expect(isSamsungClipCaptureStub('clip_capture_20261201')).toBe(true);
    expect(isSamsungClipCaptureStub('Clip Capture')).toBe(true);
    expect(
      isSamsungClipCaptureStub('content://com.sec.android.app.smartcapture.fileprovider/clip/1')
    ).toBe(true);
    expect(isSamsungClipCaptureStub('Please clip capture this section for my notes')).toBe(false);
    expect(isSamsungClipCaptureStub('clip_capture\nsecond line')).toBe(false);
  });

  it('extracts Gboard-style File with size 0 metadata when arrayBuffer returns valid PNG bytes', async () => {
    const pngBytes = b64ToBytes(TINY_PNG_B64);
    const gboardFile = {
      name: 'image.png',
      type: 'image/png',
      size: 0,
      arrayBuffer: async () => pngBytes.buffer,
    } as unknown as File;

    const dt = {
      types: ['Files'],
      files: [gboardFile],
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => gboardFile }],
      getData: () => '',
    } as unknown as DataTransfer;

    expect(hasPotentialClipboardImage(dt)).toBe(true);
    const extracted = await extractImageFromDataTransfer(dt);
    expect(extracted).not.toBeNull();
    expect(extracted?.mimeType).toBe('image/png');
    expect(extracted?.buffer.byteLength).toBe(pngBytes.byteLength);
  });

  it('encodes raw image ArrayBuffer to base64 losslessly for passthrough data URLs', () => {
    const raw = b64ToBytes(TINY_PNG_B64);
    expect(arrayBufferToBase64(raw.buffer)).toBe(TINY_PNG_B64);
  });

  it('allows only local image URIs including Capacitor content bridges and rejects remote http(s) URLs', () => {
    expect(isLocalImageUri(`data:image/png;base64,${TINY_PNG_B64}`)).toBe(true);
    expect(isLocalImageUri('blob:https://localhost/abc-123')).toBe(true);
    expect(isLocalImageUri('content://media/external/images/media/42')).toBe(true);
    expect(isLocalImageUri('file:///storage/emulated/0/Pictures/shot.png')).toBe(true);
    expect(isLocalImageUri('http://localhost/_capacitor_file_/storage/shot.png')).toBe(true);
    expect(isLocalImageUri('http://localhost/_capacitor_content_/com.google.android.inputmethod/123')).toBe(true);
    expect(isLocalImageUri('https://example.com/pic.png')).toBe(false);
  });

  it('extracts image src from Android/Chrome HTML clipboard markup', () => {
    const html = `<html><body><!--StartFragment--><img src="data:image/webp;base64,${TINY_PNG_B64}" alt="copied" /><!--EndFragment--></body></html>`;
    const src = extractImageUriFromHtml(html);
    expect(src).toBe(`data:image/webp;base64,${TINY_PNG_B64}`);
  });

  it('detects clipboard images without intercepting ordinary rich HTML text', () => {
    const imageHtmlDt = {
      files: [],
      items: [],
      getData: (type: string) =>
        type === 'text/html' ? `<img src="data:image/png;base64,${TINY_PNG_B64}">` : '',
    } as unknown as DataTransfer;
    expect(hasPotentialClipboardImage(imageHtmlDt)).toBe(true);

    const plainRichTextDt = {
      files: [],
      items: [],
      getData: (type: string) => (type === 'text/html' ? '<p><b>Hello</b> world</p>' : 'Hello world'),
    } as unknown as DataTransfer;
    expect(hasPotentialClipboardImage(plainRichTextDt)).toBe(false);
  });
});
