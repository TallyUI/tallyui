// @vitest-environment node
// A sale the store refused for its time (#3593): Retry sends it with the time of the Retry, and the till keeps the first one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { OrderCreateEnvelope, OrderUpdateEnvelope } from '@tallyui/core';
import { ORDER_META_MAX } from '@tallyui/core';
import { payloadBoundErrors, payloadShapeErrors, updatePayloadErrors } from '@tallyui/core/server';
import { extrasNotSent, isTimeRefusal, posOrderCollection, uuidv7, type PosOrder } from '../pos-order';
import { buildReceiptDataFromPosOrder } from '../receipt/reprint';
import { reportOrderFromPosOrder } from '../reports/adapters';
import { salesFigures } from '../reports';
import { ensureRegister } from '../register/register-document';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import { businessDayOf, closeSession, openSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from '../register/session-store';
import { createOrderOutbox, type OrderOutbox } from './order-outbox';
import type { CommandTransport } from './types';

type Command = OrderCreateEnvelope | OrderUpdateEnvelope;
type Refusal = { code: string; message: string } | null;
const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const OLD = '2018-03-01T10:00:00.000Z', AHEAD = new Date(NOW + 72 * HOUR).toISOString();
const SESSION = '019f6d2e-7800-7000-8000-000000000003', LINE = '019f6d2e-7800-7000-8000-000000000004';
const KEY = 'Till clock at sale';
const TIMES = 'must be a time from 2020-01-01T00:00:00Z to 2026-12-31T10:00:00Z';

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; register_sessions: RegisterSessionCollection; closures: ClosureCollection }>;
let clock: number;
let sent: Command[];
let answer: (command: Command) => Refusal;
let outboxes: OrderOutbox[];

/** The store's own check, as docs/contract/field-kinds.md words it: from 2020 to the store's clock plus 24 hours. */
const checksTime = (command: Command): Refusal => {
  const bad = (value: string) => Date.parse(value) < Date.parse('2020-01-01T00:00:00Z') || Date.parse(value) > NOW + 24 * HOUR;
  const errors = [bad(command.createdAt) && `createdAt ${TIMES}`, bad(command.payload.createdAt) && `payload.createdAt ${TIMES}`].filter(Boolean);
  return errors.length ? { code: 'invalid_payload', message: errors.join('; ') } : null;
};
const send: CommandTransport<Command>['send'] = async (batch) => {
  sent.push(...structuredClone(batch) as Command[]);
  return { kind: 'results', results: batch.map((command) => {
    const error = answer(command);
    return error ? { id: command.id, status: 'rejected' as const, error }
      : { id: command.id, status: 'applied' as const, serverRefs: { orderId: 'order_1', totalMinor: command.payload.totalMinor } };
  }) };
};
function outbox(cap = 12): OrderOutbox {
  const made = createOrderOutbox({ collection: db.pos_orders, transport: { send }, deviceId: 'device-1',
    getMaxOrderCreateVersion: () => cap as never, random: () => 0.5, now: () => clock });
  outboxes.push(made);
  return made;
}
const sale = (createdAt: string, overrides: Partial<PosOrder> = {}): PosOrder => ({
  id: uuidv7(), commandId: uuidv7(), createdAt, updatedAt: createdAt, currency: 'EUR', pricesIncludeTax: false, sessionId: SESSION,
  display: { currency: 'EUR', exponent: 2, taxInclusive: false, subtotalMinor: 425, discountMinor: 0, taxMinor: 0, totalMinor: 425, orderDiscountMinor: 0,
    lines: [{ lineId: LINE, amountMinor: 425, discounts: [] }] }, taxByRate: [],
  lines: [{ id: LINE, productId: 'product-1', name: 'Item', sku: 'SKU', quantity: 1, unitPriceMinor: 425, discountMinor: 0, netMinor: 425, taxLines: [] }],
  payments: [{ id: uuidv7(), method: 'cash', amountMinor: 425 }], customer: null,
  subtotalMinor: 425, discountMinor: 0, taxMinor: 0, totalMinor: 425, syncStatus: 'pending',
  taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...overrides,
});
const reopened = (createdAt: string) => {
  const row = sale(createdAt);
  return { ...row, storeOrderId: 'store-1', baseRevision: `sha256:${'1'.repeat(64)}`,
    lines: [{ ...row.lines[0], storeLineId: '11' }], payments: [{ ...row.payments[0], storePaymentId: '21' }] };
};
const read = async (id: string) => (await db.pos_orders.findOne(id).exec())!.toMutableJSON() as PosOrder;
const at = (time: number) => new Date(time).toISOString();
/** Presses Retry at `time` and sends; gives the command that went out. */
async function retry(box: OrderOutbox, id: string, time: number): Promise<Command> {
  clock = time;
  expect(await box.requeue([id])).toBe(1);
  await box.flush();
  return sent[sent.length - 1];
}
/** Stores the sale and sends it once. */
async function refused(row: PosOrder, cap = 12): Promise<OrderOutbox> {
  const box = outbox(cap);
  await db.pos_orders.insert(row);
  await box.flush();
  expect((await read(row.id)).syncStatus).toBe('rejected');
  return box;
}

beforeEach(async () => {
  clock = NOW; sent = []; outboxes = []; answer = checksTime;
  db = await createRxDatabase({ name: `clock${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
});
afterEach(async () => {
  outboxes.forEach((box) => box.stop());
  await db.remove();
});

describe('a sale the store refused for its time', () => {
  it.each([['before 2020', OLD], ['three days ahead', AHEAD]])('RT1 %s: a Retry with the right clock reaches the store', async (_when, first) => {
    const row = sale(first), box = await refused(row);
    const after = await retry(box, row.id, NOW + 60_000), [before] = sent;
    expect((await read(row.id)).syncStatus).toBe('applied');
    expect([after.createdAt, after.payload.createdAt]).toEqual([at(clock), at(clock)]);
    expect(after.id).not.toBe(before.id);
    // Only the time and the new entry differ, and the form of "no customer": `null` below version 11, `{}` from 11 on. The entry needs 12.
    const { createdAt: _before, customer: guest, ...first_ } = before.payload, { createdAt: _after, customer: laterGuest, meta, ...second } = after.payload;
    expect(second).toStrictEqual(first_);
    expect([before.version, guest, laterGuest]).toEqual([expect.toSatisfy((version: number) => version < 11), null, {}]);
    expect(meta).toEqual([{ key: KEY, value: first }]);
    expect(after.version).toBe(12);
    expect([...payloadShapeErrors(after.payload), ...payloadBoundErrors(after.payload)]).toEqual([]);
  });

  it('RT2: a store below order.create 12 gets the new time without the entry, and no notice says something was left out', async () => {
    const row = sale(OLD), box = await refused(row, 11);
    const after = await retry(box, row.id, NOW + 60_000), stored = await read(row.id);
    expect(after.payload.createdAt).toBe(at(clock));
    expect(after.payload).not.toHaveProperty('meta');
    expect(after.version).toBe(sent[0].version);
    expect(stored).toMatchObject({ syncStatus: 'applied', createdAt: OLD });
    expect(extrasNotSent(stored).meta).toBe(false);
  });

  it('RT3: a second refusal for the time gets the second Retry\'s time, and the entry keeps the first time', async () => {
    const row = sale(OLD), box = await refused(row);
    // The clock is still wrong at the first Retry.
    const second = await retry(box, row.id, Date.parse('2019-05-01T08:00:00.000Z'));
    expect((await read(row.id)).syncStatus).toBe('rejected');
    expect(second.payload.meta).toEqual([{ key: KEY, value: OLD }]);
    const third = await retry(box, row.id, NOW + 60_000);
    expect(third.payload.createdAt).toBe(at(clock));
    expect(third.payload.meta).toEqual([{ key: KEY, value: OLD }]);
    expect(await read(row.id)).toMatchObject({ syncStatus: 'applied', createdAt: OLD });
  });

  it.each([
    ['another reason', 'payload.lines[0].title must be a string'],
    ['its time and another reason', `payload.createdAt ${TIMES}; payload.lines[0].title must be a string`],
  ])('RT4 refused for %s: the time stays', async (_why, message) => {
    answer = () => ({ code: 'invalid_payload', message });
    const row = sale(at(NOW - HOUR)), box = await refused(row);
    answer = () => null;
    const after = await retry(box, row.id, NOW + 60_000);
    expect([after.createdAt, after.payload.createdAt]).toEqual([row.createdAt, row.createdAt]);
    expect(after.payload).not.toHaveProperty('meta');
  });

  it.each([['invalid_payload', 'payload.lines[0].title must be a string'], ['store_configuration', 'a setting']])(
    'RT5: a later refusal with %s keeps the time the last Retry gave the sale', async (code, message) => {
      const row = sale(OLD), box = await refused(row);
      answer = () => ({ code, message });
      const second = await retry(box, row.id, NOW + 60_000);
      expect((await read(row.id)).error?.code).toBe(code);
      answer = checksTime;
      const third = await retry(box, row.id, NOW + 2 * HOUR);
      expect([third.createdAt, third.payload.createdAt]).toEqual([second.createdAt, at(NOW + 60_000)]);
      expect(third.payload.meta).toEqual([{ key: KEY, value: OLD }]);
      expect(third.id === second.id).toBe(code === 'store_configuration');
      expect((await read(row.id)).syncStatus).toBe('applied');
    });

  it('RT6: a send that did not arrive resends the same bytes', async () => {
    const row = sale(OLD), box = await refused(row);
    const online = send;
    let down = true;
    const flaky = createOrderOutbox({ collection: db.pos_orders, deviceId: 'device-1', getMaxOrderCreateVersion: () => 12, random: () => 0.5, now: () => clock,
      transport: { send: async (batch, ...rest) => { const result = await online(batch, ...rest); return down ? { kind: 'retry', reason: 'status_503' } : result; } } });
    outboxes.push(flaky);
    box.stop();
    const second = await retry(flaky, row.id, NOW + 60_000);
    down = false; clock = NOW + 3 * HOUR;
    await flaky.flush();
    expect(sent).toHaveLength(3);
    expect(sent[2]).toMatchObject({ id: second.id, createdAt: second.createdAt, payload: second.payload });
    expect((await read(row.id)).syncStatus).toBe('applied');
  });

  it('RT7: a reopened sale sent as order.update goes the same way', async () => {
    const row = reopened(OLD), box = await refused(row);
    const after = await retry(box, row.id, NOW + 60_000);
    expect(after.type).toBe('order.update');
    expect([after.createdAt, after.payload.createdAt]).toEqual([at(clock), at(clock)]);
    expect(after.payload.meta).toEqual([{ key: KEY, value: OLD }]);
    expect(updatePayloadErrors(after.payload)).toEqual([]);
    expect((await read(row.id)).syncStatus).toBe('applied');
  });

  it('RT8: the entry follows the sale\'s own, gives way to one of the same name, and is left out of a full list', async () => {
    const own = [{ key: 'Table', value: '4' }];
    const full = Array.from({ length: ORDER_META_MAX }, (_, i) => ({ key: `k${i}`, value: 'v' }));
    const same = [{ key: KEY, value: 'mine' }];
    for (const [meta, expected] of [[own, [...own, { key: KEY, value: OLD }]], [full, full], [same, same]] as const) {
      const row = sale(OLD, { meta: structuredClone(meta) as PosOrder['meta'] }), box = await refused(row);
      const after = await retry(box, row.id, NOW + 60_000);
      expect(after.payload.meta).toEqual(expected);
      expect((await read(row.id)).meta).toEqual(meta);
      box.stop();
    }
  });

  it('RT9: a sale nobody refused for its time is sent as before', async () => {
    const row = sale(at(NOW - HOUR));
    await db.pos_orders.insert(row);
    await outbox().flush();
    expect([sent[0].createdAt, sent[0].payload.createdAt]).toEqual([row.createdAt, row.createdAt]);
    expect(sent[0].payload).not.toHaveProperty('meta');
    expect(await read(row.id)).not.toHaveProperty('sendAt');
  });

  /** The closing report of one session that sold `row`. */
  async function closing(row: PosOrder) {
    const storeKey = uuidv7(), registerId = uuidv7();
    await ensureRegister(db.register_sessions, registerId);
    const { id } = await openSession(db.register_sessions, { registerId, storeKey, expectedFloatMinor: 0, countedFloatMinor: 0, openedBy: '7',
      businessDay: { year: 2026, month: 12, day: 30 } });
    const session = await closeSession(db.register_sessions, id, { counted: { cash: 425 } });
    const { period_sales_total_minor, perpetual_sales_total_minor, breakdowns, till_expected } = (await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session,
      orders: [{ ...row, sessionId: id }], decidedOrders: [], currency: 'EUR', counted: 425, otherTenders: {}, movements: [], softwareVersion: '1',
    })).toMutableJSON();
    return { period_sales_total_minor, perpetual_sales_total_minor, breakdowns, till_expected };
  }

  it('RT10: the receipt and the closing report keep the first time and figures, and the till\'s reports take the time the store got', async () => {
    const row = sale(OLD), config = { storeName: 'Shop' };
    const before = { receipt: buildReceiptDataFromPosOrder(row, config).header.date, report: reportOrderFromPosOrder(row).at, closing: await closing(row) };
    const box = await refused(row), after = await retry(box, row.id, NOW + 60_000), stored = await read(row.id);
    expect(after.payload.createdAt).toBe(at(NOW + 60_000));
    expect(before).toMatchObject({ receipt: OLD, report: OLD, closing: { period_sales_total_minor: 425, till_expected: { cash: 425 } } });
    expect(stored.createdAt).toBe(OLD);
    expect({ receipt: buildReceiptDataFromPosOrder(stored, config).header.date, report: reportOrderFromPosOrder(stored).at, closing: await closing(stored) })
      .toStrictEqual({ ...before, report: after.payload.createdAt });
    expect([stored.payments, stored.sessionId]).toEqual([row.payments, SESSION]);
  });

  it.each([['long ago', OLD], ['ahead', AHEAD]])('RT22: a sale refused for a time %s is on one day of the till\'s report, the store\'s day', async (_, first) => {
    const row = sale(first), timezone = 'Europe/Berlin';
    const after = await retry(await refused(row), row.id, NOW + 60_000), orders = [reportOrderFromPosOrder(await read(row.id))];
    const day = businessDayOf(after.payload.createdAt, timezone), firstDay = businessDayOf(first, timezone);
    const gross = (from: typeof day, to: typeof day) => salesFigures({ orders, range: { from, to }, timezone }).series.filter(({ grossMinor }) => grossMinor)
      .map((point) => [point.day, point.grossMinor, point.orderCount]);
    expect(day).not.toBe(firstDay);
    expect(gross(day, day)).toEqual([[day, 425, 1]]);
    expect(gross(firstDay, firstDay)).toEqual([]);
    expect(gross(firstDay < day ? firstDay : day, firstDay < day ? day : firstDay)).toEqual([[day, 425, 1]]);
  });

  it('RT23: a sale refused for its time and not sent again keeps its own time in the till\'s report', async () => {
    const row = sale(OLD);
    await refused(row);
    expect(reportOrderFromPosOrder(await read(row.id)).at).toBe(OLD);
  });

  it('RT24: the report row of a sale nobody refused is what it was', async () => {
    const row = sale(at(NOW - HOUR));
    await db.pos_orders.insert(row);
    await outbox().flush();
    expect(reportOrderFromPosOrder(await read(row.id))).toStrictEqual({
      id: row.id, at: at(NOW - HOUR), totalMinor: 425, taxMinor: 0, discountMinor: 0, needsPayment: false, refunds: [], inStore: true,
      lines: [{ key: 'product-1', name: 'Item', quantity: 1, netMinor: 425, taxMinor: 0 }],
      payments: [{ method: 'cash', amountMinor: 425 }], taxes: [],
    });
  });
});

describe('isTimeRefusal', () => {
  const both = `createdAt ${TIMES}; payload.createdAt ${TIMES}`;
  it.each([
    ['RT11 both times', { code: 'invalid_payload', message: both }, true],
    ['RT12 the envelope\'s', { code: 'invalid_payload', message: `createdAt ${TIMES}` }, true],
    ['RT13 the payload\'s', { code: 'invalid_payload', message: `payload.createdAt ${TIMES}` }, true],
    ['RT14 another code', { code: 'platform_error', message: both }, false],
    ['RT15 another field\'s time', { code: 'invalid_payload', message: `payload.openedAt ${TIMES}` }, false],
    ['RT16 one more fault', { code: 'invalid_payload', message: `${both}; payload.currency must be a string` }, false],
    ['RT17 another fault of the same field', { code: 'invalid_payload', message: 'payload.createdAt must be a string' }, false],
    ['RT18 words after the range', { code: 'invalid_payload', message: `${both} or so` }, false],
    ['RT19 words before it', { code: 'invalid_payload', message: `sale: ${both}` }, false],
    ['RT20 no message', { code: 'invalid_payload', message: '' }, false],
    ['RT21 no error', undefined, false],
  ] as const)('%s', (_name, error, expected) => { expect(isTimeRefusal(error)).toBe(expected); });
});
