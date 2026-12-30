import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import {
  addPosOrderCollection, addRegisterSessionCollection, cashMovementSchema, cashReturnId, closeSession, closureSchema, createOrderBuilder, createTaxContext,
  EARLIER_CASH_OTHER_REGISTER, ensureRegister, openSession, orderDraftSchema, TaxProvider, taxProviderProps, useRegisterSession, useSale, uuidv7,
  writeClosure, writeOrderDraft, type EarlierCash,
} from '@tallyui/pos';
import { Tender } from '../sale/tender';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const here = 'register', storeKey = 'store';
const note = "This cash was taken in another session. If that session's close counted it, giving it back is recorded as paid out in this one.";
let db: RxDatabase, sale: ReturnType<typeof useSale>, a: string, b: string;
const open = async () => (await openSession(db.register_sessions, {
  registerId: here, storeKey, expectedFloatMinor: 10000, countedFloatMinor: 10000, openedBy: '7', businessDay: { year: 2026, month: 9, day: 16 },
})).id;
const movements = () => db.cash_movements.find().exec();
beforeEach(async () => {
  db = await createRxDatabase({ name: 'nosessionui' + uuidv7().replaceAll('-', ''), multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  await db.addCollections({ cash_movements: { schema: cashMovementSchema }, closures: { schema: closureSchema }, pos_drafts: { schema: orderDraftSchema } });
  await addPosOrderCollection(db);
  await addRegisterSessionCollection(db);
  await ensureRegister(db.register_sessions, 'web');
  a = await open();
});
afterEach(async () => { cleanup(); await db.remove(); });

/** A 4.00 sale with 5.00 of cash taken on `takenOn` with no session known, open in the tender pane of session b. */
async function start({ takenOn = here, named = false, confirmVoid = false }) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(pricing)) });
  builder.addLine({ productId: 'coffee', name: 'Coffee', unitPrice: { amount: 400, currency: 'EUR' } });
  const id = builder.addPayment({ method: 'cash', amountMinor: 500, status: 'captured', takenAt: new Date().toISOString(), noSessionRegisterId: takenOn });
  const order = builder.getSnapshot();
  if (named) await writeOrderDraft(db.pos_drafts, order);
  const session = await closeSession(db.register_sessions, a, { counted: { cash: 10000 } });
  const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey, session, counted: 10000, otherTenders: {},
    movements: [], orders: [], drafts: await db.pos_drafts.find().exec(), softwareVersion: '1.0.0' });
  expect((closure.breakdowns.taken_outside_session as { payment_id: string }[] | undefined ?? []).map((row) => row.payment_id)).toEqual(named ? [id] : []);
  if (!named) await writeOrderDraft(db.pos_drafts, order);
  b = await open();
  const { actions } = renderHook(() => useRegisterSession({
    sessions: db.register_sessions, movements: db.cash_movements, closures: db.closures, orders: db.pos_orders,
    register: db.register_sessions, storeKey, registerId: here, enabled: true, actor: { id: '7', name: 'Pat' },
    timezone: 'UTC', softwareVersion: '1.0.0', tenderInProgress: false, drafts: null, liveSale: null,
  })).result.current;
  const record = vi.fn<EarlierCash['returnEarlierCash']>(actions.returnEarlierCash), earlierCash = { ...actions, returnEarlierCash: record };
  function Checkout() {
    sale = useSale(pricing, { registerId: here, cashierRef: 'cashier@store.test', capabilities: { orderCreate: 12 }, drafts: db.pos_drafts,
      autosave: false, session: { id: b, sessions: db.register_sessions }, earlierCash });
    return <Tender sale={sale} offline confirmVoid={confirmVoid} />;
  }
  render(<TaxProvider {...taxProviderProps(pricing)}><Checkout /><PortalHost /></TaxProvider>);
  expect(await act(() => sale.resume(order.id))).toBeNull();
  act(() => sale.startTender('cash'));
  return { id, record, cancel: () => act(async () => { fireEvent.click(screen.getByTestId(`tender-leg-${id}-void`)); }) };
}
const noQuestion = () => {
  expect(screen.queryByTestId('tender-leg-void-dialog')).toBeNull();
  expect(screen.queryByText(note)).toBeNull();
};

it('NC40 named cash asks the question in the tender pane, then records the pay-out', async () => {
  const { id, cancel } = await start({ named: true, confirmVoid: true });
  expect(screen.getByTestId(`tender-leg-${id}-earlier-cash`).textContent).toBe(note);
  await cancel();
  // The cash to hand back, 4.00 of the 5.00: an ordinary cancel names the payment's own amount.
  expect(screen.getByTestId('tender-leg-void-dialog').textContent).toContain(`Return ${formatMoney({ amount: 400, currency: 'EUR' })} cash to the customer`);
  expect(await movements()).toEqual([]);
  expect(sale.order.payments[0].status).toBe('captured');
  await act(async () => { fireEvent.click(screen.getByTestId('tender-leg-void-dialog-confirm')); });
  await waitFor(() => expect(sale.order.payments[0].status).toBe('voided'));
  expect(await movements()).toMatchObject([{ id: cashReturnId(id, 0), type: 'paid_out', session_id: b, amountMinor: 400 }]);
});

it('NC41 cash that no closing report names voids at once with no question', async () => {
  const { id, record, cancel } = await start({});
  await waitFor(() => expect(sale.voidRefusal(id)).toBeUndefined());
  noQuestion();
  await cancel();
  noQuestion();
  expect(sale.order.payments[0].status).toBe('voided');
  expect(record).not.toHaveBeenCalled();
  expect(await movements()).toEqual([]);
});

it('NC42 cash of another register that no closing report names shows its sentence at once with no question', async () => {
  const { id, record, cancel } = await start({ takenOn: 'other' });
  await waitFor(() => expect(sale.voidRefusal(id)).toBe('other_register'));
  noQuestion();
  await cancel();
  expect(screen.getByText(EARLIER_CASH_OTHER_REGISTER)).toBeTruthy();
  noQuestion();
  expect(sale.order.payments[0].status).toBe('captured');
  expect(record).not.toHaveBeenCalled();
  expect(await movements()).toEqual([]);
});
