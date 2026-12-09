import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenOutsidePress } from '../hooks/outside-press';

// jsdom's pointer events may lack `pointerType`, so build a MouseEvent and set it.
function pointer(type: string, pointerType: string): PointerEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  return event as PointerEvent;
}
const click = () => document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));

describe('listenOutsidePress', () => {
  let stop: () => void = () => {};
  afterEach(() => stop());

  it('OP1: a mouse pointerdown calls it once, at once, with that event', () => {
    const onOutsidePress = vi.fn();
    stop = listenOutsidePress(onOutsidePress);
    const down = pointer('pointerdown', 'mouse');
    document.body.dispatchEvent(down);
    expect(onOutsidePress.mock.calls).toEqual([[down]]);
  });

  it('OP2: a touch pointerdown waits; the click that follows calls it once with the pointerdown', () => {
    const onOutsidePress = vi.fn();
    stop = listenOutsidePress(onOutsidePress);
    const down = pointer('pointerdown', 'touch');
    document.body.dispatchEvent(down);
    expect(onOutsidePress).not.toHaveBeenCalled();
    click();
    click();
    expect(onOutsidePress.mock.calls).toEqual([[down]]);
  });

  it('OP3: a touch pointerdown then pointercancel (a scroll) never calls it', () => {
    const onOutsidePress = vi.fn();
    stop = listenOutsidePress(onOutsidePress);
    document.body.dispatchEvent(pointer('pointerdown', 'touch'));
    document.body.dispatchEvent(pointer('pointercancel', 'touch'));
    click();
    expect(onOutsidePress).not.toHaveBeenCalled();
  });

  it('OP4: after the cleanup, neither a pending touch click nor a mouse pointerdown calls it', () => {
    const onOutsidePress = vi.fn();
    const cleanup = listenOutsidePress(onOutsidePress);
    document.body.dispatchEvent(pointer('pointerdown', 'touch'));
    cleanup();
    click();
    document.body.dispatchEvent(pointer('pointerdown', 'mouse'));
    expect(onOutsidePress).not.toHaveBeenCalled();
  });

  it('OP5: a click with detail 0 (keyboard, el.click()) is not a tap; the next real click calls it once', () => {
    const onOutsidePress = vi.fn();
    stop = listenOutsidePress(onOutsidePress);
    const down = pointer('pointerdown', 'touch');
    document.body.dispatchEvent(down);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(onOutsidePress).not.toHaveBeenCalled();
    click();
    click();
    expect(onOutsidePress.mock.calls).toEqual([[down]]);
  });
});
