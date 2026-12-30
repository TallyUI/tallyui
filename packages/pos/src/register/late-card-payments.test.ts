// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { addPaymentOutcome } from '../pos-order/capture-state';
import type { PosOrder, PosOrderPayment } from '../pos-order/types';
import { soldWithoutSession } from './expected';
import { lateCardPayments } from './late-card-payments';
import { ensureRegister } from './register-document';
import { closureSchema, registerSessionCreator, type Closure, type RegisterSession } from './schemas';
import { closeSession, openSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from './session-store';

let db: RxDatabase<{ register_sessions: RegisterSessionCollection; closures: ClosureCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({
    name: `latecards${Math.random().toString(36).slice(2)}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
  });
  await db.addCollections({ register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await ensureRegister(db.register_sessions, 'web');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.remove();
});

const at = '2026-12-25T10:00:00.000Z', later = '2026-12-25T11:00:00.000Z';
const card = (id = 'card', amountMinor = 800): PosOrderPayment => ({ id, method: 'external', methodId: 'reader', amountMinor });
const uncertain = (clientPaymentId = 'card') => ({ code: 'payment_capture_uncertain', clientPaymentId, paymentIntentId: 'pi' } as const);
const failed = (clientPaymentId = 'card') => ({ ...uncertain(clientPaymentId), code: 'payment_capture_failed', holdReleased: false } as const);
const tax = { rate_ppm: 250000, code: 'VAT', net_minor: 640, tax_minor: 160 };
const negative = { ...tax, net_minor: -640, tax_minor: -160 };
const empty = { order_ids: [], payment_ids: [] };
const omitted = { order_ids: ['sale'], payment_ids: ['card'] };

function sale(sessionId: string, payments = [card()], id = 'sale', ratePpm = 250000): PosOrder {
  const totalMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0);
  const netMinor = Math.round(totalMinor * 1e6 / (1e6 + ratePpm)), taxMinor = totalMinor - netMinor;
  return {
    id, saleId: id, commandId: id, sessionId, createdAt: at, updatedAt: at, currency: 'EUR', customer: null,
    syncStatus: 'applied', serverRefs: { orderId: id, totalMinor }, pricesIncludeTax: false,
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    lines: [{ id, productId: id, sku: id, name: id, quantity: 1, unitPriceMinor: netMinor, discountMinor: 0, netMinor,
      taxLines: ratePpm ? [{ code: 'VAT', ratePpm, taxMicros: String(taxMinor * 1e6) }] : [] }],
    payments, subtotalMinor: netMinor, discountMinor: 0, taxMinor, totalMinor,
    warnings: payments.filter(p => p.method === 'external').map(p => uncertain(p.id)),
  };
}

function decide(order: PosOrder, state: 'captured' | 'failed', clientPaymentId = 'card', when = at) {
  const ids = { clientOrderId: order.id, clientPaymentId };
  expect(addPaymentOutcome(order, state === 'captured' ? { ...ids, state } : { ...ids, state, holdReleased: false }, when)).toBe(true);
}

async function open(registerId = 'register') {
  return (await openSession(db.register_sessions, { registerId, storeKey: 'store', expectedFloatMinor: 0,
    countedFloatMinor: 0, openedBy: '7', businessDay: { year: 2026, month: 12, day: 25 } })).id;
}
async function write(session: RegisterSession, orders: PosOrder[], liveLegs: PosOrderPayment[] = []) {
  return (await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session, orders, liveLegs,
    decidedOrders: orders.filter(o => o.captureChangedAt), currency: 'eur', counted: 0, otherTenders: {}, movements: [], softwareVersion: '1',
  })).toMutableJSON();
}
async function close(id: string, orders: PosOrder[], liveLegs?: PosOrderPayment[]) {
  return write(await closeSession(db.register_sessions, id, { counted: { cash: 0 } }), orders, liveLegs);
}
const stored = async (id: string) => (await db.closures.findOne(id).exec(true)).toMutableJSON();
const origin = (z: Closure) => ({ session_id: z.id, closure_number: z.number, closed_at: z.closed_at });
const captured = (z: Closure) => ({ ...origin(z), order_id: 'sale', payment_id: 'card', method: 'external',
  method_id: 'reader', state: 'captured', amount_minor: 800 });

it('T3 confirms an omitted payment and sale once without changing the original Z', async () => {
  const s = await open(), order = sale(s);
  const first = await close(s, [order]);
  expect(first.breakdowns.left_out).toStrictEqual(omitted);
  const t = await open();
  decide(order, 'captured');
  const next = await close(t, [order]);
  expect(next.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), sale_count: 1, tax_rates: [tax] }],
    in_minor: 800, out_minor: 0, net_minor: 800, sale_count: 1, tax_rates: [tax],
  });
  expect(next.breakdowns).toMatchObject({ transaction_count: 0, items_sold: 0, payment_methods: {}, tax_rates: {} });
  expect(next).toMatchObject({ period_sales_total_minor: 0, perpetual_sales_total_minor: 0, till_expected: { cash: 0 } });
  expect(await stored(s)).toStrictEqual(first);
});

it('T4 leaves a later failure out when neither part was counted', async () => {
  const s = await open(), order = sale(s);
  await close(s, [order]);
  decide(order, 'failed');
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

it('T5 counts a confirmation before close in the original Z', async () => {
  const s = await open(), order = sale(s);
  decide(order, 'captured');
  const first = await close(s, [order]);
  expect(first.breakdowns).toMatchObject({ transaction_count: 1, left_out: empty, payment_methods: { external: { sales_minor: 800 } } });
  expect(first.breakdowns).not.toHaveProperty('late_card_payments');
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

it('T6 reverses an initially counted payment and sale after a failed first answer', async () => {
  const s = await open(), order = sale(s);
  const first = await close(s, [{ ...order, syncStatus: 'pending', warnings: [] }]);
  expect(first.period_sales_total_minor).toBe(800);
  expect(first.breakdowns.left_out).toStrictEqual(empty);
  order.warnings = [failed()];
  order.captureChangedAt = at;
  const next = await close(await open(), [order]);
  expect(next.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), state: 'failed', hold_released: false, amount_minor: -800, sale_count: -1, tax_rates: [negative] }],
    in_minor: 0, out_minor: 800, net_minor: -800, sale_count: -1, tax_rates: [negative],
  });
  expect(next.period_sales_total_minor).toBe(0);
  expect(next.perpetual_sales_total_minor).toBe(800);
});

it('T8 reconciles every payment, transaction and tax rate across the register', async () => {
  const orders: PosOrder[] = [], zs: Closure[] = [];
  // One payment per tender per session makes each Z's method totals attributable to individual legs.
  const cases = [
    ['before', 'captured', 250000], ['before', 'failed', 100000], ['omitted', 'captured', 100000],
    ['omitted', 'failed', 250000], ['counted', 'captured', 0], ['counted', 'failed', 100000],
    ['between', 'captured', 250000], ['split', 'captured', 100000],
  ] as const;
  let session = await open();
  for (const [timing, state, rate] of cases) {
    const id = String(orders.length), payment = card('card' + id, 800 + orders.length * 100);
    const payments = [payment];
    if (timing === 'split') payments.push({ id: 'cash', method: 'cash', amountMinor: 500 });
    const order = sale(session, payments, id, rate);
    orders.push(order);
    if (timing === 'before') decide(order, state, payment.id);
    if (timing === 'counted') {
      order.syncStatus = 'pending';
      order.warnings = [];
    }
    const z = await close(session, orders);
    zs.push(z);
    if (timing === 'before' && state === 'failed') expect(z.breakdowns.left_out).toStrictEqual({ order_ids: [id], payment_ids: [payment.id] });
    if (timing === 'between') decide(order, state, payment.id);
    session = await open();
    if (timing === 'counted') {
      order.syncStatus = 'applied';
      order.warnings = [uncertain(payment.id)];
    }
    if (timing !== 'before' && timing !== 'between') decide(order, state, payment.id);
  }
  zs.push(await close(session, orders));
  const actual = new Map<string, number>(), expected = new Map<string, number>();
  const rates = new Map<number, number[]>(), expectedRates = new Map<number, number[]>();
  function addRate(table: Map<number, number[]>, ppm: number, net: number, vat: number) {
    const [base, taxMinor] = table.get(ppm) ?? [0, 0];
    table.set(ppm, [base + net, taxMinor + vat]);
  }
  let sales = 0, expectedSales = 0;
  for (const order of orders) {
    for (const p of order.payments) {
      const paid = p.method === 'cash' || order.paymentOutcomes?.some(row => row.paymentId === p.id && row.state === 'captured');
      expected.set(p.id, paid ? p.amountMinor : 0);
    }
    if (order.paymentOutcomes?.some(row => row.state === 'failed')) continue;
    expectedSales++;
    for (const line of order.lines) for (const rate of line.taxLines) {
      addRate(expectedRates, rate.ratePpm, line.netMinor, Number(rate.taxMicros) / 1e6);
    }
  }
  for (const z of zs) {
    const methods = z.breakdowns.payment_methods as Record<string, { sales_minor: number }>;
    const order = orders.find(o => o.sessionId === z.id);
    for (const p of order?.payments ?? []) actual.set(p.id, methods[p.method]?.sales_minor ?? 0);
    const late = z.breakdowns.late_card_payments as ReturnType<typeof lateCardPayments>;
    for (const line of late?.lines ?? []) actual.set(line.payment_id, (actual.get(line.payment_id) ?? 0) + line.amount_minor);
    sales += Number(z.breakdowns.transaction_count) + (late?.sale_count ?? 0);
    const own = z.breakdowns.tax_rates as Record<string, typeof tax>;
    for (const rate of [...Object.values(own), ...late?.tax_rates ?? []]) addRate(rates, rate.rate_ppm, rate.net_minor, rate.tax_minor);
  }
  expect(actual).toEqual(expected);
  expect(sales).toBe(expectedSales);
  expect(rates).toEqual(expectedRates);
});

it('T9 waits for the second card before adding the sale and its tax', async () => {
  const s = await open(), order = sale(s, [card('a', 300), card('b', 500)]);
  const first = await close(s, [order]);
  const t = await open();
  decide(order, 'captured', 'b');
  expect((await close(t, [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'b', amount_minor: 500 }],
    in_minor: 500, out_minor: 0, net_minor: 500, sale_count: 0, tax_rates: [],
  });
  const u = await open();
  decide(order, 'captured', 'a', later);
  expect((await close(u, [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'a', amount_minor: 300, sale_count: 1, tax_rates: [tax] }],
    in_minor: 300, out_minor: 0, net_minor: 300, sale_count: 1, tax_rates: [tax],
  });
});

it('T9 keeps a previously counted sale while a second card is still uncertain', async () => {
  const s = await open(), order = sale(s, [card('a', 300), card('b', 500)]);
  await close(s, [{ ...order, syncStatus: 'pending', warnings: [] }]);
  const t = await open();
  decide(order, 'captured', 'a');
  expect((await close(t, [order])).breakdowns).not.toHaveProperty('late_card_payments');
  const u = await open();
  decide(order, 'captured', 'b', later);
  expect((await close(u, [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

it('T9 tied decisions put the sale on the later payment, even when it sorts first', async () => {
  const s = await open(), order = sale(s, [card('z', 300), card('a', 500)]);
  const first = await close(s, [order]);
  decide(order, 'captured', 'a');
  decide(order, 'captured', 'z');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [
      { ...captured(first), payment_id: 'a', amount_minor: 500, sale_count: 1, tax_rates: [tax] },
      { ...captured(first), payment_id: 'z', amount_minor: 300 },
    ],
    in_minor: 800, out_minor: 0, net_minor: 800, sale_count: 1, tax_rates: [tax],
  });
});

it('T9b reverses tax on a zero-amount captured line after the other card failed', async () => {
  const s = await open(), order = sale(s, [card('a', 300), card('b', 500)]);
  const first = await close(s, [{ ...order, syncStatus: 'pending', warnings: [] }]);
  order.warnings = [failed('a'), uncertain('b')];
  order.captureChangedAt = at;
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'a', amount_minor: -300, state: 'failed', hold_released: false }],
    in_minor: 0, out_minor: 300, net_minor: -300, sale_count: 0, tax_rates: [],
  });
  decide(order, 'captured', 'b', later);
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'b', amount_minor: 0, sale_count: -1, tax_rates: [negative] }],
    in_minor: 0, out_minor: 0, net_minor: 0, sale_count: -1, tax_rates: [negative],
  });
});

it.each(['failed', 'captured'] as const)('T10 records a flip after %s without rewriting the earlier line', async state => {
  const s = await open(), order = sale(s);
  await close(s, [state === 'failed' ? { ...order, syncStatus: 'pending', warnings: [] } : order]);
  const t = await open();
  decide(order, state);
  const first = await close(t, [order]);
  const sign = state === 'failed' ? -1 : 1;
  expect(first.breakdowns.late_card_payments).toMatchObject({ lines: [{ amount_minor: sign * 800, sale_count: sign }] });
  const frozen = JSON.stringify(await stored(t));
  if (state === 'failed') decide(order, 'captured', 'card', later);
  else {
    // openCaptures no longer polls a captured card. Exercise a later stored failure directly.
    order.paymentOutcomes!.push({ paymentId: 'card', state: 'failed', holdReleased: true, at: later });
    order.captureChangedAt = later;
  }
  const next = await close(await open(), [order]);
  expect(next.breakdowns.late_card_payments).toMatchObject({ lines: [{ amount_minor: -sign * 800, sale_count: -sign }] });
  expect(JSON.stringify(await stored(t))).toBe(frozen);
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

it('T10 only the last answer before close counts', async () => {
  const s = await open(), a = sale(s), b = sale(s, [card('b')], 'other');
  await close(s, [a, { ...b, syncStatus: 'pending', warnings: [] }]);
  const t = await open();
  for (const order of [a, b]) {
    decide(order, 'failed', order.payments[0].id);
    decide(order, 'captured', order.payments[0].id, later);
  }
  expect((await close(t, [a, b])).breakdowns.late_card_payments).toMatchObject({
    lines: [{ payment_id: 'card', amount_minor: 800, sale_count: 1 }],
  });
});

it('T11 retry and repeat preserve the reserved list, leaving subsequent outcomes for the next Z', async () => {
  const s = await open(), a = sale(s), b = sale(s, [card('b')], 'other');
  await close(s, [a, b]);
  const t = await open();
  decide(a, 'captured');
  const insert = vi.spyOn(db.closures, 'insert').mockRejectedValueOnce(new Error('disk write'));
  await expect(close(t, [a, b])).rejects.toThrow('disk write');
  insert.mockRestore();
  decide(b, 'captured', 'b', later);
  const retry = await close(t, [a, b]);
  expect(retry.breakdowns.late_card_payments).toMatchObject({ lines: [{ payment_id: 'card', amount_minor: 800 }] });
  expect(await close(t, [a, b])).toStrictEqual(retry);
  expect((await close(await open(), [a, b])).breakdowns.late_card_payments).toMatchObject({
    lines: [{ payment_id: 'b', amount_minor: 800 }],
  });
});

async function legacy(z: Closure) {
  const { left_out: _omitted, ...breakdowns } = z.breakdowns;
  await db.closures.findOne(z.id).incrementalPatch({ breakdowns });
}

it('T15 lists a legacy payment once with no signed amounts or tax', async () => {
  const s = await open(), order = sale(s);
  const first = await close(s, [order]);
  await legacy(first);
  decide(order, 'failed');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [], unknown: [{ ...captured(first), state: 'failed', hold_released: false }],
    in_minor: 0, out_minor: 0, net_minor: 0, sale_count: 0, tax_rates: [],
  });
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

async function heldSale() {
  const o = await open(), payment = { ...card(), sessionId: o };
  const held = await close(o, [], [payment]);
  expect(held.breakdowns.held_payments).toStrictEqual([{ clientPaymentId: 'card', method: 'external', amountMinor: 800 }]);
  expect(held.period_sales_total_minor).toBe(800);
  const s = await open(), order = sale(s, [payment]);
  const finished = await close(s, [order]);
  expect(finished.breakdowns.left_out).toStrictEqual({ order_ids: ['sale'], payment_ids: [] });
  return { order, held, finished };
}

it('T16 a held card already counted adds only the sale and its tax', async () => {
  const { order, held } = await heldSale();
  decide(order, 'captured');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(held), amount_minor: 0, sale_count: 1, tax_rates: [tax] }],
    in_minor: 0, out_minor: 0, net_minor: 0, sale_count: 1, tax_rates: [tax],
  });
});

it('T17 subtracts a failed held payment even on an earlier Z without left_out', async () => {
  const { order, held } = await heldSale();
  await legacy(held);
  decide(order, 'failed');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(held), amount_minor: -800, state: 'failed', hold_released: false }],
    in_minor: 0, out_minor: 800, net_minor: -800, sale_count: 0, tax_rates: [],
  });
});

it('T15 T17 names the legacy sale closure separately from the known held payment', async () => {
  const { order, held, finished } = await heldSale();
  await legacy(finished);
  decide(order, 'failed');
  const row = { ...captured(held), state: 'failed', hold_released: false };
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...row, amount_minor: -800 }], unknown: [{ ...row, ...origin(finished) }],
    in_minor: 0, out_minor: 800, net_minor: -800, sale_count: 0, tax_rates: [],
  });
});

it('T18 excludes settled-away, rejected, discarded and replaced orders', async () => {
  const s = await open();
  const settled = sale(s), admin = sale(s, [card('admin')], 'admin'), discard = sale(s, [card('discard')], 'discard');
  const refused = sale(s, [card('refused')], 'refused');
  const successor = { ...sale(s, [card('refused')], 'new'), saleId: refused.id, warnings: [] };
  settled.storeSettlement = { kind: 'cancel', state: 'done', attemptId: 'cancel', at };
  for (const order of [admin, discard, refused]) {
    decide(order, 'captured', order.payments[0].id);
    order.syncStatus = 'rejected';
  }
  admin.error = { code: 'platform_error', message: 'rejected', data: { platformCode: 'TALLY_ADMIN_REJECTED' } };
  discard.payments = [{ ...card('discard', 0), paidBackMinor: 800, paidBackKind: 'terminal_refund_owed' }];
  const orders = [settled, admin, discard, refused, successor];
  const first = await close(s, orders);
  expect(first.order_ids).toEqual(['sale', 'admin', 'discard', 'new']);
  expect(first.breakdowns.left_out).toMatchObject({ order_ids: [] });
  decide(settled, 'captured');
  expect((await close(await open(), orders)).breakdowns).not.toHaveProperty('late_card_payments');
});

it('T21 keeps split cash in the drawer and adds the whole sale tax with the card', async () => {
  const s = await open(), order = sale(s, [{ id: 'cash', method: 'cash', amountMinor: 500 }, card()]);
  const first = await close(s, [order]);
  expect(first.till_expected).toEqual({ cash: 500 });
  expect(first.period_sales_total_minor).toBe(500);
  expect(first.breakdowns.payment_methods).toStrictEqual({ cash: { sales_minor: 500, refunds_minor: 0 } });
  expect(first.breakdowns.left_out).toStrictEqual(omitted);
  decide(order, 'captured');
  const full = { ...tax, net_minor: 1040, tax_minor: 260 };
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), sale_count: 1, tax_rates: [full] }],
    in_minor: 800, out_minor: 0, net_minor: 800, sale_count: 1, tax_rates: [full],
  });
});

it('T24 waits for the register of the payment, then lists it only once', async () => {
  const s = await open(), order = sale(s);
  await close(s, [order]);
  decide(order, 'captured');
  expect((await close(await open('other'), [order])).breakdowns).not.toHaveProperty('late_card_payments');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toMatchObject({ lines: [{ amount_minor: 800 }] });
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

const previous: Closure = {
  id: 'S', session_id: 'S', register_id: 'register', number: 1, opened_at: at, closed_at: later,
  till_expected: {}, expected: {}, counted: {}, variance: {}, period_sales_total_minor: 0, period_refunds_total_minor: 0,
  perpetual_sales_total_minor: 0, perpetual_refunds_total_minor: 0, unsynced_count: 0, unsynced_total_minor: 0,
  software_version: '1', order_ids: [], movement_ids: [], print_count: 0, breakdowns: { left_out: empty },
};
const closing = { id: 'T', register_id: 'register' };

it('T25 ignores a payment and sale that no Z held', () => {
  const order = sale('S');
  decide(order, 'captured');
  expect(lateCardPayments([order], [previous], closing)).toBeUndefined();
});

it('T25 a sale its own Z never held adds no sale when its earlier payment fails', () => {
  const order = sale('S', [{ ...card(), sessionId: 'A' }]);
  decide(order, 'failed');
  const held = { ...previous, id: 'A', session_id: 'A', breakdowns: { held_payments: [{ clientPaymentId: 'card' }], left_out: empty } };
  expect(lateCardPayments([order], [previous, held], closing)).toStrictEqual({
    lines: [{ ...captured(held), amount_minor: -800, state: 'failed', hold_released: false }],
    in_minor: 0, out_minor: 800, net_minor: -800, sale_count: 0, tax_rates: [],
  });
});

it('T5 never lists a payment of the session being closed, also when its Z is already stored', () => {
  const order = sale('T');
  decide(order, 'captured');
  const own = { ...previous, id: 'T', session_id: 'T', order_ids: ['sale'], breakdowns: { left_out: omitted } };
  expect(lateCardPayments([order], [own], closing)).toBeUndefined();
});

it('lists only sales in the currency of the closure', () => {
  const order = sale('S');
  decide(order, 'captured');
  const z = { ...previous, order_ids: ['sale'], breakdowns: { left_out: omitted } };
  expect(lateCardPayments([order], [z], closing, 'usd')).toBeUndefined();
  expect(lateCardPayments([order], [z], closing, 'eur')?.lines).toHaveLength(1);
});

it('T26 treats malformed breakdowns and lines missing payment ids as absent', () => {
  const order = sale('S');
  decide(order, 'captured');
  const z = { ...previous, order_ids: ['sale'], breakdowns: { left_out: null, late_card_payments: 'x' } };
  expect(lateCardPayments([order], [z], closing)).toStrictEqual({
    lines: [], unknown: [captured(z)], in_minor: 0, out_minor: 0, net_minor: 0, sale_count: 0, tax_rates: [],
  });
  const broken = { lines: [null, { order_id: 'sale', amount_minor: 800, sale_count: 1 }], unknown: 'x' };
  const counted = { ...z, breakdowns: { left_out: omitted, late_card_payments: broken, held_payments: [null] } };
  expect(lateCardPayments([order], [counted], closing)?.lines).toStrictEqual([{ ...captured(z), sale_count: 1, tax_rates: [tax] }]);
});

it.each([['H1', 'g2', 'g1'], ['H2', 'g1', 'g2']])('%s puts the sale on the local card regardless of answer order', async (_, a, b) => {
  const s = await open(), order = sale(s, [{ ...card('g1', 500), sessionId: 'ghost' }, card('g2', 700)]);
  const first = await close(s, [order]), rates = [{ ...tax, net_minor: 960, tax_minor: 240 }];
  decide(order, 'captured', a);
  decide(order, 'captured', b, later);
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'g2', amount_minor: 700, sale_count: 1, tax_rates: rates }],
    in_minor: 700, out_minor: 0, net_minor: 700, sale_count: 1, tax_rates: rates,
  });
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

it.each(['H3', 'H4', 'H5', 'H8'])('%s accounts for a ghost card on the sale closure', async row => {
  const s = await open(), cash = row === 'H5' ? 300 : 0;
  const ghost = { ...card('card', 800 - cash), sessionId: 'ghost' };
  const order = sale(s, cash ? [ghost, { id: 'cash', method: 'cash', amountMinor: cash }] : [ghost]);
  const first = await close(s, [order]);
  expect(first.till_expected.cash).toBe(cash);
  expect(first.period_sales_total_minor).toBe(cash);
  if (row === 'H8') await legacy(first);
  decide(order, 'captured');
  const next = await close(await open(), [order]), line = { ...captured(first), amount_minor: 0 };
  expect(next.till_expected.cash).toBe(0);
  expect(next.period_sales_total_minor).toBe(0);
  expect(next.breakdowns.late_card_payments).toStrictEqual({
    in_minor: 0, out_minor: 0, net_minor: 0,
    ...(row === 'H8' ? { lines: [], unknown: [line], sale_count: 0, tax_rates: [] }
      : { lines: [{ ...line, sale_count: 1, tax_rates: [tax] }], sale_count: 1, tax_rates: [tax] }),
  });
  if (row === 'H4') {
    order.paymentOutcomes!.push({ paymentId: 'card', state: 'failed', holdReleased: true, at: later });
    order.captureChangedAt = later;
    expect((await close(await open(), [order])).breakdowns.late_card_payments).toStrictEqual({
      lines: [{ ...line, state: 'failed', hold_released: true, sale_count: -1, tax_rates: [negative] }],
      in_minor: 0, out_minor: 0, net_minor: 0, sale_count: -1, tax_rates: [negative],
    });
  }
  expect((await close(await open(), [order])).breakdowns).not.toHaveProperty('late_card_payments');
});

it.each(['H6', 'H7'])('%s keeps the sale on A and the other card on B', async row => {
  const t = await open('B'), b = { ...card('b', row === 'H6' ? 500 : 800), sessionId: t };
  const firstB = await close(t, [sale(t, [b])]);
  const s = await open('A'), order = sale(s, row === 'H6' ? [card('a', 300), b] : [b]);
  const firstA = await close(s, [order]);
  if (row === 'H6') decide(order, 'captured', 'a');
  decide(order, 'captured', 'b', later);
  const nextB = await close(await open('B'), [order]), nextA = await close(await open('A'), [order]);
  expect(nextB.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(firstB), payment_id: 'b', amount_minor: b.amountMinor }],
    in_minor: b.amountMinor, net_minor: b.amountMinor, out_minor: 0, sale_count: 0, tax_rates: [],
  });
  const amount = row === 'H6' ? 300 : 0;
  expect(nextA.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(firstA), payment_id: amount ? 'a' : 'b', amount_minor: amount, sale_count: 1, tax_rates: [tax] }],
    in_minor: amount, net_minor: amount, out_minor: 0, sale_count: 1, tax_rates: [tax],
  });
  for (const z of [firstA, firstB, nextA, nextB]) expect(z.breakdowns.transaction_count).toBe(0);
});

it('H9 uses the newest answer per payment to place the sale', async () => {
  const s = await open(), order = sale(s, [card('a', 300), card('b', 500)]);
  await close(s, [order]);
  decide(order, 'failed', 'a');
  decide(order, 'captured', 'b', later);
  decide(order, 'captured', 'a', '2026-12-25T12:00:00.000Z');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toMatchObject({
    lines: [{ payment_id: 'a', sale_count: 1, tax_rates: [tax] }, { payment_id: 'b' }],
  });
});

it('H10 takes off a failed payment recorded under saleId', async () => {
  const s = await open(), order = sale(s);
  const first = await close(s, [{ ...order, syncStatus: 'pending', warnings: [] }]);
  expect(first.order_ids).toEqual([order.saleId]);
  order.id = 'successor';
  decide(order, 'failed');
  expect((await close(await open(), [order])).breakdowns.late_card_payments).toMatchObject({
    lines: [{ order_id: order.id, payment_id: 'card', amount_minor: -800 }],
  });
});

it('H11 defers a decision that arrived between the orders and decidedOrders reads', async () => {
  const s = await open(), order = sale(s);
  await close(s, [order]);
  const t = await open(), decided = structuredClone(order);
  decide(decided, 'captured');
  const session = await closeSession(db.register_sessions, t, { counted: { cash: 0 } });
  const z = (await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session,
    orders: [{ ...order, toCheckSessionId: t }], decidedOrders: [decided], currency: 'eur',
    counted: 0, otherTenders: {}, movements: [], softwareVersion: '1',
  })).toMutableJSON();
  expect(z.breakdowns.cards_to_check).toMatchObject({ carried: [{ order_id: 'sale', payment_id: 'card' }] });
  expect(z.breakdowns).not.toHaveProperty('late_card_payments');
  expect((await close(await open(), [decided])).breakdowns.late_card_payments).toMatchObject({
    lines: [{ payment_id: 'card', amount_minor: 800, sale_count: 1 }],
  });
});

it('H15 lists a captured card while the other card of the sale is carried', async () => {
  const s = await open(), order = sale(s, [card('a', 300), card('b', 500)]);
  const first = await close(s, [order]);
  const t = await open();
  decide(order, 'captured', 'a');
  const z = await close(t, [{ ...order, toCheckSessionId: t }]);
  expect(z.breakdowns.cards_to_check).toMatchObject({ carried: [{ order_id: 'sale', payment_id: 'b' }] });
  expect(z.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'a', amount_minor: 300 }],
    in_minor: 300, out_minor: 0, net_minor: 300, sale_count: 0, tax_rates: [],
  });
  const u = await open();
  decide(order, 'captured', 'b', later);
  expect((await close(u, [order])).breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(first), payment_id: 'b', amount_minor: 500, sale_count: 1, tax_rates: [tax] }],
    in_minor: 500, out_minor: 0, net_minor: 500, sale_count: 1, tax_rates: [tax],
  });
});

// ADR-107: 6.00 by a card sent without a session and 4.00 cash. The corrections of the 6.00 follow the sale's session.
const split = (sessionId: string, cashSession = sessionId) => sale(sessionId, [
  { ...card('card', 600), noSessionRegisterId: 'register', takenAt: at, sentWithoutSession: true },
  { id: 'cash', method: 'cash', amountMinor: 400, sessionId: cashSession }]);
const whole = { ...tax, net_minor: 800, tax_minor: 200 }, wholeOff = { ...tax, net_minor: -800, tax_minor: -200 };
/** Three reports: S2's, the next and one more. A: confirmed after S2 closed. B: confirmed before. C: counted by S2, then refused. */
async function reports(row: 'A' | 'B' | 'C') {
  const s2 = await open(), order = split(s2);
  if (row === 'B') decide(order, 'captured');
  const two = await close(s2, [row === 'C' ? { ...order, syncStatus: 'pending', warnings: [] } : order]);
  if (row === 'A') decide(order, 'captured');
  if (row === 'C') Object.assign(order, { warnings: [failed()], captureChangedAt: at });
  return [two, await close(await open(), [order]), await close(await open(), [order])];
}
/** Each report's sales total and the net of its corrections: where the money of the sale stands. */
const money = (zs: Closure[]) => zs.map((z) => [z.period_sales_total_minor, (z.breakdowns.late_card_payments as { net_minor: number } | undefined)?.net_minor ?? 0]);
const total = (zs: Closure[]) => money(zs).flat().reduce((sum, minor) => sum + minor, 0);

it('PW19 A: a card sent without a session and confirmed after the close is one line of 6.00, with the sale counted once', async () => {
  const [two, next] = await reports('A');
  expect(two.breakdowns.left_out).toStrictEqual(omitted);
  expect(next.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(two), amount_minor: 600, sale_count: 1, tax_rates: [whole] }],
    in_minor: 600, out_minor: 0, net_minor: 600, sale_count: 1, tax_rates: [whole],
  });
});

it('PW19 B: confirmed before the close, it has no line', async () => {
  const [two, next, last] = await reports('B');
  expect(two.breakdowns.left_out).toStrictEqual(empty);
  for (const z of [two, next, last]) expect(z.breakdowns.late_card_payments).toBeUndefined();
});

it('PW19 C: counted at the close and refused later, it is taken off once', async () => {
  const [two, next, last] = await reports('C');
  expect(two.breakdowns.left_out).toStrictEqual(empty);
  expect(next.breakdowns.late_card_payments).toStrictEqual({
    lines: [{ ...captured(two), state: 'failed', hold_released: false, amount_minor: -600, sale_count: -1, tax_rates: [wholeOff] }],
    in_minor: 0, out_minor: 600, net_minor: -600, sale_count: -1, tax_rates: [wholeOff],
  });
  expect(last.breakdowns.late_card_payments).toBeUndefined();
});

it.each([
  ['PW30 A: confirmed after S2 closed', 'A', [[400, 0], [0, 600], [0, 0]], 1000],
  ['PW30 B: confirmed before S2 closed', 'B', [[1000, 0], [0, 0], [0, 0]], 1000],
  ['PW30 C: counted by S2 and refused later', 'C', [[1000, 0], [0, -600], [0, 0]], 400],
] as const)('%s: three reports hold the money of the sale once', async (_, row, places, sum) => {
  const zs = await reports(row);
  expect(money(zs)).toEqual(places);
  expect(total(zs)).toBe(sum);
});

// S2 sold the 6.00 before the store answered; the sale was reopened, completed in S3 and left out of S3's report.
it.each([['captured', 0, 1000], ['failed', -600, 400]] as const)('PW31: sold on the report of S2, left out by that of S3, then %s: corrected against S2', async (state, net, sum) => {
  const s2 = await open(), two = await close(s2, [{ ...split(s2), syncStatus: 'pending', warnings: [] }]);
  const s3 = await open(), again = { ...split(s3, s2), id: 'again' };
  const three = await close(s3, [again]);
  expect(three.breakdowns.left_out).toStrictEqual({ order_ids: ['again'], payment_ids: ['card'] });
  decide(again, state);
  const zs = [two, three, await close(await open(), [again])];
  expect(money(zs)).toEqual([[1000, 0], [0, 0], [0, net]]);
  // S3 left the sale out of its count too, so the count moves with the store's answer.
  expect(zs[2].breakdowns.late_card_payments).toMatchObject({ net_minor: net, sale_count: state === 'captured' ? 1 : 0, lines: [origin(two)] });
  expect(total(zs)).toBe(sum);
});

// T, on another register, completed the sale S2 had sold; the store answers after both reports.
it.each([['captured', 0, 1000], ['failed', -600, 400]] as const)('PW51: sold on S2, completed again in T on another register, then %s: corrected on the register of S2', async (state, net, sum) => {
  const s2 = await open(), t = await open('second');
  const two = await close(s2, [{ ...split(s2), syncStatus: 'pending', warnings: [] }]);
  const again = { ...split(t, s2), id: 'again' }, other = await close(t, [again]);
  decide(again, state);
  // Both registers' reports are in the one collection each close reads.
  const next = await close(await open(), [again]), otherNext = await close(await open('second'), [again]);
  expect(money([two, other, next, otherNext])).toEqual([[1000, 0], [0, 0], [0, net], [0, 0]]);
  if (state === 'failed') {
    expect(next.breakdowns.late_card_payments).toMatchObject({ lines: [{ ...origin(two), order_id: 'again', payment_id: 'card', amount_minor: -600 }], sale_count: 0 });
    expect(otherNext.breakdowns.late_card_payments).toBeUndefined();
  } else {
    expect(next.breakdowns.late_card_payments).toBeUndefined();
    // T left the sale out of its count, so the count moves there, with no amount.
    expect(otherNext.breakdowns.late_card_payments).toMatchObject({ lines: [{ ...origin(other), amount_minor: 0, sale_count: 1 }], net_minor: 0 });
  }
  expect(total([two, other, next, otherNext])).toBe(sum);
});

it('PW52: sold on S2, completed again in S3, refused, completed in S4 after the report of S3, then failed: taken off S2 once', async () => {
  const s2 = await open(), first = split(s2), two = await close(s2, [{ ...first, syncStatus: 'pending', warnings: [] }]);
  const s3 = await open(), three = await close(s3, [{ ...split(s3, s2), id: 'again', saleId: first.id, syncStatus: 'pending', warnings: [] }]);
  // Reopened after the report of S3, so the third order has no session of its own. Its `saleId` is the order before it, which S2 does not know.
  const s4 = await open(), { sessionId: _none, ...rest } = split(s3, s2), third: PosOrder = { ...rest, id: 'third', saleId: 'again', countedInClosureOf: s3 };
  const four = await close(s4, [{ ...third, toCheckSessionId: s4 }]);
  expect(four.breakdowns.cards_to_check).toMatchObject({ count: 1, amount_minor: 600, carried: [{ ...origin(two), payment_id: 'card' }] });
  decide(third, 'failed');
  const five = await close(await open(), [third]), six = await close(await open(), [third]);
  expect(five.breakdowns.late_card_payments).toMatchObject({ lines: [{ ...origin(two), order_id: 'third', payment_id: 'card', amount_minor: -600 }], sale_count: 0 });
  expect(money([two, three, four, five, six])).toEqual([[1000, 0], [0, 0], [0, 0], [0, -600], [0, 0]]);
});

it('a stored report without breakdowns does not stop the corrections, nor the sales total', async () => {
  const [two] = await reports('A'), s3 = split('s3'), old = { ...two, id: 'old', breakdowns: undefined } as unknown as Closure;
  expect(lateCardPayments([], [old, two], { id: 's3', register_id: 'register' })).toBeUndefined();
  expect(soldWithoutSession('s3', [{ ...s3, warnings: [] }], new Set(), [old, two])).toEqual(new Map([['card', 600]]));
});
