import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '../order';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { uuidv7Ms } from '../pos-order/uuidv7';
import { registerSessionCreator } from '../register/schemas';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { SALE_HAS_PAYMENT, useSale } from './use-sale';

const settings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const at = '2026-12-24T10:00:00.000Z', registerId = 'r';
let db: RxDatabase;
beforeEach(async () => {
  db = await createRxDatabase({ name: 'ids' + Math.random().toString(36).slice(2),
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), sessions: registerSessionCreator() });
  for (const id of ['s-1', 's-2']) await db.sessions.insert({ id, register_id: registerId, status: 'open', opened_at_gmt: at, counted_float_minor: 0 });
});
afterEach(async () => { cleanup(); await db.remove(); });

function mount() {
  const hook = renderHook((id: string) => useSale(settings, { registerId, cashierRef: 'cashier', capabilities: { orderCreate: 17 },
    drafts: db.drafts, orders: db.pos_orders, session: { id, sessions: db.sessions },
    onSaleCompleted: async sold => { await db.pos_orders.insert(sold); } }),
  { initialProps: 's-1', wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProviderProps(settings)}>{children}</TaxProvider> });
  const { result } = hook;
  function line(priceMinor: number) {
    act(() => { expect(result.current.addCustomLine({ name: 'Item', priceMinor })).toHaveProperty('id'); });
  }
  async function finish(): Promise<PosOrder> {
    await act(() => result.current.complete());
    expect(result.current.stage.kind, result.current.error ?? '').toBe('receipt');
    return (await db.pos_orders.findOne().exec()).toJSON();
  }
  async function park(next = false) {
    const { id } = result.current.order;
    expect(await act(() => result.current.park())).toBeNull();
    if (next) hook.rerender('s-2');
    expect(await act(() => result.current.resume(id))).toBeNull();
  }
  function take(method: 'cash' | 'external', amountMinor = 1000) {
    act(() => { expect(result.current.addTender({ method, amountMinor })).toEqual(expect.any(String)); });
    return result.current.order.payments.at(-1)!.id;
  }
  return { result, line, take, finish, park };
}
it.each([['C1', 'cash'], ['C2', 'external']] as const)('%s keeps the %s UUIDv7', async (_, method) => {
  const { line, take, finish } = mount();
  line(1000);
  const id = take(method);
  expect(uuidv7Ms(id)).not.toBeNull();
  expect((await finish()).payments[0].id).toBe(id);
});
it('C3 keeps each split payment id', async () => {
  const { line, take, finish } = mount();
  line(1000);
  const ids = [take('cash', 400), take('external', 600)];
  expect(ids[0]).not.toBe(ids[1]);
  expect((await finish()).payments.map(p => p.id)).toEqual(ids);
});
it('C5 replaces a removed entry with a fresh id', async () => {
  const { result, line, take, finish } = mount();
  line(1000);
  act(() => result.current.setTender({ method: 'cash', amountMinor: 1000 }));
  const old = result.current.order.payments[0].id;
  act(() => result.current.removeTender(old));
  expect(result.current.order.payments).toHaveLength(0);
  const id = take('cash');
  expect(id).not.toBe(old);
  expect((await finish()).payments[0].id).toBe(id);
});
it('C6 keeps the payment through parking', async () => {
  const { line, take, park, finish } = mount();
  line(1000);
  const id = take('cash');
  await park();
  expect((await finish()).payments[0].id).toBe(id);
});
it('C7 keeps the line lock and the original cash id across sessions', async () => {
  const { result, line, take, park, finish } = mount();
  line(800); line(200);
  const id = take('cash');
  await park(true);
  act(() => result.current.remove(result.current.order.lineItems[1].id));
  expect(result.current.error).toBe(SALE_HAS_PAYMENT);
  expect(await finish()).toMatchObject({ sessionId: 's-2', payments: [{ id, sessionId: 's-1', amountMinor: 1000, changeMinor: 0 }] });
});
it('C12 settles the parked entry under its original UUID', async () => {
  const { result, line, park, finish } = mount();
  line(1000);
  act(() => result.current.setTender({ method: 'external', amountMinor: 1000 }));
  const id = result.current.order.payments[0].id;
  expect(uuidv7Ms(id)).not.toBeNull();
  await park();
  act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
  expect(result.current.order.payments[0].id).toBe(id);
  expect((await finish()).payments[0].id).toBe(id);
});
it('C13 keeps entry until finalization', async () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
  builder.addLine({ productId: 'p', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
  const order = builder.getSnapshot();
  await writeOrderDraft(db.drafts, order, undefined, { enteredPayment: { paymentId: 'entry', method: 'external', amountMinor: 1000, at } });
  const { result, finish } = mount();
  expect(await act(() => result.current.resume(order.id))).toBeNull();
  act(() => { expect(result.current.settleEnteredPayment(true)).toBeNull(); });
  expect(result.current.order.payments[0].id).toBe('entry');
  expect(uuidv7Ms((await finish()).payments[0].id)).not.toBeNull();
});
