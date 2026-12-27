// TallyUI-only: WCPOS covers `clampClosureScope` and `selectClosureRows` only through the
// `useClosureRows` hook's server-merge tests (job c), which are not ported. These exercise the
// two pure selectors directly.
import { describe, expect, it } from 'vitest';
import { clampClosureScope, mergeClosureRows, selectClosureRows, storeClosureOf, type ClosureScope } from './closure-rows';
import type { Closure } from './schemas';

const row = (overrides: Partial<Closure>): Closure =>
  ({
    id: 'c',
    session_id: 's',
    register_id: 'r1',
    store_key: null,
    closed_by: null,
    business_day: '2026-09-17',
    opened_at: '2026-09-17T08:00:00Z',
    closed_at: '2026-09-17T17:00:00Z',
    number: 1,
    till_expected: {},
    expected: {},
    counted: {},
    variance: {},
    period_sales_total_minor: 0,
    period_refunds_total_minor: 0,
    perpetual_sales_total_minor: 0,
    perpetual_refunds_total_minor: 0,
    unsynced_count: 0,
    unsynced_total_minor: 0,
    software_version: '1.0.0',
    breakdowns: {},
    order_ids: [],
    movement_ids: [],
    print_count: 0,
    ...overrides,
  }) as Closure;

it('clamps a scope at the history floor and at today (TallyUI-only)', () => {
  expect(clampClosureScope({ from: '2026-01-01', to: '2026-09-30', registerId: 'r1' }, '2026-09-25', 92)).toEqual({
    from: '2026-06-25',
    to: '2026-09-25',
    registerId: 'r1',
  });
});

it('defaults the history window to WCPOS\'s 92 days (TallyUI-only)', () => {
  expect(clampClosureScope({ from: '2020-01-01', to: '2020-01-01', registerId: 'r1' }, '2026-09-25').from).toBe(
    '2026-06-25',
  );
});

it('filters by business day, register, store key and cashier (TallyUI-only)', () => {
  const rows = [
    row({ id: 'in-range', store_key: 'store-1', closed_by: 'cashier-1' }),
    row({ id: 'wrong-day', business_day: '2026-09-01', store_key: 'store-1', closed_by: 'cashier-1' }),
    row({ id: 'wrong-register', register_id: 'r2', store_key: 'store-1', closed_by: 'cashier-1' }),
    row({ id: 'wrong-store', store_key: 'store-2', closed_by: 'cashier-1' }),
    row({ id: 'wrong-cashier', store_key: 'store-1', closed_by: 'cashier-2' }),
  ];
  const scope: ClosureScope = {
    from: '2026-09-17',
    to: '2026-09-17',
    registerId: 'r1',
    storeKey: 'store-1',
    cashier: 'cashier-1',
  };
  expect(selectClosureRows(rows, scope, 'UTC').map((r) => r.id)).toEqual(['in-range']);
});

it('sorts newest first by business day, then by closed_at (TallyUI-only)', () => {
  const rows = [
    row({ id: 'earlier-day', business_day: '2026-09-16', closed_at: '2026-09-16T17:00:00Z' }),
    row({ id: 'later-close', business_day: '2026-09-17', closed_at: '2026-09-17T18:00:00Z' }),
    row({ id: 'earlier-close', business_day: '2026-09-17', closed_at: '2026-09-17T09:00:00Z' }),
  ];
  const scope: ClosureScope = { from: '2026-09-01', to: '2026-09-30', registerId: '' };
  expect(selectClosureRows(rows, scope, 'UTC').map((r) => r.id)).toEqual([
    'later-close',
    'earlier-close',
    'earlier-day',
  ]);
});

it('derives a missing business_day from opened_at in a zone east of UTC, rolling into the next day (TallyUI-only)', () => {
  const rows = [
    row({
      id: 'rolled',
      business_day: undefined,
      opened_at: '2026-09-17T22:00:00Z',
      closed_at: '2026-09-18T02:00:00Z',
    }),
  ];
  const scope: ClosureScope = { from: '2026-09-18', to: '2026-09-18', registerId: 'r1' };
  expect(selectClosureRows(rows, scope, 'Pacific/Auckland').map((r) => r.id)).toEqual(['rolled']);
});

it('K1: a closure with no store_key, null or absent, counts as the scope\'s store; another store\'s does not (#665, TallyUI-only)', () => {
  const { store_key: _key, ...absent } = row({ id: 'absent' });
  const rows = [row({ id: 'null', store_key: null }), absent as Closure, row({ id: 'other', store_key: 'store-2' })];
  expect(absent).not.toHaveProperty('store_key');
  const scope: ClosureScope = { from: '2026-09-17', to: '2026-09-17', registerId: 'r1', storeKey: 'store-1' };
  expect(selectClosureRows(rows, scope, 'UTC').map((r) => r.id).sort()).toEqual(['absent', 'null']);
});

it('K2: with no scope store, a keyless closure is selected and a keyed one is not (TallyUI-only)', () => {
  const rows = [row({ id: 'keyless', store_key: null }), row({ id: 'keyed', store_key: 'store-1' })];
  const scope: ClosureScope = { from: '2026-09-17', to: '2026-09-17', registerId: 'r1' };
  expect(selectClosureRows(rows, scope, 'UTC').map((r) => r.id)).toEqual(['keyless']);
});

const mergeScope = { from: '2026-09-16', to: '2026-09-17', registerId: 'r1' };
const mergeOptions = { scope: mergeScope, timezone: 'UTC', pendingIds: new Set<string>() };

it('storeClosureOf maps every figure and leaves absent what the row lacks', () => {
  const bare = row({ business_day: '', closed_by: null, printed_at: null, store_key: 'not-a-store-id',
    expected: { cash: 100 }, till_expected: { cash: 200 }, counted: { cash: 300 }, variance: { cash: -10 },
    period_sales_total_minor: 11, period_refunds_total_minor: 12, perpetual_sales_total_minor: 13,
    perpetual_refunds_total_minor: 14, unsynced_count: 2, unsynced_total_minor: 15 });
  const required = { id: 'c', number: 1, registerId: 'r1', sessionId: 's', reason: 'end_of_day',
    openedAt: '2026-09-17T08:00:00Z', closedAt: '2026-09-17T17:00:00Z', printCount: 0,
    expected: { cash: 100 }, tillExpected: { cash: 200 }, counted: { cash: 300 }, variance: { cash: -10 },
    periodSalesTotalMinor: 11, periodRefundsTotalMinor: 12, perpetualSalesTotalMinor: 13,
    perpetualRefundsTotalMinor: 14, unsyncedCount: 2, unsyncedTotalMinor: 15 };
  const printedAt = '2026-09-17T18:00:00Z';
  expect(storeClosureOf({ ...bare, business_day: '2026-09-17', server_closure_id: 'server', closed_by: 'ana',
    print_count: 4, printed_at: printedAt, corrections_count: 0 })).toEqual({ ...required, id: 'server',
    businessDay: '2026-09-17', closedBy: { id: 'ana' }, printCount: 4, printedAt, correctionsCount: 0 });
  const mapped = storeClosureOf(bare);
  expect(mapped).toEqual(required);
  expect(Object.keys(mapped).sort()).toEqual(Object.keys(required).sort());
});

it('storeClosureOf trims the count note and omits a blank one', () => {
  expect(storeClosureOf(row({ breakdowns: { variance_note: ' Till short ' } })).countNote).toBe('Till short');
  expect(storeClosureOf(row({ breakdowns: { variance_note: '  ' } }))).not.toHaveProperty('countNote');
});

it("merge: a pending local row wins over the store's row", () => {
  const local = row({ id: 'device', server_closure_id: 'server', counted: { cash: 100 } });
  const closure = storeClosureOf(local);
  const rows = mergeClosureRows({ ...mergeOptions, local: [local], server: [{ ...closure, counted: { cash: 200 } }],
    pendingIds: new Set(['device']) });
  expect(rows).toEqual([{ closure, day: '2026-09-17', unsynced: true }]);
});

it("merge: an applied row takes the store's figures and keeps this device's print mark", () => {
  const local = row({ id: 'device', server_closure_id: 'server', counted: { cash: 100 },
    print_count: 3, printed_at: '2026-09-17T18:00:00Z' });
  const server = { ...storeClosureOf(local), counted: { cash: 200 }, printCount: 1, printedAt: '2026-09-17T17:00:00Z' };
  expect(mergeClosureRows({ ...mergeOptions, local: [local], server: [server] })).toEqual([
    { closure: { ...server, printCount: 3, printedAt: local.printed_at }, day: '2026-09-17', unsynced: false },
  ]);
});

it('merge: store-only and local-only rows both list, newest day first then newest close', () => {
  const earlier = row({ id: 'earlier', business_day: '2026-09-16' });
  const latest = row({ id: 'latest', closed_at: '2026-09-17T19:00:00Z' });
  const server = storeClosureOf(row({ id: 'remote', business_day: '' }));
  const rows = mergeClosureRows({ ...mergeOptions, local: [earlier, latest], server: [server] });
  expect(rows.map(({ closure, day, unsynced }) => [closure.id, day, unsynced])).toEqual([
    ['latest', '2026-09-17', false], ['remote', '2026-09-17', false], ['earlier', '2026-09-16', false],
  ]);
});

it('merge: an applied row never fills figures the store left out', () => {
  const local = row({ id: 'device', server_closure_id: 'server', expected: { cash: 100 }, variance: { cash: -10 } });
  const server = storeClosureOf(local);
  delete server.expected;
  delete server.variance;
  const [{ closure }] = mergeClosureRows({ ...mergeOptions, local: [local], server: [server] });
  expect('expected' in closure).toBe(false);
  expect('variance' in closure).toBe(false);
});

it("merge: drops the store's rows for another store when storeId is given", () => {
  const unnamed = storeClosureOf(row({ id: 'unnamed' }));
  const server = [{ ...unnamed, id: 'a', storeId: '1' }, { ...unnamed, id: 'b', storeId: '2' }, unnamed];
  const options = { ...mergeOptions, local: [], server };
  expect(mergeClosureRows({ ...options, storeId: '1' }).map(row => row.closure)).toEqual([server[0], unnamed]);
  expect(mergeClosureRows(options).map(row => row.closure)).toEqual(server);
});

it("merge: filters the store's rows by day, register and closer", () => {
  const closure = storeClosureOf(row({ closed_by: 'ana' }));
  const rows = mergeClosureRows({ ...mergeOptions, scope: { ...mergeScope, cashier: 'ana' }, local: [],
    server: [closure, { ...closure, id: 'wrong-day', businessDay: '2026-09-18' },
      { ...closure, id: 'wrong-register', registerId: 'r2' }, { ...closure, id: 'wrong-closer', closedBy: { id: 'other' } }] });
  expect(rows).toEqual([{ closure, day: '2026-09-17', unsynced: false }]);
});

describe("S11: the till's copy of a report the store lists under another store (#3335)", () => {
  const local = [row({ id: 'device', server_closure_id: 'server' }), row({ id: 'own-id' }), row({ id: 'not-listed' })];
  const elsewhere = [{ ...storeClosureOf(local[0]), storeId: '2' }, { ...storeClosureOf(local[1]), storeId: '2' }];
  const list = (options: Partial<Parameters<typeof mergeClosureRows>[0]>) => mergeClosureRows({ ...mergeOptions, local, server: elsewhere, ...options })
    .map(({ closure, unsynced }) => [closure.id, unsynced]);

  it('S11: is left out with it, by server id and by its own id; a copy the store does not list stays', () => {
    expect(list({ storeId: '1' })).toEqual([['not-listed', false]]);
  });

  it('S11: stays, marked as not sent, while it is pending', () => {
    expect(list({ storeId: '1', pendingIds: new Set(['device', 'own-id']) })).toEqual([['server', true], ['own-id', true], ['not-listed', false]]);
  });

  it('S11: a store row without a store id stays, and without storeId nothing is left out', () => {
    const unnamed = storeClosureOf(local[1]);
    expect(list({ storeId: '1', server: [elsewhere[0], unnamed] })).toEqual([['own-id', false], ['not-listed', false]]);
    expect(list({})).toEqual([['server', false], ['own-id', false], ['not-listed', false]]);
  });
});
