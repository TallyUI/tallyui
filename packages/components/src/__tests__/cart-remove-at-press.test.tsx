import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { catalogueEntries, type SaleRemoval } from '@tallyui/pos';
import { ARM, PANEL_SLIDE_OUT } from '../lib/motion';
import { Cart } from '../sale/cart';
import { blue, click, SaleHarness, sale, traits } from './sale-harness';

const [mug] = catalogueEntries([
  { id: 'mug', title: 'Mug', status: 'published', variants: [{ id: 'white', title: 'White', sku: 'MUG', prices: [{ amount: 8, currency_code: 'eur' }] }] },
], traits);
const onRemoved = vi.fn<(removal: SaleRemoval) => void>();
type Done = (result: { finished: boolean }) => void;
const held: Done[] = [];
const animation = () => ({
  start(cb?: Done) { if (cb) held.push(cb); }, stop() {}, reset() {},
}) as unknown as Animated.CompositeAnimation;

beforeEach(async () => {
  held.length = 0;
  onRemoved.mockClear();
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  vi.spyOn(Animated, 'timing').mockImplementation(animation);
  vi.spyOn(Animated, 'spring').mockImplementation(animation);
  render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} onRemoved={onRemoved} />}</SaleHarness>);
  await act(async () => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function remove(name: string) {
  await act(async () => {});
  const total = screen.getByRole('button', { name: new RegExp(`^${name}, .+, actions$`) });
  const row = total.closest<HTMLElement>('[data-testid="cart-line-row"]')!;
  const actions = within(row).getByTestId('cart-line-strip-actions');
  for (const [node, width] of [[row, 400], [actions, 160]] as const) {
    const view = node as HTMLElement & { __reactLayoutHandler: (event: unknown) => void };
    act(() => view.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width, height: 44 } } }));
  }
  fireEvent.click(total);
  fireEvent.click(within(row).getByTestId('cart-line-remove'));
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: -400 }));
}

it('P1: adding the same product during the sweep creates one new unit', async () => {
  act(() => sale.add(blue, traits));
  const [shirt] = sale.order.lineItems;
  const total = sale.order.totalMinor;
  await remove('Shirt');
  await act(async () => { sale.add(blue, traits); });
  expect(sale.order.lineItems).toMatchObject([{ name: 'Shirt', quantity: 1 }]);
  expect(sale.order.lineItems[0].id).not.toBe(shirt.id);
  expect(sale.order.totalMinor).toBe(total);
});

it('P2: Checkout during the sweep charges only the Mug and the fee', async () => {
  act(() => { sale.add(mug, traits); sale.addFee({ name: 'Bag', amountMinor: 120 }); });
  const total = sale.order.totalMinor;
  act(() => sale.add(blue, traits));
  await remove('Shirt');
  act(() => sale.startTender('cash'));
  expect(sale.stage.kind).toBe('tender');
  const order = sale.order;
  expect(order.lineItems).toMatchObject([{ name: 'Mug' }]);
  expect(order.fees).toMatchObject([{ name: 'Bag' }]);
  expect(order.totalMinor).toBe(total);
  act(() => { while (held.length) held.shift()!({ finished: true }); });
  expect(sale.order).toEqual(order);
});

it('P3: Checkout during the sweep leaves the removed fee off the order', async () => {
  act(() => sale.add(blue, traits));
  const total = sale.order.totalMinor;
  act(() => sale.addFee({ name: 'Bag', amountMinor: 120 }));
  await remove('Bag');
  act(() => sale.startTender('cash'));
  expect(sale.stage.kind).toBe('tender');
  const order = sale.order;
  expect(order.lineItems).toMatchObject([{ name: 'Shirt' }]);
  expect(order.fees ?? []).toEqual([]);
  expect(order.totalMinor).toBe(total);
  act(() => { while (held.length) held.shift()!({ finished: true }); });
  expect(sale.order).toEqual(order);
});

it('P4: Undo during the sweep brings the strip home and allows another Remove', async () => {
  act(() => sale.add(blue, traits));
  const [shirt] = sale.order.lineItems;
  await remove('Shirt');
  const [offset] = vi.mocked(Animated.timing).mock.calls.find(([, config]) => config.toValue === -400)!;
  act(() => { sale.restore(onRemoved.mock.calls[0][0]); });
  expect(sale.order.lineItems).toEqual([shirt]);
  expect(screen.getByRole('button', { name: /^Shirt, .+, actions$/ }).getAttribute('aria-expanded')).toBe('false');
  expect(vi.mocked(Animated.spring).mock.calls.filter(([value]) => value === offset).at(-1)?.[1].toValue).toBe(0);
  await remove('Shirt');
  expect(sale.order.lineItems).toEqual([]);
  expect(onRemoved).toHaveBeenCalledTimes(2);
});

it('P5: only a strip removal delays the red tint by the sweep', async () => {
  act(() => { sale.add(blue, traits); sale.add(mug, traits); });
  await remove('Shirt');
  click('Remove Mug');
  const tints = vi.mocked(Animated.timing).mock.calls.filter(([, config]) => config.toValue === 0.3);
  expect(tints.map(([, config]) => config.delay)).toEqual([ARM + PANEL_SLIDE_OUT, 0]);
});

it('P6: the strip calls onRemoved once at the press', async () => {
  act(() => sale.add(blue, traits));
  await remove('Shirt');
  expect(onRemoved).toHaveBeenCalledTimes(1);
  expect(onRemoved).toHaveBeenCalledWith(expect.objectContaining({ kind: 'line', item: expect.objectContaining({ name: 'Shirt' }) }));
});

it('P7: a line brought back by Undo and removed from its button does not wait for a sweep', async () => {
  act(() => sale.add(blue, traits));
  await remove('Shirt');
  act(() => { sale.restore(onRemoved.mock.calls[0][0]); });
  click('Remove Shirt');
  const tints = vi.mocked(Animated.timing).mock.calls.filter(([, config]) => config.toValue === 0.3);
  expect(tints.map(([, config]) => config.delay)).toEqual([ARM + PANEL_SLIDE_OUT, 0]);
});
