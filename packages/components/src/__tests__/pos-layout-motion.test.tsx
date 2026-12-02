import { act, cleanup, render, screen } from '@testing-library/react';
import { Suspense, startTransition, useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessibilityInfo, Animated, Text } from 'react-native';
import { POSLayout } from '../layout/pos-layout';

const slots = { browseSlot: <Text>Products</Text>, cartSlot: <Text>Cart</Text> };
const renderCheckout = () => <Text>Tender</Text>;

// Each Animated.timing call's config and its start callback, so a test can read toValue and finish the animation.
type Timing = { config: Animated.TimingAnimationConfig; stop: ReturnType<typeof vi.fn>; done?: (result: { finished: boolean }) => void };
let timings: Timing[] = [];

beforeEach(() => {
  timings = [];
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  vi.spyOn(Animated, 'timing').mockImplementation((_value, config) => {
    const timing: Timing = { config, stop: vi.fn() };
    timings.push(timing);
    return { start: vi.fn((done) => { timing.done = done; }), stop: timing.stop, reset: vi.fn() } as never;
  });
});

const leave = () => timings.find((t) => t.config.toValue === 0);
const leaves = () => timings.filter((timing) => timing.config.toValue === 0);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('C1: split checkout enters with a 200ms fade held at opacity 0', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    toValue: 1, duration: 200,
  }));
  expect(screen.getByTestId('pos-column-fade').style.opacity).toBe('0');
});

it('C2: split checkout does not fade on first mount', async () => {
  await act(async () => {
    render(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  });
  expect(Animated.timing).not.toHaveBeenCalled();
  expect(screen.getByTestId('pos-column-fade').style.opacity).not.toBe('0');
});

it('C3: split products enter with a 200ms fade when checkout closes', async () => {
  const { rerender } = await act(async () => render(
    <POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />,
  ));
  rerender(<POSLayout layout="split" {...slots} />);
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    toValue: 1, duration: 200,
  }));
});

it('C4: stacked checkout does not fade', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="stacked" {...slots} />));
  rerender(<POSLayout layout="stacked" {...slots} renderCheckout={renderCheckout} />);
  expect(Animated.timing).not.toHaveBeenCalled();
});

it('C5: reduced motion swaps split checkout at once', async () => {
  vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(Animated.timing).not.toHaveBeenCalled();
  expect(screen.getByText('Tender')).toBeDefined();
  expect(screen.getByTestId('pos-column-fade').style.opacity).not.toBe('0');
});

it('C6: a fade cut short by a layout change does not leave the column faded', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.getByTestId('pos-column-fade').style.opacity).toBe('0');
  rerender(<POSLayout layout="stacked" {...slots} renderCheckout={renderCheckout} />);
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.getByTestId('pos-column-fade').style.opacity).not.toBe('0');
});

it('C7: a new columnKey fades the split column', async () => {
  const { rerender } = await act(async () => render(
    <POSLayout layout="split" {...slots} renderCheckout={renderCheckout} columnKey="tender" />,
  ));
  expect(Animated.timing).not.toHaveBeenCalled();
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} columnKey="receipt:1" />);
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    toValue: 1, duration: 200,
  }));
  expect(screen.getByTestId('pos-column-fade').style.opacity).toBe('0');
});

it('C8: an unchanged columnKey does not fade', async () => {
  const { rerender } = await act(async () => render(
    <POSLayout layout="split" {...slots} renderCheckout={renderCheckout} columnKey="receipt:1" />,
  ));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} columnKey="receipt:1" />);
  expect(Animated.timing).not.toHaveBeenCalled();
});

it('C9: stacked ignores a new columnKey', async () => {
  const { rerender } = await act(async () => render(
    <POSLayout layout="stacked" {...slots} renderCheckout={renderCheckout} columnKey="tender" />,
  ));
  expect(Animated.timing).not.toHaveBeenCalled();
  rerender(<POSLayout layout="stacked" {...slots} renderCheckout={renderCheckout} columnKey="receipt:1" />);
  expect(Animated.timing).not.toHaveBeenCalled();
});

it('L1: split products leave over 200ms at opacity 1 while checkout fades in', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  const leaving = screen.getByTestId('pos-column-leave');
  expect(leaving.textContent).toBe('Products');
  expect(leaving.style.opacity).toBe('1');
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 0, duration: 200 }));
  expect(screen.getByTestId('pos-column-fade').textContent).toBe('Tender');
});

it('L2: the leaving layer unmounts when its fade finishes', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  act(() => leave()!.done!({ finished: true }));
  expect(screen.queryByTestId('pos-column-leave')).toBeNull();
  expect(screen.queryByText('Products')).toBeNull();
});

it('L3: the leaving column is the same mounted subtree, not a remount', async () => {
  const mounts = { count: 0 };
  function Browse() {
    const counted = useRef(false);
    if (!counted.current) { counted.current = true; mounts.count += 1; }
    return <Text>Browse</Text>;
  }
  const browse = { browseSlot: <Browse />, cartSlot: <Text>Cart</Text> };
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...browse} />));
  expect(mounts.count).toBe(1);
  rerender(<POSLayout layout="split" {...browse} renderCheckout={renderCheckout} />);
  expect(screen.getByTestId('pos-column-leave').textContent).toBe('Browse');
  expect(mounts.count).toBe(1);
});

it('L4: the leaving layer is inert to taps and the screen reader', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  const leaving = screen.getByTestId('pos-column-leave');
  expect(getComputedStyle(leaving).pointerEvents).toBe('none');
  expect(leaving.getAttribute('aria-hidden')).toBe('true');
});

it('L5: reduced motion has no leaving layer', async () => {
  vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.queryByTestId('pos-column-leave')).toBeNull();
});

it('L6: stacked has no leaving layer', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="stacked" {...slots} />));
  rerender(<POSLayout layout="stacked" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.queryByTestId('pos-column-leave')).toBeNull();
});

it('L7: a further key change leaves only the most recent previous column', async () => {
  const receipt = (key: string) => () => <Text>{`Receipt ${key}`}</Text>;
  const { rerender } = await act(async () => render(
    <POSLayout layout="split" {...slots} renderCheckout={renderCheckout} columnKey="tender" />,
  ));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={receipt('receipt:1')} columnKey="receipt:1" />);
  rerender(<POSLayout layout="split" {...slots} renderCheckout={receipt('receipt:2')} columnKey="receipt:2" />);
  const leaving = screen.getAllByTestId('pos-column-leave');
  expect(leaving).toHaveLength(1);
  expect(leaving[0].textContent).toBe('Receipt receipt:1');
  expect(screen.getByTestId('pos-column-fade').textContent).toBe('Receipt receipt:2');
});

it('L8: leaving split drops the leaving layer', async () => {
  const { rerender } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.getByTestId('pos-column-leave')).toBeDefined();
  rerender(<POSLayout layout="stacked" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.queryByTestId('pos-column-leave')).toBeNull();
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(screen.queryByTestId('pos-column-leave')).toBeNull();
});

it('L9: first mount has no leaving layer', async () => {
  await act(async () => {
    render(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  });
  expect(screen.queryByTestId('pos-column-leave')).toBeNull();
});

it('L10: a discarded render (transition suspends) then retry: leaving layer holds Products', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  let ready = false;
  let resolveLazy!: () => void;
  const pending = new Promise<void>((resolve) => { resolveLazy = () => { ready = true; resolve(); }; });
  function Lazy() {
    if (!ready) throw pending;
    return <Text>Tender</Text>;
  }
  const tree = (checkout?: () => React.ReactNode) => (
    <Suspense fallback={<Text>Loading</Text>}>
      <POSLayout layout="split" {...slots} renderCheckout={checkout} />
    </Suspense>
  );
  const { rerender } = await act(async () => render(tree()));
  await act(async () => { startTransition(() => rerender(tree(() => <Lazy />))); });
  await act(async () => { resolveLazy(); await pending; });
  const leaving = screen.queryAllByTestId('pos-column-leave');
  expect(leaving.map((layer) => layer.textContent)).toEqual(['Products']);
  expect(errors.mock.calls.filter((args) => /same key/i.test(args.join(' ')))).toEqual([]);
});

it('L11: unmount mid-fade stops the leave animation', async () => {
  const { rerender, unmount } = await act(async () => render(<POSLayout layout="split" {...slots} />));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={renderCheckout} />);
  expect(leaves()).toHaveLength(1);
  unmount();
  expect(leaves()[0].stop).toHaveBeenCalled();
});

it('L12: a third swap mid-fade stops the first leave and starts one more', async () => {
  const checkout = (key: string) => () => <Text>{key}</Text>;
  const { rerender } = await act(async () => render(
    <POSLayout layout="split" {...slots} renderCheckout={checkout('t')} columnKey="t" />,
  ));
  rerender(<POSLayout layout="split" {...slots} renderCheckout={checkout('a')} columnKey="a" />);
  rerender(<POSLayout layout="split" {...slots} renderCheckout={checkout('b')} columnKey="b" />);
  expect(leaves()).toHaveLength(2);
  expect(leaves()[0].stop).toHaveBeenCalled();
  expect(leaves()[1].stop).not.toHaveBeenCalled();
  act(() => leaves()[0].done!({ finished: false }));
  expect(screen.getByTestId('pos-column-leave').textContent).toBe('a');
});
