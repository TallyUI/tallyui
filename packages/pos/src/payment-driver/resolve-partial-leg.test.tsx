import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { wooProductTraits as traits } from '@tallyui/connector-woocommerce';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogueEntries } from '../sale/catalogue';
import { PARTIAL_UNRESOLVED, PAYMENT_TAKEN, useSale } from '../sale/use-sale';
import { TaxProvider } from '../tax';
import { capturedMinor } from '../tender/payment-legs';
import { collectTerminalLeg } from './collect-terminal-leg';
import { resolvePartialLeg, type ResolvePartialLegResult } from './resolve-partial-leg';
import type { PaymentDriver } from './types';

const method: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'terminal', capture: { mode: 'device', provider: 'simulated', hardware: null },
};
const currency = 'GBP', cashierRef = 'cashier';
const [shirt] = catalogueEntries([{ id: 10, name: 'Shirt', price: '10.00' }], traits, { currency });
const ratesPpm = { default: 0 }, providerRefs = { reference: 'reader-9' };
const voidSpy = () => vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });

async function partialCharge(chargedMinor: number, voidMethod?: PaymentDriver['void'], outcome: 'captured' | 'authorized' = 'captured') {
  const { result } = renderHook(() => useSale({ currency }, { registerId: 'reg', cashierRef, capabilities: { orderCreate: 6 } }), {
    wrapper: ({ children }: { children: ReactNode }) => <TaxProvider ratesPpm={ratesPpm} pricesIncludeTax={false}>{children}</TaxProvider>,
  });
  act(() => { result.current.add(shirt, traits); });
  const collect = vi.fn<PaymentDriver['collect']>().mockResolvedValue({ outcome, amountMinor: chargedMinor, receipt: {}, providerRefs, transport: 'bluetooth' });
  const driver: PaymentDriver = {
    provider: 'simulated', capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
    collect, ...(voidMethod ? { void: voidMethod } : {}),
  };
  let legId!: string;
  await act(async () => {
    const collection = await collectTerminalLeg({ method, currency, transport: 'bluetooth', amountMinor: 1000, driver, sale: result.current });
    if (chargedMinor === 900) expect(collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'under_charge', amountMinor: 1000, chargedMinor: 900 });
    else expect(collection).toMatchObject({ outcome: 'unrecorded', failureReason: 'over_charge', amountMinor: 1000, chargedMinor });
    legId = collection.legId!;
  });
  const resolve = async (action: 'void' | 'refunded') => {
    let response!: ResolvePartialLegResult;
    await act(async () => {
      const sale = result.current;
      response = await resolvePartialLeg(action === 'void' ? { action, sale, legId, driver, currency } : { action, sale, legId });
    });
    return response;
  };
  return { result, legId, driver, collect, resolve };
}

const underCharge = (voidMethod?: PaymentDriver['void'], outcome: 'captured' | 'authorized' = 'captured') => partialCharge(900, voidMethod, outcome);

afterEach(cleanup);

describe('resolvePartialLeg', () => {
  it('(r16) voids the full amount taken on an over-charged leg', async () => {
    const reverse = voidSpy();
    const { result, legId, resolve } = await partialCharge(1100, reverse);
    expect(await resolve('void')).toEqual({ outcome: 'voided', reason: null });
    expect(reverse).toHaveBeenCalledWith({ legId, providerRefs, amountMinor: 1100, currency });
    expect(result.current.order.payments[0]).toMatchObject({ status: 'voided', partial: { resolution: 'voided' } });
    expect(capturedMinor(result.current.order.payments)).toBe(0);
    act(() => { expect(result.current.addTender({ method: 'external', status: 'pending', amountMinor: 1000 })).not.toBeNull(); });
  });

  it('(r1) voids exactly what the reader took and permits another external leg', async () => {
    const reverse = voidSpy();
    const { result, legId, resolve } = await underCharge(reverse);
    expect(await resolve('void')).toEqual({ outcome: 'voided', reason: null });
    expect(reverse).toHaveBeenCalledTimes(1);
    expect(reverse).toHaveBeenCalledWith({ legId, providerRefs, amountMinor: 900, currency });
    const [leg] = result.current.order.payments;
    expect(leg).toMatchObject({ status: 'voided', partial: { resolution: 'voided', resolvedBy: cashierRef } });
    expect(new Date(leg.partial!.resolvedAt!).toISOString()).toBe(leg.partial!.resolvedAt);
    act(() => { expect(result.current.addTender({ method: 'external', status: 'pending', amountMinor: 1000 })).not.toBeNull(); });
  });

  it('(r2) leaves the partial pending when the reader cannot void', async () => {
    const { result, resolve } = await underCharge();
    expect(await resolve('void')).toEqual({ outcome: 'void_unsupported', reason: 'void_unsupported' });
    const [leg] = result.current.order.payments;
    expect(leg).toMatchObject({ status: 'pending', partial: { chargedMinor: 900 } });
    expect(leg.partial).not.toHaveProperty('resolution');
  });

  it('(r2-oc) leaves an over-charge pending when the reader cannot void', async () => {
    const { result, resolve } = await partialCharge(1100);
    expect(await resolve('void')).toEqual({ outcome: 'void_unsupported', reason: 'void_unsupported' });
    const [leg] = result.current.order.payments;
    expect(leg).toMatchObject({ status: 'pending', partial: { chargedMinor: 1100 } });
    expect(leg.partial).not.toHaveProperty('resolution');
  });

  it.each(['reader_offline', 'lost'])('(r3) leaves the sale unchanged after void failure: %s', async reason => {
    const reverse = voidSpy();
    if (reason === 'lost') reverse.mockRejectedValue(new Error(reason));
    else reverse.mockResolvedValue({ ok: false, reason });
    const { result, resolve } = await underCharge(reverse);
    const before = result.current.order;
    expect(await resolve('void')).toEqual({ outcome: 'void_failed', reason });
    expect(result.current.order).toEqual(before);
  });

  it('(r4) records a confirmed refund without calling the driver', async () => {
    const reverse = voidSpy();
    const { result, collect, resolve } = await underCharge(reverse);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(reverse).not.toHaveBeenCalled();
    expect(await resolve('refunded')).toEqual({ outcome: 'refunded', reason: null });
    expect(collect).toHaveBeenCalledTimes(1);
    expect(reverse).not.toHaveBeenCalled();
    const { payments } = result.current.order;
    expect(payments).toMatchObject([{ status: 'failed', partial: { resolution: 'refunded', resolvedBy: cashierRef } }]);
    expect(new Date(payments[0].partial!.resolvedAt!).toISOString()).toBe(payments[0].partial!.resolvedAt);
    expect(capturedMinor(payments)).toBe(0);
  });

  it('(r4-oc) records a confirmed refund of an over-charge without calling the driver', async () => {
    const reverse = voidSpy();
    const { result, resolve } = await partialCharge(1100, reverse);
    expect(await resolve('refunded')).toEqual({ outcome: 'refunded', reason: null });
    expect(reverse).not.toHaveBeenCalled();
    const { payments } = result.current.order;
    expect(payments).toMatchObject([{ status: 'failed', partial: { chargedMinor: 1100, resolution: 'refunded' } }]);
    expect(capturedMinor(payments)).toBe(0);
  });

  it('(r5) refuses both actions after resolution', async () => {
    const reverse = voidSpy();
    const { result, resolve } = await underCharge(reverse);
    expect((await resolve('refunded')).outcome).toBe('refunded');
    const before = result.current.order;
    for (const action of ['void', 'refunded'] as const) {
      expect(await resolve(action)).toEqual({ outcome: 'refused', reason: 'no_partial' });
      expect(result.current.order).toEqual(before);
    }
    expect(reverse).not.toHaveBeenCalled();
  });

  it('(r6) refuses to remove the record of a refunded partial', async () => {
    const { result, legId, resolve } = await underCharge();
    expect((await resolve('refunded')).outcome).toBe('refunded');
    const before = result.current.order;
    act(() => { result.current.removeTender(legId); });
    expect(result.current.error).toBe(PAYMENT_TAKEN);
    expect(result.current.order).toEqual(before);
  });

  it('(r7) refuses to close until the partial is resolved', async () => {
    const { result, resolve } = await underCharge();
    const before = result.current.order;
    act(() => { expect(result.current.closeSale()).toBe(PARTIAL_UNRESOLVED); });
    expect(result.current.order).toEqual(before);
    expect((await resolve('refunded')).outcome).toBe('refunded');
    act(() => { expect(result.current.closeSale()).toBeNull(); });
  });

  it('(r8) voids an under-charged authorization', async () => {
    const { result, resolve } = await underCharge(voidSpy(), 'authorized');
    expect((await resolve('void')).outcome).toBe('voided');
    expect(result.current.order.payments).toMatchObject([{ status: 'voided', partial: { status: 'authorized', resolution: 'voided' } }]);
  });

  it('(r8-oc) voids the full amount of an over-charged authorization', async () => {
    const reverse = voidSpy();
    const { result, legId, resolve } = await partialCharge(1100, reverse, 'authorized');
    expect((await resolve('void')).outcome).toBe('voided');
    expect(reverse).toHaveBeenCalledWith({ legId, providerRefs, amountMinor: 1100, currency });
    expect(result.current.order.payments).toMatchObject([{ status: 'voided', partial: { status: 'authorized', resolution: 'voided' } }]);
  });

  it('(r13) refuses a second reader void until the first settles', async () => {
    let finish!: () => void;
    const reverse = voidSpy().mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }); }));
    const { result, legId, driver } = await underCharge(reverse);
    const input = { action: 'void', sale: result.current, legId, driver, currency } as const;
    await act(async () => {
      const first = resolvePartialLeg(input);
      expect(await resolvePartialLeg(input)).toEqual({ outcome: 'refused', reason: 'in_flight' });
      expect(reverse).toHaveBeenCalledTimes(1);
      finish();
      expect(await first).toEqual({ outcome: 'voided', reason: null });
    });
  });

  it('(r14) releases the leg when the reader void throws', async () => {
    const reverse = voidSpy().mockImplementationOnce(() => { throw new Error('offline'); });
    const { resolve } = await underCharge(reverse);
    expect(await resolve('void')).toEqual({ outcome: 'void_failed', reason: 'offline' });
    expect(await resolve('void')).toEqual({ outcome: 'voided', reason: null });
    expect(reverse).toHaveBeenCalledTimes(2);
  });

  it('(r12) keeps the refunded record on cancel and pre-fills the full tender', async () => {
    const { result, legId, resolve } = await underCharge();
    expect((await resolve('refunded')).outcome).toBe('refunded');
    const [record] = result.current.order.payments;
    expect(record).toMatchObject({ id: legId, status: 'failed', partial: { resolution: 'refunded', resolvedBy: cashierRef, resolvedAt: expect.any(String) } });
    act(() => { result.current.cancelTender(); });
    expect(result.current.order.payments).toEqual([record]);
    act(() => { result.current.startTender('external'); });
    expect(result.current.order.totalMinor).toBe(1000);
    expect(result.current.order.payments).toEqual([record, expect.objectContaining({ method: 'external', amountMinor: result.current.order.totalMinor })]);
  });
});
