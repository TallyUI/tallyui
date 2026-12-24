import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxCollection } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createPaymentDriverRegistry, createServerTerminalDriver, createSimulatedDriver, orderDraftSchema, SERVER_LEG_UNKNOWN, SIMULATED_PROVIDER, type CollectResult, type Payment, type PaymentDriver } from '@tallyui/pos';
import { Cart } from '../sale/cart';
import { claimTake, releaseTake } from '../sale/take-in-flight';
import { Tender } from '../sale/tender';
import { TenderLedger } from '../sale/tender-ledger';
import { blue, SaleHarness, sale, traits } from './sale-harness';

const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'card', capture: { mode: 'server', provider: SIMULATED_PROVIDER, hardware: null } };
const checkFirst = "This till can't cancel this card payment. Check it before you do anything else.";
const taken = "The card provider says this payment went through, so it can't be released on this till. Park the sale and sort the payment out with the card provider first.";
const missing = "This payment method isn't set up on this till right now, so the till can't check or cancel this payment. Turn the method on again, or park the sale.";
const noDriver = "This till can't check or cancel this card payment. Look it up with the card provider before you take any money again.";
const checked = "This till checked this card payment and got no final answer, and it can't cancel it. Look it up with the card provider before you take any money again.";
const answer = (outcome: CollectResult['outcome']): CollectResult => ({ outcome, amountMinor: 400, providerRefs: {}, receipt: {}, transport: 'bluetooth' });
const press = async (button: HTMLElement) => { await act(async () => { fireEvent.click(button); }); };
afterEach(cleanup);

function show(mode: 'missing' | 'empty' | 'neither' | 'settle' | 'void' = 'empty', status: 'pending' | 'authorized' = 'pending', intent = true, manager = true, drafts?: RxCollection) {
  const settle = vi.fn<NonNullable<PaymentDriver['settle']>>().mockRejectedValue(new Error('offline'));
  const driver: PaymentDriver = { ...createSimulatedDriver(), captureModes: ['server'], settle };
  if (mode === 'neither') delete driver.settle;
  if (mode === 'void') driver.void = async () => ({ ok: false, reason: 'unknown_payment' });
  else delete driver.void;
  const drivers = mode === 'missing' ? undefined : createPaymentDriverRegistry();
  if (mode !== 'empty') drivers?.register(driver);
  const props = { methods: [method], drivers, approveRelease: manager ? vi.fn(async () => null) : undefined };
  const tree = (patch: Partial<typeof sale> = {}, host?: string) => <SaleHarness capabilities={{ orderCreate: 17 }} drafts={drafts}>{(current) =>
    host === 'off' ? null : host === 'both' ? <><TenderLedger sale={current} {...props} /><TenderLedger sale={current} {...props} /></>
      : host === 'cart' ? <Cart sale={current} tenderLedger={props} /> : host === 'tender' ? <Tender sale={current} {...props} />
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
  return { id, get, query, settle, unchanged, add, props, change: (patch: Partial<typeof sale>, host?: string) => view.rerender(tree(patch, host)) };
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

it('A12 L1 L2 L6 capture_barred survives a failed check until cancellation', async () => {
  const { id, get, query, settle } = show('settle');
  act(() => { expect(sale.barTenderCapture(id)).toBe(true); });
  settle.mockResolvedValueOnce(answer('captured'));
  await press(get('check'));
  expect(sale.order.payments[0].providerTaken).toBe(true);
  expect(get('uncheckable').textContent).toBe(taken);
  expect(query('manager-release')).toBeNull();
  expect(get('check')).toBeTruthy();
  expect(get('held-void')).toBeTruthy();
  await press(get('check'));
  expect(get('uncheckable').textContent).toBe(taken);
  expect(query('manager-release')).toBeNull();
  settle.mockResolvedValueOnce(answer('cancelled'));
  await press(get('check'));
  expect(get('status').textContent).toBe('Cancelled');
  expect(query('manager-release')).toBeNull();
});

it('L3 L5 remounted and simultaneous ledgers remember the answer even after driver removal', async () => {
  const { id, get, query, settle, props, change } = show('settle');
  act(() => { expect(sale.barTenderCapture(id)).toBe(true); });
  settle.mockResolvedValueOnce(answer('authorized'));
  await press(get('check'));
  expect(sale.order.payments[0].providerTaken).toBe(true);
  change({}, 'off');
  expect(query('uncheckable')).toBeNull();
  change({}, 'both');
  expect(screen.getAllByTestId(`tender-leg-${id}-uncheckable`).map(node => node.textContent)).toEqual([taken, taken]);
  expect(query('manager-release')).toBeNull();
  props.drivers = createPaymentDriverRegistry();
  change({});
  expect(get('uncheckable').textContent).toBe(taken);
  expect(query('manager-release')).toBeNull();
  expect(query('check')).toBeNull();
});

it('L4 park and resume keeps the provider warning', async () => {
  const db = await createRxDatabase({ name: 'ledger' + Math.random().toString(36).slice(2), storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  try {
    await db.addCollections({ drafts: { schema: orderDraftSchema } });
    const { id, get, query, settle } = show('settle', 'pending', true, true, db.drafts);
    const orderId = sale.order.id;
    act(() => { expect(sale.barTenderCapture(id)).toBe(true); });
    settle.mockResolvedValueOnce(answer('captured'));
    await press(get('check'));
    act(() => sale.cancelTender());
    await act(async () => { expect(await sale.park()).toBeNull(); });
    await act(async () => { expect(await sale.resume(orderId)).toBeNull(); });
    act(() => sale.startTender('cash'));
    expect(sale.order.payments[0].providerTaken).toBe(true);
    expect(get('uncheckable').textContent).toBe(taken);
    expect(query('manager-release')).toBeNull();
  } finally { cleanup(); await db.remove(); }
});

it('L7 real server driver without void reports a barred authorization', async () => {
  const { id, props, get, query } = show('empty');
  const driver = createServerTerminalDriver({ provider: SIMULATED_PROVIDER, client: { collect: vi.fn(), cancel: vi.fn(),
    status: async () => ({ ok: true, paymentIntentId: 'pi_' + id, state: 'authorized' }) } });
  act(() => { props.drivers!.register({ ...driver, void: undefined }); expect(sale.barTenderCapture(id)).toBe(true); });
  await press(get('check'));
  expect(sale.order.payments[0].providerTaken).toBe(true);
  expect(get('uncheckable').textContent).toBe(taken);
  expect(query('manager-release')).toBeNull();
});

it('L8 L10 L11 a missing method differs from a method without a matching driver', () => {
  const { props, change, get, query } = show('settle');
  props.methods = [];
  change({});
  expect(get('uncheckable').textContent).toBe(missing);
  expect(query('manager-release')).toBeNull();
  expect(query('check')).toBeNull();
  props.methods = [method];
  change({});
  expect(get('uncheckable').textContent).toBe(checkFirst);
  expect(get('check')).toBeTruthy();
  expect(query('manager-release')).toBeNull();
  props.methods = [{ ...method, capture: { ...method.capture, provider: 'other' } }];
  change({});
  expect(get('uncheckable').textContent).toBe(noDriver);
  expect(get('manager-release')).toBeTruthy();
});

it.each(['pending', 'authorized'] as const)('L9 L12 missing method still offers release for %s', status => {
  const { props, change, get, query } = show(status === 'pending' ? 'empty' : 'settle', status);
  props.methods = [];
  change({});
  expect(get('uncheckable').textContent).toBe(status === 'pending' ? noDriver : "The card provider may be holding money for this payment. This till can't take it or cancel it. Look it up with the card provider before you take any money again.");
  expect(query('check')).toBeNull();
  expect(get('manager-release')).toBeTruthy();
});

it('L13 a driver with void keeps the same warning and buttons', () => {
  const { id, unchanged, get } = show('void');
  const row = () => screen.getByTestId('tender-leg-' + id).innerHTML;
  const before = row();
  act(() => { expect(sale.noteTenderTaken(id)).toBe(true); });
  expect(sale.order.payments[0].providerTaken).toBe(true);
  expect(row()).toBe(before);
  unchanged();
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
