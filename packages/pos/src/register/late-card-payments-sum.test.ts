// @vitest-environment node
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { addPaymentOutcome } from '../pos-order/capture-state';
import type { PosOrder } from '../pos-order/types';
import { ensureRegister } from './register-document';
import { closureSchema, registerSessionCreator, type Closure } from './schemas';
import { closeSession, openSession, writeClosure, type ClosureCollection, type RegisterSessionCollection } from './session-store';

// Independent ledger of final answers and frozen Z totals.
type Rate = { rate_ppm: number; net_minor: number; tax_minor: number };
type Line = { payment_id: string; session_id: string; method: string; amount_minor: number; sale_count?: number; tax_rates?: Rate[] };
type Breakdown = {
  payment_methods: Record<string, { sales_minor: number }>; transaction_count: number; tax_rates: Record<string, Rate>;
  late_card_payments?: { lines: Line[]; in_minor: number; out_minor: number; net_minor: number; sale_count: number; tax_rates: Rate[]; unknown?: unknown[] };
  cards_to_check?: { carried?: { payment_id: string }[] };
};
const paid = (o: PosOrder, id: string) => {
  const rows = (o.paymentOutcomes ?? []).filter(r => r.paymentId === id);
  if (rows.length) return rows[rows.length - 1].state === 'captured';
  return !(o.warnings ?? []).some(w => 'clientPaymentId' in w && w.clientPaymentId === id);
};
const strip = (f: Record<string, number>) => Object.fromEntries(Object.entries(f).filter(([, n]) => n !== 0).sort());
function truth(orders: PosOrder[]) {
  const f: Record<string, number> = {};
  const add = (k: string, n: number) => { f[k] = (f[k] ?? 0) + n; };
  for (const o of orders) {
    let all = true;
    for (const p of o.payments) {
      if (!paid(o, p.id)) all = false;
      else if (p.sessionId !== 'ghost') add('m:' + p.method, p.amountMinor);
    }
    if (!all) continue;
    add('sales', 1);
    for (const l of o.lines) for (const t of l.taxLines) { add('net:' + t.ratePpm, l.netMinor); add('tax:' + t.ratePpm, Number(t.taxMicros) / 1e6); }
  }
  return strip(f);
}
function books(zs: Closure[]) {
  const f: Record<string, number> = {}, faults: string[] = [];
  const add = (k: string, n: number) => { f[k] = (f[k] ?? 0) + n; };
  for (const z of zs) {
    const b = z.breakdowns as Breakdown;
    for (const [m, r] of Object.entries(b.payment_methods)) add('m:' + m, r.sales_minor);
    add('sales', b.transaction_count);
    for (const r of Object.values(b.tax_rates)) { add('net:' + r.rate_ppm, r.net_minor); add('tax:' + r.rate_ppm, r.tax_minor); }
    const late = b.late_card_payments;
    if (!late) continue;
    let i = 0, o = 0, s = 0;
    const rates: Record<string, number> = {}, ids = new Set<string>();
    for (const l of late.lines) {
      if (ids.has(l.payment_id)) faults.push('payment twice in a list');
      ids.add(l.payment_id);
      if (l.session_id === z.id) faults.push('own session in late list');
      if (!l.amount_minor && !l.sale_count) faults.push('empty line');
      add('m:' + l.method, l.amount_minor);
      if (l.amount_minor > 0) i += l.amount_minor; else o -= l.amount_minor;
      s += l.sale_count ?? 0;
      for (const r of l.tax_rates ?? []) {
        rates['net:' + r.rate_ppm] = (rates['net:' + r.rate_ppm] ?? 0) + r.net_minor;
        rates['tax:' + r.rate_ppm] = (rates['tax:' + r.rate_ppm] ?? 0) + r.tax_minor;
      }
    }
    const own: Record<string, number> = {};
    for (const r of late.tax_rates) { own['net:' + r.rate_ppm] = r.net_minor; own['tax:' + r.rate_ppm] = r.tax_minor; }
    if (i !== late.in_minor || o !== late.out_minor || i - o !== late.net_minor || s !== late.sale_count
      || JSON.stringify(strip(own)) !== JSON.stringify(strip(rates))) faults.push('list totals differ from lines');
    if (late.unknown) faults.push('unknown');
    add('sales', late.sale_count);
    for (const [k, n] of Object.entries(own)) add(k, n);
    for (const c of b.cards_to_check?.carried ?? []) if (ids.has(c.payment_id)) faults.push('CARRIED-AND-LATE');
  }
  return { figures: strip(f), faults };
}

type Leg = { id: string; method: string; amountMinor: number; sessionId: string };
let db: RxDatabase<{ register_sessions: RegisterSessionCollection; closures: ClosureCollection }>, n = 0;
beforeEach(async () => {
  db = await createRxDatabase({ name: 'latecardsum' + Math.random().toString(36).slice(2), multiInstance: false, storage: getRxStorageMemory() });
  await db.addCollections({ register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await ensureRegister(db.register_sessions, 'web');
  n = 0;
});
afterEach(async () => { await db.remove(); });
const time = () => new Date(Date.UTC(2026, 11, 25, 8) + ++n * 1000).toISOString();
const open = async (registerId = 'r') => (await openSession(db.register_sessions, { registerId, storeKey: 's', expectedFloatMinor: 0,
  countedFloatMinor: 0, openedBy: '7', businessDay: { year: 2026, month: 12, day: 25 } })).id;
async function close(id: string, orders: PosOrder[], live: Leg[] = []): Promise<Closure> {
  const session = await closeSession(db.register_sessions, id, { counted: { cash: 0 } });
  return (await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 's', session,
    orders: structuredClone(orders.filter(o => o.sessionId === id)), liveLegs: live,
    decidedOrders: structuredClone(orders.filter(o => o.captureChangedAt)),
    currency: 'EUR', counted: 0, otherTenders: {}, movements: [], softwareVersion: '1',
  })).toMutableJSON();
}
type P = [id: string, method: string, amount: number, session?: string];
function sale(id: string, session: string, pays: P[], lines: [net: number, tax: number, ppm: number][]): PosOrder {
  const net = lines.reduce((s, l) => s + l[0], 0), tax = lines.reduce((s, l) => s + l[1], 0), at = time();
  expect(pays.reduce((s, p) => s + p[2], 0)).toBe(net + tax);
  return {
    id, saleId: 'b-' + id, commandId: id, sessionId: session, createdAt: at, updatedAt: at, currency: 'EUR', customer: null,
    syncStatus: 'pending', pricesIncludeTax: false, taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    lines: lines.map(([netMinor, t, ratePpm], i) => ({ id: id + i, productId: 'p', sku: 'p', name: 'p', quantity: 1,
      unitPriceMinor: netMinor, discountMinor: 0, netMinor, taxLines: [{ ratePpm, taxMicros: String(t * 1e6) }] })),
    payments: pays.map(([pid, method, amountMinor, sessionId]) => ({ id: pid, method, amountMinor, ...(sessionId ? { sessionId } : {}) })),
    subtotalMinor: net, discountMinor: 0, taxMinor: tax, totalMinor: net + tax,
  } as unknown as PosOrder;
}
// The store's first answer, as the outbox writes it.
function apply(o: PosOrder, w: Record<string, 'uncertain' | 'failed'>) {
  o.syncStatus = 'applied';
  o.serverRefs = { orderId: 'st-' + o.id, totalMinor: o.totalMinor };
  o.warnings = Object.entries(w).map(([clientPaymentId, s]) => s === 'failed'
    ? { code: 'payment_capture_failed', clientPaymentId, paymentIntentId: 'pi', holdReleased: false }
    : { code: 'payment_capture_uncertain', clientPaymentId, paymentIntentId: 'pi' });
  if (Object.values(w).includes('failed')) o.captureChangedAt = time();
}
function answer(o: PosOrder, clientPaymentId: string, state: 'captured' | 'failed', holdReleased = false) {
  const ids = { clientOrderId: o.id, clientPaymentId };
  addPaymentOutcome(o, state === 'failed' ? { ...ids, state, holdReleased } : { ...ids, state }, time());
}

it('S1 explicit history reconciles split payments, held cards and reversals', async () => {
  const zs: Closure[] = [], all: PosOrder[] = [];
  const s1 = await open();
  const split = sale('split', s1, [['sp-cash', 'cash', 1230], ['sp-card', 'reader', 2310]], [[1000, 200, 200000], [2167, 173, 80000]]);
  const two = sale('two', s1, [['t1', 'reader', 701], ['t2', 'other', 1399]], [[2000, 100, 50000]]);
  const countedFail = sale('cf', s1, [['cf1', 'reader', 599]], [[499, 100, 200000]]);
  const outIn = sale('oi', s1, [['oi1', 'other', 1080]], [[1000, 80, 80000]]);
  const flip = sale('fl', s1, [['fl1', 'reader', 2400]], [[2000, 400, 200000]]);
  const crossLive = [{ id: 'x1', method: 'reader', amountMinor: 333, sessionId: s1 }];
  apply(split, { 'sp-card': 'uncertain' });
  apply(two, { t1: 'uncertain', t2: 'uncertain' });
  apply(outIn, { oi1: 'uncertain' });
  apply(flip, { fl1: 'uncertain' });
  all.push(split, two, countedFail, outIn, flip);
  zs.push(await close(s1, all, crossLive));
  expect(zs[0].till_expected.cash).toBe(1230);
  const s2 = await open();
  apply(countedFail, { cf1: 'failed' });
  answer(outIn, 'oi1', 'captured');
  answer(two, 't1', 'captured');
  answer(flip, 'fl1', 'failed');
  const cross = sale('x', s2, [['x1', 'reader', 333, s1], ['x2', 'other', 867], ['x3', 'cash', 1000]], [[1000, 200, 200000], [952, 48, 50000]]);
  apply(cross, { x1: 'uncertain', x2: 'uncertain' });
  all.push(cross);
  zs.push(await close(s2, all));
  expect(zs[1].till_expected.cash).toBe(1000);
  const s3 = await open();
  answer(two, 't2', 'captured');
  answer(split, 'sp-card', 'captured');
  answer(flip, 'fl1', 'captured');
  answer(cross, 'x1', 'failed');
  answer(countedFail, 'cf1', 'failed', true);
  zs.push(await close(s3, all));
  expect(zs[2].till_expected.cash).toBe(0);
  const s4 = await open();
  answer(cross, 'x2', 'captured');
  answer(cross, 'x1', 'captured');
  flip.paymentOutcomes!.push({ paymentId: 'fl1', state: 'failed', holdReleased: true, at: time() });
  flip.captureChangedAt = time();
  zs.push(await close(s4, all));
  const s5 = await open();
  zs.push(await close(s5, all));
  expect(zs[4].breakdowns).not.toHaveProperty('late_card_payments');
  expect(books(zs)).toEqual({ figures: truth(all), faults: [] });
  for (const z of zs) expect((await db.closures.findOne(z.id).exec(true)).toMutableJSON()).toStrictEqual(z);
});

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}
it.each(Array.from({ length: 40 }, (_, i) => i + 1))('S2 reconciles seed %i', async seed => {
  const r = rng(seed * 7919), pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const all: PosOrder[] = [], zs: Closure[] = [], reg = 'r' + seed;
  let k = 0, carry: Leg[] = [];
  const decideSome = (p: number) => {
    for (const o of all) {
      if (o.syncStatus === 'pending' && r() < p) {
        const w: Record<string, 'uncertain' | 'failed'> = {};
        for (const x of o.payments) if (x.method !== 'cash' && r() < 0.75) w[x.id] = r() < 0.35 ? 'failed' : 'uncertain';
        apply(o, w);
      }
      if (o.syncStatus === 'applied') for (const x of [...o.payments].sort((a, b) => (a.id < b.id ? 1 : -1))) if (x.method !== 'cash' && r() < p) {
        answer(o, x.id, r() < 0.55 ? 'captured' : 'failed', r() < 0.4);
      }
    }
  };
  for (let s = 0; s < 6; s++) {
    const id = await open(reg);
    let cash = 0;
    if (r() < 0.5) decideSome(0.4);
    for (let j = Math.floor(r() * 4); j > 0 || carry.length; j--) {
      const oid = `o${seed}-${k++}`;
      const pays: P[] = carry.map(c => [c.id, c.method, c.amountMinor, c.sessionId] as P);
      carry = [];
      const c = Math.floor(r() * 3) + (pays.length ? 0 : 1);
      for (let q = 0; q < c; q++) {
        const m = pick(['cash', 'reader', 'other']), a = 100 + Math.floor(r() * 5000);
        pays.push([`${oid}p${q}`, m, a, m !== 'cash' && r() < 1 / 6 ? 'ghost' : r() < 0.5 ? id : undefined]);
        if (m === 'cash') cash += a;
      }
      const total = pays.reduce((t, p) => t + p[2], 0);
      const t1 = Math.floor(total * r() * 0.15), t2 = Math.floor(total * r() * 0.1), n1 = Math.floor((total - t1 - t2) * r());
      all.push(sale(oid, id, pays, [[n1, t1, pick([200000, 80000])], [total - t1 - t2 - n1, t2, pick([50000, 100000])]]));
    }
    decideSome(0.4);
    if (r() < 0.4) carry = [{ id: `h${seed}-${k++}`, method: pick(['reader', 'cash']), amountMinor: 50 + Math.floor(r() * 900), sessionId: id }];
    for (const c of carry) if (c.method === 'cash') cash += c.amountMinor;
    const z = await close(id, all, carry);
    zs.push(z);
    expect(z.till_expected.cash, `seed ${seed}, session ${s}`).toBe(cash);
  }
  for (let f = 0; f < 2; f++) {
    const id = await open(reg);
    if (!f) {
      if (carry.length) all.push(sale(`o${seed}-${k++}`, id, [[carry[0].id, carry[0].method, carry[0].amountMinor, carry[0].sessionId]], [[carry[0].amountMinor, 0, 50000]]));
      for (const o of all) {
        if (o.syncStatus === 'pending') apply(o, {});
        for (const x of o.payments) answer(o, x.id, r() < 0.7 ? 'captured' : 'failed', true);
      }
    }
    const z = await close(id, all);
    zs.push(z);
    if (f) expect(z.breakdowns, `seed ${seed}`).not.toHaveProperty('late_card_payments');
  }
  expect(books(zs), `seed ${seed}`).toEqual({ figures: truth(all), faults: [] });
  for (const z of zs) expect((await db.closures.findOne(z.id).exec(true)).toMutableJSON(), `seed ${seed}`).toStrictEqual(z);
});

it('S3 reconciles both registers with and without a local card on the sale', async () => {
  const b = await open('B'), zs: Closure[] = [];
  const splitB = sale('split', b, [['b1', 'other', 500]], [[400, 100, 250000]]);
  const singleB = sale('single', b, [['b2', 'reader', 1080]], [[1000, 80, 80000]]);
  apply(splitB, { b1: 'uncertain' });
  apply(singleB, { b2: 'uncertain' });
  zs.push(await close(b, [splitB, singleB]));
  const a = await open('A');
  const split = sale('split', a, [['a1', 'reader', 700], ['b1', 'other', 500, b]], [[1000, 200, 200000]]);
  const single = sale('single', a, [['b2', 'reader', 1080, b]], [[1000, 80, 80000]]);
  const orders = [split, single];
  apply(split, { a1: 'uncertain', b1: 'uncertain' });
  apply(single, { b2: 'uncertain' });
  zs.push(await close(a, orders));
  answer(split, 'a1', 'captured');
  answer(split, 'b1', 'captured');
  answer(single, 'b2', 'captured');
  zs.push(await close(await open('A'), orders), await close(await open('B'), orders));
  expect(books(zs)).toEqual({ figures: truth(orders), faults: [] });
});
