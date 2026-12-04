import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StockLevel } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { createOrderBuilder, orderDraftSchema } from '../order';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { uuidv7 } from '../pos-order/uuidv7';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import { addEntryToCart } from './cart';
import { catalogueEntries } from './catalogue';
import { useSale } from './use-sale';

const traits = medusaConnector.traits.product;
const [entry] = catalogueEntries([{
  id: 'shirt', title: 'Shirt', status: 'published', variants: [
    { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount: 12, currency_code: 'eur' }] },
    { id: 'red', title: 'Red', sku: 'RED', prices: [{ amount: 12, currency_code: 'eur' }] },
  ],
}], traits);
const red = { ...entry, variant: { ...entry.variant, id: 'red', title: 'Red', sku: 'RED' } };
const withStock = (stock: StockLevel) => ({ ...entry, variant: { ...entry.variant, stock } });
const currency = 'EUR', capabilities = { orderCreate: 12 };
const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 200000 } };
const guarded = { currency, pricesIncludeTax: false, taxRatesPpm: taxProps.ratesPpm, preventOverselling: true };
const taxContext = createTaxContext(taxProps);
let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `reopenedpool${uuidv7().replaceAll('-', '')}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator() });
});
afterEach(async () => { cleanup(); await db.remove(); });

async function resumeRefused(item: typeof entry, stockPoolOf?: () => string) {
  const builder = createOrderBuilder({ currency, taxContext });
  addEntryToCart(builder, item, traits, currency);
  builder.addPayment({ method: 'cash', amountMinor: builder.getSnapshot().totalMinor });
  const order = finalizeOrder(builder.getSnapshot(), { capabilities });
  await db.pos_orders.insert({ ...order, payments: [], syncStatus: 'rejected', error: { code: 'total_mismatch', message: 'x' } });
  const id = await reopenRefusedOrder(order.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions,
    taxContext, stockPoolOf });
  function Wrapper({ children }: { children: ReactNode }) {
    return <TaxProvider {...taxProps}>{children}</TaxProvider>;
  }
  const { result } = renderHook(() => useSale(guarded, { registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities,
    drafts: db.order_drafts, stockFor: (variantId) => variantId === 'blue' ? undefined : { status: 'in_stock', quantity: 1, poolId: 'shirt' } }),
  { wrapper: Wrapper });
  await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
  return result;
}

it("a reopened line's pool counts when its sibling is added", async () => {
  const result = await resumeRefused(entry, () => 'shirt');
  act(() => { expect(result.current.add(red, traits)).toBe('Only 1 available for Shirt · Red'); });
  expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1]);

  // Without the catalogue lookup the reopened blue line is missed: this is the overselling gap.
  const withoutPool = await resumeRefused(entry);
  act(() => { expect(withoutPool.current.add(red, traits)).toEqual({ lineId: expect.any(String) }); });
});

it('a reopened line counts when a sibling from its pool is added', async () => {
  const result = await resumeRefused(red, () => 'shirt');
  const blue = withStock({ status: 'in_stock', quantity: 1, poolId: 'shirt' });
  act(() => { expect(result.current.add(blue, traits)).toBe('Only 1 available for Shirt · Blue'); });
  expect(result.current.order.lineItems.map((line) => line.quantity)).toEqual([1]);
});
