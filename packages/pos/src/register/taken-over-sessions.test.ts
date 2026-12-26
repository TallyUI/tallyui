// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { markTakenOverHandled, needsAttention, posOrderCollection, takenOverSessions, uuidv7, type PosOrder, type RegisterCommand } from '../index';

const at = '2026-12-20T12:00:00.000Z';
const session = (id: string, fields: Partial<Parameters<typeof takenOverSessions>[0]['sessions'][number]> = {}) =>
  ({ id, register_id: 'register', status: 'superseded' as const, opened_at_gmt: '2026-12-20T08:00:00.000Z', ...fields });
function sale(id: string, totalMinor: number, fields: Partial<PosOrder> = {}): PosOrder {
  return {
    id, commandId: `c-${id}`, sessionId: 's', createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false,
    lines: [{ id: `l-${id}`, productId: 'shirt', name: 'Shirt', sku: 'S', quantity: 1, unitPriceMinor: totalMinor, discountMinor: 0, netMinor: totalMinor, taxLines: [] }],
    payments: [{ id: `p-${id}`, method: 'cash', amountMinor: totalMinor }], customer: null,
    subtotalMinor: totalMinor, discountMinor: 0, taxMinor: 0, totalMinor, syncStatus: 'applied',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...fields,
  };
}
const refused = (code: string, data?: Record<string, unknown>): Partial<PosOrder> =>
  ({ syncStatus: 'rejected', error: { code, message: 'No.', ...(data ? { data } : {}) } });
const marked = (id: string): Partial<PosOrder> => ({ attentionHandledFor: `c-${id}` });
const stock: Partial<PosOrder> = { warnings: [{ code: 'insufficient_stock', variantId: 'blue', quantity: 1 }] };
/** A sale reopened from the store: `earlier` was on the store order already, `now` is taken on this till. */
const reopened = (id: string, totalMinor: number, earlier: number, now: number, fields: Partial<PosOrder> = {}) => sale(id, totalMinor, { storeOrderId: '115', refundDueMinor: 0, payments: [
  { id: `e-${id}`, method: 'cash', amountMinor: earlier, storePaymentId: `sp-${id}` }, ...(now > 0 ? [{ id: `p-${id}`, method: 'cash' as const, amountMinor: now }] : [])], ...fields });
const entriesOf = (orders: PosOrder[], options: Partial<Parameters<typeof takenOverSessions>[0]> = {}) => takenOverSessions({ sessions: [session('s')], orders, ...options });
const ids = (entry: { markable: { orderId: string }[] }) => entry.markable.map(({ orderId }) => orderId);
const eur = (count: number, totalMinor: number) => [{ currency: 'EUR', count, totalMinor }];

describe('takenOverSessions (#3302)', () => {
  it('T1 a session that was not taken over gives no entry', () => {
    for (const status of ['open', 'counting', 'conflict', 'closed', 'abandoned'] as const) {
      expect(entriesOf([sale('a', 100)], { sessions: [session('s', { status })] })).toEqual([]);
    }
  });

  it('T2 counts the sales, sums their totals and offers each for marking', () => {
    expect(entriesOf([sale('a', 5000), sale('b', 4000), sale('c', 3000)])).toEqual([{ sessionId: 's', registerId: 'register', count: 3, totals: eur(3, 12000),
      markable: [{ orderId: 'a', commandId: 'c-a' }, { orderId: 'b', commandId: 'c-b' }, { orderId: 'c', commandId: 'c-c' }] }]);
  });

  it('T3 a taken-over session without a sale gives no entry', () => {
    expect(entriesOf([])).toEqual([]);
  });

  it('T4 lists the newest session first, each with its own sales only', () => {
    const sessions = [session('old'), session('new', { register_id: 'second', opened_at_gmt: '2026-12-21T08:00:00.000Z' }), session('live', { status: 'open' })];
    const orders = [sale('a', 100, { sessionId: 'old' }), sale('b', 200, { sessionId: 'new' }), sale('c', 400, { sessionId: 'live' }), sale('d', 800, { sessionId: 'new' })];
    expect(entriesOf(orders, { sessions }).map((entry) => [entry.sessionId, entry.registerId, entry.totals])).toEqual([
      ['new', 'second', eur(2, 1000)], ['old', 'register', eur(1, 100)]]);
    const same = [session('s1'), session('s2')];
    expect(entriesOf([sale('a', 1, { sessionId: 's1' }), sale('b', 1, { sessionId: 's2' })], { sessions: same }).map(({ sessionId }) => sessionId)).toEqual(['s2', 's1']);
  });

  it('T5 counts a reopened sale once, in the session of its successor', () => {
    const old = sale('old', 1000, { ...refused('coupon_invalid'), reopenedAt: at });
    const [entry] = entriesOf([old, sale('new', 900, { saleId: 'old' })]);
    expect([entry.count, entry.totals, ids(entry)]).toEqual([1, eur(1, 900), ['new']]);
    expect(entriesOf([old, sale('new', 900, { saleId: 'old', sessionId: 'other' })], { sessions: [session('s'), session('other', { status: 'open' })] })).toEqual([]);
  });

  it('T6 counts a refused sale that still stands, and does not offer it', () => {
    expect(entriesOf([sale('a', 700, refused('total_mismatch'))])).toMatchObject([{ count: 1, totals: eur(1, 700), markable: [] }]);
  });

  it.each(['cancel', 'reverse', 'pay'] as const)('T7 a %s settled on the store: only pay leaves a sale to count', (kind) => {
    const entries = entriesOf([sale('a', 700, { ...refused('store_refused', { orderId: '115', recorded: 1 }), storeSettlement: { kind, state: 'done', attemptId: 'x', at } })]);
    if (kind === 'pay') expect(entries).toMatchObject([{ count: 1, totals: eur(1, 700), markable: [{ orderId: 'a', commandId: 'c-a' }] }]);
    else expect(entries).toEqual([]);
  });

  it.each<[string, Partial<PosOrder>]>([
    ['admin-rejected', refused('platform_error', { platformCode: 'TALLY_ADMIN_REJECTED' })],
    ['discarded with everything paid back', { ...refused('unknown_variant'), payments: [{ id: 'p', method: 'cash', amountMinor: 0, paidBackMinor: 700 }] }],
    ['counted in another closure', { countedInClosureOf: 'closed' }],
  ])('T8 leaves out a sale that is %s', (_name, fields) => {
    expect(entriesOf([sale('a', 700, fields), sale('b', 100)])).toMatchObject([{ count: 1, totals: eur(1, 100) }]);
  });

  it('T9 offers neither a pending sale nor one with its own row, but one the store only lacks the session of', () => {
    const [entry] = entriesOf([sale('pending', 1, { syncStatus: 'pending' }), sale('warned', 2, stock), sale('unknown', 4, { warnings: [{ code: 'register_session_unknown', sessionId: 's' }] as PosOrder['warnings'] })]);
    expect([entry.count, entry.totals, ids(entry)]).toEqual([3, eur(3, 7), ['unknown']]);
  });

  it('T10 names the sales marked before, and counts only the rest', () => {
    expect(entriesOf([sale('a', 100, marked('a')), sale('b', 200, marked('b')), sale('c', 400)])).toMatchObject([{ count: 1, totals: eur(1, 400), markable: [{ orderId: 'c' }], handled: eur(2, 300) }]);
  });

  it('T11 gives no entry once every sale is marked', () => {
    expect(entriesOf([sale('a', 100, marked('a')), sale('b', 200, { ...stock, ...marked('b') })])).toEqual([]);
  });

  it('T12 a mark for an older command does not count', () => {
    const [entry] = entriesOf([sale('a', 100, { attentionHandledFor: 'older' })]);
    expect(entry).toMatchObject({ count: 1, markable: [{ orderId: 'a', commandId: 'c-a' }] });
    expect(entry).not.toHaveProperty('handled');
  });

  it('T13 a marked refusal whose store order still shows a row counts as unmarked, and is not offered', () => {
    const order = sale('a', 100, { ...refused('store_refused', { orderId: '115' }), ...marked('a') });
    expect(needsAttention([order])).toHaveLength(1);
    const [entry] = entriesOf([order]);
    expect(entry).toMatchObject({ count: 1, markable: [] });
    expect(entry).not.toHaveProperty('handled');
  });

  it('T14 the same sale is handled once its store order is paid', () => {
    const order = sale('a', 100, { ...refused('store_refused', { orderId: '115' }), ...marked('a'), storeSettlement: { kind: 'pay', state: 'done', attemptId: 'x', at } });
    expect(entriesOf([order, sale('b', 200)])).toMatchObject([{ count: 1, totals: eur(1, 200), handled: eur(1, 100) }]);
  });

  it('T15 keeps currencies apart, in code order', () => {
    const [entry] = entriesOf([sale('a', 100, { currency: 'USD' }), sale('b', 200), sale('c', 400, { currency: 'USD' })]);
    expect(entry).toMatchObject({ count: 3, totals: [{ currency: 'EUR', count: 1, totalMinor: 200 }, { currency: 'USD', count: 2, totalMinor: 500 }] });
  });

  it.each([
    { code: 'payment_capture_failed', clientPaymentId: 'p-a', paymentIntentId: 'pi', holdReleased: true },
    { code: 'payment_capture_uncertain', clientPaymentId: 'p-a', paymentIntentId: 'pi' },
  ] as const)('T16 counts a sale with $code, and does not offer it', (warning) => {
    expect(entriesOf([sale('a', 700, { payments: [{ id: 'p-a', method: 'external', amountMinor: 700 }], warnings: [warning] })]))
      .toMatchObject([{ count: 1, totals: eur(1, 700), markable: [] }]);
  });

  it('T17 the total is the sale as made, whatever is owed or was paid back on it later', () => {
    const order = sale('a', 700, { refundDueMinor: 200 });
    order.payments[0].paidBackMinor = 200;
    expect(entriesOf([order])).toMatchObject([{ count: 1, totals: eur(1, 700) }]);
  });

  it('T18 takes the time and the till from the store refusals, each from the first that has it', () => {
    const command = (seq: number, data?: Record<string, unknown>, fields: Partial<RegisterCommand> = {}) => ({ seq, syncStatus: 'rejected' as const, payload: { sessionId: 's' },
      error: { code: 'register_session_superseded', message: 'Taken over', ...(data ? { data } : {}) }, ...fields });
    const told = (...registerCommands: ReturnType<typeof command>[]) => {
      const [{ takenOverAt, deviceName, ...rest }] = entriesOf([sale('a', 100)], { registerCommands });
      expect(Object.values(rest)).not.toContain(undefined);
      return [takenOverAt, deviceName];
    };
    const both = { sessionId: 's', supersededAt: at, deviceName: ' Front till ' };
    const [bare] = entriesOf([sale('a', 100)]);
    expect(bare).not.toHaveProperty('takenOverAt');
    expect(bare).not.toHaveProperty('deviceName');
    expect(told(command(1))).toEqual([undefined, undefined]);
    expect(told(command(1, both))).toEqual([at, 'Front till']);
    // Given out of order: seq 1 has the time, seq 2 the name.
    expect(told(command(2, { ...both, supersededAt: '2026-12-22T00:00:00.000Z' }), command(1, { sessionId: 's', supersededAt: at }))).toEqual([at, 'Front till']);
    for (const deviceName of ['  ', 5]) expect(told(command(1, { ...both, deviceName }))).toEqual([at, undefined]);
    expect(told(command(1, { ...both, supersededAt: 'soon' }))).toEqual([undefined, 'Front till']);
    expect(told(command(1, both, { payload: { sessionId: 'other' } }))).toEqual([undefined, undefined]);
    expect(told(command(1, both, { error: { code: 'register_session_already_open', message: '', data: both } }))).toEqual([undefined, undefined]);
    for (const syncStatus of ['applied', 'pending'] as const) {
      expect(told({ ...command(1, both), syncStatus } as unknown as ReturnType<typeof command>)).toEqual([undefined, undefined]);
    }
  });

  it('T19 judges a rounding bridge as the orders list does', () => {
    const base = sale('a', 1200), line = { ...base.lines[0], discountMinor: 5 };
    const order: PosOrder = { ...base, lines: [line, { ...line, id: 'second' }], warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1198, bridgeMinor: 2 }] };
    expect(ids(entriesOf([order], { discountsAreTaxedRows: true })[0])).toEqual(['a']);
    expect(ids(entriesOf([order], { discountsAreTaxedRows: false })[0])).toEqual([]);
  });

  it.each<[string, PosOrder[], number, number]>([
    ['A the original and its reopened order', [sale('old', 10000), reopened('new', 11000, 10000, 1000)], 2, 11000],
    ['B the reopened order alone', [reopened('new', 11000, 10000, 1000)], 1, 1000],
    ['C nothing taken now', [reopened('new', 10000, 10000, 0)], 1, 0],
    ['D changed down, with money owed back', [reopened('new', 9000, 10000, 0, { refundDueMinor: 1000 })], 1, 0],
    ['E the rest paid on the pay page', [reopened('new', 11000, 10000, 0, { payments: [{ id: 'e', method: 'cash', amountMinor: 10000, storePaymentId: 'sp-1' },
      { id: 'page', method: 'cash', amountMinor: 1000, storePaymentId: 'sp-2', orderPayAttemptId: 'attempt' }] })], 1, 1000],
    ['G two earlier store payments', [reopened('new', 12000, 0, 0, { payments: [{ id: 'e1', method: 'cash', amountMinor: 10000, storePaymentId: 'sp-1' },
      { id: 'e2', method: 'cash', amountMinor: 1000, storePaymentId: 'sp-2' }, { id: 'p', method: 'cash', amountMinor: 1000 }] })], 1, 1000],
    ['F an ordinary sale with two payments', [sale('a', 5000, { payments: [{ id: 'p1', method: 'cash', amountMinor: 3000 }, { id: 'p2', method: 'external', amountMinor: 2000 }] })], 1, 5000],
  ])('T21 counts store money once: %s', (_name, orders, count, totalMinor) => {
    expect(entriesOf(orders)).toMatchObject([{ count, totals: eur(count, totalMinor) }]);
  });

  it('T22 the sales marked before count store money once too', () => {
    expect(entriesOf([sale('old', 10000, marked('old')), reopened('new', 11000, 10000, 1000, marked('new')), sale('c', 300)]))
      .toMatchObject([{ count: 1, totals: eur(1, 300), handled: eur(2, 11000) }]);
  });

  it('T23 a reopened order in another currency leaves the first currency alone', () => {
    expect(entriesOf([reopened('new', 11000, 10000, 1000, { currency: 'USD' }), sale('a', 500)]))
      .toMatchObject([{ count: 2, totals: [{ currency: 'EUR', count: 1, totalMinor: 500 }, { currency: 'USD', count: 1, totalMinor: 1000 }] }]);
  });

  it('T20 changes nothing it is given', () => {
    const freeze = <T,>(value: T): T => {
      if (typeof value === 'object' && value !== null) Object.values(Object.freeze(value)).forEach(freeze);
      return value;
    };
    const input = freeze({ sessions: [session('s'), session('t')], orders: [sale('a', 100), sale('b', 200, refused('total_mismatch')), sale('c', 1, { sessionId: 't' })],
      registerCommands: [2, 1].map((seq) => ({ seq, syncStatus: 'rejected' as const, payload: { sessionId: 's' }, error: { code: 'register_session_superseded', message: '', data: { deviceName: `till ${seq}` } } })) });
    expect(takenOverSessions(input)).toMatchObject([{ sessionId: 't', count: 1 }, { sessionId: 's', count: 2, deviceName: 'till 1' }]);
  });
});

describe('markTakenOverHandled (#3302)', () => {
  let db: RxDatabase<{ pos_orders: RxCollection<PosOrder> }>;
  let collection: RxCollection<PosOrder>;
  const now = () => new Date('2026-12-26T09:00:00.000Z');
  beforeEach(async () => {
    db = await createRxDatabase({ name: `takenover${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    ({ pos_orders: collection } = await db.addCollections({ pos_orders: posOrderCollection() }));
  });
  afterEach(async () => { await db.remove(); });
  const rows = async () => (await collection.find().exec()).map((doc) => doc.toJSON());
  // Typed as `toJSON()` gives them: a host needs no cast.
  const entries = async () => takenOverSessions({ sessions: [session('s')], orders: await rows() });
  const markedIds = async () => (await rows()).filter((row) => row.attentionHandledFor === row.commandId).map(({ id }) => id).sort();

  it('M1 marks every markable sale and changes nothing else', async () => {
    await collection.bulkInsert([sale('a', 100), sale('b', 200, { warnings: [{ code: 'register_session_unknown', sessionId: 's' }] as PosOrder['warnings'] })]);
    const before = await rows();
    await markTakenOverHandled(collection, (await entries())[0], { now });
    expect(await entries()).toEqual([]);
    expect(await rows()).toEqual(before.map((row) => ({ ...row, attentionHandledFor: row.commandId, updatedAt: now().toISOString() })));
  });

  it('M2 decides on the stored sale, not on the entry', async () => {
    await collection.bulkInsert(['a', 'b', 'c', 'd'].map((id) => sale(id, 100)));
    const [entry] = await entries();
    expect(entry.markable).toHaveLength(4);
    const patch = async (id: string, fields: Partial<PosOrder>) => { await (await collection.findOne(id).exec())!.incrementalPatch(fields); };
    await patch('a', stock);
    await patch('b', { syncStatus: 'pending', commandId: 'b2' });
    await patch('c', { commandId: 'c2' });
    const before = await rows();
    await markTakenOverHandled(collection, entry, { now });
    expect(await markedIds()).toEqual(['d']);
    expect((await rows()).filter(({ id }) => id !== 'd')).toEqual(before.filter(({ id }) => id !== 'd'));
  });

  it('M2 leaves a sale that is pending again under the same command, and an earlier mark keeps its time', async () => {
    await collection.bulkInsert([sale('a', 100), sale('b', 100)]);
    const [entry] = await entries();
    await (await collection.findOne('a').exec())!.incrementalPatch({ syncStatus: 'pending' });
    await markTakenOverHandled(collection, entry, { now });
    await markTakenOverHandled(collection, entry, { now: () => new Date('2027-01-01T00:00:00.000Z') });
    expect(await markedIds()).toEqual(['b']);
    expect((await rows()).map(({ updatedAt }) => updatedAt)).toEqual([at, now().toISOString()]);
  });

  it('M2 judges the stored sale by the same rounding rule as the entry', async () => {
    const base = sale('a', 1200), line = { ...base.lines[0], discountMinor: 5 };
    await collection.insert({ ...base, lines: [line, { ...line, id: 'second' }], warnings: [{ code: 'total_mismatch', expectedMinor: 1200, serverMinor: 1198, bridgeMinor: 2 }] });
    const [entry] = takenOverSessions({ sessions: [session('s')], orders: await rows(), discountsAreTaxedRows: true });
    await markTakenOverHandled(collection, entry);
    expect(await markedIds()).toEqual([]);
    await markTakenOverHandled(collection, entry, { discountsAreTaxedRows: true });
    expect(await markedIds()).toEqual(['a']);
  });

  it('M3 marks the others when two writes fail, rejects with the first failure, and a second call finishes', async () => {
    await collection.bulkInsert(['a', 'b', 'c'].map((id) => sale(id, 100)));
    const [entry] = await entries();
    const failing = entry.markable.slice(0, 2).map(({ orderId }) => orderId), findOne = collection.findOne.bind(collection);
    const spy = vi.spyOn(collection, 'findOne').mockImplementation(((id: string) => ({ exec: async () => {
      const doc = (await findOne(id).exec())!;
      return failing.includes(id) ? { incrementalModify: async () => { throw new Error(['first', 'second'][failing.indexOf(id)]); } } : doc;
    } })) as unknown as typeof collection.findOne);
    await expect(markTakenOverHandled(collection, entry)).rejects.toThrow('first');
    spy.mockRestore();
    expect(await markedIds()).toEqual(['a', 'b', 'c'].filter((id) => !failing.includes(id)));
    await markTakenOverHandled(collection, entry);
    expect(await markedIds()).toEqual(['a', 'b', 'c']);
  });

  it('M4 skips a sale that is gone', async () => {
    await collection.bulkInsert(['a', 'b'].map((id) => sale(id, 100)));
    const [entry] = await entries();
    await (await collection.findOne('a').exec())!.remove();
    await markTakenOverHandled(collection, entry);
    expect(await markedIds()).toEqual(['b']);
  });

  it('M5 a sale finished later brings the entry back with that sale alone', async () => {
    await collection.bulkInsert([sale('a', 100), sale('b', 200)]);
    await markTakenOverHandled(collection, (await entries())[0]);
    await collection.insert(sale('c', 400, { syncStatus: 'pending' }));
    expect(await entries()).toEqual([{ sessionId: 's', registerId: 'register', count: 1, totals: eur(1, 400), markable: [], handled: eur(2, 300) }]);
  });
});
