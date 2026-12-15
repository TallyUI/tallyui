import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AccessibilityInfo, Animated, PanResponder, Platform, Text, View, type GestureResponderEvent,
  type PanResponderCallbacks, type PanResponderGestureState } from 'react-native';
import { CartLineStrip, CartLineStripGroup } from '../cart/cart-line-strip';
import { releaseOutcome } from '../cart/line-strip-geometry';
import { ARM, EASE_EXIT, PANEL_SLIDE_OUT, PEEK } from '../lib/motion';

type Done = (result: { finished: boolean }) => void;
const matchMedia = window.matchMedia;
const fake = (cb?: Done) => { cb?.({ finished: true }); };
let start: (cb?: Done) => void = fake;
let held: Done[] = [];
// A finished animation leaves the value at its target, where the grant's stopAnimation then reads it.
const animation = (value: Animated.Value | Animated.ValueXY, { toValue }: { toValue: unknown }) => ({ start: (cb?: Done) => {
  if (start === fake) (value as Animated.Value).setValue(toValue as number);
  start(cb);
}, stop() {}, reset() {} }) as unknown as Animated.CompositeAnimation;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
// react-native-web's useHover listens for pointerenter and pointerleave on the Pressable's node (modules/useHover/index.js).
const hover = (on: boolean) => fireEvent[on ? 'pointerEnter' : 'pointerLeave'](screen.getByTestId('cart-line-total'), { pointerType: 'mouse' });
const peeked = () => vi.mocked(Animated.spring).mock.calls.filter(([, config]) => config.toValue === -PEEK).length;
const springs = (config: object) => expect(Animated.spring).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining(config));

async function strip(onEdit = vi.fn(), onRemove = vi.fn(), rowWidth?: number, withName = false) {
  render(<CartLineStrip name="Bag" onEdit={onEdit} onRemove={onRemove}>
    {(wrapTotal) => <View>{withName && <Text>Bag name</Text>}{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
  await act(async () => {});
  // react-native-web keeps a View's onLayout on its node (useElementLayout); jsdom has no ResizeObserver to call it.
  const node = screen.getByTestId('cart-line-strip-actions') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
  act(() => node.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 160, height: 44 } } }));
  if (rowWidth !== undefined) {
    const row = screen.getByTestId('cart-line-row') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => row.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: rowWidth, height: 44 } } }));
  }
  return { onEdit, onRemove };
}

// The first config CartLineStrip handed PanResponder.create since the test started (each test mounts one row), so a test drives
// the handlers the row holds.
let pan: PanResponderCallbacks;
let captured = false;
const capturePan = () => {
  const real = PanResponder.create.bind(PanResponder);
  vi.spyOn(PanResponder, 'create').mockImplementation((config) => {
    if (!captured) { pan = config; captured = true; }
    return real(config);
  });
};
const gesture = (dx: number, dy = 0, vx = 0, accountsFor = 0) => ({ dx, dy, vx, vy: 0, stateID: 0, moveX: 0, moveY: 0, x0: 0, y0: 0,
  numberActiveTouches: 1, _accountsForMovesUpTo: accountsFor }) as PanResponderGestureState;
// PanResponder reads the touch history off the event (react-native-web PanResponder index.js:306); the release compares its last time with the last move's.
const touchedAt = (mostRecentTimeStamp: number) => ({ touchHistory: { mostRecentTimeStamp } }) as unknown as GestureResponderEvent;
const event = touchedAt(0);
/** Grant, move to `dx`, then release with `vx` (px/ms, as PanResponder reports it). */
const drag = (dx: number, vx = 0) => act(() => {
  pan.onPanResponderGrant!(event, gesture(0));
  pan.onPanResponderMove!(event, gesture(dx));
  pan.onPanResponderRelease!(event, gesture(dx, 0, vx));
});
/** Grant, move to -170 at 900 ms, then release with a -0.9 px/ms flick at `releasedAt` ms. */
const flick = (releasedAt: number) => act(() => {
  pan.onPanResponderGrant!(event, gesture(0));
  pan.onPanResponderMove!(event, gesture(-170, 0, 0, 900));
  pan.onPanResponderRelease!(touchedAt(releasedAt), gesture(-170, 0, -0.9, 900));
});
const translate = () => (screen.getByTestId('cart-line-strip') as HTMLElement).style.transform;

describe('releaseOutcome', () => {
  const at = (revealed: number, velocityX = 0, rowWidth = 400) => releaseOutcome({ revealed, velocityX, rowWidth, stripWidth: 160 });
  it('G1: short of half the strip goes home', () => expect(at(79)).toBe('home'));
  it('G2: past half the strip opens', () => expect(at(81)).toBe('open'));
  it('G3: just short of the remove point opens', () => expect(at(239)).toBe('open'));
  it('G4: at the remove point removes', () => expect(at(240)).toBe('remove'));
  it('G5: a fast flick past the open strip removes', () => expect(at(161, -800)).toBe('remove'));
  it('G6: a fast flick not past the open strip opens', () => expect(at(160, -800)).toBe('open'));
  it('G7: on a narrow row the band floor wins over 60 %', () => {
    expect(at(215, 0, 200)).toBe('open');
    expect(at(216, 0, 200)).toBe('remove');
  });
});

describe('CartLineStrip', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn((media: string) => ({
      media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList);
    start = fake;
    captured = false;
    held = [];
    vi.spyOn(Animated, 'spring').mockImplementation(animation);
    vi.spyOn(Animated, 'timing').mockImplementation(animation);
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.matchMedia = matchMedia; });

  const expanded = (name: string) => screen.getByRole('button', { name: `Edit total of ${name}` }).getAttribute('aria-expanded');
  function groupWithCloser() {
    let closeOpen!: () => void;
    render(<CartLineStripGroup>{(close) => {
      closeOpen = close;
      return ['A', 'B'].map((name) => <CartLineStrip key={name} name={name} onRemove={vi.fn()}>
        {(wrapTotal) => <View>{wrapTotal(<Text>€1</Text>)}</View>}</CartLineStrip>);
    }}</CartLineStripGroup>);
    return closeOpen;
  }

  it('G1: closeOpen closes the open strip', () => {
    const closeOpen = groupWithCloser();
    click('Edit total of A');
    expect(expanded('A')).toBe('true');
    act(closeOpen);
    expect(expanded('A')).toBe('false');
  });

  it('G2: closeOpen with nothing open leaves a later open alone', () => {
    const closeOpen = groupWithCloser();
    act(closeOpen);
    expect(expanded('A')).toBe('false');
    expect(expanded('B')).toBe('false');
    click('Edit total of B');
    expect(expanded('B')).toBe('true');
  });

  it('G3: closeOpen leaves the strip open when Remove has focus', () => {
    const closeOpen = groupWithCloser();
    click('Edit total of A');
    act(() => screen.getByRole('button', { name: 'Remove A' }).focus());
    act(closeOpen);
    expect(expanded('A')).toBe('true');
  });

  it('G4: a focused Total allows a scroll close, and focused actions allow another strip to open', () => {
    const closeOpen = groupWithCloser();
    const total = screen.getByRole('button', { name: 'Edit total of A' });
    act(() => total.focus());
    fireEvent.click(total);
    expect(expanded('A')).toBe('true');
    act(closeOpen);
    expect(expanded('A')).toBe('false');

    fireEvent.click(total);
    act(() => screen.getByRole('button', { name: 'Remove A' }).focus());
    click('Edit total of B');
    expect(expanded('A')).toBe('false');
    expect(expanded('B')).toBe('true');
  });

  async function twoStrips(grouped: boolean) {
    const rows = (names: string[]) => names.map((name) => <CartLineStrip key={name} name={name} onRemove={vi.fn()}>
      {(wrapTotal) => <View>{wrapTotal(<Text>€1</Text>)}</View>}</CartLineStrip>);
    const both = rows(['A', 'B']);
    const { rerender } = render(grouped ? <CartLineStripGroup>{both}</CartLineStripGroup> : <>{both}</>);
    await act(async () => {});
    const actions = screen.getAllByTestId('cart-line-strip-actions');
    for (const index of [0, 1]) {
      const node = actions[index] as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      act(() => node.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 160, height: 44 } } }));
    }
    return () => rerender(<CartLineStripGroup>{rows(['B'])}</CartLineStripGroup>);
  }

  it('O1: opening either grouped strip closes the other', async () => {
    await twoStrips(true);
    click('Edit total of A');
    click('Edit total of B');
    expect(expanded('A')).toBe('false');
    expect(expanded('B')).toBe('true');
    click('Edit total of A');
    expect(expanded('A')).toBe('true');
    expect(expanded('B')).toBe('false');
  });

  it('O2: ungrouped strips can both stay open', async () => {
    await twoStrips(false);
    click('Edit total of A');
    click('Edit total of B');
    expect(expanded('A')).toBe('true');
    expect(expanded('B')).toBe('true');
  });

  it('O3: opening B does not close an already closed A again', async () => {
    await twoStrips(true);
    click('Edit total of A');
    click('Edit total of A');
    vi.mocked(Animated.spring).mockClear();
    click('Edit total of B');
    expect(expanded('A')).toBe('false');
    expect(expanded('B')).toBe('true');
    expect(Animated.spring).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 0 }));
  });

  it('O4: opening B does not close an unmounted A', async () => {
    const unmountA = await twoStrips(true);
    click('Edit total of A');
    unmountA();
    vi.mocked(Animated.spring).mockClear();
    click('Edit total of B');
    expect(Animated.spring).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 0 }));
  });

  it('C1: Close follows Edit and Remove on web and closes without editing or removing', async () => {
    const { onEdit, onRemove } = await strip();
    click('Edit total of Bag');
    const buttons = within(screen.getByTestId('cart-line-strip-actions')).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Edit Bag', 'Remove Bag', 'Close actions for Bag']);
    expect(buttons[2]!.textContent).toBe('');
    expect(buttons[2]!.querySelector('svg')).not.toBeNull();
    click('Close actions for Bag');
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('C2: Escape closes an open web strip, but another key leaves it open', async () => {
    await strip();
    const total = screen.getByRole('button', { name: 'Edit total of Bag' });
    fireEvent.click(total);
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).not.toBeNull();
    fireEvent.keyDown(document, { key: 'a' });
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
  });

  it('C3: the iOS strip does not render Close', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try {
      await strip();
      click('Edit total of Bag');
      expect(screen.queryByTestId('cart-line-close')).toBeNull();
    } finally { (Platform as { OS: string }).OS = os; }
  });

  it("C7: a touch-screen browser's strip has no Close, and Escape still closes it", async () => {
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    await strip();
    click('Edit total of Bag');
    expect(screen.queryByTestId('cart-line-close')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
  });

  it('C8: a fine pointer without hover is not a mouse', async () => {
    window.matchMedia = vi.fn((media: string) => ({ matches: media === '(pointer: fine)', addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    await strip();
    click('Edit total of Bag');
    expect(screen.queryByTestId('cart-line-close')).toBeNull();
  });

  it('C9: Close appears when a mouse arrives', async () => {
    let matches = false;
    const listeners = new Set<() => void>();
    window.matchMedia = vi.fn(() => ({
      get matches() { return matches; },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }) as unknown as MediaQueryList);
    await strip();
    click('Edit total of Bag');
    expect(screen.queryByTestId('cart-line-close')).toBeNull();
    matches = true;
    act(() => listeners.forEach(listener => listener()));
    expect(screen.queryByTestId('cart-line-close')).not.toBeNull();
  });

  it('C4: Escape on a closed strip leaves it closed without starting a spring', async () => {
    await strip();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
    expect(Animated.spring).not.toHaveBeenCalled();
  });

  it('C5: Escape after unmounting an open strip does not start a spring', async () => {
    await strip();
    click('Edit total of Bag');
    cleanup();
    vi.mocked(Animated.spring).mockClear();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(Animated.spring).not.toHaveBeenCalled();
  });

  it('C6: an already-handled Escape leaves the strip open', async () => {
    await strip();
    click('Edit total of Bag');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    escape.preventDefault();
    act(() => { document.dispatchEvent(escape); });
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
  });

  it('P1: pressing outside an open web strip closes it', async () => {
    await strip();
    click('Edit total of Bag');
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
  });

  it('P2: pressing Remove, the Total or its text leaves the strip open', async () => {
    await strip();
    click('Edit total of Bag');
    for (const target of [screen.getByRole('button', { name: 'Remove Bag' }), screen.getByTestId('cart-line-total'), screen.getByText('€1.20')]) {
      fireEvent.pointerDown(target);
      expect(expanded('Bag')).toBe('true');
      fireEvent.pointerUp(target);
      expect(expanded('Bag')).toBe('true');
    }
  });

  it('P3: pressing outside an open iOS strip leaves it open', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try {
      await strip();
      click('Edit total of Bag');
      fireEvent.pointerDown(document.body);
      expect(expanded('Bag')).toBe('true');
    } finally { (Platform as { OS: string }).OS = os; }
  });

  it('P4: an outside press starts no spring while closed or after unmount', async () => {
    await strip();
    fireEvent.pointerDown(document.body);
    expect(Animated.spring).not.toHaveBeenCalled();
    click('Edit total of Bag');
    cleanup();
    vi.mocked(Animated.spring).mockClear();
    fireEvent.pointerDown(document.body);
    expect(Animated.spring).not.toHaveBeenCalled();
  });

  const pressName = async (rowWidth?: number) => {
    await strip(undefined, undefined, rowWidth, true);
    click('Edit total of Bag');
    const name = screen.getByText('Bag name');
    fireEvent.pointerDown(name);
    return name;
  };

  it('P5: releasing a press on the name closes the strip', async () => {
    const name = await pressName();
    expect(expanded('Bag')).toBe('true');
    fireEvent.pointerUp(name);
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
    expect(expanded('Bag')).toBe('false');
  });

  it('P6: a claimed drag on the name is not a press', async () => {
    capturePan();
    const name = await pressName(400);
    act(() => pan.onPanResponderGrant!(event, gesture(0)));
    fireEvent.pointerUp(name);
    expect(expanded('Bag')).toBe('true');
  });

  it('P7: cancelling a press on the name leaves the strip open', async () => {
    const name = await pressName();
    fireEvent.pointerCancel(document);
    fireEvent.pointerUp(name);
    expect(expanded('Bag')).toBe('true');
  });

  it('P8: pressing the name on iOS leaves the strip open', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try {
      const name = await pressName();
      fireEvent.pointerUp(name);
      expect(expanded('Bag')).toBe('true');
    } finally { (Platform as { OS: string }).OS = os; }
  });

  it('P9: pressing Remove after a lost name release leaves the strip open', async () => {
    await pressName();
    const remove = screen.getByRole('button', { name: 'Remove Bag' });
    fireEvent.pointerDown(remove);
    fireEvent.pointerUp(remove);
    expect(expanded('Bag')).toBe('true');
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
  });

  it('P10: only the pointer that pressed the name can close the strip on release', async () => {
    await strip(undefined, undefined, undefined, true);
    click('Edit total of Bag');
    const name = screen.getByText('Bag name');
    fireEvent.pointerDown(name, { pointerId: 1 });
    fireEvent.pointerUp(document.body, { pointerId: 2 });
    expect(expanded('Bag')).toBe('true');
    fireEvent.pointerUp(name, { pointerId: 1 });
    expect(expanded('Bag')).toBe('false');
  });

  it('the Total opens the strip onto Edit and Remove, Remove removes, and the removed row takes no more presses', async () => {
    const { onRemove } = await strip();
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit Bag' })).toBeNull();
    click('Edit total of Bag');
    springs({ toValue: -160, overshootClamping: true });
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit Bag' })).toBeTruthy();
    click('Remove Bag');
    expect(onRemove).toHaveBeenCalledTimes(1);
    const count = vi.mocked(Animated.spring).mock.calls.length;
    click('Edit total of Bag');
    expect(Animated.spring).toHaveBeenCalledTimes(count);
  });

  it('A1: an accessibility tap on the Total opens the strip, and a second closes it', async () => {
    await strip();
    // react-native-web keeps the prop off the DOM: read it off the current fiber (the one whose props the node holds), whose closure has this render's open.
    type Fiber = { memoizedProps: { onAccessibilityTap?: () => void }; return: Fiber | null; alternate: Fiber | null };
    const tap = () => {
      const node = screen.getByTestId('cart-line-total') as unknown as Record<string, unknown>;
      const key = (prefix: string) => node[Object.keys(node).find((k) => k.startsWith(prefix))!];
      let fiber: Fiber | null = key('__reactFiber$') as Fiber;
      if (fiber.memoizedProps !== key('__reactProps$')) fiber = fiber.alternate;
      while (fiber && !fiber.memoizedProps.onAccessibilityTap) fiber = fiber.return;
      act(() => fiber!.memoizedProps.onAccessibilityTap!());
    };
    tap();
    expect(expanded('Bag')).toBe('true');
    tap();
    expect(expanded('Bag')).toBe('false');
  });

  it('Edit calls onEdit and closes the strip', async () => {
    const { onEdit } = await strip();
    click('Edit total of Bag');
    click('Edit Bag');
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
  });

  it('with reduced motion, opening sets the offset without a spring', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    await strip();
    click('Edit total of Bag');
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
    expect(Animated.spring).not.toHaveBeenCalled();
  });

  it('an unmeasured row removes at once', async () => {
    const { onRemove } = await strip();
    click('Edit total of Bag');
    click('Remove Bag');
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(Animated.timing).not.toHaveBeenCalled();
  });

  it('reduced motion removes a measured row at once', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const { onRemove } = await strip(undefined, undefined, 300);
    click('Edit total of Bag');
    click('Remove Bag');
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(Animated.timing).not.toHaveBeenCalled();
  });

  it('unknown motion removes a measured row at once', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValue(new Promise<boolean>(() => {}));
    const { onRemove } = await strip(undefined, undefined, 300);
    click('Edit total of Bag');
    click('Remove Bag');
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(Animated.timing).not.toHaveBeenCalled();
  });

  it('the row flies, then removes', async () => {
    const { onRemove } = await strip(undefined, undefined, 300);
    start = (cb) => { if (cb) held.push(cb); };
    click('Edit total of Bag');
    click('Remove Bag');
    expect(Animated.timing).toHaveBeenCalledTimes(1);
    expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      toValue: -300, duration: PANEL_SLIDE_OUT, delay: ARM, easing: EASE_EXIT,
    }));
    expect(onRemove).not.toHaveBeenCalled();
    act(() => held.shift()!({ finished: true }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('a double press during the flight removes once', async () => {
    const { onRemove } = await strip(undefined, undefined, 300);
    start = (cb) => { if (cb) held.push(cb); };
    click('Edit total of Bag');
    click('Remove Bag');
    click('Remove Bag');
    expect(Animated.timing).toHaveBeenCalledTimes(1);
    act(() => held.shift()!({ finished: true }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('a double press with reduced motion removes once', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const { onRemove } = await strip(undefined, undefined, 300);
    click('Edit total of Bag');
    click('Remove Bag');
    click('Remove Bag');
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('an interrupted flight brings the row home and does not remove', async () => {
    const { onRemove } = await strip(undefined, undefined, 300);
    start = (cb) => { if (cb) held.push(cb); };
    click('Edit total of Bag');
    click('Remove Bag');
    act(() => held.shift()!({ finished: false }));
    expect(onRemove).not.toHaveBeenCalled();
    springs({ toValue: 0 });
    click('Edit total of Bag');
    click('Remove Bag');
    expect(Animated.timing).toHaveBeenCalledTimes(2);
  });

  it('a refused removal brings the row home', async () => {
    const { onRemove } = await strip(undefined, vi.fn(() => 'Held'), 300);
    start = (cb) => { if (cb) held.push(cb); };
    click('Edit total of Bag');
    click('Remove Bag');
    act(() => held.shift()!({ finished: true }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    springs({ toValue: 0 });
    click('Edit total of Bag');
    click('Remove Bag');
    expect(Animated.timing).toHaveBeenCalledTimes(2);
  });

  it('during the flight, the Total and Edit do nothing', async () => {
    const { onEdit } = await strip(undefined, undefined, 300);
    start = (cb) => { if (cb) held.push(cb); };
    click('Edit total of Bag');
    click('Remove Bag');
    const count = vi.mocked(Animated.spring).mock.calls.length;
    click('Edit total of Bag');
    expect(Animated.spring).toHaveBeenCalledTimes(count);
    click('Edit Bag');
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('H1: hovering the Total peeks the row, and hovering out brings it back', async () => {
    await strip();
    hover(true);
    springs({ toValue: -PEEK });
    hover(false);
    springs({ toValue: 0 });
  });

  it('H2: with reduced motion, hover springs nothing and the row stays at rest', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    await strip();
    hover(true);
    hover(false);
    expect(Animated.spring).not.toHaveBeenCalled();
    // The strip stays at rest (react-native-web writes { translateX: 0 } as translateX(0px), StyleSheet/preprocess.js).
    expect(translate()).toBe('translateX(0px)');
  });

  it('H3: an open strip does not peek, and hovering out does not close it', async () => {
    await strip();
    click('Edit total of Bag');
    hover(true);
    expect(peeked()).toBe(0);
    hover(false);
    springs({ toValue: -160 });
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
  });

  it('H4: a leaving row ignores hover', async () => {
    await strip(undefined, undefined, 300);
    start = (cb) => { if (cb) held.push(cb); };
    click('Edit total of Bag');
    click('Remove Bag');
    const count = vi.mocked(Animated.spring).mock.calls.length;
    hover(true);
    hover(false);
    expect(Animated.spring).toHaveBeenCalledTimes(count);
  });

  it('the row claims only a horizontal move, and only once it is measured', async () => {
    capturePan();
    await strip();
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 2))).toBe(false);
    const row = screen.getByTestId('cart-line-row') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => row.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 44 } } }));
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(4, 0))).toBe(false);
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, -30))).toBe(false);
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 2))).toBe(true);
    expect(pan.onStartShouldSetPanResponder).toBeUndefined();
    expect(pan.onStartShouldSetPanResponderCapture).toBeUndefined();
    expect(pan.onMoveShouldSetPanResponderCapture).toBeUndefined();
  });

  it('D1: a drag past half the strip opens it', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    drag(-100);
    springs({ toValue: -160 });
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit Bag' })).toBeTruthy();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('D1b: a claimed drag clears the text selection the press began, on grant and on each move', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    const select = () => getSelection()!.selectAllChildren(screen.getByTestId('cart-line-row'));
    act(select);
    expect(getSelection()!.toString()).not.toBe('');
    act(() => { pan.onPanResponderGrant!(event, gesture(0)); });
    expect(getSelection()!.toString()).toBe('');
    act(select);
    act(() => { pan.onPanResponderMove!(event, gesture(-40)); });
    expect(getSelection()!.toString()).toBe('');
  });

  it('D2: a drag short of half the strip goes home', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    drag(-60);
    springs({ toValue: 0 });
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('D3: a drag past the remove point flies the row off, then removes', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    start = (cb) => { if (cb) held.push(cb); };
    drag(-250);
    expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -400 }));
    expect(onRemove).not.toHaveBeenCalled();
    act(() => held.shift()!({ finished: true }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('D4: a fast flick past the open strip removes', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    drag(-170, -0.9);
    expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -400 }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('D5: dragging an open strip back past half closes it', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    click('Edit total of Bag');
    drag(100);
    springs({ toValue: 0 });
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
  });

  it('D6: a rightwards drag never moves the row right of rest', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    drag(-60);
    // The spring mock's first argument is the row's offset; the body's interpolation alone would hide a positive one.
    const offset = vi.mocked(Animated.spring).mock.calls.at(-1)![0] as Animated.Value & { __getValue: () => number };
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(50));
    });
    expect(offset.__getValue()).toBe(0);
    expect(translate()).toBe('translateX(0px)');
  });

  it('S1: opening the strip moves the actions without moving the body', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    capturePan();
    await strip(undefined, undefined, 400);
    click('Edit total of Bag');
    expect(translate()).toBe('translateX(-160px)');
    expect((screen.getByTestId('cart-line-row').children[1] as HTMLElement).style.transform).toBe('');
  });

  it('D7: with reduced motion, the drag still follows and the release snaps', async () => {
    vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(-100));
    });
    expect(translate()).toBe('translateX(-100px)');
    act(() => pan.onPanResponderRelease!(event, gesture(-100)));
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
    expect(translate()).toBe('translateX(-160px)');
    click('Edit total of Bag');
    expect(screen.queryByRole('button', { name: 'Remove Bag' })).toBeNull();
    drag(-250);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(Animated.spring).not.toHaveBeenCalled();
    expect(Animated.timing).not.toHaveBeenCalled();
  });

  it('D8: a terminated drag settles back and does not remove', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(-100));
      pan.onPanResponderTerminate!(event, gesture(-100));
    });
    springs({ toValue: 0 });
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('D9: the pan refuses a termination request', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    act(() => pan.onPanResponderGrant!(event, gesture(0)));
    expect(pan.onPanResponderTerminationRequest!(event, gesture(-100))).toBe(false);
  });

  it('S-stale: after the row is measured again, a drag stops at its new width', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    const row = screen.getByTestId('cart-line-row') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => row.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 44 } } }));
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(-500));
    });
    expect(translate()).toBe('translateX(-300px)');
    act(() => pan.onPanResponderTerminate!(event, gesture(-500)));
  });

  it('S1: the claimed distance takes a 90 px swipe past halfway', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 0))).toBe(true);
    drag(-70);
    springs({ toValue: -160 });
  });

  it('S2: a 70 px swipe including the claim still goes home', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 0))).toBe(true);
    drag(-50);
    springs({ toValue: 0 });
  });

  it('S3: the row holds the claimed offset without further motion', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    drag(-60);
    const offset = vi.mocked(Animated.spring).mock.calls.at(-1)![0] as Animated.Value & { __getValue: () => number };
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-12, 0))).toBe(true);
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(0));
    });
    expect(offset.__getValue()).toBe(-12);
    act(() => pan.onPanResponderRelease!(event, gesture(0)));
  });

  it('S4: an open strip follows the full 70 px rightward swipe and stays open', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    click('Edit total of Bag');
    const offset = vi.mocked(Animated.spring).mock.calls.at(-1)![0] as Animated.Value & { __getValue: () => number };
    vi.mocked(Animated.spring).mockClear();
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(20, 0))).toBe(true);
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(50));
    });
    expect(offset.__getValue()).toBe(-90);
    act(() => pan.onPanResponderRelease!(event, gesture(50)));
    springs({ toValue: -160 });
  });

  it('S5: a rejected move before the claim does not change the swipe distance', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, -30))).toBe(false);
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 2))).toBe(true);
    // Exact tracking reveals 20 + 59 = 79, short of half the strip.
    drag(-59);
    springs({ toValue: 0 });
  });

  it('V1: a flick that holds still 100 ms before the release opens and does not remove', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    flick(1000);
    springs({ toValue: -160 });
    expect(Animated.timing).not.toHaveBeenCalled();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('V2: a flick released 30 ms after the last move removes', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    flick(930);
    expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -400 }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('V3: a flick released exactly 50 ms after the last move still removes', async () => {
    capturePan();
    const { onRemove } = await strip(undefined, undefined, 400);
    flick(950);
    expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -400 }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('B1: a row grabbed mid-spring starts from where it is, not from where it was heading', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    click('Edit total of Bag');
    const offset = vi.mocked(Animated.spring).mock.calls.at(-1)![0] as Animated.Value & { __getValue: () => number };
    // Caught at -40 on its way open to -strip.
    act(() => offset.setValue(-40));
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 0))).toBe(true);
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(0));
    });
    expect(offset.__getValue()).toBe(-60);
  });

  it('B2: when stopAnimation never calls back, the grant starts from the open place plus the claimed distance', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    click('Edit total of Bag');
    const offset = vi.mocked(Animated.spring).mock.calls.at(-1)![0] as Animated.Value & { __getValue: () => number };
    expect(offset.__getValue()).toBe(-160);
    vi.spyOn(offset, 'stopAnimation').mockImplementation(() => {});
    expect(pan.onMoveShouldSetPanResponder!(event, gesture(-20, 0))).toBe(true);
    act(() => {
      pan.onPanResponderGrant!(event, gesture(0));
      pan.onPanResponderMove!(event, gesture(0));
    });
    expect(offset.__getValue()).toBe(-180);
  });

  it('R1: without onEdit, the opened strip shows Remove and no Edit', async () => {
    const onRemove = vi.fn();
    render(<CartLineStrip name="Bag" onRemove={onRemove}>{(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
    await act(async () => {});
    click('Edit total of Bag');
    expect(screen.queryByRole('button', { name: 'Edit Bag' })).toBeNull();
    expect(screen.queryByTestId('cart-line-edit')).toBeNull();
    click('Remove Bag');
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('W1: on web the drag holds the pointer that pressed the body until it ends; a refused capture still drags; native takes none', async () => {
    capturePan();
    await strip(undefined, undefined, 400);
    const body = screen.getByTestId('cart-line-row').children[1] as HTMLElement;
    const dom = { setPointerCapture: vi.fn(), hasPointerCapture: vi.fn(() => true), releasePointerCapture: vi.fn() };
    Object.assign(body, dom);
    fireEvent.pointerDown(body, { pointerId: 7 });
    act(() => pan.onPanResponderGrant!(event, gesture(0)));
    expect(dom.setPointerCapture).toHaveBeenCalledWith(7);
    act(() => pan.onPanResponderTerminate!(event, gesture(0)));
    expect(dom.releasePointerCapture).toHaveBeenCalledWith(7);
    // The pointer is no longer down: the capture throws, the strip still opens, and there is nothing to let go.
    dom.setPointerCapture.mockImplementation(() => { throw new Error('NotFoundError'); });
    dom.releasePointerCapture.mockClear();
    drag(-100);
    expect(screen.getByRole('button', { name: 'Remove Bag' })).toBeTruthy();
    expect(dom.releasePointerCapture).not.toHaveBeenCalled();
    dom.setPointerCapture.mockReset();
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try { drag(0); } finally { (Platform as { OS: string }).OS = os; }
    expect(dom.setPointerCapture).not.toHaveBeenCalled();
    expect(dom.releasePointerCapture).not.toHaveBeenCalled();
  });

  describe('keyboard', () => {
    const total = () => screen.getByTestId('cart-line-total');
    const enter = () => {
      act(() => total().focus());
      fireEvent.keyDown(total(), { key: 'Enter' });
      fireEvent.keyUp(total(), { key: 'Enter' });
    };

    it('K1: actions stay out of the tab order only while closed', async () => {
      await strip();
      const actions = ['cart-line-edit', 'cart-line-remove', 'cart-line-close'].map(id => screen.getByTestId(id));
      for (const action of actions) expect(action.getAttribute('tabindex')).toBe('-1');
      fireEvent.click(total());
      for (const action of actions) expect(action.getAttribute('tabindex')).not.toBe('-1');
    });

    it('K2: Enter opens on Edit and stays open after keyup', async () => {
      await strip();
      enter();
      expect(expanded('Bag')).toBe('true');
      expect(document.activeElement).toBe(screen.getByTestId('cart-line-edit'));
    });

    it('K3: Enter opens on Remove when there is no Edit', async () => {
      render(<CartLineStrip name="Bag" onRemove={vi.fn()}>{(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
      await act(async () => {});
      enter();
      expect(expanded('Bag')).toBe('true');
      expect(document.activeElement).toBe(screen.getByTestId('cart-line-remove'));
    });

    it('K4: clicking the Total opens without focusing an action', async () => {
      await strip();
      fireEvent.click(total());
      expect(expanded('Bag')).toBe('true');
      expect(document.activeElement).not.toBe(screen.getByTestId('cart-line-edit'));
      expect(document.activeElement).not.toBe(screen.getByTestId('cart-line-remove'));
    });

    it('K5: Enter on the open Total closes and keeps focus there', async () => {
      await strip();
      enter();
      expect(expanded('Bag')).toBe('true');
      enter();
      expect(expanded('Bag')).toBe('false');
      expect(document.activeElement).toBe(total());
    });

    it('K6: Close returns focus to the Total', async () => {
      await strip();
      fireEvent.click(total());
      const close = screen.getByTestId('cart-line-close');
      act(() => close.focus());
      fireEvent.click(close);
      expect(expanded('Bag')).toBe('false');
      expect(document.activeElement).toBe(total());
    });

    it('K7: Escape from Edit returns focus to the Total', async () => {
      await strip();
      enter();
      expect(document.activeElement).toBe(screen.getByTestId('cart-line-edit'));
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(expanded('Bag')).toBe('false');
      expect(document.activeElement).toBe(total());
    });

    it('K8: Escape from outside the actions does not focus the Total', async () => {
      await strip();
      fireEvent.click(total());
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(expanded('Bag')).toBe('false');
      expect(document.activeElement).not.toBe(total());
    });

    it('K9: Close during the remove flight leaves focus on Close', async () => {
      await strip(undefined, undefined, 300);
      start = (cb) => { if (cb) held.push(cb); };
      click('Edit total of Bag');
      click('Remove Bag');
      const close = screen.getByTestId('cart-line-close');
      act(() => close.focus());
      fireEvent.click(close);
      expect(document.activeElement).toBe(close);
    });

    it('K10: Edit after a keyboard open focuses the Total and calls onEdit once', async () => {
      const { onEdit } = await strip();
      enter();
      expect(document.activeElement).toBe(screen.getByTestId('cart-line-edit'));
      fireEvent.click(screen.getByTestId('cart-line-edit'));
      expect(document.activeElement).toBe(total());
      expect(onEdit).toHaveBeenCalledTimes(1);
      expect(expanded('Bag')).toBe('false');
    });
  });

  describe('opened before layout (#2404)', () => {
    // As strip(), but the actions' layout fires only when the test calls layout().
    async function unmeasured() {
      render(<CartLineStrip name="Bag" onEdit={vi.fn()} onRemove={vi.fn()}>
        {(wrapTotal) => <View>{wrapTotal(<Text>€1.20</Text>)}</View>}</CartLineStrip>);
      await act(async () => {});
    }
    const layout = (width: number) => {
      const node = screen.getByTestId('cart-line-strip-actions') as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
      act(() => node.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } }));
    };

    it('OL1: a strip opened before its first layout slides to the measured width', async () => {
      vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
      await unmeasured();
      click('Edit total of Bag');
      expect(expanded('Bag')).toBe('true');
      expect(translate()).toBe('translateX(0px)');
      layout(160);
      expect(translate()).toBe('translateX(-160px)');
    });

    it('OL2: a closed strip stays at rest when its buttons are measured', async () => {
      vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
      await unmeasured();
      layout(160);
      expect(translate()).toBe('translateX(0px)');
    });
  });
});
