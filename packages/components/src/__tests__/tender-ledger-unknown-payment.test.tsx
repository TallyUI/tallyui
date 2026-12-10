import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  createPaymentDriverRegistry, createSimulatedDriver, inMotionMinor, PaymentStateUnknownError, SERVER_LEG_UNKNOWN, SIMULATED_PROVIDER, type PaymentDriver,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

// #1944: a held server leg whose void answers `unknown_payment` stays held; the cashier releases it only through a confirm naming the intent.
const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const methods = [...defaultPaymentMethods(), method];
const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const timing = { timeout: 20_000 };
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
/** What the sale still has to take: the balance less the legs in motion. */
const open = () => sale.order.balanceDueMinor - inMotionMinor(sale.order.payments);
afterEach(cleanup);

async function held({ confirmVoid = false, voidReason = 'unknown_payment' } = {}) {
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>().mockRejectedValue(new PaymentStateUnknownError('pi_1'));
  const reverse = vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: false, reason: voidReason });
  const driver: PaymentDriver = {
    ...createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } }), captureModes: ['server'], settle, void: reverse,
    collect: async () => { throw new PaymentStateUnknownError('pi_1'); },
  };
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  const beforeVoid = vi.fn(() => true), afterVoid = vi.fn();
  render(<><SaleHarness settings={settings} capabilities={{ orderCreate: 12 }}>{(current) =>
    <Tender sale={current} methods={methods} drivers={drivers} ledger beforeVoid={beforeVoid} afterVoid={afterVoid} confirmVoid={confirmVoid} />}</SaleHarness><PortalHost /></>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
  await act(async () => {
    const readers = await driver.discoverReaders!('bluetooth');
    await driver.connect!(readers.find((reader) => reader.id === 'sim-approve')!, null);
  });
  await press('tender-method-server-reader');
  await press('tender-take');
  const id = (suffix: string) => `tender-leg-${sale.order.payments[0].id}-${suffix}`;
  const cancelPayment = async () => {
    await press(id('held-void'));
    if (confirmVoid) await press('tender-leg-void-dialog-confirm');
  };
  return { id, settle, reverse, beforeVoid, afterVoid, cancelPayment };
}

it('#1944 L1+S1+L3: re-keyed leg with intent → void refused → Check payment held → confirmed release clears the leg and the sale total is right', timing, async () => {
  const { id, settle, reverse, beforeVoid, afterVoid, cancelPayment } = await held();
  expect(open()).toBe(0);
  await cancelPayment();
  expect(screen.queryByTestId(id('unknown'))).toBeNull();
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true, paymentIntentId: 'pi_1' });
  expect(screen.getByTestId(id('held-error')).textContent).toBe(SERVER_LEG_UNKNOWN);
  expect(screen.getByTestId(id('release')).textContent).toBe('Release payment');
  await press(id('check'));
  expect(settle).toHaveBeenCalledTimes(1);
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1' });
  await cancelPayment();
  expect(reverse).toHaveBeenCalledTimes(2);
  await press(id('release'));
  expect(screen.getByTestId('tender-leg-release-dialog').textContent).toContain('The store has no record of card payment pi_1.');
  expect(sale.order.payments[0].status).toBe('pending');
  await press('tender-leg-release-dialog-confirm');
  expect(sale.order.payments[0].status).toBe('voided');
  expect(beforeVoid).toHaveBeenCalledTimes(1);
  expect(afterVoid.mock.calls).toEqual([[expect.objectContaining({ paymentIntentId: 'pi_1' }), true]]);
  expect(sale.order.balanceDueMinor).toBe(1000);
  expect(open()).toBe(1000);
});

it.each([false, true])('#1944 L2+L5: Release is impossible without the confirm (confirmVoid %s)', timing, async (confirmVoid) => {
  const { id, beforeVoid, afterVoid, cancelPayment } = await held({ confirmVoid });
  await cancelPayment();
  await press(id('release'));
  expect(screen.getByTestId('tender-leg-release-dialog')).toBeTruthy();
  expect(sale.order.payments[0].status).toBe('pending');
  await press('tender-leg-release-dialog-cancel');
  expect(screen.queryByTestId('tender-leg-release-dialog')).toBeNull();
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1' });
  expect(beforeVoid).not.toHaveBeenCalled();
  expect(afterVoid).not.toHaveBeenCalled();
  expect(open()).toBe(0);
});

it('#1944 L4: a declined answer to the void explains the risk and keeps the leg held with no Release', timing, async () => {
  const { id, cancelPayment } = await held({ voidReason: 'declined' });
  await cancelPayment();
  expect(sale.order.payments[0].status).toBe('pending');
  expect(screen.getByTestId(id('held-error')).textContent).toBe('The card provider declined the cancel, so this card payment may still be held. Check it with the card provider before you take payment again.');
  expect(screen.queryByTestId(id('release'))).toBeNull();
});
