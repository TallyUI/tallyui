import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { TAX_EXEMPT_REMOVED, useSale } from './use-sale';

const traits = medusaConnector.traits.product;
/** The Shirt at a price in major units, as the catalogue has it when it is scanned. */
const shirt = (amount = 12, currency = 'eur') => catalogueEntries([{
  id: 'shirt', title: 'Shirt', status: 'published', variants: [
    { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount, currency_code: currency }] },
    { id: 'red', title: 'Red', sku: 'RED', prices: [{ amount, currency_code: currency }] },
  ],
}], traits);
const [blue, red] = shirt();
const settingsIn = (currency: string): StoreSettings => ({ currency, pricesIncludeTax: false, taxRatesPpm: { default: 250000 } });
const eur = settingsIn('EUR');
const updated = (n: number) => `Prices changed since this sale was parked: ${n} ${n === 1 ? 'line' : 'lines'} updated to today's price.`;

type Sale = { current: ReturnType<typeof useSale> };
type SaleOptions = NonNullable<Parameters<typeof useSale>[1]>;

describe('useSale: a typed price stays when the sale comes back (ADR-110)', () => {
  let db: RxDatabase;
  /** The till's catalogue price today, in minor units. */
  let today: number;

  beforeEach(async () => {
    today = 1200;
    db = await createRxDatabase({ name: `saletyped${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
    await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  });
  afterEach(async () => { cleanup(); await db.remove(); });

  function renderSale(overrides: Partial<SaleOptions> = {}, pricing = eur) {
    function Wrapper({ children }: { children: ReactNode }) {
      return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
    }
    return renderHook(() => useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier@store.test',
      capabilities: { orderCreate: 12 }, drafts: db.pos_drafts, currentPrice: () => today, ...overrides }), { wrapper: Wrapper });
  }
  function add(result: Sale, entry = blue, options?: { separate?: boolean }): string {
    let added = '' as ReturnType<Sale['current']['add']>;
    act(() => { added = result.current.add(entry, traits, options); });
    if (typeof added === 'string') throw new Error(`not added: ${added}`);
    return added.lineId;
  }
  function typePrice(result: Sale, lineId: string, amountMinor: number) {
    act(() => { expect(result.current.setUnitPrice(lineId, amountMinor)).toBeNull(); });
  }
  /** Switches away from the sale and back to it. */
  async function comeBack(result: Sale) {
    const { id } = result.current.order;
    await act(async () => { expect(await result.current.switchSale(null)).toBeNull(); });
    expect(result.current.order.lineItems).toEqual([]);
    await act(async () => { expect(await result.current.switchSale(id)).toBeNull(); });
    expect(result.current.order.id).toBe(id);
  }
  /** The unit prices, the lines' sum before tax, the total and the message. */
  function expectSale(result: Sale, unitPrices: number[], netMinor: number, totalMinor: number, message: string | null) {
    const { order, error } = result.current;
    expect({ unitPrices: order.lineItems.map((line) => line.unitPriceMinor),
      netMinor: order.lineItems.reduce((sum, line) => sum + line.netMinor, 0), totalMinor: order.totalMinor, message: error })
      .toEqual({ unitPrices, netMinor, totalMinor, message });
  }
  const hasMark = (result: Sale) => result.current.order.lineItems.map((line) => 'typedPrice' in line);

  it('TP1: typed 10.00, the catalogue still at 12.00: stays at 10.00, no message', async () => {
    const { result } = renderSale();
    typePrice(result, add(result), 1000);
    expectSale(result, [1000], 1000, 1250, null);
    await comeBack(result);
    expectSale(result, [1000], 1000, 1250, null);
  });

  it('TP2: typed 10.00, the catalogue moves to 13.00, park and resume: stays at 10.00, no message', async () => {
    const { result } = renderSale();
    typePrice(result, add(result), 1000);
    const { id } = result.current.order;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    today = 1300;
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expectSale(result, [1000], 1000, 1250, null);
  });

  it('TP3: not typed, the catalogue moves to 13.00: 13.00, one line in the message', async () => {
    const { result } = renderSale();
    add(result);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1300], 1300, 1625, updated(1));
  });

  it('TP4: one line of each kind: only the one not typed moves and is counted', async () => {
    const { result } = renderSale();
    typePrice(result, add(result), 1000);
    add(result, red);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1000, 1300], 2300, 2875, updated(1));
  });

  it('TP5: a sale parked by an older version has no mark: 12.00, one line in the message', async () => {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(eur)) });
    const lineId = builder.addLine({ productId: 'shirt', variantId: 'blue', name: 'Shirt · Blue', sku: 'BLUE', unitPrice: { amount: 1200, currency: 'EUR' } });
    builder.setUnitPrice(lineId, 1000);
    const { id } = builder.getSnapshot();
    await writeOrderDraft(db.pos_drafts, builder.getSnapshot());
    const { data } = (await db.pos_drafts.findOne(id).exec())!.toJSON();
    expect(data).toContain('"unitPriceMinor":1000');
    expect(data).not.toContain('typedPrice');
    const { result } = renderSale();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expectSale(result, [1200], 1200, 1500, updated(1));
  });

  it('TP6: typed 0.00: stays at 0.00', async () => {
    const { result } = renderSale();
    typePrice(result, add(result), 0);
    await comeBack(result);
    expectSale(result, [0], 0, 0, null);
  });

  it('TP7: typed 10.00 with quantity 3, then split: each of the three lines stays at 10.00', async () => {
    const { result } = renderSale();
    const lineId = add(result);
    typePrice(result, lineId, 1000);
    act(() => { expect(result.current.setQuantity(lineId, 3)).toBeNull(); });
    act(() => { expect(result.current.splitLine(lineId)).toBeNull(); });
    await comeBack(result);
    expectSale(result, [1000, 1000, 1000], 3000, 3750, null);
  });

  it('TP8: typed 10.00 with 10 % off the line: 9.00', async () => {
    const { result } = renderSale();
    const lineId = add(result);
    typePrice(result, lineId, 1000);
    act(() => { expect(result.current.applyDiscount(lineId, { type: 'percentage', value: 10 })).toBeNull(); });
    await comeBack(result);
    expectSale(result, [1000], 900, 1125, null);
  });

  it('TP9: the price form confirmed at the 12.00 it showed is not a typed price: 13.00', async () => {
    const { result } = renderSale();
    typePrice(result, add(result), 1200);
    expect(hasMark(result)).toEqual([false]);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1300], 1300, 1625, updated(1));
  });

  it('TP10: typed 10.00, then typed back to 12.00: stays at 12.00 when the catalogue moves', async () => {
    const { result } = renderSale();
    const lineId = add(result);
    typePrice(result, lineId, 1000);
    typePrice(result, lineId, 1200);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1200], 1200, 1500, null);
  });

  it('TP11: typed 10.00 and scanned again, then a return: one line of 2 at 10.00', async () => {
    const { result } = renderSale();
    const lineId = add(result);
    typePrice(result, lineId, 1000);
    expect(add(result)).toBe(lineId);
    await comeBack(result);
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([2]);
    expectSale(result, [1000], 2000, 2500, null);
  });

  it('TP11b: typed 10.00 and scanned again, before a return: one line of 2 at 10.00', () => {
    const { result } = renderSale();
    const lineId = add(result);
    typePrice(result, lineId, 1000);
    expect(add(result)).toBe(lineId);
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([2]);
    expectSale(result, [1000], 2000, 2500, null);
  });

  it('TP12: two returns with a restart between them: still 10.00, no message', async () => {
    const first = renderSale();
    typePrice(first.result, add(first.result), 1000);
    const { id } = first.result.current.order;
    today = 1300;
    await comeBack(first.result);
    expectSale(first.result, [1000], 1000, 1250, null);
    await act(async () => { expect(await first.result.current.switchSale(null)).toBeNull(); });
    first.unmount();
    const { result } = renderSale();
    await act(async () => { expect(await result.current.switchSale(id)).toBeNull(); });
    expectSale(result, [1000], 1000, 1250, null);
  });

  it('TP13: a line the till re-priced itself is not marked: 13.00, then 14.00', async () => {
    const { result } = renderSale();
    add(result);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1300], 1300, 1625, updated(1));
    expect(hasMark(result)).toEqual([false]);
    today = 1400;
    await comeBack(result);
    expectSale(result, [1400], 1400, 1750, updated(1));
  });

  const base = { pricesIncludeTax: false, getTaxRatePpm: () => 250000 }, picked = { pricesIncludeTax: false, getTaxRatePpm: () => 100000 };
  const location = { taxBasedOn: 'base', location: { country: '', state: '', city: '', postcode: '' }, addressUsed: 'base' } as const;
  it.each<[string, (result: Sale, lineId: string) => void, number, number]>([
    ['quantity 2', (result, lineId) => act(() => { expect(result.current.setQuantity(lineId, 2)).toBeNull(); }), 2000, 2500],
    ['the name edited', (result, lineId) => act(() => { expect(result.current.updateLine(lineId, { name: 'Gift shirt' })).toBeNull(); }), 1000, 1250],
    ['removed and put back', (result, lineId) => {
      const removal = result.current.removal('line', lineId)!;
      act(() => result.current.remove(lineId));
      expect(result.current.order.lineItems).toEqual([]);
      act(() => { expect(result.current.restore(removal)).toBeNull(); });
    }, 1000, 1250],
    ['a customer whose tax is 10 %', (result) => act(() => result.current.setCustomer({ id: 'c1', name: 'Alice' })), 1000, 1100],
  ])('TP14: typed 10.00, then %s: stays at 10.00', async (_change, change, netMinor, totalMinor) => {
    const { result } = renderSale({ taxContextFor: (customer) => ({ taxContext: customer ? picked : base, location }) });
    const lineId = add(result);
    typePrice(result, lineId, 1000);
    change(result, lineId);
    expectSale(result, [1000], netMinor, totalMinor, null);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1000], netMinor, totalMinor, null);
  });

  it('TP15: typed on a tax-exempt sale, resumed in an app that has no exemption: 10.00, taxed', async () => {
    const exempt = renderSale({ capabilities: { orderCreate: 12, taxExempt: true } });
    const lineId = add(exempt.result);
    act(() => { expect(exempt.result.current.setTaxExempt(true)).toBe(true); });
    typePrice(exempt.result, lineId, 1000);
    expectSale(exempt.result, [1000], 1000, 1000, null);
    const { id } = exempt.result.current.order;
    await act(async () => { expect(await exempt.result.current.park()).toBeNull(); });
    exempt.unmount();
    today = 1300;
    const { result } = renderSale();
    await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
    expectSale(result, [1000], 1000, 1250, TAX_EXEMPT_REMOVED);
  });

  it('TP16: three lines of one product at 10.00, only the middle one typed: only that one stays', async () => {
    const { result } = renderSale();
    const [atTen] = shirt(10);
    add(result, atTen);
    typePrice(result, add(result, blue, { separate: true }), 1000);
    add(result, atTen, { separate: true });
    expectSale(result, [1000, 1000, 1000], 3000, 3750, null);
    today = 1300;
    await comeBack(result);
    expectSale(result, [1300, 1000, 1300], 3600, 4500, updated(2));
  });

  it.each([['JPY', 1200, 1200, 1000, 1250], ['KWD', 1.5, 1500, 1234, 1543]] as const)(
    'TP17: %s: a typed price stays in its own minor units', async (currency, amount, catalogueMinor, typedMinor, totalMinor) => {
      today = catalogueMinor;
      const { result } = renderSale({}, settingsIn(currency));
      const lineId = add(result, shirt(amount, currency.toLowerCase())[0]);
      expect(result.current.order.lineItems[0].unitPriceMinor).toBe(catalogueMinor);
      typePrice(result, lineId, typedMinor);
      await comeBack(result);
      expectSale(result, [typedMinor], typedMinor, totalMinor, null);
    });

  it('TP18: a sale without a typed price has no such key on any line, a custom line included', async () => {
    const { result } = renderSale();
    add(result);
    act(() => { expect(result.current.addCustomLine({ name: 'Hem', priceMinor: 500 })).toHaveProperty('id'); });
    typePrice(result, result.current.order.lineItems[1].id, 400);
    expect(hasMark(result)).toEqual([false, false]);
    await comeBack(result);
    expect(hasMark(result)).toEqual([false, false]);
  });

  it('TP18: the stored order of a sale with a typed price has no such key', async () => {
    const { result } = renderSale({ onSaleCompleted: async (sold: PosOrder) => { await db.pos_orders.insert(sold); } });
    typePrice(result, add(result), 1000);
    await comeBack(result);
    expect(hasMark(result)).toEqual([true]);
    act(() => {
      result.current.startTender('cash');
      result.current.addTender({ method: 'cash', amountMinor: result.current.order.totalMinor });
    });
    await act(async () => { await result.current.complete(); });
    expect(result.current.stage.kind).toBe('receipt');
    const [stored] = await db.pos_orders.find().exec();
    expect(stored.toJSON()).toMatchObject({ totalMinor: 1250, lines: [{ unitPriceMinor: 1000 }] });
    expect(JSON.stringify(stored.toJSON())).not.toContain('typedPrice');
  });

  it.each<[string, Partial<SaleOptions>, { keepParkedPrices?: boolean }]>([
    ['with keepParkedPrices', {}, { keepParkedPrices: true }],
    ['without currentPrice', { currentPrice: undefined }, {}],
  ])('TP19: %s every line keeps its parked price, typed or not', async (_row, options, resumeOptions) => {
    const { result } = renderSale(options);
    typePrice(result, add(result), 1000);
    add(result, red);
    const { id } = result.current.order;
    await act(async () => { expect(await result.current.park()).toBeNull(); });
    today = 1300;
    await act(async () => { expect(await result.current.resume(id, resumeOptions)).toBeNull(); });
    expectSale(result, [1000, 1200], 2200, 2750, null);
  });
});
