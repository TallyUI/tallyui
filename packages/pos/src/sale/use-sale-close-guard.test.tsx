// #3326: a close refuses the sales of its own database. Another cashier's database on this device can share the register id.
import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import type { StoreSettings } from '@tallyui/core';
import { orderDraftSchema } from '../order';
import { posOrderCollection } from '../pos-order';
import type { PosOrder } from '../pos-order/types';
import { closingByRegister } from '../register/closing';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { REGISTER_CLOSING, useSale } from './use-sale';

const registerId = 'register-1';
const settings: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
let own: RxDatabase, other: RxDatabase;
const onSaleCompleted = vi.fn(async (_order: PosOrder) => {});

async function database() {
  const db: RxDatabase = await createRxDatabase({
    name: `saleguard${Math.random().toString(36).slice(2)}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false,
  });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  return db;
}
beforeEach(async () => { own = await database(); other = await database(); onSaleCompleted.mockClear(); });
afterEach(async () => { cleanup(); closingByRegister.delete(registerId); await own.remove(); await other.remove(); });

const closeIn = (db: RxDatabase) => closingByRegister.set(registerId, new Map([[db, new Promise(() => {}) as never]]));
/** A sale of 1.00 in the cart, with the given `orders` option. */
function sale(orders: Pick<Parameters<typeof useSale>[1], 'orders'>) {
  const { result } = renderHook(() => useSale(settings, { registerId, cashierRef: 'cashier', drafts: own.pos_drafts, autosave: false, capabilities: { orderCreate: 5 }, onSaleCompleted, ...orders }), {
    wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider>,
  });
  act(() => { result.current.addCustomLine({ name: 'Pen', priceMinor: 100 }); });
  return result;
}
type Sale = ReturnType<typeof sale>;
const takeCash = (result: Sale) => {
  act(() => { result.current.startTender('cash'); });
  act(() => { expect(result.current.addTender({ method: 'cash', amountMinor: 100 })).toEqual(expect.any(String)); });
};
const complete = (result: Sale) => act(() => result.current.complete());
async function refused(result: Sale) {
  takeCash(result);
  await complete(result);
  expect(result.current.error).toBe(REGISTER_CLOSING);
  expect(result.current.stage.kind).toBe('tender');
  expect(onSaleCompleted).not.toHaveBeenCalled();
}
/** Parks and opens again a sale, which a close of its own database refuses too. */
async function parkAndResume(result: Sale) {
  const { id } = result.current.order;
  expect(await act(() => result.current.park())).toBeNull();
  expect(await act(() => result.current.resume(id))).toBeNull();
  expect(result.current.order.id).toBe(id);
}

it("S1: a close in another database lets the sale be parked, resumed, paid in cash and completed", async () => {
  closeIn(other);
  const result = sale({ orders: own.pos_orders });
  await parkAndResume(result);
  takeCash(result);
  await complete(result);
  expect(result.current.error).toBeNull();
  expect(result.current.stage.kind).toBe('receipt');
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(onSaleCompleted.mock.calls[0][0]).toMatchObject({ registerId, payments: [{ method: 'cash', amountMinor: 100 }] });
});

// Starting the tender was never refused by a close; completing, parking and resuming are.
it('S2: a close in its own database refuses to complete, park and resume the sale, until the close ends', async () => {
  const result = sale({ orders: own.pos_orders });
  closeIn(own);
  expect(await act(() => result.current.park())).toBe(REGISTER_CLOSING);
  expect(await act(() => result.current.resume('any'))).toBe(REGISTER_CLOSING);
  await refused(result);
  closingByRegister.delete(registerId);
  await complete(result);
  expect(result.current.stage.kind).toBe('receipt');
});

it.each([['null', { orders: null }], ['left out', {}]] as const)('S3: with orders %s, a close in any database refuses the sale', async (_name, orders) => {
  const result = sale(orders);
  closeIn(other);
  expect(await act(() => result.current.park())).toBe(REGISTER_CLOSING);
  await refused(result);
});
