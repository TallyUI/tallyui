import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { StoreSettings } from '@tallyui/core';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createOrderBuilder, orderDraftSchema } from '../order';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { posOrderCollection } from '../pos-order/schema';
import type { PosOrder } from '../pos-order/types';
import { closureSchema, registerSessionCreator } from '../register/schemas';
import type { ClosureCollection, RegisterSessionCollection } from '../register/session-store';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { useSale } from './use-sale';

const currency = 'EUR', registerId = 'register-a', sessionId = 'session-a', capabilities = { orderCreate: 12, cashRounding: true };
const rate = { label: 'VAT', priority: 1, compound: false, shipping: true };
const settings: StoreSettings = { currency, pricesIncludeTax: false, taxRatesPpm: { default: 100000, reduced: 50000 },
  taxClassSlugs: ['standard', 'reduced'], shippingTaxClass: 'inherit', taxRounding: { granularity: 'woocommerce', roundAtSubtotal: false },
  taxRates: { standard: [{ ...rate, id: 1, code: 'VAT-S', rate: '10.0000' }], reduced: [{ ...rate, id: 2, code: 'VAT-R', rate: '5.0000' }] } };
const taxContext = createTaxContext(taxProviderProps(settings));

let db: RxDatabase<{ pos_orders: RxCollection<PosOrder>; order_drafts: RxCollection; register_sessions: RegisterSessionCollection; closures: ClosureCollection }>;
beforeEach(async () => {
  db = await createRxDatabase({ name: `paybackshipping${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_orders: posOrderCollection(), order_drafts: { schema: orderDraftSchema },
    register_sessions: registerSessionCreator(), closures: { schema: closureSchema } });
  await db.register_sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-05T08:00:00Z', counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); await db.remove(); });

it('LT23: a gone standard item taken off a reopened sale gives back its price, its tax and the tax inherited shipping no longer has', async () => {
  const builder = createOrderBuilder({ currency, taxContext });
  builder.addLine({ productId: 'gone', variantId: 'gone', name: 'Gone', unitPrice: { amount: 1000, currency } });
  builder.addLine({ productId: 'kept', variantId: 'kept', name: 'Kept', taxClass: 'reduced', unitPrice: { amount: 2000, currency } });
  builder.addShipping({ name: 'Post', amountMinor: 1000 });
  expect(builder.getSnapshot().totalMinor).toBe(4300);
  builder.addPayment({ sessionId, method: 'cash', amountMinor: 4300 });
  const row: PosOrder = { ...finalizeOrder(builder.getSnapshot(), { capabilities, registerId }), sessionId, syncStatus: 'rejected',
    error: { code: 'unknown_variant', message: 'x' } };
  await db.pos_orders.insert(row);
  const id = await reopenRefusedOrder(row.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions, closures: db.closures,
    variantGone: (productId: string) => productId === 'gone', taxClassOf: (productId: string) => productId === 'kept' ? 'reduced' : 'standard', capabilities, taxContext });

  const { result } = renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier', capabilities, drafts: db.order_drafts,
    session: { id: sessionId, sessions: db.register_sessions }, onSaleCompleted: async (order) => { await db.pos_orders.insert(order); } }),
  { wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  await act(async () => { expect(await result.current.resume(id)).toBeNull(); });
  expect(result.current.order.totalMinor).toBe(4300);

  act(() => { result.current.remove(result.current.order.lineItems.find((line) => line.productId === 'gone')!.id); });
  expect(result.current.error).toBeNull();
  expect(result.current.order).toMatchObject({ taxMinor: 150, totalMinor: 3150 });

  await act(async () => { await result.current.complete(); });
  expect(result.current.error).toBeNull();
  const [stored] = await db.pos_orders.find({ selector: { syncStatus: 'pending' } }).exec();
  expect(stored.toJSON()).toMatchObject({ totalMinor: 3150, refundDueMinor: 1150,
    payments: [{ method: 'cash', amountMinor: 3150, paidBackMinor: 1150, paidBackKind: 'cash_returned' }] });
});
