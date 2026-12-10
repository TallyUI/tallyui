import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PanResponder, Text, type AccessibilityActionEvent, type GestureResponderEvent,
  type PanResponderCallbacks, type PanResponderGestureState } from 'react-native';
import { ResizableSplit, type ResizableSplitProps } from '../layout/resizable-split';

// The first config ResizableSplit handed PanResponder.create in this mount, so a test drives the handlers the handle holds.
let pan: PanResponderCallbacks;
let captured = false;
const gesture = (dx: number) => ({ dx, dy: 0, vx: 0, vy: 0, stateID: 0, moveX: 0, moveY: 0, x0: 0, y0: 0,
  numberActiveTouches: 1, _accountsForMovesUpTo: 0 }) as PanResponderGestureState;
const event = {} as GestureResponderEvent;

function split(props: Partial<ResizableSplitProps> = {}, width: number | null = 1012) {
  const onRatioChange = vi.fn<(ratio: number) => void>(props.onRatioChange);
  const view = (next: Partial<ResizableSplitProps>) =>
    <ResizableSplit start={<Text>Products</Text>} end={<Text>Cart</Text>} {...next} onRatioChange={onRatioChange} />;
  // A new mount captures afresh; its rerenders keep the first capture (U4 and U8 mount twice).
  captured = false;
  const { rerender } = render(view(props));
  if (width !== null) {
    // react-native-web keeps a View's onLayout on its node (useElementLayout); jsdom has no ResizeObserver to call it.
    const root = screen.getByTestId('resizable-split') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => root.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width, height: 600 } } }));
  }
  return { onRatioChange, rerender: (next: Partial<ResizableSplitProps>) => rerender(view(next)) };
}

const share = (pane: 'start' | 'end') => Number(screen.getByTestId(`resizable-split-${pane}`).style.flexGrow);
const handle = () => screen.getByTestId('resizable-split-handle');
const grant = () => act(() => pan.onPanResponderGrant!(event, gesture(0)));
const move = (dx: number) => act(() => pan.onPanResponderMove!(event, gesture(dx)));
const release = (dx: number) => act(() => pan.onPanResponderRelease!(event, gesture(dx)));
const drag = (dx: number) => { grant(); move(dx); release(dx); };
/** Fires `key` on the handle and returns whether its default was prevented. */
const press = (key: string) => !fireEvent.keyDown(handle(), { key });
const reported = (fn: Mock<(ratio: number) => void>) => fn.mock.calls.map(([value]) => value);

/** The handle's own props, read off its React fiber: react-native-web drops onAccessibilityAction from the div. */
function accessibilityAction(node: HTMLElement) {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { memoizedProps?: { onAccessibilityAction?: unknown }; return?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key] as Fiber | undefined;
  while (fiber && typeof fiber.memoizedProps?.onAccessibilityAction !== 'function') fiber = fiber.return;
  return fiber!.memoizedProps!.onAccessibilityAction as (event: AccessibilityActionEvent) => void;
}

describe('ResizableSplit', () => {
  beforeEach(() => {
    captured = false;
    const real = PanResponder.create.bind(PanResponder);
    vi.spyOn(PanResponder, 'create').mockImplementation((config) => {
      if (!captured) { pan = config; captured = true; }
      return real(config);
    });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('U1: with no ratio props, both panes render at an even split', () => {
    split();
    expect(screen.getByText('Products')).toBeTruthy();
    expect(screen.getByText('Cart')).toBeTruthy();
    expect(share('start')).toBe(0.5);
    expect(share('end')).toBe(0.5);
  });

  it('U2: a controlled ratio sets the start share and follows a rerender', () => {
    const { rerender } = split({ ratio: 0.7 });
    expect(share('start')).toBeCloseTo(0.7);
    rerender({ ratio: 0.3 });
    expect(share('start')).toBeCloseTo(0.3);
  });

  it('U3: a drag moves the split live and reports once, on release', () => {
    const { onRatioChange } = split({ defaultRatio: 0.5 });
    grant();
    move(100);
    expect(share('start')).toBeCloseTo(0.6);
    expect(onRatioChange).not.toHaveBeenCalled();
    release(100);
    expect(onRatioChange).toHaveBeenCalledTimes(1);
    expect(reported(onRatioChange)[0]).toBeCloseTo(0.6);
  });

  it('U4: a drag stops at minEnd and at minStart', () => {
    const first = split({ minEnd: 300 });
    drag(400);
    expect(reported(first.onRatioChange)).toHaveLength(1);
    expect(reported(first.onRatioChange)[0]).toBeCloseTo(0.7);
    cleanup();
    const second = split({ minStart: 200 });
    drag(-400);
    expect(reported(second.onRatioChange)).toHaveLength(1);
    expect(reported(second.onRatioChange)[0]).toBeCloseTo(0.2);
  });

  it('U5: in row-reverse a drag right shrinks the start pane', () => {
    const { onRatioChange } = split({ direction: 'row-reverse' });
    drag(100);
    expect(reported(onRatioChange)[0]).toBeCloseTo(0.4);
  });

  it('U6: the arrow keys step the handle, Home and End go to the limits, other keys do nothing', () => {
    const { onRatioChange, rerender } = split({ ratio: 0.5 });
    expect(press('ArrowRight')).toBe(true);
    expect(press('ArrowLeft')).toBe(true);
    const [right, left] = reported(onRatioChange);
    expect(right).toBeCloseTo(0.55);
    expect(left).toBeCloseTo(0.45);
    rerender({ ratio: 0.5, direction: 'row-reverse' });
    expect(press('ArrowRight')).toBe(true);
    expect(reported(onRatioChange)[2]).toBeCloseTo(0.45);
    rerender({ ratio: 0.5, minStart: 200, minEnd: 300 });
    expect(press('Home')).toBe(true);
    expect(press('End')).toBe(true);
    expect(reported(onRatioChange)[3]).toBeCloseTo(0.2);
    expect(reported(onRatioChange)[4]).toBeCloseTo(0.7);
    expect(press('a')).toBe(false);
    expect(onRatioChange).toHaveBeenCalledTimes(5);
  });

  it('U7: the handle is a labelled separator carrying the share', () => {
    const { rerender } = split();
    const separator = screen.getByRole('separator', { name: 'Resize panes' });
    expect(separator.getAttribute('aria-valuenow')).toBe('50');
    rerender({ handleLabel: 'Divider' });
    expect(screen.getByRole('separator', { name: 'Divider' })).toBeTruthy();
  });

  it('U8: uncontrolled keeps the dragged share; controlled goes back to its ratio', () => {
    split();
    drag(100);
    expect(share('start')).toBeCloseTo(0.6);
    cleanup();
    split({ ratio: 0.5, onRatioChange: () => {} });
    drag(100);
    expect(share('start')).toBeCloseTo(0.5);
  });

  it('U9: when both smallest widths cannot fit, the panes split in their proportion', () => {
    split({ minStart: 300, minEnd: 300 }, 412);
    expect(share('start')).toBeCloseTo(0.5);
    cleanup();
    split({ minStart: 300, minEnd: 100 }, 412);
    expect(share('start')).toBeCloseTo(0.75);
  });

  it('U10: before any layout, the handle refuses a drag', () => {
    const { onRatioChange } = split({}, null);
    expect(pan.onStartShouldSetPanResponder!(event, gesture(0))).toBe(false);
    expect(onRatioChange).not.toHaveBeenCalled();
  });

  it('U11: the increment accessibility action steps the share up', () => {
    const { onRatioChange } = split();
    act(() => accessibilityAction(handle())({ nativeEvent: { actionName: 'increment' } } as AccessibilityActionEvent));
    expect(reported(onRatioChange)[0]).toBeCloseTo(0.55);
  });

  it('U-stale: after a rerender, a drag uses the latest width and smallest widths', () => {
    const { onRatioChange, rerender } = split();
    rerender({ minStart: 200 });
    drag(-400);
    expect(reported(onRatioChange)).toHaveLength(1);
    expect(reported(onRatioChange)[0]).toBeCloseTo(0.2);
    expect(share('start')).toBeCloseTo(0.2);
  });

  it('U-dir: a host style cannot override the direction', () => {
    split({ direction: 'row-reverse', style: { flexDirection: 'column' } });
    expect(screen.getByTestId('resizable-split').style.flexDirection).toBe('row-reverse');
  });
});
