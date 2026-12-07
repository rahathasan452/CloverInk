import { describe, expect, it } from 'vitest';
import { replaceEmbedLinkInMarkdown } from '../src/storage/embedLink';

describe('replaceEmbedLinkInMarkdown', () => {
  it('replaces a plain wikilink in the middle of a note on the exact line', () => {
    const md = ['# Title', 'Intro text', '![[photo.png]]', 'Footer text'].join('\n');
    const res = replaceEmbedLinkInMarkdown(
      md,
      'photo.png',
      'attachments/photo.png',
      '![[photo-annotated.png]]'
    );

    expect(res.matched).toBe(true);
    expect(res.lineIndex).toBe(2);
    expect(res.updatedLine).toBe('![[photo-annotated.png]]');
    expect(res.content).toBe(['# Title', 'Intro text', '![[photo-annotated.png]]', 'Footer text'].join('\n'));
  });

  it('preserves width and alias suffixes on wikilinks', () => {
    const md = 'Before\n![[Pasted image 1.png|500]]\nAfter';
    const res = replaceEmbedLinkInMarkdown(
      md,
      'Pasted image 1.png',
      'Assets/Pasted image 1.png',
      '![[Pasted image 1-annotated.png]]'
    );

    expect(res.matched).toBe(true);
    expect(res.lineIndex).toBe(1);
    expect(res.updatedLine).toBe('![[Pasted image 1-annotated.png|500]]');
  });

  it('matches relative subfolder wikilinks against full vault path', () => {
    const md = 'Top\n![[sub/diagram.jpg|Diagram|320]]\nBottom';
    const res = replaceEmbedLinkInMarkdown(
      md,
      'diagram.jpg',
      'notes/sub/diagram.jpg',
      '![[notes/sub/diagram-annotated.png]]'
    );

    expect(res.matched).toBe(true);
    expect(res.lineIndex).toBe(1);
    expect(res.updatedLine).toBe('![[notes/sub/diagram-annotated.png|Diagram|320]]');
  });

  it('replaces URL-encoded markdown image embeds while preserving alt text', () => {
    const md = 'Line 0\n![circuit](attachments/Pasted%20image%201.png)\nLine 2';
    const res = replaceEmbedLinkInMarkdown(
      md,
      'Pasted image 1.png',
      'attachments/Pasted image 1.png',
      '![](attachments/Pasted%20image%201-annotated.png)'
    );

    expect(res.matched).toBe(true);
    expect(res.lineIndex).toBe(1);
    expect(res.updatedLine).toBe('![circuit](attachments/Pasted%20image%201-annotated.png)');
  });

  it('replaces angle-bracket markdown image embeds cleanly', () => {
    const md = '![fig](<attachments/Pasted image 1.png>)';
    const res = replaceEmbedLinkInMarkdown(
      md,
      'Pasted image 1.png',
      'attachments/Pasted image 1.png',
      '![[attachments/Pasted image 1-annotated.png]]'
    );

    expect(res.matched).toBe(true);
    expect(res.updatedLine).toBe('![fig](<attachments/Pasted image 1-annotated.png>)');
  });

  it('encodes parentheses in non-angle-bracket markdown image filenames', () => {
    const md = 'Figure:\n![fig](attachments/Diagram%20%281%29.png)';
    const res = replaceEmbedLinkInMarkdown(
      md,
      'Diagram (1).png',
      'attachments/Diagram (1).png',
      '![[attachments/Diagram (1)-annotated.png]]'
    );

    expect(res.matched).toBe(true);
    expect(res.updatedLine).toBe('![fig](attachments/Diagram%20%281%29-annotated.png)');
  });

  it('returns matched=false without altering content when image is not in note', () => {
    const md = '# Heading\n![[other.png]]';
    const res = replaceEmbedLinkInMarkdown(
      md,
      'missing.png',
      'attachments/missing.png',
      '![[missing-annotated.png]]'
    );

    expect(res.matched).toBe(false);
    expect(res.lineIndex).toBe(-1);
    expect(res.content).toBe(md);
  });
});
