import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { StockLevel, StoreSettings } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { TaxProvider } from '../tax';
import { taxProviderProps } from '../store-settings';
import { catalogueEntries } from './catalogue';
import { NOT_FOR_SALE } from './cart';
import { INVALID_QUANTITY, useSale } from './use-sale';

const traits = medusaConnector.traits.product;
const [entry] = catalogueEntries([{
  id: 'shirt', title: 'Shirt', status: 'published', variants: [
    { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount: 12, currency_code: 'eur' }] },
    { id: 'red', title: 'Red', sku: 'RED', prices: [{ amount: 12, currency_code: 'eur' }] },
  ],
}], traits);
const red = { ...entry, variant: { ...entry.variant, id: 'red', title: 'Red', sku: 'RED' } };
const withStock = (stock: StockLevel) => ({ ...entry, variant: { ...entry.variant, stock } });
const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 200000 } };
const guarded = { ...pricing, preventOverselling: true };

function renderSale(settings: StoreSettings, overrides: Partial<Parameters<typeof useSale>[1]> = {}) {
  function Wrapper({ children }: { children: ReactNode }) {
    return <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider>;
  }
  return renderHook((current: StoreSettings) => useSale(current, { registerId: 'register-1', cashierRef: 'cashier@store.test',
    capabilities: { orderCreate: 3 }, ...overrides }), { wrapper: Wrapper, initialProps: settings });
}

describe('useSale stock guard', () => {
  afterEach(() => { cleanup(); });

  it('(q7) reports a part quantity and leaves the line unchanged', () => {
    const { result } = renderSale(guarded);
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 1.5)).toBe(INVALID_QUANTITY); });
    expect(result.current.error).toBe(INVALID_QUANTITY);
    expect(result.current.order.lineItems[0].quantity).toBe(1);
  });

  it('(q8) accepts whole units and keeps the line on a non-finite update', () => {
    const { result } = renderSale(guarded);
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(2);
    for (const quantity of [NaN, -Infinity]) {
      act(() => { expect(result.current.setQuantity(id, quantity)).toBe(INVALID_QUANTITY); });
      expect(result.current.order.lineItems[0].quantity).toBe(2);
    }
  });

  it('(q9) clears an invalid quantity after a valid update but preserves an unrelated refusal', () => {
    const { result } = renderSale(guarded);
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 1.5)).toBe(INVALID_QUANTITY); });
    expect(result.current.error).toBe(INVALID_QUANTITY);
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(2);
    expect(result.current.error).toBeNull();

    const invalid = { ...entry, variant: { ...entry.variant, id: 'x'.repeat(256) } };
    const error = '"Shirt · Blue": the variant id is too long (max 255 characters)';
    act(() => { expect(result.current.add(invalid, traits)).toBe(error); });
    expect(result.current.error).toBe(error);
    act(() => { expect(result.current.setQuantity(id, 3)).toBeNull(); });
    expect(result.current.error).toBe(error);
  });

  it('with preventOverselling off, an out-of-stock variant still adds', () => {
    const { result } = renderSale(pricing);
    act(() => { expect(result.current.add(withStock({ status: 'out_of_stock' }), traits)).toEqual({ lineId: expect.any(String) }); });
    expect(result.current.order.lineItems).toHaveLength(1);
  });

  it('refuses an out-of-stock add and leaves the cart unchanged', () => {
    const { result } = renderSale(guarded);
    act(() => { expect(result.current.add(withStock({ status: 'out_of_stock' }), traits)).toBe('Shirt · Blue out of stock'); });
    expect(result.current.error).toBe('Shirt · Blue out of stock');
    expect(result.current.order.lineItems).toHaveLength(0);
  });

  it('refuses an out-of-stock draft as not for sale, not as out of stock', () => {
    const { result } = renderSale(guarded);
    const draft = { ...withStock({ status: 'out_of_stock', quantity: 0 }), product: { ...entry.product, status: 'draft' } };
    act(() => { expect(result.current.add(draft, traits)).toBe(NOT_FOR_SALE); });
    expect(result.current.error).toBe(NOT_FOR_SALE);
    expect(result.current.order.lineItems).toHaveLength(0);
  });

  it('a tracked variant refuses the add beyond its quantity', () => {
    const { result } = renderSale(guarded);
    const shirt = withStock({ status: 'in_stock', quantity: 2 });
    act(() => { result.current.add(shirt, traits); result.current.add(shirt, traits); });
    expect(result.current.order.lineItems[0].quantity).toBe(2);
    act(() => { expect(result.current.add(shirt, traits)).toBe('Only 2 available for Shirt · Blue'); });
    expect(result.current.order.lineItems[0].quantity).toBe(2);
  });

  it('A10 counts separate lines towards the stock limit', () => {
    const { result } = renderSale(guarded);
    const shirt = withStock({ status: 'in_stock', quantity: 2 });
    act(() => { result.current.add(shirt, traits); });
    act(() => { expect(result.current.add(shirt, traits, { separate: true })).toEqual({ lineId: expect.any(String) }); });
    const before = result.current.order.lineItems;
    expect(before.map((line) => line.quantity)).toEqual([1, 1]);
    act(() => { expect(result.current.add(shirt, traits, { separate: true })).toBe('Only 2 available for Shirt · Blue'); });
    expect(result.current.order.lineItems).toEqual(before);
  });

  it('counts every line of the variant, split lines included', () => {
    const { result } = renderSale(guarded);
    const shirt = withStock({ status: 'in_stock', quantity: 2 });
    act(() => { result.current.add(shirt, traits); result.current.add(shirt, traits); });
    act(() => { expect(result.current.splitLine(result.current.order.lineItems[0].id)).toBeNull(); });
    act(() => { expect(result.current.add(shirt, traits)).toBe('Only 2 available for Shirt · Blue'); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it("add counts every line in the variant's stock pool", () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 3, poolId: 'shirt' }) });
    act(() => { result.current.add(entry, traits); result.current.add(entry, traits); result.current.add(red, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([2, 1]);
    act(() => { expect(result.current.add(red, traits)).toBe('Only 3 available for Shirt · Red'); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([2, 1]);
  });

  it("setQuantity counts every line in the variant's stock pool", () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 3, poolId: 'shirt' }) });
    act(() => { result.current.add(entry, traits); result.current.add(entry, traits); result.current.add(red, traits); });
    const { id } = result.current.order.lineItems[1];
    act(() => { expect(result.current.setQuantity(id, 2)).toBe('Only 3 available for Shirt · Red'); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([2, 1]);
  });

  it('add within a shared pool still adds', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 2, poolId: 'shirt' }) });
    act(() => { result.current.add(entry, traits); result.current.add(red, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it('lines in other pools do not count', () => {
    const { result } = renderSale(guarded, { stockFor: (id) => ({ status: 'in_stock', quantity: 1, poolId: id === 'blue' ? 'a' : 'b' }) });
    act(() => { result.current.add(entry, traits); result.current.add(red, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it("an entry's own poolId joins its pool when stockFor has no record of it", () => {
    const { result } = renderSale(guarded, { stockFor: (id) => id === 'blue' ? undefined
      : { status: 'in_stock', quantity: 1, poolId: 'shirt' } });
    act(() => { result.current.add(red, traits); result.current.add(withStock({ status: 'in_stock', quantity: 1, poolId: 'shirt' }), traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1]);
    expect(result.current.error).toBe('Only 1 available for Shirt · Blue');
  });

  it("the line's own pool counts when stockFor has no record of it, either add order", () => {
    const stock: StockLevel = { status: 'in_stock', quantity: 1, poolId: 'shirt' };
    const blue = withStock(stock);
    for (const [first, second, refusal] of [[blue, red, 'Only 1 available for Shirt · Red'], [red, blue, 'Only 1 available for Shirt · Blue']] as const) {
      const { result } = renderSale(guarded, { stockFor: (id) => id === 'blue' ? undefined : stock });
      act(() => { expect(result.current.add(first, traits)).toEqual({ lineId: expect.any(String) }); });
      act(() => { expect(result.current.add(second, traits)).toBe(refusal); });
      expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1]);
    }
  });

  it('setQuantity counts a line by its carried pool when stockFor has no record of it', () => {
    const stock: StockLevel = { status: 'in_stock', quantity: 2, poolId: 'shirt' };
    const { result } = renderSale(guarded, { stockFor: (id) => id === 'blue' ? undefined : stock });
    act(() => { result.current.add(withStock(stock), traits); result.current.add(red, traits); });
    const redLineId = result.current.order.lineItems[1].id;
    act(() => { expect(result.current.setQuantity(redLineId, 2)).toBe('Only 2 available for Shirt · Red'); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it("stockFor's record wins over a line's carried pool", () => {
    let records: Record<string, StockLevel | undefined> = {};
    const { result } = renderSale(guarded, { stockFor: (id) => records[id] });
    act(() => { result.current.add(withStock({ status: 'in_stock', quantity: 1, poolId: 'shirt' }), traits); });
    records = { blue: { status: 'in_stock', quantity: 5 }, red: { status: 'in_stock', quantity: 1, poolId: 'shirt' } };
    act(() => { expect(result.current.add(red, traits)).toEqual({ lineId: expect.any(String) }); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it('add puts the pool it judged on the new line', () => {
    for (const settings of [guarded, pricing]) {
      const { result } = renderSale(settings, { stockFor: () => ({ status: 'in_stock', quantity: 3, poolId: 'shirt' }) });
      act(() => { result.current.add(entry, traits); });
      expect(result.current.order.lineItems[0].stockPoolId).toBe('shirt');
    }
    const { result } = renderSale(guarded);
    act(() => { result.current.add(withStock({ status: 'in_stock', quantity: 3 }), traits); });
    expect(result.current.order.lineItems[0]).not.toHaveProperty('stockPoolId');
  });

  it("an entry's own poolId still counts its own variant's lines without stockFor", () => {
    const { result } = renderSale(guarded);
    const blue = withStock({ status: 'in_stock', quantity: 1, poolId: 'shirt' });
    act(() => { result.current.add(blue, traits); result.current.add(blue, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1]);
    expect(result.current.error).toBe('Only 1 available for Shirt · Blue');
  });

  it('variants without a poolId each count against their own stock', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 1 }) });
    act(() => { result.current.add(entry, traits); result.current.add(red, traits); result.current.add(entry, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
    expect(result.current.error).toBe('Only 1 available for Shirt · Blue');
  });

  it("a pool id equal to another variant's id does not join that variant", () => {
    const { result } = renderSale(guarded, { stockFor: (id) => id === 'blue' ? { status: 'in_stock', quantity: 1 }
      : { status: 'in_stock', quantity: 1, poolId: 'blue' } });
    act(() => { result.current.add(entry, traits); result.current.add(red, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it('lines with no stock record each count against their own variant', () => {
    const { result } = renderSale(guarded, { stockFor: () => undefined });
    const blue = withStock({ status: 'in_stock', quantity: 1 });
    const stockedRed = { ...red, variant: { ...red.variant, stock: { status: 'in_stock' as const, quantity: 1 } } };
    act(() => { result.current.add(blue, traits); result.current.add(stockedRed, traits); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it('backorders notify and yes, the backorder status, and unknown stock still add', () => {
    const stocks: StockLevel[] = [{ status: 'in_stock', quantity: 0, backorders: 'notify' },
      { status: 'in_stock', quantity: 0, backorders: 'yes' }, { status: 'backorder', quantity: 0 }, { status: 'unknown' }];
    for (const stock of stocks) {
      const { result } = renderSale(guarded);
      act(() => { expect(result.current.add(withStock(stock), traits)).toEqual({ lineId: expect.any(String) }); });
    }
  });

  it('add prefers stockFor over the entry stock', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'out_of_stock' }) });
    act(() => { expect(result.current.add(withStock({ status: 'in_stock' }), traits)).toBe('Shirt · Blue out of stock'); });
  });

  it('setQuantity refuses a raise beyond stock and leaves the line', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 3 }) });
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 3)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(3);
    act(() => { expect(result.current.setQuantity(id, 4)).toBe('Only 3 available for Shirt · Blue'); });
    expect(result.current.order.lineItems[0].quantity).toBe(3);
    expect(result.current.error).toBe('Only 3 available for Shirt · Blue');
  });

  it('setQuantity counts the variant’s other lines', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 3 }) });
    act(() => { result.current.add(entry, traits); result.current.add(entry, traits); });
    act(() => { expect(result.current.splitLine(result.current.order.lineItems[0].id)).toBeNull(); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 3)).toBe('Only 3 available for Shirt · Blue'); });
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
  });

  it('setQuantity never refuses a lowering or a removal', () => {
    const { result, rerender } = renderSale(pricing, { stockFor: () => ({ status: 'out_of_stock' }) });
    act(() => { result.current.add(entry, traits); result.current.add(entry, traits); });
    const { id, quantity } = result.current.order.lineItems[0];
    expect(quantity).toBe(2);
    rerender(guarded);
    act(() => { expect(result.current.setQuantity(id, 1)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(1);
    act(() => { expect(result.current.setQuantity(id, 0)).toBeNull(); });
    expect(result.current.order.lineItems).toHaveLength(0);
  });

  it('setQuantity without stockFor is not checked', () => {
    const { result } = renderSale(guarded);
    act(() => { result.current.add(withStock({ status: 'in_stock', quantity: 1 }), traits); });
    act(() => { expect(result.current.setQuantity(result.current.order.lineItems[0].id, 5)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(5);
  });

  it('setQuantity on a missing stock record refuses as not loaded', () => {
    const { result } = renderSale(guarded, { stockFor: () => undefined });
    act(() => { result.current.add(withStock({ status: 'in_stock' }), traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 2)).toBe("Stock for Shirt · Blue hasn't loaded on this device yet. Try again in a moment."); });
  });

  it('setQuantity with preventOverselling off is not checked, even with stockFor', () => {
    const { result } = renderSale(pricing, { stockFor: () => ({ status: 'in_stock', quantity: 1 }) });
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 5)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(5);
  });

  it('a successful setQuantity clears the stock refusal it showed', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 3 }) });
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    const refusal = 'Only 3 available for Shirt · Blue';
    act(() => { expect(result.current.setQuantity(id, 4)).toBe(refusal); });
    expect(result.current.error).toBe(refusal);
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
    expect(result.current.error).toBeNull();
    expect(result.current.order.lineItems[0].quantity).toBe(2);
  });

  it('a successful setQuantity leaves an error that is not a stock refusal', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 3 }) });
    act(() => { result.current.add(entry, traits); });
    const { id } = result.current.order.lineItems[0];
    act(() => { result.current.add({ ...entry, variant: { ...entry.variant, id: 'x'.repeat(256) } }, traits); });
    const { error } = result.current;
    expect(error).toBeTypeOf('string');
    expect(error).not.toMatch(/^(Only|Stock for)/);
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
    expect(result.current.error).toBe(error);
  });
});

describe('backorder warning', () => {
  afterEach(() => { cleanup(); });

  it('warns once for each successful add past notify stock', () => {
    const { result } = renderSale(guarded);
    const shirt = withStock({ status: 'in_stock', quantity: 1, backorders: 'notify' });
    act(() => { result.current.add(shirt, traits); });
    expect(result.current.warning).toBeNull();
    expect(result.current.order.lineItems).toHaveLength(1);
    act(() => { result.current.add(shirt, traits); });
    expect(result.current.order.lineItems[0].quantity).toBe(2);
    expect(result.current.warning).toEqual({ kind: 'backorder', name: 'Shirt · Blue', seq: 1 });
    expect(result.current.error).toBeNull();
    act(() => { result.current.add(shirt, traits); });
    expect(result.current.warning).toEqual({ kind: 'backorder', name: 'Shirt · Blue', seq: 2 });
  });

  it('refuses without warning when backorders are disabled', () => {
    const { result } = renderSale(guarded);
    const shirt = withStock({ status: 'in_stock', quantity: 1, backorders: 'no' });
    act(() => { result.current.add(shirt, traits); });
    act(() => { expect(result.current.add(shirt, traits)).toBe('Only 1 available for Shirt · Blue'); });
    expect(result.current.warning).toBeNull();
  });

  it.each([[guarded, 'yes'], [pricing, 'notify']] as const)(
    'allows a silent backorder with settings %j and backorders %s', (settings, backorders) => {
      const { result } = renderSale(settings);
      const shirt = withStock({ status: 'in_stock', quantity: 1, backorders });
      act(() => { result.current.add(shirt, traits); result.current.add(shirt, traits); });
      expect(result.current.order.lineItems[0].quantity).toBe(2);
      expect(result.current.warning).toBeNull();
    },
  );

  it('warns on a raise past notify stock but not on a subsequent lowering', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 2, backorders: 'notify' }) });
    act(() => { result.current.add(entry, traits); });
    const { id, name } = result.current.order.lineItems[0];
    expect(name).toBe('Shirt · Blue');
    act(() => { expect(result.current.setQuantity(id, 3)).toBeNull(); });
    expect(result.current.order.lineItems[0].quantity).toBe(3);
    expect(result.current.warning).toEqual({ kind: 'backorder', name, seq: 1 });
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
    expect(result.current.warning?.seq).toBe(1);
  });

  it('does not warn for a rolled-back add or clear its error on a warned quantity raise', () => {
    const { result } = renderSale(guarded, { stockFor: (id) => ({ status: 'in_stock', quantity: id === entry.variant.id ? 2 : 0, backorders: 'notify' }) });
    act(() => { result.current.add(entry, traits); });
    const { id, name } = result.current.order.lineItems[0];
    const invalid = { ...entry, variant: { ...entry.variant, id: 'x'.repeat(256) } };
    const error = '"Shirt · Blue": the variant id is too long (max 255 characters)';
    act(() => { expect(result.current.add(invalid, traits)).toBe(error); });
    expect(result.current.order.lineItems).toHaveLength(1);
    expect(result.current.warning).toBeNull();
    expect(result.current.error).toBe(error);
    act(() => { expect(result.current.setQuantity(id, 3)).toBeNull(); });
    expect(result.current.warning).toEqual({ kind: 'backorder', name, seq: 1 });
    expect(result.current.error).toBe(error);
  });

  it('warns when a raise passes notify stock counted across the variant\'s other lines', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 2, backorders: 'notify' }) });
    act(() => { result.current.add(entry, traits); });
    const { id, name } = result.current.order.lineItems[0];
    act(() => { expect(result.current.setQuantity(id, 2)).toBeNull(); });
    act(() => { expect(result.current.splitLine(id)).toBeNull(); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 1]);
    expect(result.current.warning).toBeNull();
    act(() => { expect(result.current.setQuantity(result.current.order.lineItems[1].id, 2)).toBeNull(); });
    expect(result.current.warning).toEqual({ kind: 'backorder', name, seq: 1 });
  });

  it('warns when a raise passes notify stock counted across the pool', () => {
    const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: 2, backorders: 'notify', poolId: 'shirt' }) });
    act(() => { result.current.add(entry, traits); result.current.add(red, traits); });
    expect(result.current.warning).toBeNull();
    act(() => { expect(result.current.setQuantity(result.current.order.lineItems[1].id, 2)).toBeNull(); });
    expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1, 2]);
    expect(result.current.warning).toEqual({ kind: 'backorder', name: 'Shirt · Red', seq: 1 });
  });

  it('add judges notify stock from stockFor, not the entry', () => {
    for (const [entryQuantity, lookupQuantity, expectedWarning] of [
      [50, 1, { kind: 'backorder', name: 'Shirt · Blue', seq: 1 }],
      [1, 50, null],
    ] as const) {
      const shirt = withStock({ status: 'in_stock', quantity: entryQuantity, backorders: 'notify' });
      const { result } = renderSale(guarded, { stockFor: () => ({ status: 'in_stock', quantity: lookupQuantity, backorders: 'notify' }) });
      act(() => { result.current.add(shirt, traits); });
      expect(result.current.warning).toBeNull();
      act(() => { result.current.add(shirt, traits); });
      expect(result.current.order.lineItems[0].quantity).toBe(2);
      expect(result.current.warning).toEqual(expectedWarning);
    }
  });

  it('a refused add leaves an earlier warning as it was', () => {
    const notify: StockLevel = { status: 'in_stock', quantity: 1, backorders: 'notify' };
    const unavailable: StockLevel = { status: 'in_stock', quantity: 0, backorders: 'no' };
    const other = { ...entry, variant: { ...entry.variant, id: 'red', stock: unavailable } };
    const { result } = renderSale(guarded, { stockFor: (id) => id === entry.variant.id ? notify : unavailable });
    act(() => { result.current.add(entry, traits); result.current.add(entry, traits); });
    const { warning } = result.current;
    expect(warning?.seq).toBe(1);
    act(() => { expect(result.current.add(other, traits)).toBeTypeOf('string'); });
    expect(result.current.warning).toEqual(warning);
    expect(result.current.warning?.seq).toBe(1);
  });
});
