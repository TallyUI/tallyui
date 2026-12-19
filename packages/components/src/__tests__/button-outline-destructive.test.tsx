import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button, type ButtonProps } from '../ui/button';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';

// RN-web's Pressable holds onPressIn back for a short delay after mousedown, so the clock is driven by hand.
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function show(props: Partial<ButtonProps> = {}) {
  const ui = (p: Partial<ButtonProps>) => <Button testID="b" variant="outline-destructive" {...p}><Text>Delete</Text></Button>;
  const { rerender } = render(ui(props));
  return {
    button: screen.getByTestId('b'),
    label: () => renderedClasses(screen.getByText('Delete')),
    rerender: (next: Partial<ButtonProps>) => rerender(ui({ ...props, ...next })),
  };
}
// RN-web's Pressable starts a press from the responder system's mousedown and hovers from pointerenter (jsdom has PointerEvent).
const pressIn = (el: Element) => act(() => { fireEvent.mouseDown(el, { button: 0, buttons: 1 }); vi.advanceTimersByTime(100); });
const pressOut = (el: Element) => act(() => { fireEvent.mouseUp(el, { button: 0 }); });
const hoverIn = (el: Element) => act(() => { fireEvent.pointerEnter(el, { pointerType: 'mouse' }); });
const hoverOut = (el: Element) => act(() => { fireEvent.pointerLeave(el, { pointerType: 'mouse' }); });

describe('Button variant="outline-destructive"', () => {
  it('B1 draws a red border on the card that fills red on hover or press, with a neutral label at rest', () => {
    const { button, label } = show();
    expect(renderedClasses(button)).toEqual(expect.arrayContaining(['border', 'border-destructive', 'bg-card', 'web:hover:bg-destructive', 'active:bg-destructive']));
    expect(label()).toContain('text-foreground');
    expect(label()).not.toContain('text-destructive-foreground');
  });

  it('B2 turns the label the destructive foreground while pressed, and back on release', () => {
    const { button, label } = show();
    pressIn(button);
    expect(label()).toContain('text-destructive-foreground');
    pressOut(button);
    expect(label()).toContain('text-foreground');
    expect(label()).not.toContain('text-destructive-foreground');
  });

  it('B3 turns the label the destructive foreground while hovered, and back on leave', () => {
    const { button, label } = show();
    hoverIn(button);
    expect(label()).toContain('text-destructive-foreground');
    hoverOut(button);
    expect(label()).toContain('text-foreground');
    expect(label()).not.toContain('text-destructive-foreground');
  });

  it('B4 still calls the caller\'s own onPressIn and onHoverIn once each', () => {
    const onPressIn = vi.fn(), onHoverIn = vi.fn();
    const { button } = show({ onPressIn, onHoverIn });
    hoverIn(button);
    pressIn(button);
    expect(onHoverIn).toHaveBeenCalledTimes(1);
    expect(onPressIn).toHaveBeenCalledTimes(1);
  });

  it('B5 leaves another variant\'s label classes exactly as at rest when hovered and pressed', () => {
    const { button, label } = show({ variant: 'outline' });
    const rest = label();
    hoverIn(button);
    pressIn(button);
    expect(label()).toEqual(rest);
    expect(rest).not.toContain('text-destructive-foreground');
  });

  it('B6 keeps a disabled button\'s label neutral even if it was hovered or pressed when it turned disabled', () => {
    const { button, label, rerender } = show();
    hoverIn(button);
    pressIn(button);
    expect(label()).toContain('text-destructive-foreground');
    // No hover-out or press-out: the button turns disabled under the pointer, as Sign out does when signOutDisabled flips.
    rerender({ disabled: true });
    expect(label()).toContain('text-foreground');
    expect(label()).not.toContain('text-destructive-foreground');
  });
});
