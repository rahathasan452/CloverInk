import { describe, expect, it } from 'vitest';
import {
  extractImageUriFromHtml,
  hasPotentialClipboardImage,
  parseImageDataUrl,
} from '../src/storage/clipboardImage';

// Minimal 1x1 transparent PNG in base64
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('clipboardImage', () => {
  it('parses base64 data:image URLs into ArrayBuffer and MIME type', () => {
    const parsed = parseImageDataUrl(`data:image/png;base64,${TINY_PNG_B64}`);
    expect(parsed).not.toBeNull();
    expect(parsed?.mimeType).toBe('image/png');
    const bytes = new Uint8Array(parsed!.buffer);
    // PNG magic header: 89 50 4E 47
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);
    expect(bytes[2]).toBe(0x4e);
    expect(bytes[3]).toBe(0x47);
  });

  it('rejects non-image data URLs', () => {
    expect(parseImageDataUrl('data:text/plain;base64,SGVsbG8=')).toBeNull();
    expect(parseImageDataUrl('https://example.com/pic.png')).toBeNull();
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
