import { describe, expect, it } from 'vitest';
import {
  computeInitialInlineHeight,
  computeInlineVerticalExpansion,
  computeViewportOnWrapResize,
} from '../src/engine/inlineLayout';

describe('inlineLayout', () => {
  it('computes initial inline height for standard, tall, and small mobile viewports', () => {
    // Landscape note on desktop fits within default 380px
    expect(computeInitialInlineHeight(1200, 350, 700, 62, 900)).toBe(380);

    // Tall multi-page note expands proportionally up to 72% of viewport (clamped <= 720)
    const tallH = computeInitialInlineHeight(1200, 1400, 600, 62, 1000);
    expect(tallH).toBeGreaterThan(380);
    expect(tallH).toBeLessThanOrEqual(720);

    // On a smaller phone viewport (640px tall), initial height respects 72% viewport cap
    const mobileTallH = computeInitialInlineHeight(1200, 2000, 360, 62, 640);
    expect(mobileTallH).toBe(460);
  });

  it('triggers smooth vertical auto-expansion near the bottom and clamps at maxHeight', () => {
    // Still plenty of room above trigger zone
    expect(computeInlineVerticalExpansion(380, 320, 180)).toBeNull();

    // Stroke reaches within 96px of wrapHeight (320 - 96 = 224) -> expands by +180
    expect(computeInlineVerticalExpansion(380, 320, 250)).toBe(560);

    // Large jump down adds multiple steps
    expect(computeInlineVerticalExpansion(380, 320, 500)).toBe(740);

    // Clamps cleanly at maxHeight (2400)
    expect(computeInlineVerticalExpansion(2300, 2240, 2230)).toBe(2400);
    expect(computeInlineVerticalExpansion(2400, 2340, 2330)).toBeNull();
  });

  it('keeps inline canvas centered across mobile width settles and vertical expansions', () => {
    // Initial mobile layout settle (width changes before user zoomed/expanded) -> fit
    expect(
      computeViewportOnWrapResize({
        prevWidth: 220,
        prevHeight: 320,
        nextWidth: 360,
        nextHeight: 320,
        hasUserAdjustedViewport: false,
        inlineHeightAutoExpanded: false,
        offsetX: 120,
        offsetY: 20,
      })
    ).toEqual({ action: 'fit', offsetX: 120, offsetY: 20 });

    // Pure vertical auto-expansion keeps current scale and scroll steady
    expect(
      computeViewportOnWrapResize({
        prevWidth: 360,
        prevHeight: 320,
        nextWidth: 360,
        nextHeight: 500,
        hasUserAdjustedViewport: false,
        inlineHeightAutoExpanded: true,
        offsetX: 10,
        offsetY: 14,
      })
    ).toEqual({ action: 'keep', offsetX: 10, offsetY: 14 });

    // Orientation / split-pane width change after auto-expand shifts offsetX half the delta
    expect(
      computeViewportOnWrapResize({
        prevWidth: 360,
        prevHeight: 500,
        nextWidth: 720,
        nextHeight: 500,
        hasUserAdjustedViewport: false,
        inlineHeightAutoExpanded: true,
        offsetX: 10,
        offsetY: 14,
      })
    ).toEqual({ action: 'shift-x', offsetX: 190, offsetY: 14 });
  });
});
