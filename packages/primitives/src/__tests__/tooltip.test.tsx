import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Dimensions, Pressable } from 'react-native';
import * as Dialog from '../dialog';
import * as Tooltip from '../tooltip';
import { PortalHost } from '../portal';

// Under react-native-web in jsdom, a Pressable's onHoverIn/onHoverOut fire on pointerenter and
// pointerleave (jsdom has PointerEvent, so RNW listens for those, not mouseenter/mouseover).
const hover = (el: HTMLElement) => fireEvent.pointerEnter(el);
const leave = (el: HTMLElement) => fireEvent.pointerLeave(el);
const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('Tooltip', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const renderTooltip = (
    props: Partial<React.ComponentProps<typeof Tooltip.Root>> = {},
    triggerProps: Partial<React.ComponentProps<typeof Tooltip.Trigger>> = {}
  ) =>
    render(
      <div>
        <PortalHost />
        <Tooltip.Root {...props}>
          <Tooltip.Trigger testID="trigger" {...triggerProps}>
            Hover me
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Overlay testID="overlay" />
            <Tooltip.Content testID="content">Tooltip text</Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </div>
    );

  it('re-measures the trigger on a window size change while open, and stops listening on close', ({ onTestFinished }) => {
    const remove = vi.fn();
    let change!: () => void;
    const listener = vi.spyOn(Dimensions, 'addEventListener').mockImplementation((_type, handler) => {
      change = () => handler({ window: Dimensions.get('window'), screen: Dimensions.get('screen') });
      return { remove } as unknown as ReturnType<typeof Dimensions.addEventListener>;
    });
    onTestFinished(() => listener.mockRestore());

    renderTooltip({ delayDuration: 0 });
    const trigger = screen.getByTestId('trigger');
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measureInWindow });
    hover(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    const before = measureInWindow.mock.calls.length;

    act(change);
    expect(measureInWindow.mock.calls.length).toBeGreaterThan(before);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(remove).toHaveBeenCalled();
  });

  it('content has tooltip role', () => {
    renderTooltip({ defaultOpen: true });
    expect(screen.getByTestId('content').getAttribute('role')).toBe('tooltip');
  });

  it('TE1: Escape closes an open tooltip', () => {
    renderTooltip({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('TE2: Escape over a tooltip in an open Dialog closes the tooltip first, then the Dialog', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog-content">
              <Tooltip.Root delayDuration={0}>
                <Tooltip.Trigger testID="trigger">Hover me</Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content testID="content">Tooltip text</Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    hover(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    expect(screen.getByTestId('dialog-content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('dialog-content')).toBeNull();
  });

  it('TE3: Escape on a closed tooltip does nothing', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog-content">
              <Tooltip.Root>
                <Tooltip.Portal forceMount>
                  <Tooltip.Content testID="content">Tooltip text</Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    expect(screen.getByTestId('dialog-content')).toBeTruthy();
    expect(screen.queryByTestId('content')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('dialog-content')).toBeNull();
  });

  it('TE5: onEscapeKeyDown runs on Escape, and preventDefault keeps the tooltip open', () => {
    const spy = vi.fn((event: KeyboardEvent) => event.preventDefault());
    render(
      <>
        <PortalHost />
        <Tooltip.Root defaultOpen>
          <Tooltip.Portal>
            <Tooltip.Content testID="content" onEscapeKeyDown={spy} />
          </Tooltip.Portal>
        </Tooltip.Root>
      </>
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('TE6: Escape cancels a hover delay scheduled while focus held the tooltip open', () => {
    vi.useFakeTimers();
    renderTooltip({ delayDuration: 300 });
    const trigger = screen.getByTestId('trigger');
    fireEvent.focus(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    hover(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    advance(1000);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('hover opens after delayDuration, not before', () => {
    vi.useFakeTimers();
    renderTooltip({ delayDuration: 300 });
    hover(screen.getByTestId('trigger'));
    advance(299);
    expect(screen.queryByTestId('content')).toBeNull();
    advance(1);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('leaving before the delay cancels it; leaving an open tooltip closes it', () => {
    vi.useFakeTimers();
    renderTooltip({ delayDuration: 300 });
    const trigger = screen.getByTestId('trigger');
    hover(trigger);
    advance(100);
    leave(trigger);
    advance(1000);
    expect(screen.queryByTestId('content')).toBeNull();

    hover(trigger);
    advance(300);
    expect(screen.getByTestId('content')).toBeTruthy();
    leave(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('on web measures the trigger with measureInWindow, not measure', () => {
    renderTooltip({ delayDuration: 0 });
    const trigger = screen.getByTestId('trigger');
    const measure = vi.fn();
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measure, measureInWindow });
    hover(trigger);
    expect(measureInWindow).toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  it('hover opens after 700 ms when delayDuration is omitted, as v2 on web', () => {
    vi.useFakeTimers();
    renderTooltip();
    hover(screen.getByTestId('trigger'));
    advance(699);
    expect(screen.queryByTestId('content')).toBeNull();
    advance(1);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('delayDuration 0 opens at once', () => {
    renderTooltip({ delayDuration: 0 });
    hover(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('a re-hover within 300 ms of a close opens at once; after 300 ms the delay applies again', () => {
    vi.useFakeTimers();
    renderTooltip();
    const trigger = screen.getByTestId('trigger');
    hover(trigger);
    advance(700);
    expect(screen.getByTestId('content')).toBeTruthy();
    leave(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
    advance(299);
    hover(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    leave(trigger);
    advance(300);
    hover(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
    advance(700);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('the skip window belongs to one tooltip', () => {
    vi.useFakeTimers();
    render(
      <>
        <Tooltip.Root>
          <Tooltip.Trigger testID="t1" />
          <Tooltip.Content testID="c1" />
        </Tooltip.Root>
        <Tooltip.Root>
          <Tooltip.Trigger testID="t2" />
          <Tooltip.Content testID="c2" />
        </Tooltip.Root>
      </>
    );
    const first = screen.getByTestId('t1');
    hover(first);
    advance(700);
    expect(screen.getByTestId('c1')).toBeTruthy();
    leave(first);
    hover(screen.getByTestId('t2'));
    expect(screen.queryByTestId('c2')).toBeNull();
    advance(700);
    expect(screen.getByTestId('c2')).toBeTruthy();
  });

  it('a press does not open the tooltip and calls the trigger onPress once', () => {
    const onPress = vi.fn();
    renderTooltip({}, { onPress });
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.queryByTestId('content')).toBeNull();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('a press closes an open tooltip', () => {
    renderTooltip({ defaultOpen: true });
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('pointerdown on the trigger closes an open tooltip before the click', () => {
    renderTooltip({ defaultOpen: true });
    const trigger = screen.getByTestId('trigger');
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.pointerDown(trigger, { button: 0, buttons: 1 });
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('openOnPress: pointerdown leaves the toggle to the press', () => {
    renderTooltip({}, { openOnPress: true });
    const trigger = screen.getByTestId('trigger');
    fireEvent.pointerDown(trigger, { button: 0, buttons: 1 });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.pointerDown(trigger, { button: 0, buttons: 1 });
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('openOnPress: a press opens it and a second press closes it', () => {
    renderTooltip({}, { openOnPress: true });
    const trigger = screen.getByTestId('trigger');
    fireEvent.click(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.click(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('focus opens it and blur closes it', () => {
    renderTooltip();
    const trigger = screen.getByTestId('trigger');
    fireEvent.focus(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.blur(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('the focus a mouse press causes never opens it', () => {
    renderTooltip();
    const trigger = screen.getByTestId('trigger');
    // The order a browser sends for a click; react-native-web fires onPressIn only after focus.
    fireEvent.pointerDown(trigger, { button: 0, buttons: 1 });
    fireEvent.mouseDown(trigger, { button: 0, buttons: 1 });
    fireEvent.focus(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.mouseUp(trigger, { button: 0 });
    expect(screen.queryByTestId('content')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
    // The press is over, so a later keyboard focus opens it again.
    fireEvent.blur(trigger);
    fireEvent.focus(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('a blur clears a press that never ended, so the next focus opens it', () => {
    renderTooltip();
    const trigger = screen.getByTestId('trigger');
    fireEvent.pointerDown(trigger, { button: 0, buttons: 1 });
    fireEvent.focus(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
    fireEvent.blur(trigger);
    fireEvent.focus(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('a slow press still calls onPress once and leaves the tooltip closed', () => {
    vi.useFakeTimers();
    const onPress = vi.fn();
    renderTooltip({}, { onPress });
    const trigger = screen.getByTestId('trigger');
    const touch = { identifier: 1, target: trigger, pageX: 0, pageY: 0, clientX: 0, clientY: 0 };
    fireEvent.touchStart(trigger, { touches: [touch], changedTouches: [touch] });
    advance(600);
    // react-native-web calls onPress from the click that follows touchend, as a browser sends it.
    fireEvent.touchEnd(trigger, { touches: [], changedTouches: [touch] });
    fireEvent.click(trigger);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('disabled: hover and focus do not open it', () => {
    renderTooltip({}, { disabled: true });
    const trigger = screen.getByTestId('trigger');
    hover(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
    fireEvent.focus(trigger);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('supports controlled mode: a hover calls onOpenChange(true)', () => {
    const onOpenChange = vi.fn();
    renderTooltip({ open: false, onOpenChange, delayDuration: 0 });
    hover(screen.getByTestId('trigger'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it("calls the caller's onHoverIn and onFocus", () => {
    const onHoverIn = vi.fn();
    const onFocus = vi.fn();
    renderTooltip({}, { onHoverIn, onFocus });
    const trigger = screen.getByTestId('trigger');
    hover(trigger);
    fireEvent.focus(trigger);
    expect(onHoverIn).toHaveBeenCalledTimes(1);
    expect(onFocus).toHaveBeenCalledTimes(1);
  });

  it("asChild: hovering the child opens it, and the child's onPress still runs", () => {
    const childPress = vi.fn();
    render(
      <div>
        <PortalHost />
        <Tooltip.Root delayDuration={0}>
          <Tooltip.Trigger asChild>
            <Pressable testID="child" onPress={childPress} />
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content testID="content">Tooltip text</Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </div>
    );
    const child = screen.getByTestId('child');
    hover(child);
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.click(child);
    expect(childPress).toHaveBeenCalledTimes(1);
  });

  it('unmounting during the delay never calls onOpenChange afterwards', () => {
    vi.useFakeTimers();
    const onOpenChange = vi.fn();
    const { unmount } = renderTooltip({ open: false, onOpenChange, delayDuration: 300 });
    hover(screen.getByTestId('trigger'));
    unmount();
    advance(1000);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('supports uncontrolled with defaultOpen', () => {
    renderTooltip({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('content not rendered when closed', () => {
    renderTooltip();
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('trigger has button role', () => {
    renderTooltip();
    expect(screen.getByTestId('trigger').getAttribute('role')).toBe('button');
  });

  it('asChild works on trigger', () => {
    render(
      <div>
        <PortalHost />
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <div data-testid="custom-trigger">Custom</div>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content testID="content">Tooltip text</Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </div>
    );
    const trigger = screen.getByTestId('custom-trigger');
    expect(trigger.getAttribute('role')).toBe('button');
  });
});
