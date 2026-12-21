import type { ComponentProps } from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cart } from '../sale/cart';
import { blue, sale, SaleHarness, traits } from './sale-harness';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const columns = { quantity: { split: true } };
const controls = ['Decrease Shirt', 'Increase Shirt', 'Remove Shirt', 'Order discount', 'Add charge', /^Bag, .+, actions$/];

function setup(props: Pick<ComponentProps<typeof Cart>, 'tenderLedger' | 'checkoutTitle' | 'lineEditor' | 'lineCommit' | 'canEditPrice'>) {
  render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(sale) => <Cart sale={sale} columns={columns} {...props} />}</SaleHarness>);
  act(() => { sale.add(blue, traits); sale.add(blue, traits); sale.add(blue, traits); });
  act(() => { sale.addCustomLine({ name: 'Alteration', priceMinor: 360 }); });
  act(() => { sale.applyDiscount(sale.order.lineItems[0].id, { type: 'fixed', value: 50 }); sale.addFee({ name: 'Bag', amountMinor: 120 }); });
}

function expectEditable() {
  for (const name of [...controls, 'Split Shirt']) expect(screen.getByRole('button', { name })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Remove discount/ })).toBeTruthy();
}

describe('Cart tender lines', () => {
  it('S1: read-only tender hides edit controls without showing picker controls', { timeout: 20_000 }, () => {
    setup({ tenderLedger: { readOnlyLines: true } });
    act(() => sale.startTender('cash'));
    expect(sale.stage.kind).toBe('tender');
    for (const name of controls) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove discount/ })).toBeNull();
    expect(screen.queryByTestId('cart-line-split')).toBeNull();
    const fee = within(screen.getByTestId('cart-fee-0'));
    expect(fee.getByTestId('cart-charge-line')).toBeTruthy();
    expect(fee.queryByTestId('cart-line-strip')).toBeNull();
    expect(screen.queryByTestId(/-pick-/)).toBeNull();
  });

  it('S2: lines stay editable before tender', { timeout: 20_000 }, () => {
    setup({ tenderLedger: { readOnlyLines: true } });
    expectEditable();
  });

  it('S3: tender keeps the controls by default', { timeout: 20_000 }, () => {
    setup({ tenderLedger: {} });
    act(() => sale.startTender('cash'));
    expectEditable();
  });

  it('S4: cancelling tender restores the controls', { timeout: 20_000 }, () => {
    setup({ tenderLedger: { readOnlyLines: true } });
    act(() => sale.startTender('cash'));
    act(() => { sale.cancelTender(); });
    expectEditable();
  });

  it('S8: the popover editor hides its quantity and price triggers in tender', { timeout: 20_000 }, () => {
    setup({ tenderLedger: { readOnlyLines: true }, lineEditor: 'popover', lineCommit: 'close', canEditPrice: true });
    expect(screen.queryAllByTestId('quantity-popover-trigger').length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId('price-popover-trigger').length).toBeGreaterThan(0);
    act(() => sale.startTender('cash'));
    expect(screen.queryAllByTestId('quantity-popover-trigger')).toHaveLength(0);
    expect(screen.queryAllByTestId('price-popover-trigger')).toHaveLength(0);
  });
});

describe('Cart checkout title clock', () => {
  it('S5: shows 24-hour time', { timeout: 20_000 }, () => {
    setup({ checkoutTitle: { hour12: false } });
    act(() => sale.startTender('cash'));
    const text = screen.getByTestId('cart-checkout-title').textContent;
    expect(text).toMatch(/ · \d{2}:\d{2}$/u);
    expect(text).not.toMatch(/AM|PM/iu);
  });

  it('S6: shows 12-hour time', { timeout: 20_000 }, () => {
    setup({ checkoutTitle: { hour12: true } });
    act(() => sale.startTender('cash'));
    expect(screen.getByTestId('cart-checkout-title').textContent).toMatch(/(AM|PM)$/iu);
  });

  it('S7: an empty options object enables the title', { timeout: 20_000 }, () => {
    setup({ checkoutTitle: {} });
    act(() => sale.startTender('cash'));
    expect(screen.getByTestId('cart-checkout-title')).toBeTruthy();
  });
});
