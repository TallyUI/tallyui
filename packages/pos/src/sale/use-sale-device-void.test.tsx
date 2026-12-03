import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paymentMethodOf } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { orderDraftSchema } from '../order';
import { createSimulatedDriver } from '../payment-driver/simulated-driver';
import { posOrderCollection, type PosOrder } from '../pos-order';
import { PAYLOAD_STRING_MAX } from '../pos-order/command';
import { finalizeOrder } from '../pos-order/finalize';
import { reopenRefusedOrder } from '../pos-order/reopen';
import { uuidv7 } from '../pos-order/uuidv7';
import { registerSessionCreator } from '../register/schemas';
import type { RegisterSessionCollection } from '../register/session-store';
import { createTaxContext, TaxProvider } from '../tax';
import type { PaymentLegStatus } from '../tender/payment-legs';
import { catalogueEntries } from './catalogue';
import { CARD_PAYMENT_ON_READER, PAYMENT_TAKEN, useSale } from './use-sale';

const currency = 'GBP', capabilities = { orderCreate: 12 };
const taxProps = { pricesIncludeTax: false, ratesPpm: { default: 0 } };
const [shirt] = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency });
const reader = { ...paymentMethodOf('external'), id: 'reader', capture: { mode: 'device', provider: 'simulated', hardware: null } } as const;

function renderSale(drafts?: RxCollection, empty = false) {
  const { result } = renderHook(() => useSale({ currency }, { registerId: 'reg', cashierRef: 'cashier', capabilities, drafts }), {
    wrapper: ({ children }: { children: ReactNode }) => <TaxProvider {...taxProps}>{children}</TaxProvider>,
  });
  if (!empty) act(() => { result.current.add(shirt, traits); });
  return result;
}
type Sale = ReturnType<typeof renderSale>;
afterEach(cleanup);

function addLeg(sale: Sale, status: PaymentLegStatus, captureMode?: string, dropped = false) {
  act(() => {
    const id = sale.current.addTender({ method: 'external', methodId: 'reader', amountMinor: 1000, status: 'pending',
      ...(captureMode ? { captureMode } : {}), ...(dropped ? { reference: 'x'.repeat(PAYLOAD_STRING_MAX + 1) } : {}) });
    expect(id).toEqual(expect.any(String));
    if (status === 'voided') {
      expect(sale.current.voidRefusal(id!)).toBeUndefined();
      expect(sale.current.voidTender(id!)).toBe(true);
    } else if (status !== 'pending') expect(sale.current.setTenderStatus(id!, status)).toBe(true);
  });
  expect(sale.current.order.payments[0].status).toBe(status);
  if (dropped) expect(sale.current.order.payments[0]).not.toHaveProperty('reference');
}

function checkVoid(sale: Sale, refusal?: 'not_voidable' | 'leg_locked') {
  const [leg] = sale.current.order.payments, before = { ...leg }, error = sale.current.error;
  expect(sale.current.voidRefusal(leg.id)).toBe(refusal);
  act(() => { expect(sale.current.voidTender(leg.id)).toBe(refusal === undefined); });
  if (refusal) {
    expect(sale.current.order.payments).toStrictEqual([before]);
    expect(sale.current.error).toBe(error);
  } else expect(sale.current.order.payments[0]).toMatchObject({ id: leg.id, status: 'voided' });
}

function remove(sale: Sale, error: string | null, kept: boolean) {
  const [leg] = sale.current.order.payments, before = { ...leg };
  act(() => sale.current.removeTender(leg.id));
  expect(sale.current.order.payments).toStrictEqual(kept ? [before] : []);
  expect(sale.current.error).toBe(error);
}

function cancel(sale: Sale) {
  const [leg] = sale.current.order.payments;
  act(() => sale.current.cancelTender());
  return sale.current.order.payments.some(payment => payment.id === leg.id);
}

it.each([
  ['T-M-pend', 'pending', undefined, null], ['T-M-auth', 'authorized', undefined, null], ['T-M-capt', 'captured', undefined, PAYMENT_TAKEN],
  ['T-cash', 'captured', undefined, PAYMENT_TAKEN], ['T-D-pend', 'pending', 'device', CARD_PAYMENT_ON_READER],
  ['T-D-auth', 'authorized', 'device', CARD_PAYMENT_ON_READER], ['T-D-capt', 'captured', 'device', PAYMENT_TAKEN],
  ['T-G-auth', 'authorized', 'gateway', CARD_PAYMENT_ON_READER], ['T-D-dropped-ref', 'captured', 'device', PAYMENT_TAKEN],
] as const)('%s', (name, status, mode, removeError) => {
  function setup() {
    const sale = renderSale();
    if (name === 'T-cash') act(() => { sale.current.addTender({ method: 'cash', amountMinor: 1000, status }); });
    else addLeg(sale, status, mode, name === 'T-D-dropped-ref');
    return sale;
  }
  checkVoid(setup(), mode && status !== 'pending' ? 'not_voidable' : undefined);
  remove(setup(), removeError, removeError !== null);
  expect(cancel(setup())).toBe(true);
});

it.each([['T-D-fail', 'failed'], ['T-D-void', 'voided']] as const)('%s', (_name, status) => {
  function setup(mode?: string) {
    const sale = renderSale();
    addLeg(sale, status, mode);
    return sale;
  }
  checkVoid(setup('device'), 'not_voidable');
  function removed(mode?: string) {
    const sale = setup(mode), [leg] = sale.current.order.payments;
    act(() => sale.current.removeTender(leg.id));
    return { kept: sale.current.order.payments.some(payment => payment.id === leg.id), error: sale.current.error };
  }
  expect(removed('device')).toStrictEqual(removed());
  expect(cancel(setup('device'))).toBe(cancel(setup()));
});

it.each([['T-collect-capt', 'captured', PAYMENT_TAKEN], ['T-collect-auth', 'authorized', CARD_PAYMENT_ON_READER]] as const)('%s', async (_name, outcome, error) => {
  const sale = renderSale();
  await act(async () => {
    const collected = await sale.current.collectTerminalLeg({ method: reader, amountMinor: 1000, transport: 'bluetooth', driver: {
      ...createSimulatedDriver(), collect: async () => ({ outcome, amountMinor: 1000, transport: 'bluetooth', receipt: {}, providerRefs: {} }),
    } });
    expect(collected.outcome).toBe(outcome);
  });
  expect(sale.current.order.payments[0]).toMatchObject({ captureMode: 'device', status: outcome });
  checkVoid(sale, 'not_voidable');
  remove(sale, error, true);
  expect(cancel(sale)).toBe(true);
});

it('T-live-no-mode', () => {
  const sale = renderSale();
  act(() => { sale.current.addTender({ method: 'external', amountMinor: 1000, status: 'pending' }); });
  expect(sale.current.order.payments[0]).not.toHaveProperty('captureMode');
});

describe('resumed sale', () => {
  let db: RxDatabase<{ order_drafts: RxCollection; pos_orders: RxCollection<PosOrder>; register_sessions: RegisterSessionCollection }>;
  beforeEach(async () => {
    db = await createRxDatabase({ name: `devicevoid${uuidv7().replaceAll('-', '')}`, multiInstance: false,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }) });
    await db.addCollections({ order_drafts: { schema: orderDraftSchema }, pos_orders: posOrderCollection(), register_sessions: registerSessionCreator() });
  });
  afterEach(async () => { await db.remove(); });

  it.each(['', 'x'.repeat(33)])('T-live-bad-mode: %s', async captureMode => {
    const sale = renderSale(db.order_drafts), orderId = sale.current.order.id;
    act(() => {
      const id = sale.current.addTender({ method: 'external', amountMinor: 1000, status: 'pending', captureMode });
      expect(sale.current.setTenderStatus(id!, 'authorized')).toBe(true);
    });
    const [leg] = sale.current.order.payments;
    expect(leg).toMatchObject({ status: 'authorized', captureMode: 'unknown' });
    checkVoid(sale, 'not_voidable');
    await act(async () => { expect(await sale.current.park()).toBeNull(); });
    await act(async () => { expect(await sale.current.resume(orderId)).toBeNull(); });
    expect(sale.current.voidRefusal(leg.id)).toBe('not_voidable');
  });

  it('T-D-resumed', async () => {
    const sale = renderSale(db.order_drafts), id = sale.current.order.id;
    addLeg(sale, 'captured', 'device');
    await act(async () => { expect(await sale.current.park()).toBeNull(); });
    await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
    expect(sale.current.order.payments[0]).toMatchObject({ status: 'captured', captureMode: 'device' });
    checkVoid(sale, 'not_voidable');
    remove(sale, PAYMENT_TAKEN, true);
    expect(cancel(sale)).toBe(true);
  });

  it.each([['T-reopened', false], ['T-reopened-legacy', true]] as const)('%s', async (_name, legacy) => {
    const original = renderSale();
    addLeg(original, 'captured');
    const stored = finalizeOrder(original.current.order, { capabilities });
    if (legacy) delete stored.payments[0].takenAt;
    await db.pos_orders.insert({ ...stored, syncStatus: 'rejected', error: { code: 'coupon_invalid', message: 'x' } });
    const id = await reopenRefusedOrder(stored.id, { orders: db.pos_orders, drafts: db.order_drafts, sessions: db.register_sessions,
      taxContext: createTaxContext(taxProps), capabilities });
    const sale = renderSale(db.order_drafts, true);
    await act(async () => { expect(await sale.current.resume(id)).toBeNull(); });
    const [leg] = sale.current.order.payments;
    expect(leg.reopened).toBe(true);
    if (legacy) expect(leg).not.toHaveProperty('takenAt');
    else expect(leg.takenAt).toEqual(expect.any(String));
    checkVoid(sale, 'leg_locked');
    expect(sale.current.error).toBeNull();
    remove(sale, null, true);
    expect(cancel(sale)).toBe(true);
  });
});
