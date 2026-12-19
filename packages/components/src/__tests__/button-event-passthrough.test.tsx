import { Pressable } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../ui/button';
import { Text } from '../ui/text';

// RN-web's Pressable holds onPressIn back for a short delay after mousedown, so the clock is driven by hand.
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

// RN-web's Pressable starts a press from the responder system's mousedown and hovers from pointerenter (jsdom has PointerEvent).
const pressIn = (el: Element) => act(() => { fireEvent.mouseDown(el, { button: 0, buttons: 1 }); vi.advanceTimersByTime(100); });
const pressOut = (el: Element) => act(() => { fireEvent.mouseUp(el, { button: 0 }); });
const hoverIn = (el: Element) => act(() => { fireEvent.pointerEnter(el, { pointerType: 'mouse' }); });
const hoverOut = (el: Element) => act(() => { fireEvent.pointerLeave(el, { pointerType: 'mouse' }); });

describe('Button event passthrough (BUTTON-EVENT-PASSTHROUGH-TEST)', () => {
  it('E1 hands the event object to onHoverIn, onHoverOut, onPressIn and onPressOut', () => {
    const onHoverIn = vi.fn(), onHoverOut = vi.fn(), onPressIn = vi.fn(), onPressOut = vi.fn();
    render(
      <Button testID="b" onHoverIn={onHoverIn} onHoverOut={onHoverOut} onPressIn={onPressIn} onPressOut={onPressOut}>
        <Text>Save</Text>
      </Button>
    );
    const button = screen.getByTestId('b');
    hoverIn(button);
    pressIn(button);
    pressOut(button);
    hoverOut(button);
    for (const handler of [onHoverIn, onHoverOut, onPressIn, onPressOut]) {
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith(expect.objectContaining({ nativeEvent: expect.anything() }));
    }
  });

  it('E2 hands the event object to the same four handlers with asChild', () => {
    const onHoverIn = vi.fn(), onHoverOut = vi.fn(), onPressIn = vi.fn(), onPressOut = vi.fn();
    render(
      <Button asChild onHoverIn={onHoverIn} onHoverOut={onHoverOut} onPressIn={onPressIn} onPressOut={onPressOut}>
        <Pressable testID="b"><Text>Save</Text></Pressable>
      </Button>
    );
    const button = screen.getByTestId('b');
    hoverIn(button);
    pressIn(button);
    pressOut(button);
    hoverOut(button);
    for (const handler of [onHoverIn, onHoverOut, onPressIn, onPressOut]) {
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith(expect.objectContaining({ nativeEvent: expect.anything() }));
    }
  });
});
