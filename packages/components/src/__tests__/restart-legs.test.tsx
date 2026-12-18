import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, SIMULATED_PROVIDER, type Payment, type PaymentDriver } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { shortTime } from '../sale/since-text';
import { TenderLedger } from '../sale/tender-ledger';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'server-reader', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const methods = [...defaultPaymentMethods(), method];
const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const timing = { timeout: 20_000 };
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
afterEach(cleanup);

const v7 = (iso: string) => { const hex = Date.parse(iso).toString(16).padStart(12, '0'); return `${hex.slice(0, 8)}-${hex.slice(8)}-7abc-8def-0123456789ab`; };
const at = '2026-12-17T14:02:00.000Z';
const server = { method: 'external', methodId: 'server-reader', captureMode: 'server' };
const unknown: Payment = { ...server, id: v7(at), status: 'pending', amountMinor: 1250 };
const recheck: Payment = { ...server, id: 'leg-recheck', status: 'captured', amountMinor: 800, paymentIntentId: 'pi_9', takenAt: at };
const over: Payment = { ...recheck, id: 'leg-over', amountMinor: 1250 };
const liveHeld: Payment = { ...server, id: 'leg-live', status: 'pending', amountMinor: 500 };
const liveIntent: Payment = { ...liveHeld, id: 'leg-intent', paymentIntentId: 'pi_live' };
const unknownOnly = { unknown: [unknown.id], recheck: [] };
const recheckOnly = { unknown: [], recheck: [recheck.id] };
const neither = { unknown: [], recheck: [] };
const id = (leg: Payment, suffix: string) => `tender-leg-${leg.id}-${suffix}`;
const dialog = 'restart-release-dialog';
const openRelease = (leg = unknown) => press(id(leg, 'restart-release'));
const tickAndConfirm = async () => { await press(`${dialog}-tick`); await press(`${dialog}-confirm`); };

function show(legs: Payment[] = [unknown], restartLegs = unknownOnly as typeof sale.restartLegs, { cart, beforeVoid, afterVoid, withoutSettle, failureReason, kind, change }: {
  cart?: boolean; beforeVoid?: (leg: Payment) => boolean; afterVoid?: (leg: Payment, released: boolean) => void; withoutSettle?: boolean; failureReason?: string;
  kind?: ReturnType<typeof sale.restartRelease>; change?: { tillMinor: number; serverMinor: number } | null;
} = {}) {
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>();
  const driver: PaymentDriver = { ...createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } }), captureModes: ['server'], settle };
  if (withoutSettle) delete driver.settle;
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  const release = vi.fn<typeof sale.releaseUncheckedLeg>().mockReturnValue(true);
  const reread = vi.fn<typeof sale.settleTerminalLeg>().mockResolvedValue({ legId: recheck.id, amountMinor: 800, outcome: failureReason ? 'held' : 'captured', failureReason: failureReason ?? null, collect: null, chargedMinor: null });
  const view = (current: typeof sale): typeof sale => ({ ...current, order: { ...current.order, payments: legs }, restartLegs, restored: null, releaseUncheckedLeg: release, settleTerminalLeg: reread,
    restartRelease: (id) => restartLegs.unknown.includes(id) ? (kind === undefined ? 'no_charge_found' : kind) : restartLegs.recheck.includes(id) || legs.some(leg => leg.id === over.id && leg.id === id) ? kind ?? null : null,
    restartAmountChange: () => change ?? null });
  render(<><SaleHarness settings={settings} capabilities={{ orderCreate: 12 }}>{(current) => cart ? <Cart sale={view(current)} />
    : <TenderLedger sale={view(current)} methods={methods} drivers={drivers} beforeVoid={beforeVoid} afterVoid={afterVoid} />}</SaleHarness><PortalHost /></>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 3000));
  if (!cart) act(() => sale.startTender('cash'));
  return { release, reread, driver, settle };
}

it('T1: an unchecked payment offers release instead of void or check', timing, () => {
  show();
  expect(screen.getByTestId(id(unknown, 'restart-unknown')).textContent).toBe("The till couldn't confirm this card payment. Look for it in the store's payments and with the card provider. If the customer was charged, refund it with the card provider first, then release it here.");
  expect(screen.getByTestId(id(unknown, 'restart-release')).textContent).toBe('Release payment');
  for (const suffix of ['held-void', 'void', 'check', 'unknown']) expect(screen.queryByTestId(id(unknown, suffix))).toBeNull();
});

it('T2: release requires checking the amount and recorded time', timing, async () => {
  const { release } = show();
  await openRelease();
  expect(screen.getByTestId(`${dialog}-charged`).textContent).toBe('If the customer was charged, refund the charge with the card provider first, then release it here.');
  const label = screen.getByTestId(`${dialog}-tick`).getAttribute('aria-label');
  expect(label).toContain('12.50');
  expect(label).toContain(shortTime(at, 'en'));
  await press(`${dialog}-confirm`);
  expect(release).not.toHaveBeenCalled();
  expect(screen.getByTestId(dialog)).toBeTruthy();
});

it('T3: confirmation releases the unchecked payment once', timing, async () => {
  const { release } = show();
  await openRelease();
  await tickAndConfirm();
  expect(release.mock.calls).toEqual([[unknown.id, { noChargeFound: true }]]);
  expect(screen.queryByTestId(dialog)).toBeNull();
});

it('T4: cancelling clears the tick for the next release attempt', timing, async () => {
  const { release } = show();
  await openRelease();
  await press(`${dialog}-tick`);
  await press(`${dialog}-cancel`);
  expect(screen.queryByTestId(dialog)).toBeNull();
  expect(release).not.toHaveBeenCalled();
  await openRelease();
  await press(`${dialog}-confirm`);
  expect(release).not.toHaveBeenCalled();
});

it('T5: an older payment id omits the time', timing, async () => {
  const old = { ...unknown, id: 'leg-old' };
  show([old], { unknown: [old.id], recheck: [] });
  const amount = within(screen.getByTestId(`tender-leg-${old.id}`)).getByText(/12\.50/).textContent;
  await openRelease(old);
  expect(screen.getByTestId(`${dialog}-tick`).getAttribute('aria-label')).toBe(`No charge of ${amount} in the store's payments`);
});

it('T6: a host veto prevents release and its callback', timing, async () => {
  const beforeVoid = vi.fn(() => false), afterVoid = vi.fn();
  const { release } = show([unknown], unknownOnly, { beforeVoid, afterVoid });
  await openRelease();
  await tickAndConfirm();
  expect(beforeVoid.mock.calls).toEqual([[unknown]]);
  expect(release).not.toHaveBeenCalled();
  expect(afterVoid).not.toHaveBeenCalled();
});

it('T7: a refused release reports false and remains available', timing, async () => {
  const afterVoid = vi.fn();
  const { release } = show([unknown], unknownOnly, { beforeVoid: () => true, afterVoid });
  release.mockReturnValue(false);
  await openRelease();
  await tickAndConfirm();
  expect(release).toHaveBeenCalledTimes(1);
  expect(afterVoid.mock.calls).toEqual([[unknown, false]]);
  expect(screen.queryByTestId(dialog)).toBeNull();
  expect(screen.getByTestId(id(unknown, 'restart-release'))).toBeTruthy();
});

it('T8: Check payment asks the sale to reread the registered driver', timing, async () => {
  const { reread, driver, settle } = show([recheck], recheckOnly);
  expect(screen.getByTestId(id(recheck, 'restart-recheck')).textContent).toBe('Taken before the till restarted. Check it with the card provider before you complete the sale.');
  expect(screen.getByTestId(id(recheck, 'restart-check')).textContent).toBe('Check payment');
  expect(screen.queryByTestId(id(recheck, 'restart-release'))).toBeNull();
  await press(id(recheck, 'restart-check'));
  expect(reread.mock.calls).toEqual([[{ driver, method, legId: recheck.id, transport: 'network' }]]);
  expect(settle).not.toHaveBeenCalled();
});

it('T9: an unconfirmed reread explains how to retry', timing, async () => {
  show([recheck], recheckOnly, { failureReason: 'PAYMENT_STATE_UNKNOWN' });
  await press(id(recheck, 'restart-check'));
  expect(screen.getByTestId(id(recheck, 'restart-recheck-error')).textContent).toBe("The card provider hasn't confirmed this payment yet. Try Check payment again, or look for it in the store's payments.");
  expect(screen.getByTestId(id(recheck, 'restart-check'))).toBeTruthy();
});

it('T10: a saving refusal shows no provider error', timing, async () => {
  const { reread } = show([recheck], recheckOnly, { failureReason: 'saving' });
  await press(id(recheck, 'restart-check'));
  expect(reread).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId(id(recheck, 'restart-recheck-error'))).toBeNull();
});

it('T11: a driver without settle shows only the recheck note', timing, () => {
  show([recheck], recheckOnly, { withoutSettle: true });
  expect(screen.queryByTestId(id(recheck, 'restart-check'))).toBeNull();
  expect(screen.getByTestId(id(recheck, 'restart-recheck'))).toBeTruthy();
});

it('T12: a live hold without an intent keeps its void action', timing, () => {
  show([liveHeld], neither);
  expect(screen.getByTestId(id(liveHeld, 'held-void'))).toBeTruthy();
  expect(screen.queryByTestId(id(liveHeld, 'restart-release'))).toBeNull();
  expect(screen.queryByTestId(id(liveHeld, 'restart-unknown'))).toBeNull();
});

it('T13: a live intent keeps its check and void actions', timing, () => {
  show([liveIntent], neither);
  expect(screen.getByTestId(id(liveIntent, 'check'))).toBeTruthy();
  expect(screen.getByTestId(id(liveIntent, 'held-void'))).toBeTruthy();
  expect(screen.queryByTestId(id(liveIntent, 'restart-release'))).toBeNull();
});

it('C1: the cart lists both restart amounts without a dismiss action', timing, () => {
  show([unknown, recheck], { unknown: [unknown.id], recheck: [recheck.id] }, { cart: true });
  const notice = within(screen.getByTestId('cart-restart-legs'));
  expect(notice.getByTestId('cart-restart-legs-title').textContent).toBe('Card payment to check');
  expect(notice.getByTestId(`cart-restart-unknown-${unknown.id}`).textContent).toContain('12.50');
  expect(notice.getByTestId(`cart-restart-recheck-${recheck.id}`).textContent).toContain('8.00');
  expect(notice.queryAllByRole('button')).toHaveLength(0);
});

it('C2: empty restart lists hide the cart notice', timing, () => {
  show([unknown, recheck], neither, { cart: true });
  expect(screen.queryByTestId('cart-restart-legs')).toBeNull();
});

it('C3: the cart lists only the recheck amount when no leg is unknown', timing, () => {
  show([unknown, recheck], { unknown: [], recheck: [recheck.id] }, { cart: true });
  const notice = within(screen.getByTestId('cart-restart-legs'));
  expect(notice.getByTestId(`cart-restart-recheck-${recheck.id}`).textContent).toContain('8.00');
  expect(screen.queryByTestId(`cart-restart-unknown-${unknown.id}`)).toBeNull();
});

it('D1: lookup first offers Check payment but neither release nor void', timing, () => {
  show([unknown], unknownOnly, { kind: 'lookup_first' });
  expect(screen.getByTestId(id(unknown, 'restart-unknown')).textContent).toBe('Check this card payment with the store.');
  expect(screen.getByTestId(id(unknown, 'restart-check')).textContent).toBe('Check payment');
  for (const suffix of ['restart-release', 'held-void', 'void']) expect(screen.queryByTestId(id(unknown, suffix))).toBeNull();
});

it('D2: an unconfirmed lookup asks the cashier to check again', timing, async () => {
  const { reread, driver } = show([unknown], unknownOnly, { kind: 'lookup_first', failureReason: 'payment_state_unknown' });
  await press(id(unknown, 'restart-check'));
  expect(reread.mock.calls).toEqual([[{ driver, method, legId: unknown.id, transport: 'network' }]]);
  expect(screen.getByTestId(id(unknown, 'restart-lookup-retry')).textContent).toBe("The store couldn't confirm this card payment yet. Check again in a minute.");
});

it('D3: a not-found lookup does not ask the cashier to retry', timing, async () => {
  show([unknown], unknownOnly, { kind: 'lookup_first', failureReason: 'not_found' });
  await press(id(unknown, 'restart-check'));
  expect(screen.queryByTestId(id(unknown, 'restart-lookup-retry'))).toBeNull();
});

it('D4: no charge found requires confirmation of the original release copy', timing, async () => {
  const { release } = show([unknown], unknownOnly, { kind: 'no_charge_found' });
  expect(screen.getByTestId(id(unknown, 'restart-unknown')).textContent).toBe("The till couldn't confirm this card payment. Look for it in the store's payments and with the card provider. If the customer was charged, refund it with the card provider first, then release it here.");
  await openRelease();
  expect(within(screen.getByTestId(dialog)).getByText("The till restarted before it could check this card payment. Release it only after you have looked in the store's payments and found no charge.")).toBeTruthy();
  await tickAndConfirm();
  expect(release.mock.calls).toEqual([[unknown.id, { noChargeFound: true }]]);
});

it('D5: a captured payment missing from the store requires the provider confirmation', timing, async () => {
  const { release } = show([recheck], recheckOnly, { kind: 'store_cannot_find' });
  expect(screen.getByTestId(id(recheck, 'restart-recheck')).textContent).toBe('The till recorded this card payment as taken and the store cannot find it. If the customer was charged, refund it with the card provider first, then release it here.');
  expect(screen.queryByTestId(id(recheck, 'restart-check'))).toBeNull();
  await openRelease(recheck);
  expect(within(screen.getByTestId(dialog)).getByText('The till recorded this card payment as taken and the store cannot find it. Release it only after you have checked with the card provider.')).toBeTruthy();
  expect(screen.getByTestId(`${dialog}-tick`).getAttribute('aria-label')).toBe('No charge of €8.00 left with the card provider');
  await press(`${dialog}-confirm`);
  expect(release).not.toHaveBeenCalled();
  await tickAndConfirm();
  expect(release.mock.calls).toEqual([[recheck.id, { storeCannotFind: true }]]);
});

it('D6: over-capture shows both amounts and requires confirming the refunded amount', timing, async () => {
  const { release } = show([over], neither, { kind: 'server_amount_differs', change: { tillMinor: 1000, serverMinor: 1250 } });
  const description = 'The store changed this card payment from €10.00 to €12.50.';
  const refund = 'This sale needs less. Refund the card payment with the card provider first, then release it here and take the right amount.';
  expect(screen.getByTestId(id(over, 'restart-amount')).textContent).toBe(description);
  expect(screen.getByTestId(id(over, 'restart-amount-over')).textContent).toBe(refund);
  await openRelease(over);
  expect(within(screen.getByTestId(dialog)).getByText(description)).toBeTruthy();
  expect(screen.getByTestId(`${dialog}-charged`).textContent).toBe(refund);
  expect(screen.getByTestId(`${dialog}-tick`).getAttribute('aria-label')).toBe('The store has this card payment at a different amount, and €12.50 has been refunded with the card provider');
  await tickAndConfirm();
  expect(release.mock.calls).toEqual([[over.id, { serverAmountDiffers: true }]]);
});

it('D7: over-capture without a remembered till amount names only the store amount', timing, async () => {
  show([over], neither, { kind: 'server_amount_differs', change: null });
  const description = 'The store changed this card payment to €12.50.';
  expect(screen.getByTestId(id(over, 'restart-amount')).textContent).toBe(description);
  await openRelease(over);
  expect(within(screen.getByTestId(dialog)).getByText(description)).toBeTruthy();
});

it('D8: a changed amount without over-capture has no release', timing, () => {
  show([recheck], neither, { kind: null, change: { tillMinor: 1000, serverMinor: 800 } });
  expect(screen.getByTestId(id(recheck, 'restart-amount')).textContent).toBe('The store changed this card payment from €10.00 to €8.00.');
  expect(screen.queryByTestId(id(recheck, 'restart-release'))).toBeNull();
});

it('D9: a not-found recheck is not described as pending', timing, async () => {
  show([recheck], recheckOnly, { kind: 'lookup_first', failureReason: 'not_found' });
  await press(id(recheck, 'restart-check'));
  expect(screen.queryByTestId(id(recheck, 'restart-recheck-error'))).toBeNull();
});

it('C4: an over-capture outside the restart lists shows both amounts in the cart', timing, () => {
  show([over], neither, { cart: true, kind: 'server_amount_differs', change: { tillMinor: 1000, serverMinor: 1250 } });
  const notice = within(screen.getByTestId('cart-restart-legs'));
  expect(notice.getByTestId(`cart-restart-over-${over.id}`).textContent).toBe('The store changed a card payment from €10.00 to €12.50, more than this sale needs. Refund it with the card provider, then release it on the payment screen.');
});

it('C5: a changed payment outside the restart lists shows the amount change in the cart', timing, () => {
  show([recheck], neither, { cart: true, kind: null, change: { tillMinor: 1000, serverMinor: 800 } });
  expect(screen.getByTestId(`cart-restart-amount-${recheck.id}`).textContent).toBe('The store changed a card payment from €10.00 to €8.00.');
});
