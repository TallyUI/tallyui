import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type StoreSettings } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft, type Order, type OrderBuilder, type Payment } from '../order';
import type { CollectResult, PaymentDriver } from '../payment-driver';
import { closingByRegister } from '../register/closing';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { createStorePricedDiscountCodes } from './store-priced-discount-codes';
import { COUPONS_NEED_CONNECTION } from './discount-codes';
import { COUPONS_REPRICING, PARTIAL_UNRESOLVED, PAYMENT_IN_MOTION, REGISTER_CLOSING, SALE_IN_TENDER, SALE_PARTLY_PAID, SALE_SAVING, useSale } from './use-sale';

/** Every builder the hook starts, so row 18 can record a payment while a move refuses every public call. */
const builders = vi.hoisted(() => [] as unknown[]);
vi.mock('../order', async (importOriginal) => {
  const real = await importOriginal<typeof import('../order')>();
  return { ...real, createOrderBuilder: (...args: Parameters<typeof real.createOrderBuilder>) => { const builder = real.createOrderBuilder(...args); builders.push(builder); return builder; } };
});

type Options = Partial<Parameters<typeof useSale>[1]>;
type Sale = { current: ReturnType<typeof useSale> };
type Stage = 'cart' | 'tender';
const settings = (taxed = false, incl = false): StoreSettings => ({ currency: 'EUR', pricesIncludeTax: incl, taxRatesPpm: { default: taxed ? 190_000 : 0 } });
const NOT_PARKED = 'Finish or cancel the payment before parking the sale';
const CHANGED = 'The sale changed while it was being parked; park it again';
const at = '2026-12-23T10:00:00.000Z';
const stages = ['cart', 'tender'] as const;

describe('switchSale from a part-paid sale', () => {
  let db: RxDatabase, other: string;
  const build = (change: (builder: OrderBuilder) => void, from = settings(), storeOrder?: { id: string; revision: string }) => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(from)), storeOrder });
    change(builder);
    return builder.getSnapshot();
  };
  const mug = (builder: OrderBuilder) => { builder.addLine({ productId: 'mug', name: 'Mug', unitPrice: { amount: 1000, currency: 'EUR' } }); };
  beforeEach(async () => {
    db = await createRxDatabase({ name: `switchpartpaid${Math.random().toString(36).slice(2)}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
    other = await writeOrderDraft(db.pos_drafts, build(mug));
    builders.length = 0;
  });
  afterEach(async () => { vi.restoreAllMocks(); closingByRegister.clear(); cleanup(); await db.remove(); });

  const settle = () => act(async () => { for (let k = 0; k < 4; k++) await new Promise((resolve) => setTimeout(resolve, 0)); });
  const drafts = async () => (await db.pos_drafts.find().exec()).map((doc) => doc.toJSON());
  const saved = async (id: string) => JSON.parse((await db.pos_drafts.findOne(id).exec())!.get('data'));
  function mount(options: Options = {}, store = settings()) {
    return renderHook(() => useSale(store, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12, coupons: true }, drafts: db.pos_drafts, ...options }),
      { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(store)}>{children}</TaxProvider> }).result;
  }
  /** A sale of two lines of 1.01. */
  function sale(options: Options = {}) {
    const result = mount(options);
    for (const name of ['Pen', 'Pad']) act(() => { expect(result.current.addCustomLine({ name, priceMinor: 101 })).toHaveProperty('id'); });
    return result;
  }
  function take(result: Sale, tender: Parameters<ReturnType<typeof useSale>['addTender']>[0]) {
    let id: string | null = null;
    act(() => { id = result.current.addTender(tender); });
    expect(id).toEqual(expect.any(String));
    return id! as string;
  }
  const cash = (result: Sale, amountMinor = 100) => take(result, { method: 'cash', amountMinor });
  /** The sale in this stage: Checkout pressed, or Back. */
  function at_(result: Sale, stage: Stage) {
    if (stage === 'cart') act(() => result.current.cancelTender());
    else if (result.current.stage.kind === 'cart') act(() => { result.current.startTender('cash'); });
    expect(result.current.stage.kind).toBe(stage);
  }
  async function switchTo(result: Sale, id: string | null = other) {
    let answer: string | null | undefined;
    await act(async () => { answer = await result.current.switchSale(id); });
    return answer;
  }
  /** Parked with every payment, and the other sale in the cart. */
  async function parks(result: Sale) {
    const before = result.current.order;
    expect(await switchTo(result)).toBeNull();
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, switching: false, saving: false, error: null, order: { id: other, payments: [], totalMinor: 1000 } });
    expect((await drafts()).map(({ id }) => id)).toEqual([before.id]);
    const draft = await saved(before.id);
    expect(draft).toMatchObject({ totalMinor: before.totalMinor, balanceDueMinor: before.balanceDueMinor });
    expect(draft.payments).toEqual(JSON.parse(JSON.stringify(before.payments)));
    return { before, draft };
  }
  /** Refused with this sentence: the sale, its stage and the drafts as they were. */
  async function stays(result: Sale, sentence: string | null, to: string | null = other) {
    const look = () => { const { order, stage, switching, saving } = result.current; return { order, stage, switching, saving }; };
    const before = look(), parked = await drafts();
    expect(await switchTo(result, to)).toBe(sentence);
    expect(look()).toEqual(before);
    expect(await drafts()).toEqual(parked);
  }

  const rounding = { incrementMinor: 5, mode: 'nearest' } as const;
  async function roundedCash(stage: Stage) {
    const result = sale({ capabilities: { orderCreate: 12, cashRounding: true } });
    take(result, { method: 'cash', amountMinor: 101, tenderedMinor: 100, units: { [result.current.order.lineItems[0].id]: 1 }, rounding });
    expect(result.current.order).toMatchObject({ balanceDueMinor: 101, payments: [{ method: 'cash', amountMinor: 100 }], cashRoundings: [{ minor: -1 }] });
    at_(result, stage);
    const { before, draft } = await parks(result);
    expect(draft.cashRoundings).toEqual(before.cashRoundings);
    expect(draft.cashRoundingParts).toMatchObject([{ paymentId: before.payments[0].id, kind: 'pick', minor: -1 }]);
  }
  it('SPP row 1 cash taken, in the cart: parked with the payment and its rounding entry', () => roundedCash('cart'));
  it('SPP row 2 cash taken, in the tender stage: parked with the payment and its rounding entry', () => roundedCash('tender'));

  it.each(stages)('SPP row 3 a hand-recorded card, %s: parked', async (stage) => {
    const result = sale();
    take(result, { method: 'external', amountMinor: 100 });
    at_(result, stage);
    await parks(result);
  });

  const readerMethod = { ...paymentMethodOf('external'), id: 'reader', capture: { mode: 'device', provider: 'stub', hardware: null } } as ReturnType<typeof paymentMethodOf>;
  /** A press on Send; the reader answers when `answer` runs. */
  function collect(result: Sale) {
    let say!: (told: CollectResult) => void, done!: Promise<unknown>;
    const driver = { collect: () => new Promise<CollectResult>((resolve) => { say = resolve; }) } as unknown as PaymentDriver;
    act(() => { done = result.current.collectTerminalLeg({ driver, method: readerMethod, amountMinor: 100, transport: 'bluetooth' }); });
    return async () => { await settle(); await act(async () => { say({ outcome: 'captured', providerRefs: {}, receipt: {}, amountMinor: 100, transport: 'bluetooth' }); await done; }); };
  }
  it.each(stages)('SPP row 4 a captured reader payment, %s: parked', async (stage) => {
    const result = sale();
    at_(result, 'tender');
    await collect(result)();
    expect(result.current.order.payments).toMatchObject([{ methodId: 'reader', status: 'captured', amountMinor: 100 }]);
    at_(result, stage);
    await parks(result);
  });

  it.each(stages.flatMap((stage) => (['pending', 'authorized'] as const).flatMap((status) => [false, true].map((paid) => [stage, status, paid] as const))))(
    'SPP row 5 %s, a payment %s, cash taken too: %s', async (stage, status, paid) => {
      const result = sale();
      if (paid) cash(result, 50);
      take(result, { method: 'external', amountMinor: 100, status });
      at_(result, stage);
      await stays(result, PAYMENT_IN_MOTION);
    });

  it('SPP row 6 a reader collect runs: refused as park() is, then parked once it is captured', async () => {
    const result = sale();
    at_(result, 'tender');
    const answer = collect(result);
    await settle();
    await stays(result, NOT_PARKED);
    await answer();
    await parks(result);
  });

  it.each(stages.flatMap((stage) => [false, true].map((paid) => [stage, paid] as const)))('SPP row 7 %s, an unresolved partial charge, cash taken too: %s', async (stage, paid) => {
    const result = sale();
    if (paid) cash(result, 50);
    const id = take(result, { method: 'external', amountMinor: 100, status: 'pending' });
    act(() => { expect(result.current.markPartialTender(id, { chargedMinor: 90, status: 'captured', providerRefs: { transaction: 123 } })).toBe(true); });
    at_(result, stage);
    await stays(result, PARTIAL_UNRESOLVED);
  });

  it('SPP row 8 fully paid, in the tender stage: refused', async () => {
    const result = sale();
    cash(result, 202);
    expect(result.current.order.balanceDueMinor).toBe(0);
    at_(result, 'tender');
    await stays(result, SALE_IN_TENDER);
  });

  it('SPP row 9 fully paid, in the cart: parked', async () => {
    const result = sale();
    cash(result, 202);
    at_(result, 'cart');
    await parks(result);
  });

  const preFill = (result: Sale, amountMinor: number) => {
    act(() => { result.current.setTender({ method: 'external', amountMinor }); });
    const leg = result.current.order.payments.at(-1)!;
    expect(leg).toMatchObject({ method: 'external', amountMinor });
    expect(leg.takenAt).toBeUndefined();
  };
  it.each([
    ['nothing taken', 0, 0], ['a pre-fill for the whole', 0, 202], ['a pre-fill for a part', 0, 50],
    ['cash taken and a pre-fill for the rest', 100, 102], ['cash taken and a pre-fill for a part', 100, 50],
  ])('SPP row 10 tender, %s: refused', async (_name, taken, filled) => {
    const result = sale();
    at_(result, 'tender');
    if (taken) cash(result, taken);
    if (filled) preFill(result, filled);
    expect(result.current.order).toMatchObject({ paidMinor: taken + filled });
    await stays(result, SALE_IN_TENDER);
  });

  it.each([['alone', 0], ['beside taken cash', 100]])('SPP row 10b cart, a pre-fill for a part %s: refused', async (_name, taken) => {
    const result = sale();
    if (taken) { cash(result, taken); at_(result, 'cart'); }
    preFill(result, 50);
    expect(result.current.stage.kind).toBe('cart');
    await stays(result, SALE_IN_TENDER);
  });

  it('SPP row 10c cart, a pre-fill for the whole amount: parked, as before', async () => {
    const result = sale();
    preFill(result, 202);
    const { id } = result.current.order;
    expect(await switchTo(result)).toBeNull();
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, switching: false, saving: false, error: null, order: { id: other, payments: [], totalMinor: 1000 } });
    expect((await drafts()).map(({ id }) => id)).toEqual([id]);
    expect(await saved(id)).toMatchObject({ totalMinor: 202, balanceDueMinor: 202, payments: [], enteredPayment: { method: 'external', amountMinor: 202 } });
  });

  it.each(stages)('SPP row 11 coupons priced again while money is held, %s: refused', async (stage) => {
    const codes = createStorePricedDiscountCodes({ price: async (list, { order }) => ({ priced: new Map(list.map((code) => [code, { couponId: code, lines: [{ lineId: order.lineItems[0].id, amountMinor: 10 }] }])) }) });
    const result = sale({ discountCodes: codes });
    await act(async () => { expect(await result.current.applyCoupon('a')).toBeNull(); });
    const first = cash(result, 50), { id } = result.current.order;
    at_(result, 'cart');
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    await settle();
    at_(result, stage); // startTender refuses once the prices are stale
    vi.spyOn(codes, 'find').mockResolvedValue({ refusal: COUPONS_NEED_CONNECTION, transient: true });
    act(() => { expect(result.current.voidTender(first)).toBe(true); });
    await settle();
    cash(result, 50);
    expect(result.current.order.balanceDueMinor).toBeGreaterThan(0);
    expect(result.current.stage.kind).toBe(stage);
    await settle(); // a resumed sale with money keeps its copy, which follows the change (#3606)
    await stays(result, COUPONS_REPRICING);
  });

  it('SPP row 12 no lines, fees or shipping, money taken: refused', async () => {
    const result = mount();
    const empty = build((builder) => { builder.addPayment({ id: 'taken', method: 'cash', amountMinor: 500, status: 'captured', takenAt: at }); }, settings(), { id: '41', revision: 'r1' });
    act(() => { expect(result.current.openStoreOrder(empty)).toBeNull(); });
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, order: { lineItems: [], payments: [{ id: 'taken' }] } });
    await stays(result, SALE_PARTLY_PAID);
  });

  it.each(['fee', 'shipping'] as const)('SPP row 27 an unpaid sale that holds only %s: parked', async (kind) => {
    const result = mount(), charge = { name: 'Bag', amountMinor: 120 };
    act(() => { expect(kind === 'fee' ? result.current.addFee(charge) : result.current.addShipping(charge)).toHaveProperty('id'); });
    expect(result.current.order).toMatchObject({ lineItems: [], payments: [], totalMinor: 120 });
    const { draft } = await parks(result);
    expect(kind === 'fee' ? draft.fees : draft.shipping).toHaveLength(1);
  });

  it.each(stages)("SPP row 13 the sale's own id, %s: null, nothing changed", async (stage) => {
    const result = sale();
    cash(result);
    at_(result, stage);
    await stays(result, null, result.current.order.id);
  });

  it.each(stages)('SPP row 18 a payment recorded while the switch saves, %s: refused with both payments, one draft', async (stage) => {
    const result = sale(), first = cash(result, 50), { id } = result.current.order;
    at_(result, stage);
    await settle();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; }), upsert = db.pos_drafts.upsert.bind(db.pos_drafts);
    const writing = vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce((async (draft: Record<string, unknown>) => { await held; return upsert(draft); }) as never);
    let switched!: Promise<string | null>;
    act(() => { switched = result.current.switchSale(other); });
    await settle();
    expect(writing).toHaveBeenCalledOnce();
    const live = builders.find((builder) => (builder as OrderBuilder).getSnapshot().id === id) as OrderBuilder;
    act(() => { live.addPayment({ id: 'late', method: 'external', amountMinor: 60, status: 'captured', takenAt: at }); });
    await act(async () => { release(); await switched; });
    expect(await switched).toBe(CHANGED);
    expect(result.current).toMatchObject({ switching: false, stage: { kind: stage }, order: { id, payments: [{ id: first }, { id: 'late' }] } });
    expect((await drafts()).map((draft) => draft.id).sort()).toEqual([id, other].sort());
    const { draft } = await parks(result);
    expect(draft.payments).toMatchObject([{ id: first }, { id: 'late' }]);
  });

  it('SPP row 19 the draft write fails, in the tender stage: the sale stays there with its payments', async () => {
    const result = sale();
    at_(result, 'tender');
    cash(result);
    await settle();
    const before = result.current, parked = await drafts();
    vi.spyOn(db.pos_drafts, 'upsert').mockRejectedValueOnce(new Error('Storage full'));
    await act(async () => { await expect(result.current.switchSale(other)).rejects.toThrow('Storage full'); });
    expect(result.current).toMatchObject({ switching: false, saving: false, stage: before.stage });
    expect(result.current.stage.kind).toBe('tender');
    expect(result.current.order).toEqual(before.order);
    expect(await drafts()).toEqual(parked);
    await parks(result);
  });

  it('SPP row 20 the parked sale opened again: in the cart, still paid, and Pay asks for the rest', async () => {
    const result = sale(), id = cash(result), { before } = await parks(result);
    expect(await switchTo(result, before.id)).toBeNull();
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, order: { id: before.id, paidMinor: 100, balanceDueMinor: 102, payments: [{ id, amountMinor: 100 }] } });
    act(() => { result.current.startTender('external'); });
    expect(result.current).toMatchObject({ error: null, stage: { kind: 'tender' }, order: { balanceDueMinor: 0, payments: [{ id }, { method: 'external', amountMinor: 102 }] } });
  });

  /** Parked before the store's price mode changed, opened again to settle its payments only. */
  async function settleOnly(legs: Omit<Payment, 'id'>[]) {
    const old: Order = build((builder) => { mug(builder); builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' }); for (const leg of legs) builder.addPayment(leg); }, settings(true));
    await writeOrderDraft(db.pos_drafts, old);
    const now = settings(true, true), result = mount({}, now);
    other = await writeOrderDraft(db.pos_drafts, build((builder) => { builder.addLine({ productId: 'mug', name: 'Mug', unitPrice: { amount: 1000, currency: 'EUR' } }); }, now));
    await act(async () => { expect(await result.current.resume(old.id)).toBeNull(); });
    expect(result.current).toMatchObject({ settleOnly: true, order: { totalMinor: old.totalMinor, payments: old.payments } });
    await db.pos_drafts.find({ selector: { id: { $ne: other } } }).remove();
    return result;
  }
  const pendingCard = { method: 'external', status: 'pending', amountMinor: 500, takenAt: at } as const, takenCash = { method: 'cash', status: 'captured', amountMinor: 300, takenAt: at } as const;
  it.each(stages)('SPP row 22 settle only with its payment pending, %s: refused', async (stage) => {
    const result = await settleOnly([takenCash, pendingCard]);
    at_(result, stage);
    await stays(result, PAYMENT_IN_MOTION);
  });

  it.each(stages)('SPP row 23 settle only with nothing left in motion, %s: parked', async (stage) => {
    const result = await settleOnly([takenCash, pendingCard]);
    act(() => { expect(result.current.voidTender(result.current.order.payments[1].id)).toBe(true); });
    at_(result, stage);
    await db.pos_drafts.find({ selector: { id: { $ne: other } } }).remove();
    await parks(result);
  });

  it.each(stages)('SPP row 24 a register close runs, or a save, %s: refused as before', async (stage) => {
    const result = sale();
    cash(result);
    at_(result, stage);
    closingByRegister.set('register-1', new Map([[{}, new Promise(() => {}) as never]]));
    await stays(result, REGISTER_CLOSING);
    closingByRegister.clear();
    let release!: () => void;
    const upsert = db.pos_drafts.upsert.bind(db.pos_drafts), held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(db.pos_drafts, 'upsert').mockImplementationOnce((async (draft: Record<string, unknown>) => { await held; return upsert(draft); }) as never);
    let first!: Promise<string | null>;
    act(() => { first = result.current.switchSale(other); });
    await stays(result, SALE_SAVING);
    await act(async () => { release(); await first; });
    expect(await first).toBeNull();
  });

  it('SPP row 25 a completion kept for a retry: refused, nothing changed', async () => {
    const result = sale({ onSaleCompleted: vi.fn().mockRejectedValueOnce(new Error('Storage full')) });
    at_(result, 'tender');
    cash(result, 202);
    await act(async () => { await result.current.complete(); });
    expect(result.current).toMatchObject({ saving: true, stage: { kind: 'tender' } });
    await stays(result, SALE_SAVING);
  });

  it.each([['to a parked sale', true], ['to a new sale', false]])('SPP row 26 a finished sale with its receipt open, %s: leaves it, and never parks it', async (_name, parked) => {
    const result = sale();
    at_(result, 'tender');
    cash(result, 202);
    await act(async () => { await result.current.complete(); });
    const finished = result.current.order.id;
    expect(result.current.stage.kind).toBe('receipt');
    expect(await switchTo(result, parked ? other : null)).toBeNull();
    expect(result.current).toMatchObject({ stage: { kind: 'cart' }, order: { payments: [], totalMinor: parked ? 1000 : 0 } });
    expect(result.current.order.id).not.toBe(finished);
    expect((await drafts()).map(({ id }) => id)).toEqual(parked ? [] : [other]);
  });
});
