import { describe, expect, it } from 'vitest';
import { computeRasterExportScale } from '../src/engine/renderer';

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
