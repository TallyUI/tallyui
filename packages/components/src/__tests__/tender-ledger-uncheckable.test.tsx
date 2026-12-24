import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createSimulatedDriver, SERVER_LEG_UNKNOWN, SIMULATED_PROVIDER, type CollectResult, type Payment, type PaymentDriver } from '@tallyui/pos';
import { Cart } from '../sale/cart';
import { claimTake, releaseTake } from '../sale/take-in-flight';
import { Tender } from '../sale/tender';
import { TenderLedger } from '../sale/tender-ledger';
import { blue, SaleHarness, sale, traits } from './sale-harness';

const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const checkFirst = "This till can't cancel this card payment. Check it before you do anything else.";
const noDriver = "This till can't check or cancel this card payment. Look it up with the card provider before you take any money again.";
const checked = "This till checked this card payment and got no final answer, and it can't cancel it. Look it up with the card provider before you take any money again.";
const answer = (outcome: CollectResult['outcome']): CollectResult => ({ outcome, amountMinor: 400, providerRefs: {}, receipt: {}, transport: 'bluetooth' });
const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };
afterEach(cleanup);

function show(mode: 'missing' | 'empty' | 'neither' | 'settle' | 'void' = 'empty', status: 'pending' | 'authorized' = 'pending', intent = true, manager = true) {
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>().mockRejectedValue(new Error('offline'));
  const driver: PaymentDriver = { ...createSimulatedDriver(), captureModes: ['server'], settle };
  if (mode === 'neither') delete driver.settle;
  if (mode === 'void') driver.void = async () => ({ ok: false, reason: 'unknown_payment' });
  else delete driver.void;
  const drivers = mode === 'missing' ? undefined : createPaymentDriverRegistry();
  if (mode !== 'empty') drivers?.register(driver);
  const props = { methods: [method], drivers, approveRelease: manager ? vi.fn(async () => null) : undefined };
  const tree = (patch: Partial<typeof sale> = {}, host?: string) => <SaleHarness capabilities={{ orderCreate: 17 }}>{(current) =>
    host === 'cart' ? <Cart sale={current} tenderLedger={props} /> : host === 'tender' ? <Tender sale={current} {...props} />
      : <TenderLedger sale={{ ...current, ...patch }} {...props} />}</SaleHarness>;
  const view = render(tree());
  act(() => sale.add(blue, traits));
  act(() => sale.startTender('cash'));
  const add = () => {
    let id!: string;
    act(() => {
      id = sale.addTender({ method: 'external', methodId: method.id, captureMode: 'server', amountMinor: 400, status })!;
      if (intent) expect(sale.setTenderIntent(id, 'pi_' + id)).toBe(true);
    });
    return id;
  };
  const id = add();
  const get = (suffix: string) => screen.getByTestId(`tender-leg-${id}-${suffix}`);
  const query = (suffix: string) => screen.queryByTestId(`tender-leg-${id}-${suffix}`);
  const unchanged = () => {
    expect(query('manager-release')).toBeNull();
    expect(query('uncheckable')).toBeNull();
    expect(query('release-needs-manager')).toBeNull();
  };
  return { id, get, query, settle, unchanged, add, change: (patch: Partial<typeof sale>, host?: string) => view.rerender(tree(patch, host)) };
}

it('A1 receipt has no buttons or new warning', () => {
  const { id, change, unchanged } = show();
  change({ stage: { kind: 'receipt' } as typeof sale.stage });
  unchanged();
  expect(within(screen.getByTestId('tender-leg-' + id)).queryAllByRole('button')).toHaveLength(0);
});

it('A2 taking, restart release, unknown and recheck keep their own exits', () => {
  const { id, change, unchanged, get } = show();
  act(() => { expect(claimTake(sale.order.id)).toBe(true); });
  try { unchanged(); } finally { act(() => releaseTake(sale.order.id)); }
  expect(get('manager-release')).toBeTruthy();
  change({ restartRelease: () => 'server_amount_differs' });
  unchanged();
  expect(get('restart-release')).toBeTruthy();
  for (const kind of ['unknown', 'recheck']) {
    change({ restartLegs: { unknown: [], recheck: [], [kind]: [id] } });
    unchanged();
    expect(get('restart-' + kind)).toBeTruthy();
  }
});

it('A3 excludes reopened, locked, partial, counted and non-server authorizations', () => {
  const { change, unchanged } = show('empty', 'authorized');
  const { order } = sale;
  const patches: Partial<Payment>[] = [{ reopened: true }, { locked: true }, { captureMode: 'device' },
    { partial: { status: 'authorized', chargedMinor: 300, providerRefs: {}, resolution: 'refunded' } }];
  for (const patch of patches) {
    change({ order: { ...order, payments: [{ ...order.payments[0], ...patch }] } });
    unchanged();
  }
  change({ order: { ...order, afterClose: { sessionId: 's', createdAt: '', payments: order.payments, taxMinor: 0, fees: [], shipping: [] } } });
  unchanged();
});

it.each(['missing', 'empty', 'void', 'settle'] as const)('A4 authorized with %s registry offers release and no generic void', (mode) => {
  const { get, query } = show(mode, 'authorized', mode !== 'missing');
  expect(get('uncheckable').textContent).toBe("The card provider may be holding money for this payment. This till can't take it or cancel it. Look it up with the card provider before you take any money again.");
  expect(get('manager-release').textContent).toBe('Release payment');
  expect(query('void')).toBeNull();
});

it('A5 E4 without intent Cancel voids locally and says Cancelled', async () => {
  const { get, query, unchanged } = show('empty', 'pending', false);
  unchanged();
  expect(get('unknown').textContent).toBe(SERVER_LEG_UNKNOWN);
  await press(get('held-void'));
  expect(get('status').textContent).toBe('Cancelled');
  expect(query('released')).toBeNull();
  expect(query('released-no-reference')).toBeNull();
});

it('A6 missing drivers leaves the held warning and reader error', async () => {
  const { unchanged, get } = show('missing');
  unchanged();
  expect(get('unknown').textContent).toBe(SERVER_LEG_UNKNOWN);
  await press(get('held-void'));
  expect(get('held-error').textContent).toBe("The reader couldn't void it: void_unsupported");
});

it('A7 void driver keeps its own Release only after unknown_payment', async () => {
  const { unchanged, get, query } = show('void');
  unchanged();
  expect(query('release')).toBeNull();
  await press(get('check'));
  unchanged();
  await press(get('held-void'));
  unchanged();
  expect(get('release')).toBeTruthy();
});

it.each(['empty', 'neither'] as const)('A8 %s registry offers release without check, including through Tender and Cart', async (mode) => {
  const { get, query, change } = show(mode);
  expect(get('uncheckable').textContent).toBe(noDriver);
  expect(query('unknown')).toBeNull();
  expect(query('check')).toBeNull();
  expect(get('manager-release')).toBeTruthy();
  await press(get('held-void'));
  expect(get('held-error').textContent).toBe("This till can't cancel this card payment.");
  for (const host of ['cart', 'tender']) {
    change({}, host);
    expect(get('manager-release')).toBeTruthy();
  }
});

it('A9 A10 check first, then offer release only on the checked leg in this view until another check starts', async () => {
  const { get, query, add, settle, change } = show('settle');
  const second = add();
  expect(get('uncheckable').textContent).toBe(checkFirst);
  expect(query('manager-release')).toBeNull();
  expect(query('unknown')).toBeNull();
  await press(get('check'));
  expect(get('uncheckable').textContent).toBe(checked);
  expect(get('manager-release')).toBeTruthy();
  expect(screen.queryByTestId(`tender-leg-${second}-manager-release`)).toBeNull();
  await press(get('held-void'));
  expect(get('held-error').textContent).toBe("This till can't cancel this card payment.");
  let reject!: () => void;
  settle.mockReturnValueOnce(new Promise((_, fail) => { reject = () => fail(new Error('unknown_payment')); }));
  await press(get('check'));
  expect(query('manager-release')).toBeNull();
  expect(get('uncheckable').textContent).toBe(checkFirst);
  await act(async () => reject());
  expect(get('manager-release')).toBeTruthy();
  expect(query('release')).toBeNull();
  change({}, 'tender');
  expect(get('uncheckable').textContent).toBe(checkFirst);
});

it.each(['saving', 'register_closing', 'settle_unsupported'])('A11 %s does not count as a check', async (reason) => {
  const { get, query, settle } = show('settle');
  await press(get('check'));
  expect(get('manager-release')).toBeTruthy();
  settle.mockRejectedValueOnce(new Error(reason));
  await press(get('check'));
  expect(get('uncheckable').textContent).toBe(checkFirst);
  expect(query('manager-release')).toBeNull();
});

it('A12 capture_barred says already taken and offers only check and cancel', async () => {
  const { id, get, query, settle } = show('settle');
  act(() => { expect(sale.barTenderCapture(id)).toBe(true); });
  settle.mockResolvedValue(answer('captured'));
  await press(get('check'));
  expect(get('uncheckable').textContent).toBe("This card payment was already taken, so it can't be cancelled here. Ask a manager.");
  expect(query('manager-release')).toBeNull();
  expect(get('check')).toBeTruthy();
  expect(get('held-void')).toBeTruthy();
});

it.each(['captured', 'declined', 'cancelled'] as const)('A13 %s ends the hold', async (outcome) => {
  const { get, query, settle, unchanged } = show('settle');
  settle.mockResolvedValue(answer(outcome));
  await press(get('check'));
  unchanged();
  expect(query('held-void')).toBeNull();
  expect(query('check')).toBeNull();
});

it.each(['A4', 'A8', 'A10'])('D1 %s without approval instructs the cashier to park', async (row) => {
  const { get, query } = show(row === 'A10' ? 'settle' : 'empty', row === 'A4' ? 'authorized' : 'pending', true, false);
  if (row === 'A10') await press(get('check'));
  expect(get('uncheckable')).toBeTruthy();
  expect(get('release-needs-manager').textContent).toBe("Only a manager can release this payment, and this till can't ask one here. Park the sale.");
  expect(query('manager-release')).toBeNull();
});
