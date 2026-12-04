import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { taxProviderProps } from '../store-settings';
import { createTaxContext, TaxProvider } from '../tax';
import { SERVER_LEG_BEFORE_UPDATE, useSale } from './use-sale';

const localId = '1733300000000-3';
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const tender = { method: 'external', captureMode: 'server', status: 'captured', amountMinor: 500 } as const;
let db: RxDatabase<{ pos_drafts: RxCollection; pos_orders: RxCollection<PosOrder> }>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `legacycard${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
});

afterEach(async () => { cleanup(); await db.remove(); });

function Wrapper({ children }: { children: ReactNode }) {
  return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
}

function renderSale(version = 12) {
  return renderHook((orderCreate: number) => useSale(pricing, { registerId: 'reg', cashierRef: 'cashier', drafts: db.pos_drafts,
    capabilities: { orderCreate }, onSaleCompleted: async order => { await db.pos_orders.insert(order); },
  }), { wrapper: Wrapper, initialProps: version });
}

async function resumeLegacy(locked?: true) {
  const builder = createOrderBuilder({ currency: pricing.currency, taxContext: createTaxContext(taxProviderProps(pricing)) });
  builder.addLine({ productId: 'custom:shirt', custom: true, name: 'Shirt', unitPrice: { amount: 500, currency: 'EUR' } });
  builder.addPayment({ ...tender, id: localId, ...(locked ? { locked } : {}) });
  const draft = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, draft);
  const hook = renderSale();
  await act(async () => { expect(await hook.result.current.resume(draft.id)).toBeNull(); });
  return hook;
}

it('LR1 refuses to complete a legacy server leg without storing an order', async () => {
  const { result } = await resumeLegacy();
  await act(() => result.current.complete());
  expect(result.current.error).toBe(SERVER_LEG_BEFORE_UPDATE);
  expect(result.current.saving).toBe(false);
  expect(await db.pos_orders.find().exec()).toHaveLength(0);
});

it('LR2 voids the legacy leg in place and restores the balance due', async () => {
  const { result } = await resumeLegacy();
  await act(() => result.current.complete());
  expect(result.current.voidRefusal(localId)).toBeUndefined();
  act(() => { expect(result.current.voidTender(localId)).toBe(true); });
  expect(result.current.order.payments).toMatchObject([{ id: localId, status: 'voided' }]);
  expect(result.current.order.balanceDueMinor).toBe(500);
  expect(result.current.error).toBeNull();
});

it('LR3 stores only the replacement server leg under its collected UUID', async () => {
  const { result } = await resumeLegacy();
  act(() => { expect(result.current.voidTender(localId)).toBe(true); });
  act(() => { result.current.addTender({ ...tender, amountMinor: result.current.order.balanceDueMinor }); });
  const replacement = result.current.order.payments.find(payment => payment.id !== localId)!;
  expect(replacement.id).toMatch(uuid7);
  await act(() => result.current.complete());
  const orders = await db.pos_orders.find().exec();
  expect(orders).toHaveLength(1);
  expect(orders[0].toJSON().payments.map(payment => payment.id)).toEqual([replacement.id]);
});

it('LR4 refuses to void a captured UUID server leg and completes with its id', async () => {
  const { result } = renderSale();
  act(() => { result.current.addCustomLine({ name: 'Shirt', priceMinor: 500 }); });
  act(() => { result.current.addTender(tender); });
  const { id } = result.current.order.payments[0];
  expect(id).toMatch(uuid7);
  expect(result.current.voidRefusal(id)).toBe('not_voidable');
  act(() => { expect(result.current.voidTender(id)).toBe(false); });
  await act(() => result.current.complete());
  const stored = (await db.pos_orders.findOne().exec())!.toJSON();
  expect(stored.payments.map(payment => payment.id)).toEqual([id]);
});

it('LR5 keeps the locked refusal for a parked legacy leg', async () => {
  const { result } = await resumeLegacy(true);
  expect(result.current.voidRefusal(localId)).toBe('leg_locked');
});
