import type { ReactNode } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import type { LogEntry } from '../logging';
import { couponPricingBasis, createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type Payment } from '../order';
import { posOrderCollection } from '../pos-order';
import { registerFactsLogger } from '../register/facts';
import type { RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { PARKED_SALE_SETTINGS_CHANGED, SALE_SETTLE_ONLY, saleLogger, useSale } from './use-sale';

const TEXT = "The figures of this parked sale are not the same under the store's settings today, so it was not opened. It is still parked. "
  + 'It can be resumed once the settings are as they were when it was parked, or a manager can discard it.';
const VAT = 190000;
const settingsOf = (pricesIncludeTax: boolean, ratePpm = VAT): StoreSettings => ({ currency: 'EUR', pricesIncludeTax, taxRatesPpm: { default: ratePpm } });
const NET = false, GROSS = true;
const at = '2026-12-23T10:00:00.000Z', earlier = '2026-12-23T09:00:00.000Z';
const pendingCard = { method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', paymentIntentId: 'pi_1' } as const;
type Options = Partial<Parameters<typeof useSale>[1]>;
type Sale = { current: ReturnType<typeof useSale> };

const totals = ({ subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor, balanceDueMinor, changeDueMinor }: Order) =>
  ({ subtotalMinor, discountMinor, taxMinor, totalMinor, paidMinor, balanceDueMinor, changeDueMinor });

/** One line at 10.00 with a store-priced coupon worth 1.00, paid in full: the parked sale of every row. */
function paidSale(inclusive: boolean, { fee = false, ratePpm = VAT, leg = { method: 'cash' } }: { fee?: boolean; ratePpm?: number; leg?: Omit<Payment, 'id' | 'amountMinor'> } = {}): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settingsOf(inclusive, ratePpm))) });
  const lineId = builder.addLine({ productId: 'shirt', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  if (fee) builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  builder.setCoupons(['save'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
    priced: new Map([['save', { couponId: 'c1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  builder.addPayment({ ...leg, amountMinor: builder.getSnapshot().totalMinor, takenAt: at });
  return builder.getSnapshot();
}
/** A sound sale with no coupon and no payment. */
function soundSale(): Order {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settingsOf(GROSS))) });
  builder.addLine({ productId: 'mug', name: 'Mug', unitPrice: { amount: 500, currency: 'EUR' } });
  return builder.getSnapshot();
}

describe('useSale resume of a paid coupon sale after the store changed its price mode (#3202)', () => {
  let db: RxDatabase;
  const errors: LogEntry[] = [], facts: LogEntry[] = [];
  beforeEach(async () => {
    db = await createRxDatabase({ name: `paidresume${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
    errors.length = 0;
    facts.length = 0;
    saleLogger.addSink({ id: 'paid-resume-errors', levels: ['error'], write: (entry) => errors.push(entry) });
    registerFactsLogger.addSink({ id: 'paid-resume-facts', levels: ['info', 'warn', 'error'], write: (entry) => facts.push(entry) });
  });
  afterEach(async () => {
    saleLogger.removeSink('paid-resume-errors');
    registerFactsLogger.removeSink('paid-resume-facts');
    cleanup();
    await db.remove();
  });

  function renderSale(inclusive: boolean, options: Options = {}, ratePpm = VAT) {
    const settings = settingsOf(inclusive, ratePpm);
    return renderHook(() => useSale(settings, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, coupons: true },
      drafts: db.pos_drafts, ...options }), { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  }
  const stored = async (id: string) => (await db.pos_drafts.findOne(id).exec())?.toJSON();
  const resume = (result: Sale, id: string) => act(async () => result.current.resume(id));
  function expectEmptyCart(result: Sale, id: string) {
    expect(result.current.order.id).not.toBe(id);
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [], totalMinor: 0 });
    expect(result.current.order).not.toHaveProperty('coupons');
    expect(result.current.stage).toEqual({ kind: 'cart' });
  }
  /** The refusal, whole: nothing on the sale, the stored draft as it was, and one error in the log with no more than the id and the message. */
  async function expectRefused(result: Sale, id: string, before: unknown, answer: unknown) {
    expect(answer).toBe(PARKED_SALE_SETTINGS_CHANGED);
    expect(answer).toBe(TEXT);
    expectEmptyCart(result, id);
    expect(before).toBeDefined();
    expect(JSON.stringify(await stored(id))).toBe(JSON.stringify(before));
    expect(errors).toHaveLength(1);
    expect(errors[0].data).toEqual({ draftId: id, error: expect.stringMatching(/^Display .*\(ADR-063\)$/) });
    expect(result.current.switching).toBe(false);
  }
  async function refusedRow(from: boolean, options: Parameters<typeof paidSale>[1] = {}) {
    const order = paidSale(from, options);
    await writeOrderDraft(db.pos_drafts, order);
    const before = await stored(order.id);
    const hook = renderSale(!from);
    const answer = await resume(hook.result, order.id);
    await expectRefused(hook.result, order.id, before, answer);
    return { order, before, ...hook };
  }
  async function expectSameFigures(result: Sale, order: Order) {
    expect(totals(result.current.order)).toEqual(totals(order));
    expect(result.current.order.coupons).toEqual(order.coupons);
    expect(result.current.order.payments).toEqual(order.payments);
    expect(result.current.error).toBeNull();
    const kept = JSON.parse((await stored(order.id))!.data);
    expect(kept).toMatchObject({ id: order.id, open: { at: expect.any(String) }, totalMinor: order.totalMinor, taxMinor: order.taxMinor }); // it holds money: the copy stays (#3606)
    expect(kept.payments).toEqual(JSON.parse(JSON.stringify(order.payments)));
    expect(errors).toEqual([]);
  }

  it.each([
    ['P1: net prices to prices with tax', NET, false],
    ['P2: net prices to prices with tax, with a fee', NET, true],
    ['P3: prices with tax to net prices', GROSS, false],
    ['P4: prices with tax to net prices, with a fee', GROSS, true],
  ] as const)('%s: refused, still parked', async (_row, from, fee) => {
    await refusedRow(from, { fee });
  });

  it('P5: after the refusal the setting is changed back: the sale resumes with its parked figures and is stored', async () => {
    const { order, unmount } = await refusedRow(NET);
    // 9.00 net and 19 percent on it, all paid.
    expect(totals(order)).toMatchObject({ taxMinor: 171, totalMinor: 1071, paidMinor: 1071, balanceDueMinor: 0 });
    unmount();
    errors.length = 0;
    const { result } = renderSale(NET, { onSaleCompleted: async (sold: unknown) => { await db.pos_orders.insert(sold); } });
    expect(await resume(result, order.id)).toBeNull();
    await expectSameFigures(result, order);
    expect(result.current.order.display).toEqual(order.display);
    await act(async () => { await result.current.complete(); });
    expect(result.current.error).toBeNull();
    expect(result.current.stage.kind).toBe('receipt');
    const rows = (await db.pos_orders.find().exec()).map((doc) => doc.toJSON());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ saleId: order.id, totalMinor: 1071, taxMinor: 171 });
  });

  it('P6: under the setting it was parked under the sale resumes with the same figures', async () => {
    const order = paidSale(NET);
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(NET);
    expect(await resume(result, order.id)).toBeNull();
    await expectSameFigures(result, order);
    expect(result.current.order.display).toEqual(order.display);
  });

  it('P7: at 0 percent the setting moves no figure, so the sale resumes', async () => {
    const order = paidSale(NET, { ratePpm: 0 });
    expect(totals(order)).toMatchObject({ taxMinor: 0, totalMinor: 900, paidMinor: 900 });
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(GROSS, {}, 0);
    expect(await resume(result, order.id)).toBeNull();
    await expectSameFigures(result, order);
    expect(result.current.order.display).toEqual({ ...order.display, taxInclusive: true });
  });

  it('P8: a card leg still in motion is not refused like cash: the sale opens settle only', async () => {
    const order = paidSale(NET, { leg: pendingCard });
    await writeOrderDraft(db.pos_drafts, order);
    const { result } = renderSale(GROSS);
    expect(await resume(result, order.id)).toBeNull();
    expect(result.current).toMatchObject({ settleOnly: true, error: SALE_SETTLE_ONLY, order: { totalMinor: order.totalMinor, payments: [{ status: 'pending', amountMinor: 1071 }] } });
  });

  it('P9: switchSale to it with another sale live parks that sale and answers with the refusal', async () => {
    const order = paidSale(NET);
    await writeOrderDraft(db.pos_drafts, order);
    const before = await stored(order.id);
    const other = soundSale();
    await writeOrderDraft(db.pos_drafts, other);
    const { result } = renderSale(GROSS);
    expect(await resume(result, other.id)).toBeNull();
    expect(await stored(other.id)).toBeUndefined();
    const answer = await act(async () => result.current.switchSale(order.id));
    await expectRefused(result, order.id, before, answer);
    expect(result.current.order.id).not.toBe(other.id);
    const parked = JSON.parse((await stored(other.id))!.data);
    expect(parked).toMatchObject({ id: other.id, totalMinor: other.totalMinor, lineItems: [{ id: other.lineItems[0].id }] });
    expect(await resume(result, other.id)).toBeNull();
    expect(result.current.order).toMatchObject({ id: other.id, totalMinor: other.totalMinor });
  });

  it('P10: start-up recovery finishes: the refused live record and the one beside it become unfinished parked sales', async () => {
    const refused = paidSale(NET), beside = soundSale();
    const live = { sessionId: 's1', registerId: 'register-1' };
    await writeOrderDraft(db.pos_drafts, refused, undefined, { live: { ...live, at } });
    await writeOrderDraft(db.pos_drafts, beside, undefined, { live: { ...live, at: earlier } });
    const { result } = renderSale(GROSS, { orders: db.pos_orders, session: { id: 's1', sessions: {} as RegisterSessionCollection } });
    await waitFor(() => expect(result.current.demoted).toHaveLength(2));
    expect(new Map(result.current.demoted.map(({ id, reason }) => [id, reason])))
      .toEqual(new Map([[refused.id, 'not-restored'], [beside.id, 'not-restored']]));
    for (const order of [refused, beside]) {
      const { unfinished, ...rest } = JSON.parse((await stored(order.id))!.data);
      expect(unfinished).toMatchObject({ sessionId: 's1' });
      expect(rest).toEqual(JSON.parse(JSON.stringify(order)));
    }
    expect(result.current.restored).toBeNull();
    expectEmptyCart(result, refused.id);
    expect(errors.map((entry) => entry.data)).toEqual([{ draftId: refused.id, error: expect.stringContaining('(ADR-063)') }]);
    const outcomes = facts.map((entry) => entry.data?.context as { type: string; orderId: string; outcome?: string });
    expect(outcomes.filter(({ type }) => type === 'register.sale-restored').map(({ orderId, outcome }) => [orderId, outcome]).sort())
      .toEqual([[refused.id, 'unfinished'], [beside.id, 'unfinished']].sort());
    expect(outcomes.filter(({ type }) => type === 'register.sale-autosave-failed')).toEqual([]);
  });

  it('P11: after the refusal another parked sale resumes', async () => {
    const other = soundSale();
    await writeOrderDraft(db.pos_drafts, other);
    const { result, order, before } = await refusedRow(NET);
    expect(await resume(result, other.id)).toBeNull();
    expect(result.current.order).toMatchObject({ id: other.id, totalMinor: other.totalMinor });
    expect(await stored(other.id)).toBeUndefined();
    expect(await stored(order.id)).toEqual(before);
  });

  it('P12: an error of the restore that is not about display figures still throws', async () => {
    const order = paidSale(NET);
    const [coupon] = order.coupons!, [row] = order.display.coupons!;
    // restoreOrderDraft refuses a draft that mixes carried and redeemable coupons with a plain error.
    await writeOrderDraft(db.pos_drafts, { ...order, coupons: [coupon, { ...coupon, code: 'carried', carried: true }],
      display: { ...order.display, coupons: [row, { ...row, code: 'carried' }] } });
    const before = await stored(order.id);
    const { result } = renderSale(NET);
    let answer: unknown;
    await act(async () => { answer = await result.current.resume(order.id).catch((error: unknown) => error); });
    expect(answer).toBeInstanceOf(Error);
    expect((answer as Error).message).toBe('restoreOrderDraft: a draft cannot mix carried and redeemable coupons');
    expectEmptyCart(result, order.id);
    expect(await stored(order.id)).toEqual(before);
    expect(errors).toEqual([]);
  });
});
