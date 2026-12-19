import { forwardRef, useImperativeHandle } from 'react';
import { AccessibilityInfo, Pressable, type LayoutChangeEvent, type ScrollView, type ScrollViewProps } from 'react-native';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenSale } from '@tallyui/pos';
import { OpenSaleTabs } from '../sale/open-sale-tabs';
import { findFiber } from './fiber';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

// RN-web's real scrollTo needs element scroll, which jsdom may lack: the ScrollView records its props and exposes a spy.
let scrollProps: ScrollViewProps;
const scrollTo = vi.fn();
let dimensions = { width: 0, height: 0 }; // jsdom's 0x0 window is a phone.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return {
    ...rn,
    useWindowDimensions: () => ({ ...dimensions, scale: 1, fontScale: 1 }),
    ScrollView: forwardRef<Pick<ScrollView, 'scrollTo'>, ScrollViewProps>((props, ref) => {
      scrollProps = props;
      useImperativeHandle(ref, () => ({ scrollTo }));
      return <rn.View testID="scroll-row">{props.children}</rn.View>;
    }),
  };
});

beforeEach(() => {
  dimensions = { width: 0, height: 0 };
  scrollTo.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterEach(() => setInnerHeight(innerHeight));

const sale = (id: string, current = false): OpenSale => ({ id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current });
const sales = (count: number, current?: number) => Array.from({ length: count }, (_, at) => sale(String(at + 1), at === current));
const strip = (list: OpenSale[]) => <OpenSaleTabs sales={list} currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} />;
const event = (width: number) => ({ nativeEvent: { layout: { width, height: 52, x: 0, y: 0 } } }) as LayoutChangeEvent;
const row = (width: number) => act(() => scrollProps.onLayout!(event(width)));
const content = (width: number) => act(() => scrollProps.onContentSizeChange!(width, 52));
const tab = (id: string, width: number) => act(() => {
  const fiber = findFiber(screen.getByTestId(`open-sale-tab-${id}`), (f) => f.type === Pressable);
  (fiber!.memoizedProps!.onLayout as (e: LayoutChangeEvent) => void)(event(width));
});
const tabs = async (list: OpenSale[], widths: number[]) => { for (const [at, s] of list.entries()) await tab(s.id, widths[at]); };
const settle = () => act(async () => { await Promise.resolve(); });
// Lets useReducedMotion's read land inside act.
const mount = async (list: OpenSale[]) => { const view = render(strip(list)); await settle(); return view; };

it('(CV1) a blank cart shows the end of the row, without a slide', async () => {
  const list = sales(3);
  await mount(list);
  await tabs(list, [120, 120, 120]);
  await row(300);
  await content(360);
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 60, animated: false });
});

it('(CV2) phone: the tab before the current one leads when the current one fits beside it', async () => {
  const list = sales(4, 2);
  await mount(list);
  await tabs(list, [120, 120, 120, 120]);
  await row(300);
  await content(480);
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 120, animated: false });
});

it('(CV3) phone: the current tab leads when the one before does not fit beside it', async () => {
  const list = sales(4, 2);
  await mount(list);
  await tabs(list, [120, 120, 200, 120]);
  await row(300);
  await content(560);
  // previous at 120, current at 240..440: 440 - 120 > 300, so the current tab's x, under the 260 end clamp.
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 240, animated: false });
});

it('(CV4) wide: the current tab is centred', async () => {
  dimensions = { width: 1280, height: 800 };
  const list = sales(4, 2);
  await mount(list);
  await tabs(list, [120, 120, 120, 120]);
  await row(300);
  await content(480);
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 240 + 60 - 150, animated: false });
});

it('(CV5) a row that fits never scrolls', async () => {
  const list = sales(2, 1);
  await mount(list);
  await tabs(list, [120, 120]);
  await row(300);
  await content(240);
  expect(scrollTo).not.toHaveBeenCalled();
});

it.each([[false, true], [true, false]])('(CV6) a later move slides unless motion is reduced (reduced %s → animated %s)', async (reduced, animated) => {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduced);
  const list = sales(4, 0);
  const view = await mount(list);
  await tabs(list, [120, 120, 120, 120]);
  await row(300);
  await content(480);
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  view.rerender(strip(sales(4, 3)));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 180, animated });
});

it('(CV7) a drag holds the row until the current sale changes', async () => {
  const list = sales(4, 2);
  const view = await mount(list);
  await tabs(list, [120, 120, 120, 120]);
  await row(300);
  await content(480);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  act(() => scrollProps.onScrollBeginDrag!({} as never));
  await content(500);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  view.rerender(strip(sales(4, 0)));
  expect(scrollTo).toHaveBeenCalledTimes(2);
  expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ x: 0 }));
});

it('(CV8) web: a scroll tick within 150 ms of our own scroll is not a drag; one after is', async () => {
  vi.useFakeTimers();
  const list = sales(4, 2);
  await mount(list);
  await tabs(list, [120, 120, 120, 120]);
  await row(300);
  await content(480);
  expect(scrollTo).toHaveBeenCalledTimes(1);
  act(() => { vi.advanceTimersByTime(100); scrollProps.onScroll!({} as never); });
  await content(490);
  expect(scrollTo).toHaveBeenCalledTimes(2); // Our own tick: the row still follows the current tab.
  act(() => { vi.advanceTimersByTime(200); scrollProps.onScroll!({} as never); });
  await content(500);
  expect(scrollTo).toHaveBeenCalledTimes(2); // A tick nobody asked for is the cashier's drag.
});

it('(CV9) keyboard: a 1024 x 300 visual viewport with a 768 tall layout keeps the wide centring', async () => {
  dimensions = { width: 1024, height: 300 };
  setInnerHeight(768);
  const list = sales(4, 2);
  await mount(list);
  await tabs(list, [120, 120, 120, 120]);
  await row(300);
  await content(480);
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 240 + 60 - 150, animated: false });
});
