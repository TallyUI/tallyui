// Needs attention's Reopen (desk 2026-11-21), with the real reopenRefusedOrder from @tallyui/pos wired as onReopen.
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney } from '@tallyui/core';
import {
  addRegisterSessionCollection, closeSession, couponPricingBasis, createOrderBuilder, finalizeOrder, openSession, orderDraftSchema, posOrderCollection,
  reopenRefusedOrder, startCounting, TaxProvider, useParkedSales, useSale, uuidv7, type Order, type PosOrder, type RegisterSessionCollection, type TaxContext,
} from '@tallyui/pos';
import { OrdersList } from '../sale/orders-list';
import { orderReference } from '../sale/order-reference';

const currency = 'GBP';
/** reopen-carry.test.ts's taxContext(false, 'per_order'). */
const taxContext: TaxContext = { getTaxRatePpm: () => 200000, pricesIncludeTax: false, rounding: { granularity: 'per_order', mode: 'half_away_from_zero' } };
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;

beforeEach(async () => {
  // register-harness.tsx's createRegisterDb: an untyped database for addRegisterSessionCollection, typed once it is built.
  const raw: RxDatabase = await createRxDatabase({ name: `ordersreopen${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await raw.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema } });
  await addRegisterSessionCollection(raw);
  db = raw as unknown as typeof db;
});
afterEach(async () => { cleanup(); await db.remove(); });

/** reopen-carry's E7 shape (twoLines, exclusive), as use-sale-reopened-legs.test.tsx's refused(): a store-priced coupon, paid in full in cash. */
function build(coupons = true, context = taxContext): Order {
  const builder = createOrderBuilder({ currency, taxContext: context });
  builder.addLine({ productId: 'p1', name: 'Shirt', unitPrice: { amount: 1000, currency }, quantity: 2 });
  const second = builder.addLine({ productId: 'p2', name: 'Cap', unitPrice: { amount: 500, currency } });
  builder.applyLineDiscount(second, { type: 'fixed', value: 40, label: 'Staff' });
  builder.applyOrderDiscount({ type: 'fixed', value: 150 });
  const ids = builder.getSnapshot().lineItems.map((line) => line.id);
  if (coupons) builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId: ids[0], amountMinor: 120 }, { lineId: ids[1], amountMinor: 30 }] }]]) });
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  return builder.getSnapshot();
}
async function refused(overrides: Partial<PosOrder> = {}, sale = build()): Promise<PosOrder> {
  // The JSON round trip drops an override set to undefined, as the stored row would.
  const order: PosOrder = JSON.parse(JSON.stringify({ ...finalizeOrder(sale, { capabilities: { orderCreate: 12 }, now: new Date('2026-11-21T10:00:00.000Z') }),
    syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' }, ...overrides }));
  await db.pos_orders.insert(order);
  return order;
}
/** The coupon's effect: the same sale's total without its coupons, less its total with them (reopen-carry's effect()). */
const effect = () => build(false).totalMinor - build().totalMinor;
const deps = (orderCreate: number) => ({ orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, taxContext,
  now: () => new Date('2026-11-21T12:00:00.000Z'), capabilities: { orderCreate } });
const wired = (orderCreate: number) => vi.fn((order: PosOrder, options?: { withoutCoupons: true }) =>
  reopenRefusedOrder(order.id, { ...deps(12), capabilities: { orderCreate } }, options).then(() => {}));
async function draft(id: string): Promise<Order> {
  const row = await db.order_drafts.findOne(id).exec();
  expect(row).not.toBeNull();
  return JSON.parse(row!.data);
}
/** Presses a button and lets its awaited onReopen settle. */
async function press(testID: string) {
  await act(async () => { fireEvent.click(screen.getByTestId(testID)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
/** The labels of the first row's (Needs attention's) buttons: everything but the row toggle itself. */
const actions = (id: string) => within(screen.getAllByTestId(`order-row-${id}`)[0].parentElement!).getAllByRole('button')
  .filter((button) => button.getAttribute('data-testid') !== `order-row-${id}`).map((button) => button.textContent);

describe('OrdersList Reopen (desk 2026-11-21)', () => {
  it('R1 an inexact carry offers the drop, never takes it; the drop parks the sale at its total plus the coupon effect', async () => {
    const order = await refused();
    const onReopen = wired(3);
    const { rerender } = render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    expect(screen.getByTestId(`order-${order.id}-reopen`).getAttribute('aria-label')).toBe(`Reopen order ${orderReference(order)}`);
    await press(`order-${order.id}-reopen`);
    expect(onReopen).toHaveBeenCalledTimes(1);
    expect(onReopen.mock.calls[0][1]).toBeUndefined();
    expect(await db.order_drafts.count().exec()).toBe(0);
    expect(effect()).toBeGreaterThan(0);
    expect(screen.getByTestId(`order-${order.id}-reopen-without-coupon`).textContent)
      .toBe(`Reopen without the coupon: ${formatMoney({ amount: effect(), currency })} to collect`);
    await press(`order-${order.id}-reopen-without-coupon`);
    expect(onReopen).toHaveBeenCalledTimes(2);
    expect(onReopen.mock.calls[1]).toEqual([order, { withoutCoupons: true }]);
    const saved = await draft(order.id);
    expect(saved.coupons).toBeUndefined();
    expect(saved.totalMinor - order.totalMinor).toBe(effect());
    // The app's orders update brings reopenedAt: the row reads Reopened.
    rerender(<OrdersList orders={[(await db.pos_orders.findOne(order.id).exec())!.toJSON() as PosOrder]} onRetry={async () => 0} onReopen={onReopen} />);
    expect(screen.getByTestId(`order-${order.id}-reopened`).textContent).toBe('Reopened as a parked sale.');
    expect(screen.queryByTestId(`order-${order.id}-reopen`)).toBeNull();
    expect(screen.queryByTestId(`order-${order.id}-reopen-without-coupon`)).toBeNull();
  });

  it('R1 Reopen is disabled while its call is in flight, and a second press is a no-op', async () => {
    const order = await refused();
    let settle!: () => void;
    const onReopen = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    expect(screen.getByTestId(`order-${order.id}-reopen`).getAttribute('aria-disabled')).toBe('true');
    await press(`order-${order.id}-reopen`);
    expect(onReopen).toHaveBeenCalledTimes(1);
    await act(async () => { settle(); });
    expect(screen.getByTestId(`order-${order.id}-reopen`).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('R2 an exact carry reopens on the first press, with no without-coupon button', async () => {
    const order = await refused();
    const onReopen = wired(12);
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    expect(onReopen).toHaveBeenCalledTimes(1);
    expect((await draft(order.id)).coupons).toEqual([expect.objectContaining({ code: 'save', carried: true })]);
    expect(screen.queryByTestId(`order-${order.id}-reopen-without-coupon`)).toBeNull();
    expect(screen.queryByTestId(`order-${order.id}-reopen-error`)).toBeNull();
  });

  it.each([
    ['a requeueable code', { error: { code: 'insufficient_stock', message: 'x' } }],
    ['a store order', { storeOrderId: '41' }],
    ['a pending row', { syncStatus: 'pending' as const, error: undefined }],
    ['an applied row', { syncStatus: 'applied' as const, error: undefined }],
    ['a reopened row', { reopenedAt: '2026-11-21T12:00:00.000Z' }],
  ])('R3 no Reopen on %s', async (_name, overrides: Partial<PosOrder>) => {
    const order = await refused(overrides);
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={wired(12)} />);
    expect(screen.queryByTestId(`order-${order.id}-reopen`)).toBeNull();
    if (overrides.error?.code === 'insufficient_stock') expect(actions(order.id)).toContain('Retry');
  });

  it('R3 no Reopen without onReopen', async () => {
    const order = await refused();
    render(<OrdersList orders={[order]} onRetry={async () => 0} />);
    expect(screen.queryByTestId(`order-${order.id}-reopen`)).toBeNull();
  });

  it('R4 a reopened row reads Reopened; Resume passes its order, and is absent without onResume', async () => {
    const order = await refused({ reopenedAt: '2026-11-21T12:00:00.000Z' });
    const onResume = vi.fn();
    const { rerender } = render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={wired(12)} onResume={onResume} />);
    expect(screen.getByTestId(`order-${order.id}-reopened`).textContent).toBe('Reopened as a parked sale.');
    expect(screen.getByTestId(`order-${order.id}-resume`).getAttribute('aria-label')).toBe(`Resume order ${orderReference(order)}`);
    fireEvent.click(screen.getByTestId(`order-${order.id}-resume`));
    expect(onResume).toHaveBeenCalledWith(order);
    rerender(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={wired(12)} />);
    expect(screen.getByTestId(`order-${order.id}-reopened`)).toBeTruthy();
    expect(screen.queryByTestId(`order-${order.id}-resume`)).toBeNull();
  });

  it.each([
    ['not_found', 'This sale is no longer on this device.'],
    ['store_order', "The online store already has this order, so it can't be reopened here."],
    ['not_rejected', 'The online store no longer refuses this sale, so there is nothing to reopen.'],
    ['code_not_reopenable', "Reopening can't fix what the online store refused here."],
    ['already_replaced', 'This sale was already reopened as another sale.'],
    ['session_closed', "This sale's register session is no longer open, so a manager settles it in Needs attention."],
    ['carried_draft_exists', "A parked sale already carries this sale's coupons. Resume it, or discard it and reopen without the coupon."],
    ['coupon_carry_inexact', "This sale's coupons can't be carried exactly, so it can't be reopened here."],
    ['open_in_cart', 'This sale is already open in the cart. Finish it there.'],
  ])('RR1 %s shows its sentence and offers no drop', async (reason, sentence) => {
    const order = await refused();
    const onReopen = vi.fn(async () => { throw Object.assign(new Error('x'), { reason }); });
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent).toBe(sentence);
    expect(screen.queryByTestId(`order-${order.id}-reopen-without-coupon`)).toBeNull();
  });

  it('RR1b open_in_cart keeps an enabled Reopen beside its sentence; a press that succeeds clears the sentence', async () => {
    const order = await refused();
    const inCart = () => Promise.reject(Object.assign(new Error('x'), { reason: 'open_in_cart' }));
    const onReopen = vi.fn(async () => {}).mockImplementationOnce(inCart).mockImplementationOnce(inCart);
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    for (const presses of [1, 2]) {
      await press(`order-${order.id}-reopen`);
      expect(onReopen).toHaveBeenCalledTimes(presses);
      expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent).toBe('This sale is already open in the cart. Finish it there.');
      expect(screen.getByTestId(`order-${order.id}-reopen`).getAttribute('aria-disabled')).not.toBe('true');
    }
    await press(`order-${order.id}-reopen`);
    expect(onReopen).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId(`order-${order.id}-reopen-error`)).toBeNull();
    // The app's orders update brings reopenedAt, and the button goes with it.
    cleanup();
    render(<OrdersList orders={[{ ...order, reopenedAt: '2026-11-21T12:00:00.000Z' }]} onRetry={async () => 0} onReopen={onReopen} />);
    expect(screen.queryByTestId(`order-${order.id}-reopen`)).toBeNull();
  });

  it('RR1c session_closed still replaces Reopen with its sentence', async () => {
    const order = await refused();
    const onReopen = vi.fn(async () => { throw Object.assign(new Error('x'), { reason: 'session_closed' }); });
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`)).toBeTruthy();
    expect(screen.queryByTestId(`order-${order.id}-reopen`)).toBeNull();
  });

  it('RR2 an unknown refusal shows the generic sentence without the code', async () => {
    const order = await refused();
    const onReopen = vi.fn(async () => { throw Object.assign(new Error('x'), { reason: 'mystery_code' }); });
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    const text = screen.getByTestId(`order-${order.id}-reopen-error`).textContent;
    expect(text).toBe("This sale can't be reopened here.");
    expect(text).not.toContain('mystery_code');
  });

  it('RR3 a non-string refusal shows the generic sentence', async () => {
    const order = await refused();
    const onReopen = vi.fn(async () => { throw Object.assign(new Error('x'), { reason: 42 }); });
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent).toBe("This sale can't be reopened here.");
  });

  it('RR4 a refusal named like an Object member shows the generic sentence', async () => {
    const order = await refused();
    const onReopen = vi.fn(async () => { throw Object.assign(new Error('x'), { reason: 'toString' }); });
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} />);
    await press(`order-${order.id}-reopen`);
    const text = screen.getByTestId(`order-${order.id}-reopen-error`).textContent;
    expect(text).toBe("This sale can't be reopened here.");
    expect(text).not.toContain('function');
  });

  it('R5 a refusal with no reason ends at "here."', async () => {
    const order = await refused();
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={vi.fn(async () => { throw new Error('boom'); })} />);
    await press(`order-${order.id}-reopen`);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent).toBe("This sale can't be reopened here.");
  });

  it.each([
    ['coupon_invalid', "The online store refused this sale: a coupon on it isn't valid now. Reopen it to sell it again."],
    ['total_mismatch', "The online store refused this sale: its total didn't match the store's. Reopen it to sell it again."],
  ])('R6 %s reads its own sentence, not the platform_error fallback', async (code, sentence) => {
    const order = await refused({ error: { code, message: 'x' } });
    render(<OrdersList orders={[order]} onRetry={async () => 0} />);
    expect(screen.getAllByText(sentence).length).toBeGreaterThan(0);
    expect(screen.queryByText("The online store refused this sale. Ask the store owner to look at the till's sync log.")).toBeNull();
  });

  it('R7 without onReopen or onResume a rejected coupon_invalid row has the buttons of today: no Retry, no Reopen', async () => {
    const order = await refused();
    render(<OrdersList orders={[order]} onRetry={async () => 0} />);
    for (const row of screen.getAllByTestId(`order-row-${order.id}`)) {
      expect(within(row.parentElement!).getAllByRole('button').map((button) => button.getAttribute('data-testid'))).toEqual([`order-row-${order.id}`]);
    }
  });
});

// #3203 item 1: `heldSaleIds` names every sale the till still holds, so a reopened row whose parked copy was discarded offers Reopen again.
describe('OrdersList heldSaleIds: a reopened sale the till no longer holds', () => {
  const reopenedAt = '2026-11-21T12:00:00.000Z';
  const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 200000 } };
  let till: { parked: ReturnType<typeof useParkedSales>; sale: ReturnType<typeof useSale> };

  /** An app wired as the docs say: the parked sales and the cart's sale are held, onReopen and onResume are the real ones. */
  function Till({ onReopen, nameCart = true }: { onReopen: ReturnType<typeof wired>; nameCart?: boolean }) {
    const [orders, setOrders] = useState<PosOrder[]>([]);
    useEffect(() => {
      const subscription = db.pos_orders.find().$.subscribe((docs) => setOrders(docs.map((doc) => doc.toJSON() as PosOrder)));
      return () => subscription.unsubscribe();
    }, []);
    const parked = useParkedSales(db.order_drafts);
    const sale = useSale({ currency }, { registerId: 'register-1', cashierRef: 'cashier', capabilities: { orderCreate: 12 }, drafts: db.order_drafts });
    till = { parked, sale };
    return <OrdersList orders={orders} onRetry={async () => 0} onReopen={onReopen} onResume={(order) => void sale.resume(order.id)}
      heldSaleIds={[...parked.parked.map(({ id }) => id), ...(nameCart ? [sale.order.id] : [])]} />;
  }
  async function settle() { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); }); }
  async function mount(onReopen: ReturnType<typeof wired>, nameCart?: boolean) {
    const view = render(<TaxProvider {...taxProps}><Till onReopen={onReopen} nameCart={nameCart} /></TaxProvider>);
    await settle();
    return view;
  }
  /** `reopen` presses Reopen on the row, and `discard` removes the parked copy as the parked list does. */
  async function reopenOnRow(id: string) { await press(`order-${id}-reopen`); await settle(); }
  async function discard(id: string) { await act(async () => { await till.parked.discard(id); }); await settle(); }
  const has = (id: string, part: string) => screen.queryByTestId(`order-${id}-${part}`) !== null;
  function expectReopened(id: string) {
    expect(screen.getByTestId(`order-${id}-reopened`).textContent).toBe('Reopened as a parked sale.');
    expect([has(id, 'resume'), has(id, 'reopen'), has(id, 'reopen-without-coupon'), has(id, 'reopen-error')]).toEqual([true, false, false, false]);
  }
  function expectOffered(id: string) {
    expect(screen.getByTestId(`order-${id}-reopen`).textContent).toBe('Reopen');
    expect([has(id, 'reopened'), has(id, 'resume')]).toEqual([false, false]);
  }
  /** The till's drafts, as the sale each one holds. */
  const drafts = async (): Promise<Order[]> => (await db.order_drafts.find().exec()).map((row) => JSON.parse(row.data));
  const list = (order: PosOrder, heldSaleIds?: string[], onReopen: ReturnType<typeof wired> | undefined = wired(12)) =>
    <OrdersList orders={[order]} onRetry={async () => 0} onReopen={onReopen} onResume={vi.fn()} heldSaleIds={heldSaleIds} />;

  it('L1 without heldSaleIds a reopened row reads Reopened with Resume, as before', async () => {
    const order = await refused({ reopenedAt });
    render(list(order));
    expectReopened(order.id);
  });

  it('L2 a parked sale is held: Reopened with Resume', async () => {
    const order = await refused();
    const onReopen = wired(12);
    await mount(onReopen);
    await reopenOnRow(order.id);
    expect(till.parked.parked.map(({ id }) => id)).toEqual([order.id]);
    expectReopened(order.id);
  });

  it('L3 a resumed sale in the cart has no parked copy and is still held: no Reopen', async () => {
    const order = await refused();
    await mount(wired(12));
    await reopenOnRow(order.id);
    await press(`order-${order.id}-resume`);
    await settle();
    expect(till.sale.order.id).toBe(order.id);
    expect(await drafts()).toEqual([]);
    expect(till.parked.parked).toEqual([]);
    expectReopened(order.id);
  });

  it('C1 a host that leaves the cart out of heldSaleIds: Reopen on the resumed sale is refused with its sentence, no draft', async () => {
    const order = await refused();
    await mount(wired(12), false);
    await reopenOnRow(order.id);
    await press(`order-${order.id}-resume`);
    await settle();
    expect(till.sale.order.id).toBe(order.id);
    expectOffered(order.id);
    await reopenOnRow(order.id);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent).toBe('This sale is already open in the cart. Finish it there.');
    expect(await drafts()).toEqual([]);
  });

  it('L4 reopened, parked, the price setting changes, discarded: reopened without the coupon as one draft with its payment once', async () => {
    // Sold with prices that include tax; the store then enters them without, so the sale costs more than was paid.
    let context: TaxContext = { ...taxContext, pricesIncludeTax: true };
    const order = await refused({}, build(true, context));
    const onReopen = vi.fn((row: PosOrder, options?: { withoutCoupons: true }) =>
      reopenRefusedOrder(row.id, { ...deps(12), taxContext: context }, options).then(() => {}));
    await mount(onReopen);
    await reopenOnRow(order.id);
    expect((await draft(order.id)).coupons).toEqual([expect.objectContaining({ code: 'save', carried: true })]);
    expectReopened(order.id);
    context = taxContext;
    await discard(order.id);
    expect(await drafts()).toEqual([]);
    expectOffered(order.id);

    onReopen.mockClear();
    await reopenOnRow(order.id);
    expect(onReopen.mock.calls).toEqual([[expect.objectContaining({ id: order.id }), undefined]]);
    expect(await drafts()).toEqual([]);
    expectOffered(order.id);
    const label = screen.getByTestId(`order-${order.id}-reopen-without-coupon`).textContent;

    await press(`order-${order.id}-reopen-without-coupon`);
    await settle();
    expect(onReopen).toHaveBeenCalledTimes(2);
    expect(onReopen.mock.calls[1]).toEqual([expect.objectContaining({ id: order.id }), { withoutCoupons: true }]);
    const saved = await drafts();
    expect(saved.map(({ id }) => id)).toEqual([order.id]);
    expect(saved[0].coupons).toBeUndefined();
    expect(saved[0].payments.map(({ method, amountMinor, reopened }) => ({ method, amountMinor, reopened })))
      .toEqual([{ method: 'cash', amountMinor: order.payments[0].amountMinor, reopened: true }]);
    const due = saved[0].totalMinor - order.payments[0].amountMinor;
    expect(due).toBeGreaterThan(0);
    expect(saved[0].balanceDueMinor).toBe(due);
    expect(label).toBe(`Reopen without the coupon: ${formatMoney({ amount: due, currency })} to collect`);
    expect(await db.pos_orders.count().exec()).toBe(1);
    expectReopened(order.id);
  });

  it.each([
    ['L5 a coupon carried exactly', true],
    ['L6 no coupon', false],
  ])('%s: Reopen parks the sale again', async (_name, coupons) => {
    const order = await refused(coupons ? {} : { error: { code: 'total_mismatch', message: 'x' } }, build(coupons));
    expect(!!order.coupons).toBe(coupons);
    const onReopen = wired(12);
    await mount(onReopen);
    await reopenOnRow(order.id);
    await discard(order.id);
    expectOffered(order.id);
    onReopen.mockClear();
    await reopenOnRow(order.id);
    expect(onReopen.mock.calls).toEqual([[expect.objectContaining({ id: order.id }), undefined]]);
    const saved = await drafts();
    expect(saved.map(({ id }) => id)).toEqual([order.id]);
    expect(saved[0].coupons).toEqual(coupons ? [expect.objectContaining({ code: 'save', carried: true })] : undefined);
    expect(saved[0].totalMinor).toBe(order.totalMinor);
    expect(saved[0].payments.map(({ amountMinor }) => amountMinor)).toEqual([order.totalMinor]);
    expectReopened(order.id);
  });

  it('L7 a parked copy discarded with approval is refused with its sentence, and nothing is written', async () => {
    const order = await refused();
    await mount(wired(12));
    await reopenOnRow(order.id);
    // More money taken on the parked sale: its discard needs an approval, and its record stays on the register report.
    const row = (await db.order_drafts.findOne(order.id).exec())!, parked: Order = JSON.parse(row.data);
    await act(async () => { await row.incrementalPatch({ data: JSON.stringify({ ...parked, payments: [...parked.payments, { ...parked.payments[0], id: uuidv7(), sessionId: 's1', reopened: undefined }] }) }); });
    await act(async () => { await till.parked.discardWithApproval(order.id, { sessionId: 's1', approvedBy: 'manager' }); });
    await settle();
    expectOffered(order.id);
    const before = (await db.order_drafts.findOne(order.id).exec())!.toJSON();
    await reopenOnRow(order.id);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent)
      .toBe('This sale was parked and then discarded with a manager approval. It stays on the register report; start a new sale instead.');
    expect((await db.order_drafts.find().exec()).map((doc) => doc.toJSON())).toEqual([before]);
  });

  it('L8 a sale whose register session closed is refused with its sentence, and nothing is written', async () => {
    const session = await openSession(db.register_sessions, { registerId: 'register-1', expectedFloatMinor: 0, countedFloatMinor: 0,
      openedBy: 'cashier', businessDay: { year: 2026, month: 11, day: 21 }, storeKey: 'store' });
    const order = await refused({ sessionId: session.id });
    await mount(wired(12));
    await reopenOnRow(order.id);
    await discard(order.id);
    await startCounting(db.register_sessions, session.id);
    await closeSession(db.register_sessions, session.id, { counted: { cash: 0 } });
    expectOffered(order.id);
    await reopenOnRow(order.id);
    expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent)
      .toBe("This sale's register session is no longer open, so a manager settles it in Needs attention.");
    expect(await drafts()).toEqual([]);
  });

  it.each([
    ['L9 without onReopen', {}, false],
    ['a store order', { storeOrderId: '41' }, true],
    ['a code that cannot be reopened', { error: { code: 'insufficient_stock', message: 'x' } }, true],
  ])('%s: a sale the till no longer holds still reads Reopened with Resume', async (_name, overrides: Partial<PosOrder>, wire) => {
    const order = await refused({ reopenedAt, ...overrides });
    render(<OrdersList orders={[order]} onRetry={async () => 0} onReopen={wire ? wired(12) : undefined} onResume={vi.fn()} heldSaleIds={[]} />);
    expectReopened(order.id);
  });

  it('L10 a sale already finished as another order has no row in Needs attention', async () => {
    const order = await refused({ reopenedAt });
    const successor: PosOrder = { ...order, id: uuidv7(), saleId: order.id, syncStatus: 'applied', error: undefined, reopenedAt: undefined };
    render(<OrdersList orders={[order, successor]} onRetry={async () => 0} onReopen={wired(12)} onResume={vi.fn()} heldSaleIds={[]} />);
    expect(screen.queryByText('Needs attention')).toBeNull();
    expect([has(order.id, 'reopen'), has(order.id, 'reopened')]).toEqual([false, false]);
  });

  it('L11 a parked copy the app has not listed yet is kept as it is: no second copy', async () => {
    const order = await refused();
    await reopenRefusedOrder(order.id, deps(12));
    const before = (await db.order_drafts.findOne(order.id).exec())!.toJSON(true);
    const row = (await db.pos_orders.findOne(order.id).exec())!.toJSON() as PosOrder;
    expect(row.reopenedAt).toBeDefined();
    const onReopen = wired(12);
    render(list(row, [], onReopen));
    expectOffered(order.id);
    await press(`order-${order.id}-reopen`);
    expect(onReopen).toHaveBeenCalledTimes(1);
    expect(has(order.id, 'reopen-error')).toBe(false);
    expect((await db.order_drafts.find().exec()).map((doc) => doc.toJSON(true))).toEqual([before]);
  });

  it.each([
    ['to give back', { toCollectMinor: 0, toGiveBackMinor: 282 }, 'Reopen without the coupon: £2.82 to give back'],
    ['to collect', { toCollectMinor: 180, toGiveBackMinor: 0 }, 'Reopen without the coupon: £1.80 to collect'],
    ['to collect, from an app without the give-back amount', { toCollectMinor: 0 }, 'Reopen without the coupon: £0.00 to collect'],
  ])('the button names the amount %s', async (_name, amounts, label) => {
    const order = await refused({});
    const onReopen = vi.fn(async () => { throw Object.assign(new Error('x'), { reason: 'coupon_carry_inexact', ...amounts }); });
    render(list(order, [], onReopen));
    await press(`order-${order.id}-reopen`);
    expect(screen.getByTestId(`order-${order.id}-reopen-without-coupon`).textContent).toBe(label);
  });

  it.each([
    ['a refusal', new Error('x'), 'reopen-error'],
    ['an amount to collect', Object.assign(new Error('x'), { reason: 'coupon_carry_inexact', toCollectMinor: 180 }), 'reopen-without-coupon'],
  ])('L12 held, not held, held: the row follows the prop, and %s does not stand after the next discard', async (_name, error, part) => {
    const order = await refused({ reopenedAt });
    const onReopen = vi.fn(async () => { throw error; });
    const { rerender } = render(list(order, [order.id], onReopen));
    expectReopened(order.id);
    rerender(list(order, [], onReopen));
    expectOffered(order.id);
    await press(`order-${order.id}-reopen`);
    expect(has(order.id, part)).toBe(true);
    rerender(list(order, [order.id], onReopen));
    expectReopened(order.id);
    rerender(list(order, [], onReopen));
    expectOffered(order.id);
    expect([has(order.id, 'reopen-error'), has(order.id, 'reopen-without-coupon')]).toEqual([false, false]);
  });

  it.each([['absent', undefined], ['empty', []], ['holding another sale', ['other']], ['holding its own id', ['own']]])(
    'L13 a row never reopened offers Reopen and keeps its refusal with heldSaleIds %s', async (_name, held) => {
      const order = await refused();
      const heldSaleIds = held?.map((id) => id === 'own' ? order.id : id);
      render(list(order, heldSaleIds, vi.fn(async () => { throw new Error('x'); })));
      expectOffered(order.id);
      await press(`order-${order.id}-reopen`);
      expect(screen.getByTestId(`order-${order.id}-reopen-error`).textContent).toBe("This sale can't be reopened here.");
    });
});
