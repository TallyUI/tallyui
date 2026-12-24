import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  createOrderBuilder, createPaymentDriverRegistry, createTaxContext, orderDraftSchema, PaymentStateUnknownError,
  posOrderCollection, TaxProvider, taxProviderProps, useSale, uuidv7, writeOrderDraft, type Payment, type PaymentDriver,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { TenderLedger } from '../sale/tender-ledger';

const pricing = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
const taxContext = createTaxContext(taxProviderProps(pricing));
const at = '2026-12-17T10:00:00.000Z';
const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: 'stripe_terminal', hardware: null } };
const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
const pending = (): Payment => ({ id: uuidv7(), method: 'external', methodId: 'card', captureMode: 'server', status: 'pending', amountMinor: 1000 });
const timing = { timeout: 20_000 };
let db: RxDatabase;
let sale: ReturnType<typeof useSale>;

beforeEach(async () => {
  db = await createRxDatabase({ name: `restart${uuidv7().replaceAll('-', '')}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection() });
  settle.mockReset();
});
afterEach(async () => { cleanup(); await db.remove(); });

async function mount(leg: Payment) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment(leg);
  const order = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, order, undefined, { live: { sessionId: 's1', registerId: 'register-1', at } });
  const driver: PaymentDriver = {
    provider: 'stripe_terminal', captureModes: ['server'], capabilities: { discovery: 'harness', cancel: 'app', refund: false, lookup: true },
    availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} }, collect: vi.fn(), settle,
  };
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  function Inner() {
    sale = useSale(pricing, { registerId: 'register-1', cashierRef: 'cashier', capabilities: { orderCreate: 12 }, drafts: db.pos_drafts, orders: db.pos_orders, autosave: false,
      session: { id: 's1', sessions: {} as never }, restartLookup: { drivers, methods: [method] } });
    return <TenderLedger sale={sale} methods={[method]} drivers={drivers} />;
  }
  render(<><TaxProvider {...taxProviderProps(pricing)}><Inner /></TaxProvider><PortalHost /></>);
  await act(async () => { expect(await sale.resume(order.id)).toBeNull(); });
  act(() => sale.startTender('cash'));
}

const press = async (testId: string) => { await act(async () => { fireEvent.click(screen.getByTestId(testId)); }); };
async function lookupPending() {
  const leg = pending();
  settle.mockRejectedValueOnce(new Error('offline'));
  await mount(leg);
  expect(sale.restartRelease(leg.id)).toBe('lookup_first');
  return leg;
}

it('R1: finding a pending intent shows an ordinary held leg without a void error', timing, async () => {
  const leg = await lookupPending();
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9'));
  await press(`tender-leg-${leg.id}-restart-check`);
  expect(screen.queryByTestId(`tender-leg-${leg.id}-held-error`)).toBeNull();
  expect(document.body.textContent).not.toContain('restart_lookup_retry');
  expect(screen.getByTestId(`tender-leg-${leg.id}-uncheckable`).textContent).toBe("This till can't cancel this card payment. Check it before you do anything else.");
  expect(sale.restartRelease(leg.id)).toBeNull();
});

it('R2: a pending card not found by the store can be released as no charge found', timing, async () => {
  const leg = await lookupPending();
  settle.mockRejectedValueOnce(new PaymentStateUnknownError(undefined, false, true));
  await press(`tender-leg-${leg.id}-restart-check`);
  expect(sale.restartRelease(leg.id)).toBe('no_charge_found');
  expect(screen.queryByTestId(`tender-leg-${leg.id}-restart-lookup-retry`)).toBeNull();
  await press(`tender-leg-${leg.id}-restart-release`);
  await press('restart-release-dialog-tick');
  await press('restart-release-dialog-confirm');
  expect(sale.order.payments[0].status).toBe('voided');
});

it('R3: a captured card not found by the store switches from Check to Release', timing, async () => {
  const leg: Payment = { ...pending(), status: 'captured', takenAt: at, sessionId: 's1' };
  await mount(leg);
  expect(sale.restartRelease(leg.id)).toBe('lookup_first');
  expect(screen.queryByTestId(`tender-leg-${leg.id}-restart-release`)).toBeNull();
  settle.mockRejectedValueOnce(new PaymentStateUnknownError(undefined, false, true));
  await press(`tender-leg-${leg.id}-restart-check`);
  expect(sale.restartRelease(leg.id)).toBe('store_cannot_find');
  expect(screen.queryByTestId(`tender-leg-${leg.id}-restart-check`)).toBeNull();
  await press(`tender-leg-${leg.id}-restart-release`);
  await press('restart-release-dialog-tick');
  await press('restart-release-dialog-confirm');
  expect(sale.order.payments[0].status).toBe('voided');
});

it('R4: checking the ordinary held leg again does not show a void error', timing, async () => {
  const leg = await lookupPending();
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9'));
  await press(`tender-leg-${leg.id}-restart-check`);
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_9'));
  await press(`tender-leg-${leg.id}-check`);
  expect(settle).toHaveBeenCalledTimes(3);
  expect(screen.queryByTestId(`tender-leg-${leg.id}-held-error`)).toBeNull();
});
