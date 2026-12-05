export interface InlineVerticalExpansionOptions {
  triggerMargin?: number;
  expandStep?: number;
  maxHeight?: number;
}

export interface InlineVerticalShrinkOptions {
  minHostHeight?: number;
  bottomPadding?: number;
  shrinkThreshold?: number;
}

export interface WrapResizeParams {
  prevWidth: number;
  prevHeight: number;
  nextWidth: number;
  nextHeight: number;
  hasUserAdjustedViewport: boolean;
  inlineHeightAutoExpanded: boolean;
  offsetX: number;
  offsetY: number;
}

export interface WrapResizeResult {
  action: 'fit' | 'shift-x' | 'keep';
  offsetX: number;
  offsetY: number;
}

/**
 * Computes initial host height for inline handwritten canvases so tall existing
 * notes open with comfortable vertical room without overflowing small screens.
 */
export function computeInitialInlineHeight(
  docWidth: number,
  docHeight: number,
  containerWidth: number,
  chromeHeight: number,
  viewportHeight: number
): number {
  const baseH = 380;
  if (docWidth <= 0 || docHeight <= 0 || containerWidth <= 0) {
    return baseH;
  }

  const maxInitial = Math.max(baseH, Math.min(720, Math.floor((viewportHeight || 800) * 0.72)));
  const availW = Math.max(160, containerWidth - 20);
  const idealCanvasH = Math.ceil((availW * docHeight) / docWidth);
  const totalIdeal = idealCanvasH + Math.max(0, chromeHeight) + 16;

  if (totalIdeal <= baseH) {
    return baseH;
  }

  return Math.max(340, Math.min(maxInitial, totalIdeal));
}

/**
 * Determines whether an inline canvas host should grow taller vertically as the
 * user writes or types near the bottom edge of the visible canvas area.
 */
export function computeInlineVerticalExpansion(
  currentHostHeight: number,
  wrapHeight: number,
  elementBottomScreenY: number,
  options?: InlineVerticalExpansionOptions
): number | null {
  const triggerMargin = options?.triggerMargin ?? 96;
  const expandStep = options?.expandStep ?? 180;
  const maxHeight = options?.maxHeight ?? 2400;

  if (
    currentHostHeight <= 0 ||
    wrapHeight <= 0 ||
    currentHostHeight >= maxHeight ||
    elementBottomScreenY <= wrapHeight - triggerMargin
  ) {
    return null;
  }

  const overflow = Math.max(0, elementBottomScreenY - (wrapHeight - triggerMargin));
  const increments = Math.max(1, Math.ceil(overflow / expandStep));
  const nextHeight = Math.min(maxHeight, Math.round(currentHostHeight + increments * expandStep));

  return nextHeight > currentHostHeight ? nextHeight : null;
}

/**
 * Reclaims unused vertical document height after strokes or elements are erased,
 * keeping comfortable padding below the lowest remaining element.
 */
export function computeInlineDocShrinkHeight(
  currentDocHeight: number,
  contentMaxY: number,
  minDocHeight = 700
): number {
  if (currentDocHeight <= minDocHeight) {
    return currentDocHeight;
  }
  if (contentMaxY <= 0) {
    return minDocHeight;
  }
  const needed = Math.max(minDocHeight, Math.ceil((contentMaxY + 260) / 400) * 400);
  return Math.min(currentDocHeight, needed);
}

/**
 * Determines whether an expanded inline host should shrink back vertically
 * after erasing, deleting, clearing, moving up, or undoing elements.
 */
export function computeInlineVerticalShrink(
  currentHostHeight: number,
  wrapHeight: number,
  contentBottomScreenY: number,
  options?: InlineVerticalShrinkOptions
): number | null {
  const minHostHeight = options?.minHostHeight ?? 380;
  const bottomPadding = options?.bottomPadding ?? 140;
  const shrinkThreshold = options?.shrinkThreshold ?? 60;

  if (currentHostHeight <= minHostHeight || wrapHeight <= 0) {
    return null;
  }

  const chromeHeight = Math.max(0, currentHostHeight - wrapHeight);
  const desiredWrapH = contentBottomScreenY > 0 ? contentBottomScreenY + bottomPadding : 0;
  const targetHostH = Math.max(minHostHeight, Math.round(desiredWrapH + chromeHeight));

  if (currentHostHeight - targetHostH < shrinkThreshold) {
    return null;
  }

  return targetHostH;
}

/**
 * Decides how canvas pan/zoom should respond when its wrapper resizes:
 * - Initial layout width settle (e.g. mobile Live Preview finishing mount) re-fits
 *   the document so it never stays stuck off-center.
 * - Vertical auto-expansion keeps scale & offset steady so writing doesn't jump.
 * - Width changes after manual zoom/auto-expand shift offsetX cleanly to stay centered.
 */
export function computeViewportOnWrapResize(params: WrapResizeParams): WrapResizeResult {
  const {
    prevWidth,
    prevHeight,
    nextWidth,
    nextHeight,
    hasUserAdjustedViewport,
    inlineHeightAutoExpanded,
    offsetX,
    offsetY,
  } = params;

  const widthChanged = Math.abs(nextWidth - prevWidth) > 1;
  const heightChanged = Math.abs(nextHeight - prevHeight) > 1;

  if (!hasUserAdjustedViewport && !inlineHeightAutoExpanded) {
    if (widthChanged || (prevHeight === 0 && heightChanged)) {
      return { action: 'fit', offsetX, offsetY };
    }
    return { action: 'keep', offsetX, offsetY };
  }

  if (widthChanged && prevWidth > 0) {
    return {
      action: 'shift-x',
      offsetX: offsetX + (nextWidth - prevWidth) / 2,
      offsetY,
    };
  }

  return { action: 'keep', offsetX, offsetY };
}
