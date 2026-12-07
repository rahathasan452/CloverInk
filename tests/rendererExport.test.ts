import { describe, expect, it } from 'vitest';
import { computeRasterExportScale, computeUsedExportRect } from '../src/engine/renderer';
import { createEmptyDocument } from '../src/types';

describe('computeRasterExportScale', () => {
  it('keeps 1x export dimensions when no high-density images are embedded', () => {
    expect(
      computeRasterExportScale({
        fullWidth: 1000,
        fullHeight: 800,
        docWidth: 1000,
        docHeight: 800,
        imageSizes: [],
        baseNaturalSize: { width: 1000, height: 800 },
      })
    ).toBe(1);
  });

  it('scales PNG export up to preserve sharp pasted/uploaded ImageElements within cap', () => {
    // A 1600x1000 screenshot placed into a 500x312 box on an 800x600 canvas needs ~3.2x
    const scale = computeRasterExportScale({
      fullWidth: 800,
      fullHeight: 600,
      docWidth: 800,
      docHeight: 600,
      imageSizes: [
        { docWidth: 500, docHeight: 312, naturalWidth: 1600, naturalHeight: 1000 },
      ],
    });
    expect(scale).toBeCloseTo(3.21, 1);

    // Respects maxDimension (4096px) so oversized exports never blow mobile memory
    const capped = computeRasterExportScale({
      fullWidth: 2048,
      fullHeight: 1500,
      docWidth: 2048,
      docHeight: 1500,
      imageSizes: [
        { docWidth: 600, docHeight: 400, naturalWidth: 2400, naturalHeight: 1600 },
      ],
    });
    expect(capped).toBe(2);
  });
});

describe('computeUsedExportRect', () => {
  it('trims unused expanded margins when nothing is drawn in them', () => {
    const doc = createEmptyDocument('image-annotation', 800, 600, false);
    doc.margins = { top: 200, right: 300, bottom: 250, left: 150 };

    const rect = computeUsedExportRect(doc, true);
    expect(rect).toEqual({ x: 150, y: 200, width: 800, height: 600 });
  });

  it('includes pasted images or strokes extending into expanded margins while trimming empty sides', () => {
    const doc = createEmptyDocument('image-annotation', 800, 600, false);
    doc.margins = { top: 200, right: 400, bottom: 300, left: 200 };
    doc.elements.push({
      id: 'img-1',
      type: 'image',
      x: 1020,
      y: 250,
      width: 200,
      height: 150,
      dataUrl: 'data:image/png;base64,AAAA',
    });

    // Left (200), top (200), and bottom (300) empty margins are trimmed;
    // right expands just enough to cover x=1020..1220 (+4px AA pad -> 1224)
    const rect = computeUsedExportRect(doc, true);
    expect(rect.x).toBe(200);
    expect(rect.y).toBe(200);
    expect(rect.width).toBe(1024);
    expect(rect.height).toBe(600);
  });

  it('honors an explicit user crop rectangle', () => {
    const doc = createEmptyDocument('image-annotation', 800, 600, false);
    doc.margins = { top: 100, right: 100, bottom: 100, left: 100 };
    doc.crop = { x: 120, y: 140, width: 400, height: 300 };

    expect(computeUsedExportRect(doc, true)).toEqual({ x: 120, y: 140, width: 400, height: 300 });
  });
});
