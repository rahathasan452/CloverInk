import { describe, expect, it } from 'vitest';
import {
  computeSvgImagePixelScale,
  getDataUrlImageDimensions,
  isAdaptiveCloverSvg,
  parseCloverDataFromSvg,
  serializeDocumentToSvg,
} from '../src/storage/svgCodec';
import { createEmptyDocument } from '../src/types';

function makePngHeaderDataUrl(w: number, h: number): string {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  const dv = new DataView(bytes.buffer);
  dv.setUint32(16, w, false);
  dv.setUint32(20, h, false);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/png;base64,${btoa(bin)}`;
}

describe('svgCodec', () => {
  it('round-trips a full handwritten note with CDATA edge cases', () => {
    const doc = createEmptyDocument('note', 1000, 800, true);
    doc.elements.push(
      {
        id: 'stroke-1',
        type: 'stroke',
        penType: 'ink',
        color: '#111827',
        size: 5,
        opacity: 1,
        points: [
          [10, 10, 0.4],
          [60, 45, 0.7],
          [120, 80, 0.6],
        ],
        simulatePressure: false,
      },
      {
        id: 'shape-1',
        type: 'shape',
        shape: 'arrow',
        color: '#3b82f6',
        strokeWidth: 3,
        x1: 20,
        y1: 20,
        x2: 140,
        y2: 90,
      },
      {
        id: 'badge-1',
        type: 'badge',
        x: 200,
        y: 120,
        number: 1,
        color: '#ef4444',
        textColor: '#ffffff',
        radius: 16,
      },
      {
        id: 'text-1',
        type: 'text',
        x: 50,
        y: 220,
        text: 'Check edge ]]> sequence & <xml>',
        color: '#111827',
        fontSize: 18,
        bgColor: '#ffffff',
      }
    );

    const svg = serializeDocumentToSvg(doc);
    expect(isAdaptiveCloverSvg(svg)).toBe(true);
    expect(svg).not.toContain('prefers-color-scheme');

    const parsed = parseCloverDataFromSvg(svg);
    expect(parsed).not.toBeNull();
    expect(parsed?.elements).toHaveLength(4);
    const textEl = parsed?.elements.find((e) => e.id === 'text-1');
    expect(textEl && textEl.type === 'text' ? textEl.text : '').toBe(
      'Check edge ]]> sequence & <xml>'
    );
  });

  it('respects adaptToTheme=false flag', () => {
    const doc = createEmptyDocument('note', 800, 600, false);
    const svg = serializeDocumentToSvg(doc);
    expect(isAdaptiveCloverSvg(svg)).toBe(false);
  });

  it('includes exported paper template guides and preserves transform metadata', () => {
    const doc = createEmptyDocument('note', 800, 600, true, 'cornell', true);
    doc.imageRotation = 90;
    doc.flipX = true;
    doc.flipY = false;

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('class="cloverink-template"');

    const parsed = parseCloverDataFromSvg(svg);
    expect(parsed?.paperTemplate).toBe('cornell');
    expect(parsed?.exportTemplate).toBe(true);
    expect(parsed?.imageRotation).toBe(90);
    expect(parsed?.flipX).toBe(true);
  });

  it('serializes and round-trips rich text formatting and box styles', () => {
    const doc = createEmptyDocument('note', 1000, 800, true);
    doc.elements.push({
      id: 'rich-text-1',
      type: 'text',
      x: 300,
      y: 240,
      text: 'Important Note',
      color: '#111827',
      fontSize: 32,
      fontWeight: 'bold',
      fontStyle: 'italic',
      fontFamily: 'serif',
      align: 'center',
      boxStyle: 'sticky',
      bgColor: '#fef08a',
    });

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('font-weight="700"');
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('<rect ');

    const parsed = parseCloverDataFromSvg(svg);
    const parsedText = parsed?.elements.find((e) => e.id === 'rich-text-1');
    expect(parsedText?.type).toBe('text');
    if (parsedText && parsedText.type === 'text') {
      expect(parsedText.fontSize).toBe(32);
      expect(parsedText.fontWeight).toBe('bold');
      expect(parsedText.fontStyle).toBe('italic');
      expect(parsedText.fontFamily).toBe('serif');
      expect(parsedText.align).toBe('center');
      expect(parsedText.boxStyle).toBe('sticky');
      expect(parsedText.bgColor).toBe('#fef08a');
    }
  });

  it('exports rotated text transforms and graphite pencil grain filter in SVG', () => {
    const doc = createEmptyDocument('note', 1000, 800, true);
    doc.elements.push(
      {
        id: 'rot-text-1',
        type: 'text',
        x: 120,
        y: 160,
        text: 'Angled Text',
        color: '#ef4444',
        fontSize: 28,
        rotation: Math.PI / 4,
        boxStyle: 'none',
      },
      {
        id: 'pencil-1',
        type: 'stroke',
        penType: 'pencil',
        color: '#111827',
        size: 5,
        opacity: 1,
        simulatePressure: false,
        points: [
          [20, 20, 0.5, 0.6],
          [80, 60, 0.7, 0.7],
        ],
      }
    );

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('transform="rotate(45.00');
    expect(svg).toContain('id="cloverink-pencil-grain"');
    expect(svg).toContain('filter="url(#cloverink-pencil-grain)"');

    const parsed = parseCloverDataFromSvg(svg);
    const parsedText = parsed?.elements.find((e) => e.id === 'rot-text-1');
    expect(parsedText?.type === 'text' ? parsedText.rotation : 0).toBeCloseTo(Math.PI / 4, 5);
  });

  it('embeds @font-face style in SVG for aesthetic handwritten fonts without Comic Sans', () => {
    const doc = createEmptyDocument('note', 800, 600, true);
    doc.elements.push({
      id: 'hand-text-1',
      type: 'text',
      x: 80,
      y: 120,
      text: 'Aesthetic Note',
      color: '#111827',
      fontSize: 32,
      fontFamily: 'kalam',
      boxStyle: 'none',
    });

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('CloverInk Kalam');
    expect(svg).toContain('@font-face');
    expect(svg).not.toContain('Comic Sans');
  });

  it('exports rotated rect and ellipse shapes with SVG rotate transform', () => {
    const doc = createEmptyDocument('note', 800, 600, true);
    doc.elements.push({
      id: 'rot-rect-1',
      type: 'shape',
      shape: 'rect',
      color: '#3b82f6',
      strokeWidth: 3,
      x1: 100,
      y1: 100,
      x2: 200,
      y2: 160,
      rotation: Math.PI / 6,
    });

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('transform="rotate(30.00 150.0 130.0)"');
  });

  it('applies document crop rectangle to exported SVG viewBox in note mode', () => {
    const doc = createEmptyDocument('note', 1200, 900, true);
    doc.crop = { x: 100, y: 150, width: 420, height: 280 };
    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('viewBox="100 150 420 280"');
    expect(svg).toContain('width="420" height="280"');
  });

  it('exports default paperTemplate when exportTemplate is checked even if paperTemplate was omitted, and serializes ImageElement objects', () => {
    const doc = createEmptyDocument('note', 800, 600, true);
    delete doc.paperTemplate;
    doc.exportTemplate = true;
    doc.elements.push({
      id: 'img-obj-1',
      type: 'image',
      x: 100,
      y: 120,
      width: 240,
      height: 160,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      rotation: Math.PI / 4,
    });

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('class="cloverink-template"');
    expect(svg).toContain('<circle ');
    expect(svg).toContain('<image data-clover-img-id="img-obj-1" x="100" y="120" width="240" height="160"');
    expect(svg).toContain('transform="rotate(45.00 220.0 200.0)"');
    expect(svg).toContain('data-adaptive-theme="0"');
  });

  it('deduplicates embedded ImageElement base64 payloads in SVG and rehydrates them on parse', () => {
    const dataUrl = makePngHeaderDataUrl(1600, 900);
    expect(getDataUrlImageDimensions(dataUrl)).toEqual({ width: 1600, height: 900 });

    const doc = createEmptyDocument('note', 1200, 700, true);
    doc.elements.push({
      id: 'hd-img',
      type: 'image',
      x: 50,
      y: 60,
      width: 500,
      height: 280,
      dataUrl,
    });

    const svg = serializeDocumentToSvg(doc);
    // Compact 1x dimensions (no inflated bitmap cache)
    expect(svg).toContain('viewBox="26 36 548 328" width="548" height="328"');
    // Base64 payload must appear only ONCE (on <image>, not duplicated inside <metadata>)
    expect(svg.split(dataUrl).length - 1).toBe(1);

    // Re-parsing must restore the full dataUrl on the ImageElement
    const restored = parseCloverDataFromSvg(svg);
    expect(restored).not.toBeNull();
    expect(restored!.elements).toHaveLength(1);
    const restoredImg = restored!.elements[0];
    expect(restoredImg.type).toBe('image');
    if (restoredImg.type === 'image') {
      expect(restoredImg.dataUrl).toBe(dataUrl);
    }
  });
});
