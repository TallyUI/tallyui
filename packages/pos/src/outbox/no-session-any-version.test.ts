// @vitest-environment node
// ADR-107: a payment marked as taken with no register session open is sent so (`noSession`) whatever order.create version
// the sale goes at, and a refusal for it leaves the sale on the till, ready to be sent again.
import type { CommandResult, OrderCreateEnvelope, ServerCapabilities } from '@tallyui/core';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { expect, it, vi } from 'vitest';
import { couponPricingBasis, createOrderBuilder, type OrderBuilder } from '../order/order-builder';
import { toOrderCreateEnvelope } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { addPosOrderCollection } from '../pos-order/open';
import type { PosOrder } from '../pos-order/types';
import { uuidv7 } from '../pos-order/uuidv7';
import { createOrderOutbox } from './order-outbox';
import type { CommandTransport } from './types';

// payment-without-session.test.ts's sale: 6.00 cash at 08:00 with no session open, the rest by card at 10:00 in a session.
const uuid = (n: number) => `019965af-0000-7000-8000-00000000000${n}`;
const takenAt = '2026-12-29T08:00:00.000Z', later = '2026-12-29T10:00:00.000Z', sessionId = uuid(8), deviceId = 'device';
const store = (orderCreate: number): ServerCapabilities => ({ orderCreate, paymentWithoutSession: 1 });
const addItem = (builder: OrderBuilder) => builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
function sale(capabilities: ServerCapabilities, fill: (builder: OrderBuilder) => void = addItem): PosOrder {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: true, getTaxRatePpm: () => 0 } });
  fill(builder);
  builder.addPayment({ id: uuid(5), method: 'cash', amountMinor: 600, tenderedMinor: 600, changeMinor: 0, status: 'captured', takenAt, noSessionRegisterId: 'register' });
  builder.addPayment({ id: uuid(6), method: 'external', amountMinor: builder.getSnapshot().totalMinor - 600, status: 'captured', takenAt: later, sessionId });
  // The sale completes in the card payment's session, as `stampSession` stores it.
  return { ...finalizeOrder(builder.getSnapshot(), { capabilities, now: new Date(later), registerId: 'register' }), sessionId };
}
/** The version a command went at, and each payment's id and `noSession`. */
const sentAs = (command: OrderCreateEnvelope) => [command.version, command.payload.payments.map((payment) => [payment.clientPaymentId, payment.noSession])];
const onFirstOnly = [[uuid(5), true], [uuid(6), undefined]];
const applied = (command: OrderCreateEnvelope): CommandResult =>
  ({ id: command.id, status: 'applied', serverRefs: { orderId: 'server-1', totalMinor: command.payload.totalMinor } });
const refused = (command: OrderCreateEnvelope, code: string, data: Record<string, number>): CommandResult =>
  ({ id: command.id, status: 'rejected', error: { code, message: 'store message', data } });

/** Runs `steps` with `order` stored on memory storage; `open` starts an outbox on it for a till whose store takes at most `max`. */
async function withStore(order: PosOrder, steps: (tools: {
  sent: OrderCreateEnvelope[]; stored: () => Promise<PosOrder>;
  open: (answer: (command: OrderCreateEnvelope) => CommandResult, max?: number) => ReturnType<typeof createOrderOutbox>;
}) => Promise<void>) {
  const db = await createRxDatabase({ name: `nosession${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  const sent: OrderCreateEnvelope[] = [], outboxes: ReturnType<typeof createOrderOutbox>[] = [];
  try {
    const collection: RxCollection<PosOrder> = await addPosOrderCollection(db);
    await collection.insert(structuredClone(order));
    await steps({ sent, stored: async () => (await collection.findOne(order.id).exec())!.toJSON() as PosOrder,
      open: (answer, max) => {
        const send = vi.fn<CommandTransport<OrderCreateEnvelope>['send']>(async (batch) => {
          sent.push(...structuredClone([...batch]));
          return { kind: 'results', results: batch.map(answer) };
        });
        const outbox = createOrderOutbox({ collection, transport: { send }, deviceId, random: () => 0.5,
          ...(max !== undefined ? { getMaxOrderCreateVersion: () => max } : {}) });
        outboxes.push(outbox);
        return outbox;
      } });
  } finally {
    for (const outbox of outboxes) outbox.stop();
    await db.remove();
  }
}

it('NS14A a coupon sale stored without line shares goes at 6 to a store at 17, with the field', () => {
  const order = sale(store(17), (builder) => {
    const lineId = addItem(builder);
    builder.setCoupons(['c'], { kind: 'store-priced', basis: couponPricingBasis(builder.getSnapshot()),
      priced: new Map([['c', { couponId: 'promo_1', lines: [{ lineId, amountMinor: 100 }] }]]) });
  });
  // A till before order.create 9 stored a coupon without its line shares.
  const older = { ...order, coupons: order.coupons!.map(({ lines: _lines, ...coupon }) => coupon) };
  expect(sentAs(toOrderCreateEnvelope(older, deviceId, 1, { maxVersion: 17 }))).toEqual([6, onFirstOnly]);
});

it('NS14B a virtual custom line for a store without customLineFacts goes at 5 to a store at 17, with the field', () => {
  const order = sale(store(17), (builder) => {
    builder.addLine({ productId: 'custom:gift', custom: true, name: 'Gift card', unitPrice: { amount: 1000, currency: 'EUR' }, virtual: true });
  });
  expect(order.lines[0].custom).toMatchObject({ virtual: true });
  expect(sentAs(toOrderCreateEnvelope(order, deviceId, 1, { maxVersion: 17 }))).toEqual([5, onFirstOnly]);
});

it('NS14C a stored sale without figures goes at 1 to a store at 17, with the field', () => {
  const { display: _display, taxByRate: _taxByRate, ...older } = sale(store(17));
  expect(sentAs(toOrderCreateEnvelope(older, deviceId, 1, { maxVersion: 17 }))).toEqual([1, onFirstOnly]);
});

it('NS14D a sale sent while the store\'s maximum is unknown goes at 3, with the field', () => withStore(sale(store(17)), async ({ sent, stored, open }) => {
  await open(applied).flush();
  expect(sent.map(sentAs)).toEqual([[3, onFirstOnly]]);
  expect((await stored()).syncStatus).toBe('applied');
}), 10_000);

it('NS14E a sale sent at 11 and refused by a store at 10 goes lower, with the field in both sends', () => {
  const order = sale(store(11), (builder) => {
    addItem(builder);
    builder.setCustomer({ id: '42', name: 'Ann Lee', email: 'ann@example.com', billing: { address1: '1 High St', city: 'Paris', country: 'FR' } });
  });
  return withStore(order, async ({ sent, stored, open }) => {
    await open((command) => command.version > 10 ? refused(command, 'unsupported_version', { orderCreate: 10 }) : applied(command), 11).flush();
    expect(sent.map(sentAs)).toEqual([[11, onFirstOnly], [4, onFirstOnly]]);
    expect(await stored()).toMatchObject({ syncStatus: 'applied', downgradedFrom: 11 });
  });
}, 10_000);

it('NS15 a sale refused for the field keeps its payments and mark, and Retry sends the same sale once the store takes it', () => {
  const order = sale(store(17));
  return withStore(order, async ({ sent, stored, open }) => {
    let takesIt = false;
    const outbox = open((command) => takesIt ? applied(command) : refused(command, 'invalid_payload', { paymentWithoutSession: 1 }), 17);
    await outbox.flush();
    const after = await stored();
    expect(after).toMatchObject({ syncStatus: 'rejected', error: { code: 'invalid_payload', data: { paymentWithoutSession: 1 } } });
    expect(after.payments).toEqual(order.payments);
    expect(after.payments.map(({ amountMinor, sentWithoutSession }) => [amountMinor, sentWithoutSession])).toEqual([[600, true], [400, undefined]]);

    takesIt = true;
    // The "Needs attention" row's Retry.
    expect(await outbox.requeue([order.id])).toBe(1);
    await outbox.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1].id).not.toBe(sent[0].id);
    expect(sent[1].payload).toEqual(sent[0].payload);
    expect(sent[1].payload.totalMinor).toBe(1000);
    expect(sentAs(sent[1])[1]).toEqual(onFirstOnly);
    expect((await stored()).syncStatus).toBe('applied');
  });
}, 10_000);

it('NS16 a till whose store no longer declares paymentWithoutSession still sends the field on Retry', () => {
  const order = sale(store(17));
  // The till marks no new sale for that store; only what the finished sale stored is sent.
  expect(sale({ orderCreate: 17 }).payments.some((payment) => payment.sentWithoutSession)).toBe(false);
  return withStore(order, async ({ sent, stored, open }) => {
    const refuse = (command: OrderCreateEnvelope) => refused(command, 'invalid_payload', { paymentWithoutSession: 1 });
    const before = open(refuse, 17);
    await before.flush();
    before.stop();
    const now = open(refuse, 14);
    expect(await now.requeue([order.id])).toBe(1);
    await now.flush();
    expect(sent.map((command) => sentAs(command)[1])).toEqual([onFirstOnly, onFirstOnly]);
    expect((await stored()).payments).toEqual(order.payments);
  });
}, 10_000);
