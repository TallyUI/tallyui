// @vitest-environment node
// Ported from WCPOS `next` `3b5331b5c` `register-document.test.ts` (ADR-032 amendment 1). The
// document lives on `register_sessions` (`registerSessionCreator`), and a site UUID plus a
// numeric store id become one neutral `storeKey`: WCPOS's 'site' is the store key 'site'.
//
// Dropped:
//   - 'completion metadata is retained on retry without incrementing the counter' and
//     'completion uses the bound register, not the till: %j': WCPOS's checkout `completionMeta`
//     stamps WooCommerce order meta; TallyUI's sale carries `registerId`/`sessionId` instead.
//   - 'rejects another store pointer after hydration without resetting the site counter',
//     'does not unbind a pointer another store of the site has written' and 'accepts a legacy
//     pointer until the next bind records its store': WooCommerce-only (several stores sharing
//     one site's bucket, and WCPOS's legacy pointers); a store key is one bucket per store.
//   - 'mints unique closure numbers after the adopted floor, independently by site', 'only raises
//     each counter and adds perpetual amounts in minor units', 'keeps register B independent of A
//     and ignores legacy site counters', 'a re-mint after adopting a newer server floor carries the
//     period exactly once' and 'readCounters refuses payloads that cannot serve as a floor':
//     `adoptCounters`/`readCounters` (the server's counters) move to registers job c. The first's
//     concurrency check is kept below without the adopted floor.
// Changed: 'caches the register identity ...' reads the document instead of WCPOS's module-level
// `getRegisterId()`, which is not ported (global state; callers pass the host).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import {
  adoptStoreCounters,
  advancePerpetual,
  bindRegister,
  ensureRegister,
  getBoundRegisterId,
  mintClosureNumber,
  nextSaleCounter,
  readBoundRegister,
  readRegister,
  RegisterIdInvalidError,
  RegisterOtherCurrencyError,
  settleStoreRefunds,
  unbindRegister,
} from './register-document';
import { registerSessionCreator, type Closure } from './schemas';
import type { RegisterSessionCollection } from './session-store';

let database: RxDatabase<{ register_sessions: RegisterSessionCollection }>;
let db: RegisterSessionCollection;
beforeEach(async () => {
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('abcdef00-0000-4000-8000-00000000abcd');
  database = await createRxDatabase({
    name: `register${Math.random().toString(36).slice(2)}`,
    storage: getRxStorageMemory(),
    multiInstance: false,
  });
  ({ register_sessions: db } = await database.addCollections({ register_sessions: registerSessionCreator() }));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await database.remove();
});
it('mints once, including concurrent hydration, and reuses the document', async () => {
  const [first, second] = await Promise.all([ensureRegister(db, 'web'), ensureRegister(db, 'web')]);
  expect(first).toEqual(second);
  expect(await ensureRegister(db, 'web')).toEqual(first);
  expect(first.id).toBe(first.id.toLowerCase());
  expect(first.name).toBe('Register ABCD');
  expect(first.platform).toBe('web');
  expect(first.stores).toEqual({});
});
it('increments atomically without duplicate counters', async () => {
  await ensureRegister(db, 'web');
  for (const counter of [1, 2, 3]) expect(await nextSaleCounter(db, 'site')).toBe(counter);
  expect(
    (await Promise.all([nextSaleCounter(db, 'site'), nextSaleCounter(db, 'site')])).sort()
  ).toEqual([4, 5]);
});

it('returns each assigned counter even when RxDB batches concurrent modifiers', async () => {
  await ensureRegister(db, 'web');
  const counters = await Promise.all(Array.from({ length: 10 }, () => nextSaleCounter(db, 'site')));
  expect(counters.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

it('counts sites independently without changing the global identity', async () => {
  const register = await ensureRegister(db, 'web');
  for (const counter of [1, 2, 3]) {
    expect(await nextSaleCounter(db, 'site')).toBe(counter);
    expect(await nextSaleCounter(db, 'other')).toBe(counter);
  }
  expect(await readRegister(db)).toMatchObject({
    id: register.id,
    stores: { site: { sale_counter: 3 }, other: { sale_counter: 3 } },
  });
});

it('caches the register identity and mints v4 with random bytes when randomUUID is absent', async () => {
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(undefined as never);
  const register = await ensureRegister(db, 'web');
  expect(register.id).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );
  expect(await readRegister(db)).toEqual(register);
  expect(await ensureRegister(db, 'web')).toEqual(register);
});

it('bindRegister refuses an empty or over-36 register id', async () => {
  await ensureRegister(db, 'web');
  for (const id of ['', 'x'.repeat(37)]) {
    await expect(bindRegister(db, 'site', { id, name: 'Drawer' })).rejects.toThrow(RegisterIdInvalidError);
    expect((await readRegister(db))?.stores).toEqual({});
  }
  for (const id of ['x'.repeat(36), null]) {
    await bindRegister(db, 'site', { id, name: null });
    expect((await readRegister(db))?.stores.site.register_id).toBe(id);
  }
});

it('binds and unbinds independently per site without changing counters or the till', async () => {
  const till = await ensureRegister(db, 'web');
  expect(await readBoundRegister(db, 'site')).toBeNull();
  await bindRegister(db, 'site', { id: 'drawer-a', name: 'Front' });
  await bindRegister(db, 'other', { id: 'drawer-b', name: 'Back' });
  expect(await nextSaleCounter(db, 'site')).toBe(1);
  expect(await nextSaleCounter(db, 'site')).toBe(2);
  expect(await nextSaleCounter(db, 'other')).toBe(1);
  expect(await readBoundRegister(db, 'site')).toEqual({ id: 'drawer-a', name: 'Front' });
  expect(await readBoundRegister(db, 'other')).toEqual({ id: 'drawer-b', name: 'Back' });
  expect(getBoundRegisterId(await readRegister(db), 'site')).toBe('drawer-a');
  await unbindRegister(db, 'site');
  expect(await readBoundRegister(db, 'site')).toBeNull();
  expect(getBoundRegisterId(await readRegister(db), 'site')).toBeNull();
  expect(getBoundRegisterId(await readRegister(db), 'other')).toBe('drawer-b');
  expect(await nextSaleCounter(db, 'site')).toBe(3);
  expect((await readRegister(db))?.id).toBe(till.id);
});

// TallyUI: WCPOS's concurrent-mint check, without the server floor (job c).
it('mints unique closure numbers concurrently, independently by store, and adds each plain period once', async () => {
  await ensureRegister(db, 'web');
  expect(
    (await Promise.all(Array.from({ length: 10 }, () => mintClosureNumber(db, 'site', 'a')))).sort((a, b) => a - b)
  ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(await mintClosureNumber(db, 'other', 'a')).toBe(1);
  await advancePerpetual(db, 'site', 'a', { salesMinor: 2000, refundsMinor: 1 });
  await advancePerpetual(db, 'site', 'a', { salesMinor: 30, refundsMinor: 0 });
  expect((await readRegister(db))?.stores.site.registers?.a).toMatchObject({
    last_closure_number: 10,
    perpetual_sales_total_minor: 2030,
    perpetual_refunds_total_minor: 1,
  });
});

it('settleStoreRefunds sets the store\'s refunds at the same last number with an applied reservation, and otherwise writes nothing', async () => {
  await ensureRegister(db, 'web');
  const draft = { id: 'c1', period_sales_total_minor: 500, period_refunds_total_minor: 1200 } as Closure;
  await mintClosureNumber(db, 'site', 'a', draft);
  const unapplied = await readRegister(db);
  await settleStoreRefunds(db, 'site', 'a', { lastClosureNumber: 1, perpetualRefundsTotalMinor: 1000 });
  expect(await readRegister(db)).toStrictEqual(unapplied);
  await advancePerpetual(db, 'site', 'a', { salesMinor: 500, refundsMinor: 1200, closureId: 'c1' });
  const applied = await readRegister(db);
  await settleStoreRefunds(db, 'site', 'a', { lastClosureNumber: 2, perpetualRefundsTotalMinor: 1000 });
  expect(await readRegister(db)).toStrictEqual(applied);
  expect(applied?.stores.site.registers?.a).toMatchObject({ last_closure_number: 1, perpetual_refunds_total_minor: 1200,
    closure_reservation: { applied: true } });
  await settleStoreRefunds(db, 'site', 'a', { lastClosureNumber: 1, perpetualRefundsTotalMinor: 1000 });
  expect((await readRegister(db))?.stores.site.registers?.a)
    .toStrictEqual({ ...applied?.stores.site.registers?.a, perpetual_refunds_total_minor: 1000 });
});

describe("bindRegister with the store's counters", () => {
  const counters = (lastClosureNumber: number, perpetualSalesTotalMinor: number, perpetualRefundsTotalMinor: number) =>
    ({ lastClosureNumber, perpetualSalesTotalMinor, perpetualRefundsTotalMinor });
  const local = (last: number, sales: number, refunds: number) =>
    ({ last_closure_number: last, perpetual_sales_total_minor: sales, perpetual_refunds_total_minor: refunds });
  const pick = (id: string | null, store?: unknown) => bindRegister(db, 'site', { id, name: 'Front',
    ...(store === undefined ? {} : { counters: store as ReturnType<typeof counters> }) });
  const site = async () => (await readRegister(db))?.stores.site;
  const bucket = async (id = 'a') => (await site())?.registers?.[id];
  const revision = async () => Number((await db.getLocal('register'))!.revision.split('-')[0]);
  const draft = (id: string, sales: number, refunds: number) =>
    ({ id, period_sales_total_minor: sales, period_refunds_total_minor: refunds }) as Closure;
  beforeEach(async () => { await ensureRegister(db, 'web'); });

  it('C1: binds the register and sets all three counters in one write', async () => {
    const before = await revision();
    await pick('a', counters(6, 123450, 1000));
    expect(await site()).toStrictEqual({ sale_counter: 0, register_id: 'a', register_name: 'Front', registers: { a: local(6, 123450, 1000) } });
    expect(await revision()).toBe(before + 1);
  });

  it('C2: a till ahead on every field keeps its own', async () => {
    await pick('a', counters(6, 123450, 1000));
    await pick('a', counters(5, 123449, 999));
    expect(await bucket()).toStrictEqual(local(6, 123450, 1000));
  });

  it.each([
    ['every field', counters(7, 200000, 3000), local(7, 200000, 3000)],
    ['only the number', counters(7, 1, 1), local(7, 123450, 1000)],
    ['only the sales', counters(1, 200000, 1), local(6, 200000, 1000)],
    ['only the refunds', counters(1, 1, 3000), local(6, 123450, 3000)],
  ])("C3: a till behind on %s takes the store's there and keeps the rest", async (_, store, expected) => {
    await pick('a', counters(6, 123450, 1000));
    await pick('a', store);
    expect(await bucket()).toStrictEqual(expected);
  });

  it.each([['no counters', undefined], ['zeros', counters(0, 0, 0)]])('C4: %s only binds, with no register bucket', async (_, store) => {
    await pick('a', store);
    expect(await site()).toStrictEqual({ sale_counter: 0, register_id: 'a', register_name: 'Front' });
  });

  it('C5: negative, fractional, unsafe and string values are ignored, and the register is still bound', async () => {
    for (const bad of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '6']) {
      await pick(null);
      await pick('a', { lastClosureNumber: bad, perpetualSalesTotalMinor: bad, perpetualRefundsTotalMinor: bad });
      expect(await site(), String(bad)).toStrictEqual({ sale_counter: 0, register_id: 'a', register_name: 'Front' });
    }
    await pick('a', { ...counters(6, 0, 1000), perpetualSalesTotalMinor: '1234.50' });
    expect(await bucket()).toStrictEqual({ last_closure_number: 6, perpetual_refunds_total_minor: 1000 });
  });

  it("C6: the first closure after the pick is the store's last plus one, with chained totals", async () => {
    await pick('a', counters(6, 123450, 1000));
    expect(await mintClosureNumber(db, 'site', 'a', draft('c1', 500, 120))).toBe(7);
    expect((await bucket())?.closure_reservation?.row).toMatchObject({ number: 7, perpetual_sales_total_minor: 123950, perpetual_refunds_total_minor: 1120 });
    await advancePerpetual(db, 'site', 'a', { salesMinor: 500, refundsMinor: 120, closureId: 'c1' });
    expect(await bucket()).toMatchObject(local(7, 123950, 1120));
  });

  it("C7: picking another register raises only that one's bucket, and going back keeps the first's", async () => {
    await pick('a', counters(6, 123450, 1000));
    await pick('b', counters(2, 700, 30));
    expect(await site()).toMatchObject({ register_id: 'b', registers: { a: local(6, 123450, 1000), b: local(2, 700, 30) } });
    await pick('a', counters(4, 100, 10));
    expect(await site()).toStrictEqual({ sale_counter: 0, register_id: 'a', register_name: 'Front',
      registers: { a: local(6, 123450, 1000), b: local(2, 700, 30) } });
  });

  it.each([['counters', counters(9, 999999, 9999)], ['no counters', undefined]])(
    'R1: a register of another currency is refused before anything is written (%s)', async (_, store) => {
      await pick('a', counters(6, 123450, 1000));
      const before = await readRegister(db), written = await revision();
      for (const id of ['a', 'b']) {
        await expect(bindRegister(db, 'site', { id, name: 'Yen', counters: store, currencyMismatch: 'other' })).rejects.toBeInstanceOf(RegisterOtherCurrencyError);
      }
      expect(await readRegister(db)).toStrictEqual(before);
      expect(await revision()).toBe(written);
    });

  it("R1: a currency that is not known binds and takes the row's number, never a total", async () => {
    await pick('a', counters(6, 123450, 1000));
    for (const store of [{ lastClosureNumber: 9 }, counters(9, 999999, 9999)]) {
      await bindRegister(db, 'site', { id: 'a', name: 'Back', counters: store, currencyMismatch: 'unknown' });
      expect(await site()).toStrictEqual({ sale_counter: 0, register_id: 'a', register_name: 'Back', registers: { a: local(9, 123450, 1000) } });
    }
    await bindRegister(db, 'site', { id: 'b', name: 'New', counters: { lastClosureNumber: 4 }, currencyMismatch: 'unknown' });
    expect(await bucket('b')).toStrictEqual({ last_closure_number: 4 });
  });

  it('C8: a null id with counters unbinds and writes no bucket', async () => {
    await pick('a');
    await pick(null, counters(6, 123450, 1000));
    expect(await site()).toStrictEqual({ sale_counter: 0, register_id: null, register_name: 'Front' });
  });

  it('C9: a reserved closure keeps its number and totals over a higher pick, and the next one follows the store', async () => {
    await mintClosureNumber(db, 'site', 'a', draft('c1', 500, 120));
    const reserved = (await bucket())?.closure_reservation;
    expect(reserved).toMatchObject({ applied: false, row: { number: 1, perpetual_sales_total_minor: 500, perpetual_refunds_total_minor: 120 } });
    await pick('a', counters(6, 123450, 1000));
    expect((await bucket())?.closure_reservation).toStrictEqual(reserved);
    expect(await mintClosureNumber(db, 'site', 'a', draft('c1', 500, 120))).toBe(1);
    await advancePerpetual(db, 'site', 'a', { salesMinor: 500, refundsMinor: 120, closureId: 'c1' });
    expect(await mintClosureNumber(db, 'site', 'a', draft('c2', 40, 3))).toBe(7);
    expect((await bucket())?.closure_reservation?.row).toMatchObject({ perpetual_sales_total_minor: 123490, perpetual_refunds_total_minor: 1003 });
  });

  it('C10: a too long id throws and writes nothing, counters included', async () => {
    await pick('a', counters(6, 123450, 1000));
    const before = await readRegister(db);
    await expect(pick('x'.repeat(37), counters(9, 999999, 9999))).rejects.toBeInstanceOf(RegisterIdInvalidError);
    expect(await readRegister(db)).toStrictEqual(before);
  });

  it('C11: adoptStoreCounters for a register picked before leaves the newer binding', async () => {
    await pick('a');
    await pick('b');
    await adoptStoreCounters(db, 'site', 'a', [counters(6, 123450, 1000)]);
    expect(await site()).toStrictEqual({ sale_counter: 0, register_id: 'b', register_name: 'Front', registers: { a: local(6, 123450, 1000) } });
  });
});
