export interface OverlayEventLike {
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation?(): void;
  pointerId?: number;
  pointerType?: string;
  button?: number;
  clientX?: number;
  clientY?: number;
}

export interface OverlayEventTargetLike {
  addEventListener(
    type: string,
    listener: (ev: OverlayEventLike) => void,
    options?: boolean | AddEventListenerOptions
  ): void;
}

/**
 * Prevents pointer/mouse/click interactions inside the floating overlay bar from
 * bubbling up to CodeMirror 6 embeds or Obsidian's native image handlers.
 */
export function isolateOverlayActionsBar(actionsEl: OverlayEventTargetLike): void {
  const stopOnly = (e: OverlayEventLike) => {
    e.stopPropagation();
  };
  const preventAndStop = (e: OverlayEventLike) => {
    e.preventDefault();
    e.stopPropagation();
  };

  actionsEl.addEventListener('pointerdown', stopOnly);
  actionsEl.addEventListener('pointerup', stopOnly);
  actionsEl.addEventListener('mouseup', stopOnly);
  actionsEl.addEventListener('click', stopOnly);
  actionsEl.addEventListener('mousedown', preventAndStop);
  actionsEl.addEventListener('dblclick', preventAndStop);
  actionsEl.addEventListener('touchstart', stopOnly, { passive: true });
}

/**
 * Binds an overlay action button using both pointerup (for responsive stylus/touch
 * and Live Preview clicks) and click (for keyboard/mouse/synthetic activation),
 * deduplicated so rapid pointerup + click only fires once.
 */
export function bindOverlayActionButton(
  btn: OverlayEventTargetLike,
  onActivate: () => void,
  dedupMs = 350
): void {
  let downPointerId: number | null = null;
  let downX = 0;
  let downY = 0;
  let lastTriggeredAt = 0;

  const trigger = () => {
    const now = Date.now();
    if (now - lastTriggeredAt < dedupMs) {
      return;
    }
    lastTriggeredAt = now;
    onActivate();
  };

  btn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    const pointerType = e.pointerType ?? 'mouse';
    const button = e.button ?? 0;
    if (pointerType !== 'mouse' || button === 0) {
      downPointerId = e.pointerId ?? 0;
      downX = e.clientX ?? 0;
      downY = e.clientY ?? 0;
    }
  });

  btn.addEventListener('pointerup', (e) => {
    e.stopPropagation();
    const pointerId = e.pointerId ?? 0;
    if (downPointerId !== null && pointerId === downPointerId) {
      downPointerId = null;
      const dist = Math.hypot((e.clientX ?? 0) - downX, (e.clientY ?? 0) - downY);
      if (dist < 14) {
        e.preventDefault();
        e.stopImmediatePropagation?.();
        trigger();
      }
    }
  });

  btn.addEventListener('pointercancel', () => {
    downPointerId = null;
  });

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    trigger();
  });
}

/**
 * Hides overlay action buttons on tiny icons/badges and waits when an image
 * has not laid out or decoded yet.
 */
export function shouldShowOverlayForImageSize(
  renderedW: number,
  renderedH: number,
  naturalW: number,
  naturalH: number,
  minWidth = 120,
  minHeight = 64
): boolean {
  if (renderedW > 0 && renderedH > 0) {
    return renderedW >= minWidth && renderedH >= minHeight;
  }
  if (naturalW > 0 && naturalH > 0) {
    return naturalW >= minWidth && naturalH >= minHeight;
  }
  return false;
}
