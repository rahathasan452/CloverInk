import { describe, expect, it } from 'vitest';
import {
  bindOverlayActionButton,
  isolateOverlayActionsBar,
  OverlayEventLike,
  OverlayEventTargetLike,
  shouldShowOverlayForImageSize,
} from '../src/ui/overlayEvents';

interface MockEvent extends OverlayEventLike {
  defaultPrevented: boolean;
  propagationStopped: boolean;
  immediatePropagationStopped: boolean;
}

class MockNode implements OverlayEventTargetLike {
  private listeners = new Map<string, Array<(ev: MockEvent) => void>>();

  constructor(private parent: MockNode | null = null) {}

  addEventListener(type: string, listener: (ev: OverlayEventLike) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener as (ev: MockEvent) => void);
    this.listeners.set(type, list);
  }

  dispatch(
    type: string,
    extra: Partial<Pick<MockEvent, 'pointerId' | 'pointerType' | 'button' | 'clientX' | 'clientY'>> = {}
  ): MockEvent {
    const ev: MockEvent = {
      ...extra,
      defaultPrevented: false,
      propagationStopped: false,
      immediatePropagationStopped: false,
      preventDefault() {
        ev.defaultPrevented = true;
      },
      stopPropagation() {
        ev.propagationStopped = true;
      },
      stopImmediatePropagation() {
        ev.immediatePropagationStopped = true;
        ev.propagationStopped = true;
      },
    };

    let current: MockNode | null = this;
    while (current) {
      const list = current.listeners.get(type) ?? [];
      for (const listener of list) {
        listener(ev);
        if (ev.immediatePropagationStopped) {
          break;
        }
      }
      if (ev.propagationStopped) {
        break;
      }
      current = current.parent;
    }

    return ev;
  }
}

function createTree() {
  const embedEl = new MockNode(null);
  const actionsEl = new MockNode(embedEl);
  const btnEl = new MockNode(actionsEl);
  const leakedEvents: string[] = [];

  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'click', 'touchstart']) {
    embedEl.addEventListener(type, () => {
      leakedEvents.push(type);
    });
  }

  isolateOverlayActionsBar(actionsEl);
  return { embedEl, actionsEl, btnEl, leakedEvents };
}

describe('overlayEvents', () => {
  it('activates once on pointerdown + pointerup and isolates from embed', () => {
    const { btnEl, leakedEvents } = createTree();
    let count = 0;
    bindOverlayActionButton(btnEl, () => {
      count++;
    });

    btnEl.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 20, clientY: 20 });
    const upEv = btnEl.dispatch('pointerup', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 24, clientY: 22 });

    expect(count).toBe(1);
    expect(upEv.defaultPrevented).toBe(true);
    expect(leakedEvents).toEqual([]);
  });

  it('deduplicates pointerup followed immediately by click', () => {
    const { btnEl, leakedEvents } = createTree();
    let count = 0;
    bindOverlayActionButton(btnEl, () => {
      count++;
    });

    btnEl.dispatch('pointerdown', { pointerId: 2, pointerType: 'pen', button: 0, clientX: 10, clientY: 10 });
    btnEl.dispatch('pointerup', { pointerId: 2, pointerType: 'pen', button: 0, clientX: 11, clientY: 10 });
    btnEl.dispatch('click', { clientX: 11, clientY: 10 });

    expect(count).toBe(1);
    expect(leakedEvents).toEqual([]);
  });

  it('activates on synthetic click alone (keyboard Enter/Space)', () => {
    const { btnEl, leakedEvents } = createTree();
    let count = 0;
    bindOverlayActionButton(btnEl, () => {
      count++;
    });

    const clickEv = btnEl.dispatch('click');
    expect(count).toBe(1);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(leakedEvents).toEqual([]);
  });

  it('does not activate on pointerup when pointer dragged >= 14px', () => {
    const { btnEl, leakedEvents } = createTree();
    let count = 0;
    bindOverlayActionButton(btnEl, () => {
      count++;
    });

    btnEl.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', clientX: 10, clientY: 10 });
    btnEl.dispatch('pointerup', { pointerId: 3, pointerType: 'touch', clientX: 30, clientY: 10 });

    expect(count).toBe(0);
    expect(leakedEvents).toEqual([]);
  });

  it('ignores secondary mouse button on pointerdown/pointerup', () => {
    const { btnEl, leakedEvents } = createTree();
    let count = 0;
    bindOverlayActionButton(btnEl, () => {
      count++;
    });

    btnEl.dispatch('pointerdown', { pointerId: 4, pointerType: 'mouse', button: 2, clientX: 10, clientY: 10 });
    btnEl.dispatch('pointerup', { pointerId: 4, pointerType: 'mouse', button: 2, clientX: 10, clientY: 10 });

    expect(count).toBe(0);
    expect(leakedEvents).toEqual([]);
  });

  it('prevents default and blocks bubbling on mousedown and dblclick in actions bar', () => {
    const { actionsEl, leakedEvents } = createTree();
    const downEv = actionsEl.dispatch('mousedown');
    const dblEv = actionsEl.dispatch('dblclick');

    expect(downEv.defaultPrevented).toBe(true);
    expect(dblEv.defaultPrevented).toBe(true);
    expect(leakedEvents).toEqual([]);
  });

  it('shows overlay only on reasonably sized images and hides tiny icons/unloaded boxes', () => {
    expect(shouldShowOverlayForImageSize(32, 32, 32, 32)).toBe(false);
    expect(shouldShowOverlayForImageSize(150, 48, 150, 48)).toBe(false);
    expect(shouldShowOverlayForImageSize(240, 180, 240, 180)).toBe(true);
    // Uses natural size fallback before layout width stabilizes
    expect(shouldShowOverlayForImageSize(0, 0, 800, 600)).toBe(true);
    expect(shouldShowOverlayForImageSize(0, 0, 24, 24)).toBe(false);
    expect(shouldShowOverlayForImageSize(0, 0, 0, 0)).toBe(false);
  });
});
