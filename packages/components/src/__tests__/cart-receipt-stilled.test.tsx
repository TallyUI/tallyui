import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cart } from '../sale/cart';
import { blue, sale, SaleHarness, traits } from './sale-harness';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

const controls = ['Decrease Shirt', 'Increase Shirt', 'Remove Shirt'];

describe('Cart on the receipt', () => {
  it('RS1: keeps the checkout title, read-only lines and paid ledger in place of the foot', { timeout: 20_000 }, async () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle tenderLedger={{}} checkout={{ onCheckout: vi.fn() }} showTotal={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: sale.order.totalMinor }); });
    await act(async () => { await sale.complete(); });
    expect(sale.stage.kind).toBe('receipt');
    expect(screen.getByTestId('cart-checkout-title')).toBeTruthy();
    expect(screen.getByTestId('cart-payments')).toBeTruthy();
    const totals = screen.getByTestId('tender-ledger-totals').textContent;
    expect(totals).toContain('Total');
    expect(totals).toContain('Paid');
    expect(screen.getByTestId('tender-ledger-lead').textContent).toMatch(/^Paid in full/);
    expect(screen.queryByTestId('cart-checkout')).toBeNull();
    for (const name of controls) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('RS2: keeps the cash leg and its status but removes Cancel payment and every leg action', { timeout: 20_000 }, async () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle tenderLedger={{}} checkout={{ onCheckout: vi.fn() }} showTotal={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: sale.order.totalMinor }); });
    const legId = sale.order.payments[0].id;
    expect(screen.getByTestId(`tender-leg-${legId}-void`)).toBeTruthy();
    await act(async () => { await sale.complete(); });
    expect(sale.stage.kind).toBe('receipt');
    expect(screen.getByTestId(`tender-leg-${legId}`)).toBeTruthy();
    expect(screen.getByTestId(`tender-leg-${legId}-status`).textContent).toBe('Captured');
    expect(screen.queryByTestId(`tender-leg-${legId}-void`)).toBeNull();
    expect(screen.queryAllByRole('button', { name: 'Cancel payment' })).toHaveLength(0);
    expect(screen.queryAllByTestId(/^tender-leg-.*-(void|held-void|partial-void|partial-refunded|check|restart-check|restart-release|release)$/)).toHaveLength(0);
  });

  it('RS3: a plain cart keeps its checkout foot', { timeout: 20_000 }, async () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkout={{ onCheckout: vi.fn() }} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: sale.order.totalMinor }); });
    await act(async () => { await sale.complete(); });
    expect(sale.stage.kind).toBe('receipt');
    expect(screen.getByTestId('cart-checkout')).toBeTruthy();
    expect(screen.queryByTestId('cart-checkout-title')).toBeNull();
    expect(screen.queryByTestId('cart-payments')).toBeNull();
    expect(screen.queryByTestId('tender-ledger')).toBeNull();
  });

  it.each([{}, { readOnlyLines: true }])('RS4: lines are read-only with tenderLedger %j', { timeout: 20_000 }, async (ledger) => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} tenderLedger={ledger} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: sale.order.totalMinor }); });
    await act(async () => { await sale.complete(); });
    expect(sale.stage.kind).toBe('receipt');
    for (const name of controls) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it.each([
    { props: { checkoutTitle: true }, present: 'cart-checkout-title', absent: 'cart-payments' },
    { props: { tenderLedger: {} }, present: 'cart-payments', absent: 'cart-checkout-title' },
  ])('RS5: shows $present independently', { timeout: 20_000 }, async ({ props, present, absent }) => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} {...props} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: sale.order.totalMinor }); });
    await act(async () => { await sale.complete(); });
    expect(sale.stage.kind).toBe('receipt');
    expect(screen.getByTestId(present)).toBeTruthy();
    expect(screen.queryByTestId(absent)).toBeNull();
  });

  it('RS6: drops Order details from the ledger on the receipt', { timeout: 20_000 }, async () => {
    render(<SaleHarness>{(sale) => <Cart sale={sale} checkoutTitle tenderLedger={{}} noteSheet={{}} showTotal={false} />}</SaleHarness>);
    act(() => sale.add(blue, traits));
    act(() => sale.startTender('cash'));
    act(() => { sale.addTender({ method: 'cash', amountMinor: sale.order.totalMinor }); });
    expect(screen.getByTestId('cart-tender-order-details')).toBeTruthy();
    await act(async () => { await sale.complete(); });
    expect(sale.stage.kind).toBe('receipt');
    expect(screen.queryByTestId('cart-tender-order-details')).toBeNull();
  });
});
