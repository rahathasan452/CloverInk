import { describe, expect, it } from 'vitest';
import {
  extractOpenAiMessageText,
  insertPlainTextUnderEmbed,
  sanitizeOcrText,
  upsertOcrMarkdownComment,
} from '../src/ocr/ocrComment';

describe('ocrComment', () => {
  it('inserts hidden OCR comment right below wiki-link embed', () => {
    const md = '# Lecture Notes\n\n![[CloverInk-01.svg]]\n\nNext paragraph.';
    const out = upsertOcrMarkdownComment(
      md,
      'CloverInk-01.svg',
      'attachments/CloverInk-01.svg',
      'Quadratic equation ax^2 + bx + c = 0'
    );

    expect(out).toContain('![[CloverInk-01.svg]]\n%% cloverink-ocr-start:CloverInk-01.svg\nQuadratic equation ax^2 + bx + c = 0\ncloverink-ocr-end %%');
  });

  it('inserts hidden OCR comment right below standard Markdown image embed', () => {
    const md = 'Diagram:\n![sketch](assets/sketch%201.svg)\nDone.';
    const out = upsertOcrMarkdownComment(
      md,
      'sketch%201.svg',
      'assets/sketch%201.svg',
      'Flowchart step 1'
    );

    expect(out).toContain('![sketch](assets/sketch%201.svg)\n%% cloverink-ocr-start:sketch%201.svg');
  });

  it('updates an existing OCR comment block without duplicating', () => {
    const first = upsertOcrMarkdownComment(
      '![[note.svg]]',
      'note.svg',
      'note.svg',
      'Old text'
    );
    const second = upsertOcrMarkdownComment(
      first,
      'note.svg',
      'note.svg',
      'Updated handwriting text'
    );

    expect(second).not.toContain('Old text');
    expect(second).toContain('Updated handwriting text');
    expect(second.match(/cloverink-ocr-start:note\.svg/g)).toHaveLength(1);
  });

  it('escapes %% delimiters inside OCR text', () => {
    expect(sanitizeOcrText('Progress 100%% complete')).toBe('Progress 100% % complete');
  });

  it('removes existing OCR comment when text is cleared', () => {
    const withComment = upsertOcrMarkdownComment(
      '![[note.svg]]\nAfter',
      'note.svg',
      'note.svg',
      'Some notes'
    );
    const cleared = upsertOcrMarkdownComment(withComment, 'note.svg', 'note.svg', '   ');
    expect(cleared).not.toContain('cloverink-ocr-start');
    expect(cleared).toContain('![[note.svg]]');
    expect(cleared).toContain('After');
  });

  it('inserts plain OCR text directly under the matching embed line', () => {
    const md = '# Receipt\n\n![[receipt-2026.png]]\n\nFooter note.';
    const out = insertPlainTextUnderEmbed(
      md,
      'receipt-2026.png',
      'attachments/receipt-2026.png',
      'Total: $42.00'
    );
    expect(out).toBe('# Receipt\n\n![[receipt-2026.png]]\n\nTotal: $42.00\n\nFooter note.');
  });

  it('inserts plain OCR text beneath an existing hidden OCR comment block', () => {
    const withComment = upsertOcrMarkdownComment(
      '![[board.png]]\n\nNext section.',
      'board.png',
      'board.png',
      'Hidden search index'
    );
    const out = insertPlainTextUnderEmbed(withComment, 'board.png', 'board.png', 'Visible transcript');
    const commentEndIdx = out.indexOf('cloverink-ocr-end %%');
    const visibleIdx = out.indexOf('Visible transcript');
    expect(commentEndIdx).toBeGreaterThan(-1);
    expect(visibleIdx).toBeGreaterThan(commentEndIdx);
  });

  it('appends plain OCR text at the end if the embed line is absent', () => {
    const out = insertPlainTextUnderEmbed('# Standalone Note', 'missing.png', 'missing.png', 'Extracted words');
    expect(out).toBe('# Standalone Note\n\nExtracted words\n');
  });

  it('extracts OpenAI OCR message text from plain strings and content-part arrays', () => {
    expect(extractOpenAiMessageText('  Hello World \n')).toBe('Hello World');
    expect(
      extractOpenAiMessageText([
        { type: 'text', text: 'Line 1' },
        { type: 'text', text: '  Line 2  ' },
        'Line 3',
        { type: 'image_url', url: 'ignored' },
        { content: 'Fallback part' },
      ])
    ).toBe('Line 1\nLine 2\nLine 3\nFallback part');
    expect(extractOpenAiMessageText(null)).toBe('');
    expect(extractOpenAiMessageText(123)).toBe('');
  });

  it('matches relative ../ links and URL-encoded spaces for OCR comment and plain text insert', () => {
    const md = '# Notes\n\n![sketch](../attachments/My%20Photo.png)\n\nFooter';
    const withComment = upsertOcrMarkdownComment(
      md,
      'My Photo.png',
      'attachments/My Photo.png',
      'Decoded handwriting'
    );
    expect(withComment).toContain(
      '![sketch](../attachments/My%20Photo.png)\n%% cloverink-ocr-start:My Photo.png\nDecoded handwriting\ncloverink-ocr-end %%'
    );

    const withVisible = insertPlainTextUnderEmbed(
      withComment,
      'My Photo.png',
      'attachments/My Photo.png',
      'Visible transcript'
    );
    expect(withVisible.indexOf('Visible transcript')).toBeGreaterThan(
      withVisible.indexOf('cloverink-ocr-end %%')
    );
  });
});
