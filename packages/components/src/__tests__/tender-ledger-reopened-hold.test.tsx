import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { addRegisterSessionCollection, createOrderBuilder, createPaymentDriverRegistry, createSimulatedDriver, finalizeOrder, orderDraftSchema,
  HOLD_RELEASE_NOT_SAVED, HOLD_RELEASE_UNCONFIRMED, posOrderCollection, REGISTER_CLOSING, REOPEN_SESSION_CLOSED, reopenRefusedOrder, SALE_SAVING, SERVER_LEG_UNKNOWN, SIMULATED_PROVIDER, TaxProvider, taxProviderProps, useSale, uuidv7, type PaymentDriver, type PosOrder } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { TenderLedger } from '../sale/tender-ledger';
import { pricing } from './sale-harness';

const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'server-reader', title: 'Desk card', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const methods = [...defaultPaymentMethods(), method], settings = { ...pricing, taxRatesPpm: { default: 0 } };
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
let db: RxDatabase;
afterEach(async () => { cleanup(); await db.remove(); });

async function setup({ ordinary = false, confirmVoid = false, unsupported = false, beforeVoid, afterVoid }: {
  ordinary?: boolean; confirmVoid?: boolean; unsupported?: boolean;
} & Pick<Parameters<typeof TenderLedger>[0], 'beforeVoid' | 'afterVoid'> = {}) {
  db = await createRxDatabase({ name: `ledgerhold${uuidv7().replaceAll('-', '')}`, multiInstance: false,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
  const { drafts, orders } = await db.addCollections<{ drafts: RxCollection; orders: RxCollection<PosOrder> }>({ drafts: { schema: orderDraftSchema }, orders: posOrderCollection() });
  const sessions = await addRegisterSessionCollection(db), sessionId = 'session-a', registerId = 'register-a';
  await sessions.insert({ id: sessionId, register_id: registerId, status: 'open', opened_at_gmt: '2026-12-06T08:00:00Z', counted_float_minor: 0 });
  const reverse = vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });
  const driver: PaymentDriver = { ...createSimulatedDriver(), captureModes: ['server'], settle: vi.fn(), void: reverse };
  if (unsupported) delete driver.void;
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  const capabilities = { orderCreate: 12 }, taxContext = { pricesIncludeTax: false, getTaxRatePpm: () => 0 };
  let sale!: ReturnType<typeof useSale>;
  function Ledger() {
    sale = useSale(settings, { registerId, cashierRef: 'cashier', capabilities, orders, drafts, session: { id: sessionId, sessions } });
    return <TenderLedger sale={sale} methods={methods} drivers={drivers} confirmVoid={confirmVoid} beforeVoid={beforeVoid} afterVoid={afterVoid} />;
  }
  render(<TaxProvider {...taxProviderProps(settings)}><Ledger /><PortalHost /></TaxProvider>);
  const payment = { method: 'external' as const, methodId: method.id, amountMinor: 1000, captureMode: 'server' };
  if (ordinary) {
    act(() => { sale.addCustomLine({ name: 'Item', priceMinor: 1000 }); sale.startTender('cash'); });
    act(() => { const id = sale.addTender({ ...payment, status: 'pending' }); expect(sale.setTenderIntent(id!, 'pi_hold')).toBe(true); });
  } else {
    const builder = createOrderBuilder({ currency: 'EUR', taxContext });
    builder.addLine({ productId: 'item', name: 'Item', unitPrice: { amount: 1000, currency: 'EUR' } });
    builder.addPayment({ ...payment, id: uuidv7(), paymentIntentId: 'pi_hold' });
    const row = await orders.insert({ ...finalizeOrder(builder.getSnapshot(), { capabilities }), sessionId, syncStatus: 'rejected', error: { code: 'unknown_variant', message: 'gone' } });
    await reopenRefusedOrder(row.id, { orders, drafts, sessions, taxContext });
    await act(async () => { expect(await sale.resume(row.id)).toBeNull(); });
    act(() => { sale.startTender('cash'); });
  }
  const legId = sale.order.payments[0].id, id = (suffix: string) => `tender-leg-${legId}-${suffix}`;
  return { get sale() { return sale; }, reverse, legId, id };
}

it('L-R1: a reopened hold offers only Cancel payment and confirms at the provider', async () => {
  const { reverse, legId, id } = await setup();
  expect(screen.queryByTestId(id('unknown'))).toBeNull();
  expect(screen.queryByTestId(id('check'))).toBeNull();
  expect(screen.getByTestId(id('held-void')).textContent).toBe('Cancel payment');
  await press(id('held-void'));
  expect(reverse.mock.calls).toEqual([[{ legId, providerRefs: { paymentIntentId: 'pi_hold' }, amountMinor: 1000, currency: 'EUR' }]]);
  expect(screen.getByTestId(id('status')).textContent).toBe('Cancelled');
});

it.each([false, true].flatMap(ordinary => ['already_captured', 'payment_recorded'].map(reason => ({ ordinary, reason }))))(
  'L-R2: $reason asks for a manager (ordinary: $ordinary)', async ({ ordinary, reason }) => {
    const { reverse, id } = await setup({ ordinary });
    reverse.mockResolvedValueOnce({ ok: false, reason });
    await press(id('held-void'));
    expect(screen.getByTestId(id('held-error')).textContent).toBe("This card payment was already taken, so it can't be cancelled here. Ask a manager.");
  });

it('L-R3: a thrown cancel shows the reader error under the reopened leg', async () => {
  const { reverse, id } = await setup();
  reverse.mockRejectedValueOnce(new Error('offline'));
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: offline");
});

it('L-R4: the ordinary cancel question waits for confirmation', async () => {
  const { reverse, id } = await setup({ confirmVoid: true });
  await press(id('held-void'));
  expect(screen.getByTestId('tender-leg-void-dialog').textContent).toContain('Void €10.00 on Desk card');
  expect(reverse).not.toHaveBeenCalled();
  await press('tender-leg-void-dialog-confirm');
  expect(reverse).toHaveBeenCalledOnce();
  expect(screen.getByTestId(id('status')).textContent).toBe('Cancelled');
});

it('L-R5: a driver without void reports unsupported without calling the sale', async () => {
  const { sale, id } = await setup({ unsupported: true }), cancel = vi.spyOn(sale, 'cancelReopenedHold');
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: void_unsupported");
  expect(cancel).not.toHaveBeenCalled();
  expect(screen.queryByTestId(id('release'))).toBeNull();
});

it('L-R6: an unknown hold releases through the confirm naming the intent', async () => {
  const beforeVoid = vi.fn().mockReturnValue(true), afterVoid = vi.fn();
  const ledger = await setup({ beforeVoid, afterVoid }), { reverse, id } = ledger;
  const leg = ledger.sale.order.payments[0];
  reverse.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe(SERVER_LEG_UNKNOWN);
  expect(screen.getByTestId(id('release')).textContent).toBe('Release payment');
  const barred = ledger.sale.order.payments[0];
  await press(id('release'));
  expect(screen.getByTestId('tender-leg-release-dialog').textContent).toContain('The store has no record of card payment pi_hold.');
  await press('tender-leg-release-dialog-confirm');
  expect(screen.getByTestId(id('status')).textContent).toBe('Cancelled');
  expect(reverse).toHaveBeenCalledOnce();
  expect(afterVoid.mock.calls).toEqual([[leg, false], [barred, true]]);
});

it('L-R7: dismissing the release confirm keeps the hold', async () => {
  const ledger = await setup(), { reverse, id } = ledger;
  reverse.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
  await press(id('held-void'));
  await press(id('release'));
  const release = vi.spyOn(ledger.sale, 'releaseReopenedHold');
  await press('tender-leg-release-dialog-cancel');
  expect(release).not.toHaveBeenCalled();
  expect(screen.getByTestId(id('status')).textContent).not.toBe('Cancelled');
});

it.each([false, true])('L-R8: declined explains the risk and offers no release (ordinary: %s)', async ordinary => {
  const { reverse, id } = await setup({ ordinary });
  reverse.mockResolvedValueOnce({ ok: false, reason: 'declined' });
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe('The card provider declined the cancel, so this card payment may still be held. Check it with the card provider before you take payment again.');
  expect(screen.queryByTestId(id('release'))).toBeNull();
});

it('L-R9: a busy reader does not offer release', async () => {
  const { reverse, id } = await setup();
  reverse.mockResolvedValueOnce({ ok: false, reason: 'reader_busy' });
  await press(id('held-void'));
  expect(screen.queryByTestId(id('release'))).toBeNull();
});

it('L-R10: a host veto on release keeps the hold', async () => {
  const beforeVoid = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
  const ledger = await setup({ beforeVoid, afterVoid: vi.fn() }), { reverse, id } = ledger;
  reverse.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
  await press(id('held-void'));
  await press(id('release'));
  const release = vi.spyOn(ledger.sale, 'releaseReopenedHold');
  await press('tender-leg-release-dialog-confirm');
  expect(beforeVoid).toHaveBeenCalledTimes(2);
  expect(release).not.toHaveBeenCalled();
  expect(screen.getByTestId(id('status')).textContent).not.toBe('Cancelled');
});

it.each([HOLD_RELEASE_NOT_SAVED, REGISTER_CLOSING, SALE_SAVING])('L-R11: a refused release (%s) keeps Release payment for another press', async error => {
  const afterVoid = vi.fn();
  const ledger = await setup({ afterVoid }), { reverse, id } = ledger;
  reverse.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
  await press(id('held-void'));
  await press(id('release'));
  const release = vi.spyOn(ledger.sale, 'releaseReopenedHold').mockResolvedValueOnce({ outcome: 'refused', error });
  await press('tender-leg-release-dialog-confirm');
  expect(release).toHaveBeenCalledOnce();
  expect(screen.getByTestId(id('release')).textContent).toBe('Release payment');
  expect(screen.getByTestId(id('held-error')).textContent).toBe(SERVER_LEG_UNKNOWN);
  expect(screen.queryByTestId('tender-leg-release-dialog-confirm')).toBeNull();
  expect(screen.getByTestId(id('status')).textContent).not.toBe('Cancelled');
  expect(afterVoid.mock.lastCall?.[1]).toBe(false);
  await press(id('release'));
  await press('tender-leg-release-dialog-confirm');
  expect(screen.getByTestId(id('status')).textContent).toBe('Cancelled');
  expect(release).toHaveBeenCalledTimes(2);
});

it.each([HOLD_RELEASE_UNCONFIRMED, REOPEN_SESSION_CLOSED, 'leg_locked'])('L-R12: a refusal that cannot succeed on another press (%s) sends the cashier back to Cancel payment', async error => {
  const afterVoid = vi.fn();
  const ledger = await setup({ afterVoid }), { reverse, id } = ledger;
  reverse.mockResolvedValueOnce({ ok: false, reason: 'unknown_payment' });
  await press(id('held-void'));
  await press(id('release'));
  vi.spyOn(ledger.sale, 'releaseReopenedHold').mockResolvedValueOnce({ outcome: 'refused', error });
  await press('tender-leg-release-dialog-confirm');
  expect(screen.queryByTestId(id('release'))).toBeNull();
  expect(screen.getByTestId(id('held-void')).textContent).toBe('Cancel payment');
  expect(screen.getByTestId(id('status')).textContent).not.toBe('Cancelled');
});

it('L-R13: a reopened hold that reaches the receipt offers no Cancel payment', async () => {
  const ledger = await setup(), { id } = ledger;
  expect(screen.getByTestId(id('held-void'))).toBeTruthy();
  await act(async () => { await ledger.sale.complete(); });
  expect(ledger.sale.stage.kind).toBe('receipt');
  expect(screen.queryByTestId(id('held-void'))).toBeNull();
  expect(screen.queryAllByRole('button', { name: 'Cancel payment' })).toHaveLength(0);
});
