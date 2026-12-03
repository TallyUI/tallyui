import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { canVoidLeg, collectTerminalLeg, type PaymentDriver } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { claimTake, releaseTake } from '../sale/take-in-flight';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const method: PaymentMethodDescriptor = { ...paymentMethodOf('external'), id: 'terminal', capture: { mode: 'device', provider: 'simulated', hardware: null } };
const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' });
const reverse = () => vi.fn<NonNullable<PaymentDriver['void']>>().mockResolvedValue({ ok: true });
const dialog = 'tender-leg-partial-refund-dialog';
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
afterEach(cleanup);

async function seed({ voidMethod, voidable = false, reference = true, location = 'cart', chargedMinor = 900 }: {
  voidMethod?: PaymentDriver['void']; voidable?: boolean; reference?: boolean; location?: 'cart' | 'pane' | 'no-driver';
  chargedMinor?: number;
} = {}) {
  const methods = [voidable ? { ...method, capabilities: { ...method.capabilities, void: true } } : method];
  const driver: PaymentDriver = {
    provider: 'simulated', capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }), status$: { get: () => ({ connection: 'disconnected', reader: null }), subscribe: () => () => {} },
    collect: async () => ({ outcome: 'captured', amountMinor: chargedMinor, receipt: {}, providerRefs: reference ? { reference: 'R-77' } : {}, transport: 'bluetooth' }),
    ...(voidMethod ? { void: voidMethod } : {}),
  };
  const partialDriver = () => driver;
  const view = () => <><SaleHarness settings={settings} capabilities={{ orderCreate: 6 }}>{(sale) => location === 'pane'
    ? <Tender sale={sale} methods={methods} partialDriver={partialDriver} />
    : <><Tender sale={sale} ledger={false} methods={methods} /><Cart sale={sale} showTotal={false} tenderLedger={location === 'no-driver' ? { methods } : { methods, partialDriver }} /></>}</SaleHarness><PortalHost /></>;
  const { rerender } = render(view());
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000));
  act(() => sale.startTender('external'));
  act(() => { sale.removeTender(sale.order.payments[0].id); });
  let legId!: string;
  await act(async () => {
    const result = await collectTerminalLeg({ sale, method, driver, amountMinor: 1000, currency: 'EUR', transport: 'bluetooth' });
    if (chargedMinor === 900) expect(result).toMatchObject({ outcome: 'unrecorded', failureReason: 'under_charge', chargedMinor: 900 });
    else expect(result).toMatchObject({ outcome: 'unrecorded', failureReason: 'over_charge', chargedMinor });
    legId = result.legId!;
  });
  const id = (suffix: string) => `tender-leg-${legId}-${suffix}`;
  return { legId, id, descriptor: methods[0], get: (suffix: string) => screen.getByTestId(id(suffix)), query: (suffix: string) => screen.queryByTestId(id(suffix)), rerender: () => rerender(view()) };
}

it('(p1) names the amount taken, requested amount and reference, with only partial actions', async () => {
  const { get, query } = await seed({ voidMethod: reverse() });
  expect(get('partial').textContent).toBe(`The reader took ${money(900)} of ${money(1000)}`);
  expect(get('partial-ref').textContent).toBe('Reader ref R-77');
  expect(get('partial-void').textContent).toBe('Void on the reader');
  expect(get('partial-refunded').textContent).toBe("I've refunded it");
  expect(query('void')).toBeNull();
  expect(query('partial-hint')).toBeNull();
});

it('(p17) names the over-charge and confirms a refund of the full amount taken', async () => {
  const { id, get, query } = await seed({ chargedMinor: 1100 });
  expect(get('partial').textContent).toBe(`The reader took ${money(1100)}, more than the ${money(1000)} asked`);
  expect(query('partial-void')).toBeNull();
  expect(get('partial-hint').textContent).toBe(`This reader can't void. Refund ${money(1100)} on the reader, then confirm it here.`);
  await press(id('partial-refunded'));
  expect(screen.getByTestId(`${dialog}-confirm`).textContent).toBe(`I've refunded ${money(1100)} on the reader, ref R-77`);
});

it('(p2) directs the cashier to refund on a reader without void', async () => {
  const { get, query } = await seed();
  expect(query('partial-void')).toBeNull();
  expect(get('partial-hint').textContent).toBe(`This reader can't void. Refund ${money(900)} on the reader, then confirm it here.`);
  expect(get('partial-refunded')).toBeTruthy();
});

it('(p3) voids exactly what the reader took and records the cancellation', async () => {
  const voidMethod = reverse();
  const { legId, id, get, query } = await seed({ voidMethod });
  await press(id('partial-void'));
  expect(voidMethod).toHaveBeenCalledTimes(1);
  expect(voidMethod).toHaveBeenCalledWith({ legId, providerRefs: { reference: 'R-77' }, amountMinor: 900, currency: 'EUR' });
  expect(get('status').textContent).toBe('Cancelled');
  expect(get('partial').textContent).toMatch(/^€9\.00 voided on the reader · .+/);
  expect(get('partial-ref').textContent).toBe('Reader ref R-77');
  expect(query('partial-void')).toBeNull();
  expect(query('partial-refunded')).toBeNull();
  expect(query('void')).toBeNull();
});

it('(p4) never voids on render', async () => {
  const voidMethod = reverse();
  const { rerender } = await seed({ voidMethod });
  rerender();
  rerender();
  expect(voidMethod).not.toHaveBeenCalled();
});

it('(p5) keeps a failed reader void unresolved and shows the reason', async () => {
  const { id, get } = await seed({ voidMethod: reverse().mockResolvedValue({ ok: false, reason: 'reader_offline' }) });
  await press(id('partial-void'));
  expect(get('partial-error').textContent).toBe("The reader couldn't void it: reader_offline");
  expect(sale.order.payments[0].status).toBe('pending');
  expect(sale.order.payments[0].partial!.resolution).toBeUndefined();
  for (const button of ['partial-void', 'partial-refunded']) expect(get(button).getAttribute('aria-disabled')).not.toBe('true');
  await press(id('partial-refunded'));
  expect(screen.queryByTestId(id('partial-error'))).toBeNull();
});

it('(p6) disables both actions while the reader void is in flight', async () => {
  let finish!: () => void;
  const { id, get } = await seed({ voidMethod: () => new Promise((resolve) => { finish = () => resolve({ ok: true }); }) });
  await press(id('partial-void'));
  for (const button of ['partial-void', 'partial-refunded']) expect(get(button).getAttribute('aria-disabled')).toBe('true');
  expect(get('partial-void').textContent).toBe('Voiding…');
  await act(async () => { finish(); });
  expect(sale.order.payments[0]).toMatchObject({ status: 'voided', partial: { resolution: 'voided' } });
});

it('(p7) records a cashier-marked refund only after the amount and reference are confirmed', async () => {
  const { id, get, query } = await seed();
  await press(id('partial-refunded'));
  expect(sale.order.payments[0].status).toBe('pending');
  expect(sale.order.payments[0].partial!.resolution).toBeUndefined();
  expect(within(screen.getByTestId(dialog)).getByTestId(`${dialog}-confirm`).textContent).toBe(`I've refunded ${money(900)} on the reader, ref R-77`);
  await press(`${dialog}-cancel`);
  expect(screen.queryByTestId(dialog)).toBeNull();
  expect(sale.order.payments[0].partial!.resolution).toBeUndefined();
  await press(id('partial-refunded'));
  await press(`${dialog}-confirm`);
  expect(sale.order.payments[0]).toMatchObject({ status: 'failed', partial: { resolution: 'refunded' } });
  expect(get('partial').textContent).toMatch(/^€9\.00 marked refunded by cashier · .+/);
  expect(query('void')).toBeNull();
  expect(screen.getByTestId('tender-ledger').textContent).not.toContain('Refunded');
});

it('(p8) omits a missing reference from the line and confirmation', async () => {
  const { id, query } = await seed({ reference: false });
  expect(query('partial-ref')).toBeNull();
  await press(id('partial-refunded'));
  expect(screen.getByTestId(`${dialog}-confirm`).textContent).toBe(`I've refunded ${money(900)} on the reader`);
});

it('(p9) allows a confirmed refund without a partialDriver prop', async () => {
  const { id, get, query } = await seed({ location: 'no-driver', voidMethod: reverse() });
  expect(query('partial-void')).toBeNull();
  expect(get('partial-hint')).toBeTruthy();
  await press(id('partial-refunded'));
  await press(`${dialog}-confirm`);
  expect(sale.order.payments[0].partial!.resolution).toBe('refunded');
});

it('(p10) passes the driver through Tender to the pane ledger', async () => {
  const { id } = await seed({ location: 'pane', voidMethod: reverse() });
  expect(within(screen.getByTestId('tender-pane')).getByTestId(id('partial-void'))).toBeTruthy();
});

it('(p11) shows no generic Cancel payment on a partial leg, even when its method can void', async () => {
  const { descriptor, get, query } = await seed({ voidable: true, voidMethod: reverse() });
  expect(canVoidLeg(sale.order.payments[0], descriptor)).toBe(true);
  expect(query('void')).toBeNull();
  expect(get('partial-void')).toBeTruthy();
});

it('(p12) disables both partial actions while a take is in flight', async () => {
  const voidMethod = reverse();
  const { id, get } = await seed({ voidMethod });
  try {
    act(() => { claimTake(sale.order.id); });
    for (const button of ['partial-void', 'partial-refunded']) expect(get(button).getAttribute('aria-disabled')).toBe('true');
    await press(id('partial-void'));
    expect(voidMethod).not.toHaveBeenCalled();
  } finally {
    act(() => { releaseTake(sale.order.id); });
  }
  for (const button of ['partial-void', 'partial-refunded']) expect(get(button).getAttribute('aria-disabled')).not.toBe('true');
});

it('(p13) names the amount when the reader gave it back but the sale did not record the void', async () => {
  const { id, get } = await seed({ voidMethod: async () => {
    vi.spyOn(sale, 'resolvePartialTender').mockReturnValueOnce(false);
    return { ok: true };
  } });
  await press(id('partial-void'));
  expect(get('partial-error').textContent).toBe(`The reader gave back ${money(900)}, but the sale didn't record it. Confirm the refund to close it.`);
  expect(get('partial-refunded')).toBeTruthy();
});

it('(p14) sends only one reader void for two presses in one act', async () => {
  const voidMethod = reverse();
  const { get } = await seed({ voidMethod });
  const button = get('partial-void');
  await act(async () => { fireEvent.click(button); fireEvent.click(button); });
  expect(voidMethod).toHaveBeenCalledTimes(1);
});

it('(p15) offers only refund confirmation after an unrecorded void', async () => {
  const { id, get, query } = await seed({ voidMethod: async () => {
    vi.spyOn(sale, 'resolvePartialTender').mockReturnValueOnce(false);
    return { ok: true };
  } });
  await press(id('partial-void'));
  expect(query('partial-void')).toBeNull();
  expect(query('partial-hint')).toBeNull();
  expect(get('partial-refunded')).toBeTruthy();
});

it('(p16) shows the cashier when the sale refuses a confirmed refund', async () => {
  const { id, get } = await seed();
  await press(id('partial-refunded'));
  vi.spyOn(sale, 'resolvePartialLeg').mockResolvedValueOnce({ outcome: 'refused', reason: 'sale_refused' });
  await press(`${dialog}-confirm`);
  expect(get('partial-error').textContent).toBe("This payment couldn't be updated. Check the message above and try again.");
});
