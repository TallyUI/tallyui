import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, orderDraftSchema, PAYMENT_NOT_RELEASABLE, SIMULATED_PROVIDER, type CollectResult, type PaymentDriver } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { shortTime } from '../sale/since-text';
import { TenderLedger } from '../sale/tender-ledger';
import { claimVoid, releaseVoid } from '../sale/void-in-flight';
import { blue, SaleHarness, sale, traits } from './sale-harness';

type Props = Parameters<typeof TenderLedger>[0];
const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const dialog = 'payment-release-dialog', manager = { approvedBy: '7', approvedByName: 'Pat' };
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
const confirm = () => press(dialog + '-confirm');
const type = (value: string) => fireEvent.change(screen.getByTestId(dialog + '-reason'), { target: { value } });
const disabled = () => {
  const button = screen.getByTestId(dialog + '-confirm') as HTMLButtonElement;
  return button.getAttribute('aria-disabled') === 'true' || button.disabled === true;
};
const error = (text = 'The payment was not released. Try again.') => {
  expect(screen.getByRole('alert')).toBe(screen.getByTestId(dialog + '-error'));
  expect(screen.getByRole('alert').textContent).toBe(text);
  expect(disabled()).toBe(false);
};
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
let db: RxDatabase | undefined;
afterEach(async () => { cleanup(); await db?.remove(); db = undefined; });

async function open(row = 'A8', reference = 'pi_1', journal = true) {
  const approveRelease = vi.fn<NonNullable<Props['approveRelease']>>().mockResolvedValue(manager);
  const beforeVoid = vi.fn<NonNullable<Props['beforeVoid']>>().mockResolvedValue(true);
  const afterVoid = vi.fn<NonNullable<Props['afterVoid']>>();
  const release = vi.fn<typeof sale.releaseUncheckableLeg>((id, input) => sale.releaseUncheckableLeg(id, input));
  const drivers = createPaymentDriverRegistry();
  const driver: PaymentDriver = { ...createSimulatedDriver(), captureModes: ['server'], settle: async () => { throw new Error('offline'); } };
  delete driver.void;
  if (row === 'A10') drivers.register(driver);
  const tree = (patch: Partial<typeof sale> = {}) => <><SaleHarness capabilities={{ orderCreate: 17 }} drafts={db?.drafts}>{(current) =>
    <TenderLedger sale={{ ...current, releaseUncheckableLeg: release, ...patch }} methods={[method]} drivers={drivers} approveRelease={approveRelease}
      beforeVoid={journal ? beforeVoid : undefined} afterVoid={journal ? afterVoid : undefined} />}</SaleHarness><PortalHost /></>;
  const view = render(tree());
  act(() => sale.add(blue, traits));
  act(() => sale.startTender('cash'));
  act(() => {
    const id = sale.addTender({ method: 'external', methodId: method.id, captureMode: 'server', amountMinor: 400, status: row === 'A4' ? 'authorized' : 'pending' })!;
    if (reference) expect(sale.setTenderIntent(id, reference)).toBe(true);
  });
  const leg = sale.order.payments[0], prefix = 'tender-leg-' + leg.id + '-';
  if (row === 'A10') await press(prefix + 'check');
  await press(prefix + 'manager-release');
  type('  No charge  ');
  return { approveRelease, release, beforeVoid, afterVoid, leg, prefix, driver, drivers, unmount: view.unmount,
    change: (patch?: Partial<typeof sale>) => view.rerender(tree(patch)) };
}

it.each([{}, { approvedBy: undefined }, { approvedBy: 7 }, { approvedBy: '  ' }])('D1 malformed approval %j leaves confirm and cancel usable', async answer => {
  const { approveRelease, release, beforeVoid } = await open();
  approveRelease.mockResolvedValueOnce(answer as typeof manager);
  await confirm();
  error('A manager did not approve this. The payment was not released.');
  expect(release).not.toHaveBeenCalled();
  expect(beforeVoid).not.toHaveBeenCalled();
  expect(sale.order.payments[0].status).toBe('pending');
  await press(dialog + '-cancel');
  expect(screen.queryByTestId(dialog)).toBeNull();
});

it.each([7, '  '])('D2 ignores manager name %j and shows the approving id', async approvedByName => {
  const { approveRelease, release, leg, prefix } = await open();
  approveRelease.mockResolvedValueOnce({ approvedBy: 'm1', approvedByName } as typeof manager);
  await confirm();
  expect(release.mock.calls).toStrictEqual([[leg.id, { approvedBy: 'm1', reason: 'No charge', check: 'not_possible' }]]);
  expect(screen.getByTestId(prefix + 'released').textContent).toContain('Released by m1 at');
});

it('D1 a throw after approval leaves the dialog ready to retry', async () => {
  const { release } = await open();
  release.mockImplementationOnce(() => { throw new Error('sale'); });
  await confirm();
  error();
  await confirm();
  expect(sale.order.payments[0].status).toBe('voided');
});

it('D2 blank or empty reason disables confirm', async () => {
  const { approveRelease } = await open();
  for (const reason of ['', '   ']) {
    type(reason);
    expect(disabled()).toBe(true);
    await confirm();
  }
  expect(approveRelease).not.toHaveBeenCalled();
});

it.each([['A4', ''], ['A4', '  '], ['A4', 'pi_1'], ['A8', 'pi_1'], ['A10', 'pi_1']])('D3 E1 %s reference "%s" and trimmed approval', async (row, reference) => {
  const { approveRelease, release, leg } = await open(row, reference, false);
  const text = screen.getByTestId(dialog).textContent;
  expect(text).toContain('Release this card payment?');
  expect(text).toContain(`Releasing only takes the payment of ${formatMoney({ amount: 400, currency: 'EUR' })} off this sale.`);
  expect(text).toContain('What the card provider shows');
  if (reference.trim()) {
    expect(text).toContain('Payment reference: pi_1');
    expect(screen.queryByTestId(dialog + '-no-reference')).toBeNull();
  } else expect(screen.getByTestId(dialog + '-no-reference').textContent).toBe('This payment has no payment reference. Check with the card provider by hand, by amount and time, whether the customer was charged.');
  await confirm();
  expect(approveRelease.mock.calls).toStrictEqual([[{ orderId: sale.order.id, legId: leg.id, amountMinor: 400, currency: 'EUR',
    status: leg.status, reason: 'No charge', ...(reference.trim() ? { reference } : {}) }]]);
  expect(release.mock.calls).toEqual([[leg.id, { ...manager, reason: 'No charge', check: row === 'A10' ? 'not_settled' : 'not_possible' }]]);
  expect(sale.order.payments[0].release?.reason).toBe('No charge');
  expect(screen.queryByTestId(dialog)).toBeNull();
});

it.each(['null', 'blank', 'throws'])('D4 D5 approval %s keeps the dialog usable without journalling', async (response) => {
  const { approveRelease, beforeVoid, release } = await open();
  if (response === 'throws') approveRelease.mockRejectedValueOnce(new Error('Approval unavailable'));
  else approveRelease.mockResolvedValueOnce(response === 'null' ? null : { approvedBy: '  ' });
  await confirm();
  error(response === 'throws' ? 'Approval unavailable' : 'A manager did not approve this. The payment was not released.');
  expect(beforeVoid).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
  await confirm();
  expect(release).toHaveBeenCalledTimes(1);
});

it('D6 D10 sale refuses during settlement, reverses the journal and allows retry even if afterVoid throws', async () => {
  const { leg, driver, approveRelease, beforeVoid, release, afterVoid } = await open();
  const pending = later<CollectResult>();
  driver.settle = () => pending.promise;
  const settlement = sale.settleTerminalLeg({ legId: leg.id, driver, method, transport: 'network' });
  afterVoid.mockImplementation(() => { throw new Error('journal error'); });
  await confirm();
  error(PAYMENT_NOT_RELEASABLE);
  expect(beforeVoid.mock.calls).toEqual([[leg]]);
  expect(afterVoid.mock.calls).toEqual([[leg, false]]);
  const calls = [approveRelease, beforeVoid, release, afterVoid].map(fn => fn.mock.invocationCallOrder[0]);
  expect(calls).toEqual([...calls].sort((a, b) => a - b));
  await confirm();
  expect(release).toHaveBeenCalledTimes(2);
  expect(afterVoid.mock.calls).toEqual([[leg, false], [leg, false]]);
  await act(async () => {
    pending.resolve({ outcome: 'captured', amountMinor: 400, providerRefs: {}, receipt: {}, transport: 'network' });
    await settlement;
  });
  expect(sale.order.payments[0].status).toBe('captured');
});

it('D7 D10 double press while busy approves, journals and releases once', async () => {
  const { leg, approveRelease, beforeVoid, release, afterVoid } = await open();
  const approval = later<typeof manager>();
  approveRelease.mockReturnValue(approval.promise);
  afterVoid.mockImplementation(() => { throw new Error('journal error'); });
  await act(async () => {
    const button = screen.getByTestId(dialog + '-confirm');
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(disabled()).toBe(true);
  expect((screen.getByTestId(dialog + '-reason') as HTMLTextAreaElement).readOnly).toBe(true);
  await act(async () => approval.resolve(manager));
  expect(approveRelease).toHaveBeenCalledTimes(1);
  expect(beforeVoid.mock.calls).toEqual([[leg]]);
  expect(release).toHaveBeenCalledTimes(1);
  expect(afterVoid.mock.calls).toEqual([[leg, true]]);
  expect(screen.queryByTestId(dialog)).toBeNull();
});

it.each(['cancel', 'unmount', 'sale', 'settled', 'status', 'amount', 'driver'])('D8 pending approval expires on %s and stays closed', async (event) => {
  const { leg, prefix, driver, drivers, change, unmount, approveRelease, beforeVoid, release } = await open();
  const approval = later<typeof manager>();
  approveRelease.mockReturnValue(approval.promise);
  await confirm();
  if (event === 'cancel') await press(dialog + '-cancel');
  if (event === 'unmount') unmount();
  if (event === 'sale') change({ order: { ...sale.order, id: 'other' } });
  if (event === 'amount') change({ order: { ...sale.order, payments: [{ ...leg, amountMinor: 300 }] } });
  if (event === 'settled' || event === 'status') act(() => { expect(sale.setTenderStatus(leg.id, event === 'settled' ? 'captured' : 'authorized')).toBe(true); });
  if (event === 'driver') {
    driver.void = async () => ({ ok: true });
    act(() => drivers.register(driver));
  }
  expect(screen.queryByTestId(dialog)).toBeNull();
  if (event === 'driver') {
    delete driver.void;
    delete driver.settle;
    act(() => drivers.register(driver));
  }
  if (event !== 'unmount' && event !== 'settled') {
    change();
    expect(screen.queryByTestId(dialog)).toBeNull();
    await press(prefix + 'manager-release');
  }
  await act(async () => approval.resolve(manager));
  expect(beforeVoid).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
});

it.each(['false', 'throws', 'claimed'])('D9 D11 journal %s keeps the payment', async (response) => {
  const { leg, beforeVoid, afterVoid, release } = await open();
  if (response === 'claimed') expect(claimVoid(sale.order.id, leg.id)).toBe(true);
  else if (response === 'false') beforeVoid.mockResolvedValue(false);
  else beforeVoid.mockRejectedValue(new Error('journal'));
  try { await confirm(); } finally { if (response === 'claimed') releaseVoid(sale.order.id, leg.id); }
  error();
  expect(beforeVoid).toHaveBeenCalledTimes(response === 'claimed' ? 0 : 1);
  expect(afterVoid).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
});

it('D12 cancelling and reopening during beforeVoid reverses the journal once', async () => {
  const { prefix, leg, beforeVoid, afterVoid, release } = await open();
  const pending = later<boolean>();
  beforeVoid.mockReturnValue(pending.promise);
  await confirm();
  await press(dialog + '-cancel');
  await press(prefix + 'manager-release');
  await act(async () => pending.resolve(true));
  expect(release).not.toHaveBeenCalled();
  expect(afterVoid.mock.calls).toEqual([[leg, false]]);
  expect(screen.getByTestId(dialog)).toBeTruthy();
});

it.each(['pi_1', '', '  '])('E2 E3 released with reference "%s" before and after park and resume', async (reference) => {
  db = await createRxDatabase({ name: 'release' + Math.random().toString(36).slice(2), storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ drafts: { schema: orderDraftSchema } });
  const { prefix, approveRelease } = await open('A4', reference);
  if (!reference.trim()) approveRelease.mockResolvedValue({ approvedBy: '7' });
  await confirm();
  const { id, payments } = sale.order;
  const time = shortTime(payments[0].release!.at, 'en');
  const check = () => {
    expect(screen.getByTestId(prefix + 'status').textContent).toBe('Released');
    expect(screen.getByTestId(prefix + 'released').textContent).toBe(`Released by ${reference.trim() ? 'Pat' : '7'} at ${time}, not cancelled: No charge`);
    if (reference.trim()) expect(screen.queryByTestId(prefix + 'released-no-reference')).toBeNull();
    else expect(screen.getByTestId(prefix + 'released-no-reference').textContent).toBe('It had no payment reference. Check the money with the card provider by hand.');
  };
  check();
  act(() => sale.cancelTender());
  await act(async () => { expect(await sale.park()).toBeNull(); });
  await act(async () => { expect(await sale.resume(id)).toBeNull(); });
  act(() => sale.startTender('cash'));
  check();
});
