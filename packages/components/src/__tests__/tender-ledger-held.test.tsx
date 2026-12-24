import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import {
  createOrderBuilder, createPaymentDriverRegistry, createSimulatedDriver, PaymentStateUnknownError, SERVER_LEG_UNKNOWN, SIMULATED_PROVIDER,
  type CollectResult, type PaymentDriver,
} from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { claimTake, releaseTake } from '../sale/take-in-flight';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const methods = [...defaultPaymentMethods(), method];
const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const timing = { timeout: 20_000 };
const answer = (outcome: CollectResult['outcome'], amountMinor = 1000): CollectResult => ({ outcome, amountMinor, providerRefs: {}, receipt: {}, transport: 'bluetooth' });
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
const ledgerText = () => screen.getByTestId('tender-ledger').textContent;
afterEach(cleanup);

async function send({ result = new PaymentStateUnknownError('pi_1'), cart = false, beforeVoid, confirmVoid, withoutVoid }: {
  result?: PaymentStateUnknownError | CollectResult; cart?: boolean; beforeVoid?: () => boolean; confirmVoid?: boolean; withoutVoid?: boolean;
} = {}) {
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
  const reverse = vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });
  const driver: PaymentDriver = {
    ...createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } }), captureModes: ['server'], settle, void: reverse,
    collect: async () => { if (result instanceof PaymentStateUnknownError) throw result; return result; },
  };
  if (withoutVoid) delete driver.void;
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  render(<><SaleHarness settings={settings} capabilities={{ orderCreate: 12 }}>{(current) => <>
    <Tender sale={current} methods={methods} drivers={drivers} ledger={!cart} beforeVoid={beforeVoid} afterVoid={beforeVoid ? vi.fn() : undefined} confirmVoid={confirmVoid} />
    {cart ? <Cart sale={current} showTotal={false} tenderLedger={{ methods }} /> : null}
  </>}</SaleHarness><PortalHost /></>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('cash'));
  await act(async () => {
    const readers = await driver.discoverReaders!('bluetooth');
    await driver.connect!(readers.find((reader) => reader.id === 'sim-approve')!, null);
  });
  await press('tender-method-server-reader');
  await press('tender-take');
  const [leg] = sale.order.payments;
  const id = (suffix: string) => `tender-leg-${leg.id}-${suffix}`;
  return { legId: leg.id, id, settle, reverse };
}

it('L1: the held line explains both exits without a terminal result view or unrecorded warning', timing, async () => {
  const { id } = await send();
  expect(screen.getByTestId(id('unknown')).textContent).toBe(SERVER_LEG_UNKNOWN);
  expect(screen.getByTestId(id('check')).textContent).toBe('Check payment');
  expect(screen.getByTestId(id('held-void')).textContent).toBe('Cancel payment');
  expect(screen.queryByTestId('terminal-leg')).toBeNull();
  expect(screen.queryByTestId('tender-terminal-unrecorded')).toBeNull();
});

it.each([['cancelled', 'voided'], ['declined', 'failed'], ['captured', 'captured'], ['unknown', 'pending']] as const)(
  'L2: Check payment reads %s once and leaves the leg %s', timing, async (outcome, status) => {
    const { legId, id, settle } = await send();
    if (outcome === 'unknown') settle.mockRejectedValue(new PaymentStateUnknownError('pi_1'));
    else settle.mockResolvedValue(answer(outcome));
    const before = ledgerText();
    await press(id('check'));
    expect(settle.mock.calls).toEqual([[{ legId, providerRefs: { paymentIntentId: 'pi_1' }, amountMinor: 1000, currency: 'EUR', transport: 'bluetooth' }]]);
    expect(sale.order.payments[0].status).toBe(status);
    if (status === 'pending') {
      expect(screen.getByTestId(id('unknown')).textContent).toBe(SERVER_LEG_UNKNOWN);
      expect(ledgerText()).toBe(before);
    } else expect(screen.queryByTestId(id('unknown'))).toBeNull();
  },
);

it.each(['captured', 'authorized'] as const)('L3: a barred leg stays held with the provider warning on a %s read', timing, async (outcome) => {
  const { id, settle } = await send({ result: new PaymentStateUnknownError('pi_1', true) });
  settle.mockResolvedValue(answer(outcome));
  const before = ledgerText();
  await press(id('check'));
  expect(settle).toHaveBeenCalledWith(expect.objectContaining({ captureBarred: true }));
  expect(sale.order.payments[0].status).toBe('pending');
  const warning = "The card provider says this payment went through. Look it up with the card provider before you cancel it here or take any money again.";
  expect(screen.getByTestId(id('uncheckable')).textContent).toBe(warning);
  expect(ledgerText()).toBe(before?.replace(SERVER_LEG_UNKNOWN, warning));
});

it('L4: a held leg without an intent offers only a local void', timing, async () => {
  const { id, reverse, settle } = await send({ result: new PaymentStateUnknownError() });
  expect(screen.queryByTestId(id('check'))).toBeNull();
  await press(id('held-void'));
  expect(reverse).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();
  expect(sale.order.payments[0].status).toBe('voided');
});

it.each(['ok', 'host refuses'])('L5: Void asks the driver once, then follows the local void flow (%s)', timing, async (response) => {
  const beforeVoid = vi.fn(() => response !== 'host refuses');
  const { legId, id, reverse } = await send({ beforeVoid });
  await press(id('held-void'));
  expect(reverse.mock.calls).toEqual([[{ legId, providerRefs: { paymentIntentId: 'pi_1' }, amountMinor: 1000, currency: 'EUR' }]]);
  expect(beforeVoid).toHaveBeenCalledTimes(1);
  expect(reverse.mock.invocationCallOrder[0]).toBeLessThan(beforeVoid.mock.invocationCallOrder[0]);
  expect(sale.order.payments[0].status).toBe(response === 'host refuses' ? 'pending' : 'voided');
});

it.each(['reader_busy', 'throws'])('L5: an unconfirmed Void keeps the leg held (%s)', timing, async (response) => {
  const beforeVoid = vi.fn(() => true);
  const { legId, id, reverse } = await send({ beforeVoid });
  if (response === 'reader_busy') reverse.mockResolvedValue({ ok: false, reason: 'reader_busy' });
  else reverse.mockRejectedValue(new Error('unanswered'));
  await press(id('held-void'));
  expect(reverse.mock.calls).toEqual([[{ legId, providerRefs: { paymentIntentId: 'pi_1' }, amountMinor: 1000, currency: 'EUR' }]]);
  expect(beforeVoid).not.toHaveBeenCalled();
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
  expect(screen.getByTestId(id('held-error')).textContent).toBe(`The reader couldn't void it: ${response === 'throws' ? 'unanswered' : 'reader_busy'}`);
});

it('L5: confirmVoid explains the held payment before sending the void', timing, async () => {
  const { id, reverse } = await send({ confirmVoid: true });
  await press(id('held-void'));
  expect(within(screen.getByTestId('tender-leg-void-dialog')).getByText(SERVER_LEG_UNKNOWN)).toBeTruthy();
  expect(reverse).not.toHaveBeenCalled();
  expect(sale.order.payments[0].status).toBe('pending');
  await press('tender-leg-void-dialog-confirm');
  expect(reverse).toHaveBeenCalledTimes(1);
  expect(sale.order.payments[0].status).toBe('voided');
});

it('L6: the order’s take claim hides the held block until released', timing, async () => {
  const { id } = await send();
  act(() => { expect(claimTake(sale.order.id)).toBe(true); });
  try { expect(screen.queryByTestId(id('unknown'))).toBeNull(); }
  finally { act(() => releaseTake(sale.order.id)); }
  expect(screen.getByTestId(id('unknown')).textContent).toBe(SERVER_LEG_UNKNOWN);
});

it.each([1000, 900])('L7: a captured or partial server collect has no held block (%i charged)', timing, async (amountMinor) => {
  const { id } = await send({ result: answer('captured', amountMinor) });
  if (amountMinor === 1000) expect(sale.order.payments[0].status).toBe('captured');
  else expect(sale.order.payments[0].partial?.chargedMinor).toBe(amountMinor);
  expect(screen.queryByTestId(id('unknown'))).toBeNull();
});

it('L7: neither a locked server leg nor a manual pending leg is offered a held exit', timing, () => {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: { getTaxRatePpm: () => 0, pricesIncludeTax: false }, storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
  builder.addLine({ productId: 'coffee', name: 'Coffee', storeLineId: '7', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ id: 'locked', storePaymentId: 'p1', locked: true, method: 'external', captureMode: 'server', amountMinor: 400, status: 'pending' });
  render(<SaleHarness settings={settings}>{(current) => <Tender sale={current} methods={methods} />}</SaleHarness>);
  act(() => { expect(sale.openStoreOrder(builder.getSnapshot())).toBeNull(); });
  act(() => sale.startTender('cash'));
  act(() => { expect(sale.addTender({ method: 'external', amountMinor: 200, status: 'pending' })).not.toBeNull(); });
  expect(sale.order.payments[0]).toMatchObject({ id: 'locked', locked: true, status: 'pending', captureMode: 'server' });
  expect(screen.getByTestId('tender-leg-locked')).toBeTruthy();
  expect(screen.queryAllByTestId(/^tender-leg-.*-unknown$/)).toHaveLength(0);
});

it('L8: Cart without drivers shows the warning and Cancel payment but not Check payment', timing, async () => {
  const { id } = await send({ cart: true });
  const cart = within(screen.getByTestId('cart-payments'));
  expect(cart.getByTestId(id('unknown')).textContent).toBe(SERVER_LEG_UNKNOWN);
  expect(cart.getByTestId(id('held-void')).textContent).toBe('Cancel payment');
  expect(cart.queryByTestId(id('check'))).toBeNull();
});

it('L9a: a held Void bars capture while the reader cancel is unanswered', timing, async () => {
  const { id, reverse } = await send({ beforeVoid: () => true });
  let finish!: (result: { ok: true }) => void;
  reverse.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await press(id('held-void'));
  await act(async () => {});
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
  await act(async () => { finish({ ok: true }); });
  expect(reverse).toHaveBeenCalledTimes(1);
  expect(sale.order.payments[0].status).toBe('voided');
});

it('L9b: when the host refuses the local void, Check payment still honours the bar', timing, async () => {
  const { id, settle } = await send({ beforeVoid: () => false });
  await press(id('held-void'));
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
  settle.mockResolvedValue(answer('captured'));
  await press(id('check'));
  expect(settle).toHaveBeenCalledWith(expect.objectContaining({ captureBarred: true }));
  expect(sale.order.payments[0].status).toBe('pending');
});

it('L9c: a local Void without an intent does not bar capture', timing, async () => {
  const { id, reverse } = await send({ result: new PaymentStateUnknownError() });
  await press(id('held-void'));
  expect(reverse).not.toHaveBeenCalled();
  expect(sale.order.payments[0].captureBarred).toBeUndefined();
  expect(sale.order.payments[0].status).toBe('voided');
});

it('L10: a missing void answer keeps the leg held with a fallback reason', timing, async () => {
  const beforeVoid = vi.fn(() => true);
  const { id, reverse } = await send({ beforeVoid });
  reverse.mockResolvedValueOnce(undefined as never);
  await press(id('held-void'));
  expect(beforeVoid).not.toHaveBeenCalled();
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: void_failed");
});

it('L11: pressing Void again clears the leg error while awaiting the new answer', timing, async () => {
  const { id, reverse } = await send();
  reverse.mockResolvedValueOnce({ ok: false, reason: 'reader_busy' });
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: reader_busy");
  let finish!: (result: { ok: true }) => void;
  reverse.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await press(id('held-void'));
  expect(screen.queryByTestId(id('held-error'))).toBeNull();
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
  await act(async () => { finish({ ok: true }); });
  expect(reverse).toHaveBeenCalledTimes(2);
  expect(sale.order.payments[0].status).toBe('voided');
});

it('L12: a refused void through the dialog closes it and shows the held error', timing, async () => {
  const { id, reverse } = await send({ confirmVoid: true });
  reverse.mockResolvedValueOnce({ ok: false, reason: 'reader_busy' });
  await press(id('held-void'));
  await press('tender-leg-void-dialog-confirm');
  expect(reverse).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('tender-leg-void-dialog')).toBeNull();
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: reader_busy");
});

it('L13: a second press while the cancel is unanswered sends no second cancel', timing, async () => {
  const { id, reverse } = await send();
  let finish!: (result: { ok: true }) => void;
  reverse.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await press(id('held-void'));
  await act(async () => {});
  expect(screen.getByTestId(id('held-void')).getAttribute('aria-disabled')).toBe('true');
  await press(id('held-void'));
  expect(reverse).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ ok: true }); });
  expect(sale.order.payments[0].status).toBe('voided');
});

it.each(['missing reason', 'non-Error throw', 'empty Error message'])('L14: an unconfirmed Void falls back to void_failed (%s)', timing, async (response) => {
  const { id, reverse } = await send();
  if (response === 'missing reason') reverse.mockResolvedValueOnce({ ok: false } as never);
  else if (response === 'non-Error throw') reverse.mockRejectedValueOnce('boom');
  else reverse.mockRejectedValueOnce(new Error(''));
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: void_failed");
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', captureBarred: true });
});

it('L15: the held error disappears when Check payment resolves the leg', timing, async () => {
  const { id, reverse, settle } = await send();
  reverse.mockResolvedValueOnce({ ok: false, reason: 'reader_busy' });
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: reader_busy");
  settle.mockResolvedValue(answer('cancelled'));
  await press(id('check'));
  expect(sale.order.payments[0].status).toBe('voided');
  expect(screen.queryByTestId(id('held-error'))).toBeNull();
});

it.each(['cart without drivers', 'driver without void'])('L16: an unsupported void leaves the intent held (%s)', timing, async (scenario) => {
  const cart = scenario === 'cart without drivers';
  const beforeVoid = vi.fn(() => true);
  const { id, reverse } = await send(cart ? { cart } : { withoutVoid: true, beforeVoid });
  const ledger = cart ? within(screen.getByTestId('cart-payments')) : screen;
  await act(async () => { fireEvent.click(ledger.getByTestId(id('held-void'))); });
  expect(sale.order.payments[0]).toMatchObject({ status: 'pending', paymentIntentId: 'pi_1' });
  expect(sale.order.payments[0].captureBarred).not.toBe(true);
  if (cart) expect(reverse).not.toHaveBeenCalled();
  else expect(beforeVoid).not.toHaveBeenCalled();
  expect(ledger.getByTestId(id('held-error')).textContent).toBe(cart ? "The reader couldn't void it: void_unsupported" : "This till can't cancel this card payment.");
});

it('L17: Check payment clears the void error even when the leg stays held', timing, async () => {
  const { id, reverse, settle } = await send();
  reverse.mockResolvedValueOnce({ ok: false, reason: 'reader_busy' });
  await press(id('held-void'));
  expect(screen.getByTestId(id('held-error')).textContent).toBe("The reader couldn't void it: reader_busy");
  settle.mockRejectedValueOnce(new PaymentStateUnknownError('pi_1'));
  await press(id('check'));
  expect(settle).toHaveBeenCalledTimes(1);
  expect(sale.order.payments[0].status).toBe('pending');
  expect(screen.getByTestId(id('unknown')).textContent).toBe(SERVER_LEG_UNKNOWN);
  expect(screen.queryByTestId(id('held-error'))).toBeNull();
});
