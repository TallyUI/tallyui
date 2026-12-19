import * as React from 'react';
import { Pressable, type PressableProps, type View } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';

// As Button's asChild child it re-renders only when Button does (Slot hands it fresh handlers each time);
// Pressable's own hover/press state commits stay below it, so they do not count.
let renders = 0;
const RenderCounter = React.forwardRef<View, PressableProps>(function RenderCounter(props, ref) {
  renders += 1;
  return <Pressable ref={ref} {...props} />;
});

// RN-web's Pressable holds onPressIn back for a short delay after mousedown, so the clock is driven by hand.
beforeEach(() => { vi.useFakeTimers(); renders = 0; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

// RN-web's Pressable starts a press from the responder system's mousedown and hovers from pointerenter (jsdom has PointerEvent).
const pressIn = (el: Element) => act(() => { fireEvent.mouseDown(el, { button: 0, buttons: 1 }); vi.advanceTimersByTime(100); });
const pressOut = (el: Element) => act(() => { fireEvent.mouseUp(el, { button: 0 }); });
const hoverIn = (el: Element) => act(() => { fireEvent.pointerEnter(el, { pointerType: 'mouse' }); });
const hoverOut = (el: Element) => act(() => { fireEvent.pointerLeave(el, { pointerType: 'mouse' }); });

describe('Button hover and press state', () => {
  it('S1 keeps the default label classes and skips re-rendering on hover and press', () => {
    render(
      <Button asChild><RenderCounter testID="b"><Text>Save</Text></RenderCounter></Button>
    );
    const mounted = renders;
    expect(mounted).toBeGreaterThanOrEqual(1);
    const button = screen.getByTestId('b');
    const rest = renderedClasses(screen.getByText('Save'));
    hoverIn(button);
    pressIn(button);
    expect(renders).toBe(mounted);
    expect(renderedClasses(screen.getByText('Save'))).toEqual(rest);
  });

  it('S2 re-renders the outline-destructive label on hover', () => {
    render(
      <Button asChild variant="outline-destructive"><RenderCounter testID="b"><Text>Save</Text></RenderCounter></Button>
    );
    const mounted = renders;
    expect(mounted).toBeGreaterThanOrEqual(1);
    hoverIn(screen.getByTestId('b'));
    expect(renders).toBeGreaterThan(mounted);
    expect(renderedClasses(screen.getByText('Save'))).toContain('text-destructive-foreground');
  });

  it('S3 calls each default Button hover and press handler once', () => {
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
    expect(onHoverIn).toHaveBeenCalledTimes(1);
    expect(onHoverOut).toHaveBeenCalledTimes(1);
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
  });

  it('S4 calls onHoverIn and onPressIn once each with asChild', () => {
    const onHoverIn = vi.fn(), onPressIn = vi.fn();
    render(
      <Button asChild onHoverIn={onHoverIn} onPressIn={onPressIn}>
        <Pressable testID="b"><Text>Save</Text></Pressable>
      </Button>
    );
    const button = screen.getByTestId('b');
    hoverIn(button);
    pressIn(button);
    expect(onHoverIn).toHaveBeenCalledTimes(1);
    expect(onPressIn).toHaveBeenCalledTimes(1);
  });

  it('S5 changes the outline-destructive label and calls onHoverIn once with asChild', () => {
    const onHoverIn = vi.fn();
    render(
      <Button asChild variant="outline-destructive" onHoverIn={onHoverIn}>
        <Pressable testID="b"><Text>Save</Text></Pressable>
      </Button>
    );
    expect(renderedClasses(screen.getByText('Save'))).not.toContain('text-destructive-foreground');
    hoverIn(screen.getByTestId('b'));
    expect(renderedClasses(screen.getByText('Save'))).toContain('text-destructive-foreground');
    expect(onHoverIn).toHaveBeenCalledTimes(1);
  });

  it('S6 clears the press and hover state when the variant changes mid-gesture', () => {
    const { rerender } = render(
      <Button asChild variant="outline-destructive"><Pressable testID="b"><Text>Save</Text></Pressable></Button>
    );
    pressIn(screen.getByTestId('b'));
    expect(renderedClasses(screen.getByText('Save'))).toContain('text-destructive-foreground');
    rerender(
      <Button asChild variant="outline"><Pressable testID="b"><Text>Save</Text></Pressable></Button>
    );
    pressOut(screen.getByTestId('b'));
    rerender(
      <Button asChild variant="outline-destructive"><Pressable testID="b"><Text>Save</Text></Pressable></Button>
    );
    expect(renderedClasses(screen.getByText('Save'))).not.toContain('text-destructive-foreground');

    hoverIn(screen.getByTestId('b'));
    expect(renderedClasses(screen.getByText('Save'))).toContain('text-destructive-foreground');
    rerender(
      <Button asChild variant="outline"><Pressable testID="b"><Text>Save</Text></Pressable></Button>
    );
    hoverOut(screen.getByTestId('b'));
    rerender(
      <Button asChild variant="outline-destructive"><Pressable testID="b"><Text>Save</Text></Pressable></Button>
    );
    expect(renderedClasses(screen.getByText('Save'))).not.toContain('text-destructive-foreground');
  });
});
