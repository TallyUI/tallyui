import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConnectorUnauthorizedError, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import type { PosOrder, PosOrderPayment, TillSession } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SalePayments, type SalePaymentsProps } from '../order/sale-payments';

afterEach(() => cleanup());

const at = '2026-12-31T09:00:00.000Z';
const method = (from: 'cash' | 'external', id: string, title: string, over: Partial<PaymentMethodDescriptor> = {}): PaymentMethodDescriptor => ({ ...paymentMethodOf(from), id, title, ...over });
const cash = method('cash', 'pos_cash', 'Cash'), card = method('external', 'pos_card', 'Card machine'), cheque = method('external', 'pos_cheque', 'Cheque');
const online = method('external', 'stripe', 'Stripe', { capture: { mode: 'gateway', provider: 'stripe', hardware: null } });
const voucher = method('external', 'voucher', 'Voucher', { kind: 'stored_value' });
const broken = method('external', 'broken', 'Broken', { unavailable: { message: 'Not set up.' } });
const methods = [cash, card, cheque, online, voucher, broken];
const till: TillSession = { registerId: 'register-1', session: { id: 's1', status: 'open' } };

const paidCash: PosOrderPayment = { id: 'pay-1', method: 'cash', methodId: 'pos_cash', amountMinor: 1200, tenderedMinor: 2000, changeMinor: 800, sessionId: 's1', takenAt: at };
const paidCard: PosOrderPayment = { id: 'pay-2', method: 'external', methodId: 'pos_card', amountMinor: 700, sessionId: 's1', takenAt: at };
const waiting: PosOrderPayment = { ...paidCash, correction: { commandId: 'command-1', method: 'external', methodId: 'pos_card', by: '7', at } };
const sale = (payments: PosOrderPayment[] = [paidCash], over: Partial<PosOrder> = {}): PosOrder => {
  const totalMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);
  return { id: 'sale', sessionId: 's1', registerId: 'register-1', commandId: 'command-sale', createdAt: at, updatedAt: at, currency: 'EUR', pricesIncludeTax: false, lines: [], customer: null,
    subtotalMinor: totalMinor, totalMinor, taxMinor: 0, discountMinor: 0, syncStatus: 'applied', payments, serverRefs: { orderId: '115', displayId: '1001', totalMinor },
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' }, ...over };
};
type Change = NonNullable<SalePaymentsProps['onChange']>;
type Check = NonNullable<SalePaymentsProps['onCheck']>;
const done = { kind: 'done' as const, paymentId: 'store-1', methodId: 'pos_card' };

function show(over: Partial<SalePaymentsProps> = {}) {
  const onChange = vi.fn<Change>(async () => done), onCheck = vi.fn<Check>(async () => done);
  let props: SalePaymentsProps = { order: sale(), paymentMethods: methods, offered: true, till, cashier: { id: '7', name: 'Pat' }, onChange, onCheck, ...over };
  const tree = () => <><SalePayments {...props} /><PortalHost /></>;
  const view = render(tree());
  return { onChange, onCheck, unmount: view.unmount, update: (next: Partial<SalePaymentsProps>) => { props = { ...props, ...next }; view.rerender(tree()); } };
}
const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); await settle(); };
const buttonOf = (id = 'pay-1') => screen.queryByTestId(`sale-payment-change-${id}`);
const sheet = () => screen.queryByTestId('tender-change-sheet');
const confirm = () => screen.getByTestId('tender-change-confirm');
const disabled = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true' || (element as HTMLButtonElement).disabled === true;
const message = () => screen.queryByTestId('sale-payments-message')?.textContent;
const alert = () => within(sheet()!).queryByRole('alert')?.textContent;
async function pick(title: string, id = 'pay-1') {
  await press(`sale-payment-change-${id}`);
  await screen.findByTestId('tender-change-sheet');
  await act(async () => { fireEvent.click(screen.getByRole('radio', { name: title })); });
  await settle();
}
const change = async (title = 'Card machine', id = 'pay-1') => { await pick(title, id); await press('tender-change-confirm'); };
/** An answer the test gives when it wants to. */
function held<T>() {
  const calls: Array<{ resolve: (value: T) => void; reject: (error: unknown) => void }> = [];
  return { calls, answer: () => new Promise<T>((resolve, reject) => { calls.push({ resolve, reject }); }) };
}

describe('the button', () => {
  it.each<[string, Partial<SalePaymentsProps>]>([
    ['no onChange', { onChange: undefined }], ['the store does not offer it', { offered: false }], ['the app does not say', { offered: undefined }], ['no cashier', { cashier: undefined }],
    ['no other method', { paymentMethods: [cash, online, voucher, broken] }],
  ])('SPM1: %s: the payments are listed, without a button', (_name, over) => {
    show({ order: sale([paidCash, paidCard]), ...over });
    expect(screen.getByTestId('sale-payment-pay-1').textContent).toContain('Cash');
    expect(screen.getByTestId('sale-payment-pay-1').textContent).toContain('€12.00');
    expect(screen.getByTestId('sale-payment-pay-2').textContent).toContain('€7.00');
    expect(buttonOf()).toBeNull();
    // The card payment could still go to cash where only its own method is missing.
    if (!over.paymentMethods) expect(buttonOf('pay-2')).toBeNull();
  });

  it('SPM2: only a payment that may be changed has it; the others are listed without it', () => {
    show({ order: sale([paidCash, { ...paidCard, storePaymentId: 'store-page' }]) });
    expect(buttonOf()!.textContent).toBe('Change payment method');
    expect(screen.getByTestId('sale-payment-pay-2')).toBeTruthy();
    expect(buttonOf('pay-2')).toBeNull();
  });

  it.each<[string, Partial<SalePaymentsProps>]>([
    ['unavailable', { replaced: true }], ['not_by_hand', { order: sale([{ ...paidCash, captureMode: 'server' }]) }], ['other_register', { till: { ...till, registerId: 'register-2' } }],
    ['session_closed', { till: { registerId: 'register-1' } }], ['counting', { till: { registerId: 'register-1', session: { id: 's1', status: 'counting' } } }],
    ['refunded', { refunded: true }], ['waiting', { order: sale([waiting]) }],
  ])('SPM3: %s: no button', (_reason, over) => {
    show(over);
    expect(screen.getByTestId('sale-payment-pay-1')).toBeTruthy();
    expect(buttonOf()).toBeNull();
  });

  it('SPM4: offline there is no button, and "Check again" waits for the connection', async () => {
    const { onCheck, update } = show({ order: sale([waiting, paidCard]), online: false });
    expect(buttonOf('pay-2')).toBeNull();
    expect(disabled(screen.getByTestId('sale-payment-check-pay-1'))).toBe(true);
    expect(screen.getByTestId('sale-payment-pay-1').textContent).toContain('Changing a payment method needs a connection to the store.');
    await press('sale-payment-check-pay-1');
    expect(onCheck).not.toHaveBeenCalled();
    update({ online: true });
    expect(screen.getByTestId('sale-payment-pay-1').textContent).not.toContain('needs a connection');
    expect(disabled(screen.getByTestId('sale-payment-check-pay-1'))).toBe(false);
    expect(buttonOf('pay-2')).toBeTruthy();
  });
});

describe('the sheet', () => {
  it('SPM5: it names the payment that was pressed, and asks for that one', async () => {
    const { onChange } = show({ order: sale([{ ...paidCash, amountMinor: 500 }, paidCard]) });
    await pick('Cheque', 'pay-2');
    expect(within(sheet()!).getByRole('heading').textContent).toBe('Change payment method');
    expect(sheet()!.textContent).toContain('Card machine, €7.00');
    expect(sheet()!.textContent).toContain('This changes the record only. No money is taken or given back.');
    expect(confirm().textContent).toBe('Change to Cheque');
    await press('tender-change-confirm');
    expect(onChange.mock.calls).toEqual([[{ orderId: 'sale', paymentId: 'pay-2', to: { method: 'external', methodId: 'pos_cheque' }, by: '7', byName: 'Pat' }]]);
  });

  it.each<[string, PosOrderPayment, string[]]>([
    ['cash', paidCash, ['Card machine', 'Cheque']],
    ['cash without a method id', { ...paidCash, methodId: undefined }, ['Card machine', 'Cheque']],
    ['card', { ...paidCard, id: 'pay-1' }, ['Cash', 'Cheque']],
    ['a method the store no longer lists', { ...paidCard, id: 'pay-1', methodId: 'gone' }, ['Cash', 'Card machine', 'Cheque']],
  ])('SPM6: %s: the choices are the other methods recorded by hand that can be used', async (_name, payment, titles) => {
    show({ order: sale([payment]) });
    await press('sale-payment-change-pay-1');
    expect(within(sheet()!).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(titles);
  });

  it('SPM7: nothing is chosen at first, and nothing can be sent then; a new sheet starts empty again', async () => {
    const { onChange } = show();
    await press('sale-payment-change-pay-1');
    expect(within(sheet()!).getAllByRole('radio').map((radio) => radio.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(disabled(confirm())).toBe(true);
    await press('tender-change-confirm');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: 'Cheque' })); });
    await press('tender-change-dismiss');
    await waitFor(() => expect(sheet()).toBeNull());
    await press('sale-payment-change-pay-1');
    expect(disabled(confirm())).toBe(true);
  });

  it('SPM8: pressed twice at once: asked once', async () => {
    const { calls, answer } = held<Awaited<ReturnType<Change>>>(), onChange = vi.fn<Change>(answer);
    show({ onChange });
    await pick('Cheque');
    const button = confirm();
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    await settle();
    await press('tender-change-confirm');
    expect(onChange).toHaveBeenCalledTimes(1);
    await act(async () => { calls[0].resolve(done); });
  });

  it('SPM9: while the request runs it cannot be closed, also when the order shows the change as waiting', async () => {
    const { calls, answer } = held<Awaited<ReturnType<Change>>>(), { update } = show({ onChange: answer });
    await change();
    const tryToClose = async () => {
      await press('tender-change-dismiss');
      await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
      await settle();
      expect(sheet()).toBeTruthy();
    };
    await tryToClose();
    // The hook writes the change on the order before it asks.
    update({ order: sale([waiting]) });
    await tryToClose();
    update({ order: sale() });
    await act(async () => { calls[0].resolve({ kind: 'refused', code: 'x', message: 'Not today.' }); });
    expect(alert()).toBe('Your store did not change this payment. It said: Not today.');
    await press('tender-change-dismiss');
    await waitFor(() => expect(sheet()).toBeNull());
  });

  it('SPM23: an amount the cash method cannot take is refused before the store is asked', async () => {
    const stepped = { ...cash, defaults: { ...cash.defaults, rounding: { incrementMinor: 5, mode: 'nearest' as const } } };
    const { onChange, update } = show({ paymentMethods: [stepped, card, cheque], order: sale([{ ...paidCard, id: 'pay-1', amountMinor: 1203 }]) });
    await pick('Cash');
    expect(alert()).toBe("€12.03 can't be paid with Cash: it only takes multiples of €0.05.");
    expect(disabled(confirm())).toBe(true);
    await press('tender-change-confirm');
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('radio', { name: 'Cheque' })); });
    expect(alert()).toBeUndefined();
    expect(disabled(confirm())).toBe(false);
    await press('tender-change-dismiss');
    update({ order: sale([{ ...paidCard, id: 'pay-1', amountMinor: 1205 }]) });
    await pick('Cash');
    expect(disabled(confirm())).toBe(false);
  });
});

describe('the answer to a change', () => {
  it('SPM10: done: the sheet closes and the sale says so', async () => {
    show();
    await change();
    await waitFor(() => expect(sheet()).toBeNull());
    expect(message()).toBe('Payment changed to Card machine.');
    await press('sale-payment-change-pay-1');
    expect(message()).toBeUndefined();
  });

  const refused = (reason: string | undefined, over = {}) => ({ kind: 'refused' as const, code: 'wcpos_payment_not_correctable', message: 'Not today.', ...(reason !== undefined && { reason }), ...over });
  const blocked = (reason: 'other_register' | 'counting' | 'session_closed' | 'refunded' | 'not_by_hand' | 'unavailable') => ({ kind: 'blocked' as const, reason });
  it.each<[string, Awaited<ReturnType<Change>>, string, Partial<SalePaymentsProps>?]>([
    ['blocked other_register', blocked('other_register'), 'This payment was taken on another register. Change it there.'],
    ['blocked other_register, named', blocked('other_register'), 'This payment was taken on Front counter. Change it there.', { registerName: 'Front counter' }],
    ['blocked counting', blocked('counting'), "The drawer is being counted, so this payment can't be changed now."],
    ['blocked session_closed', blocked('session_closed'), "The session this payment was taken in is closed, so its payment method can't be changed here."],
    ['blocked refunded', blocked('refunded'), "This sale has a refund, so its payment method can't be changed."],
    ['blocked not_by_hand', blocked('not_by_hand'), 'Only payments recorded by hand can be changed.'],
    ['blocked unavailable', blocked('unavailable'), "This payment can't be changed now."],
    ['not offered', { kind: 'not_offered' }, "This payment can't be changed now."],
    ['refused refunded', refused('refunded'), "This sale has a refund, so its payment method can't be changed."],
    ['refused already_corrected', refused('already_corrected'), 'This payment was already changed in your store. Open the sale in your store to see it.'],
    ['refused method_invalid', refused('method_invalid'), 'Card machine is not enabled for the till in your store.'],
    ['refused off_rounding_increment without a step', refused('off_rounding_increment'), 'Your store did not change this payment. It said: Not today.'],
    ['refused off_rounding_increment', refused('off_rounding_increment'), "€12.00 can't be paid with Card machine: it only takes multiples of €0.10.",
      { paymentMethods: [cash, { ...card, defaults: { ...card.defaults, rounding: { incrementMinor: 10, mode: 'nearest' } } }] }],
    ['refused without a reason', refused(undefined), 'Your store did not change this payment. It said: Not today.'],
    ['refused before the payments were read', refused(undefined, { unread: true }), 'Your store did not change this payment. It said: Not today.'],
    ['gone', { kind: 'gone' }, 'Your store no longer has this order. The payment was not changed.'],
  ])('SPM11: %s: the sheet stays open with the reason', async (_name, outcome, sentence, over) => {
    show({ onChange: async () => outcome, ...over });
    await change();
    expect(alert()).toBe(sentence);
    expect(message()).toBeUndefined();
    // Choosing again is possible, and the choice is kept.
    expect(disabled(confirm())).toBe(false);
    expect(confirm().textContent).toBe('Change to Card machine');
  });
  it('SPM11: a new press clears the old reason', async () => {
    const { calls, answer } = held<Awaited<ReturnType<Change>>>();
    show({ onChange: answer });
    await change();
    await act(async () => { calls[0].resolve({ kind: 'gone' }); });
    expect(alert()).toBeTruthy();
    await press('tender-change-confirm');
    expect(alert()).toBeUndefined();
    await act(async () => { calls[1].resolve(done); });
  });

  it('SPM12: nothing was sent: the sheet stays open and says the payment was not changed', async () => {
    show({ onChange: async () => ({ kind: 'retry', reason: 'network', sent: false }) });
    await change();
    expect(alert()).toBe('Your store could not be reached. The payment was not changed.');
  });

  it.each<[string, Change]>([
    ['SPM13: sent and no answer', async () => ({ kind: 'retry', reason: 'network', sent: true })],
    ['SPM14: the call failed', async () => { throw new Error('storage'); }],
  ])('%s: the sheet closes and the row says it is not confirmed, never "not changed"', async (_name, onChange) => {
    const { update } = show({ onChange });
    await change();
    update({ order: sale([waiting]) });
    await waitFor(() => expect(sheet()).toBeNull());
    expect(message()).toBeUndefined();
    expect(screen.getByTestId('sale-payment-waiting-pay-1').textContent).toBe('Your store has not confirmed the change from Cash to Card machine. It still counts as Cash here.');
    expect(document.body.textContent).not.toMatch(/not changed|did not change/);
  });
  it('SPM14: the store did not take the sign-in: the sheet stays open and says so', async () => {
    show({ onChange: async () => { throw new ConnectorUnauthorizedError('expired', 401); } });
    await change();
    expect(alert()).toBe('Your store did not accept the sign-in, so the payment was not changed. Sign in again, then try again.');
  });
});

describe('a change that waits', () => {
  it('SPM15: the row says so and offers to check, also where no change can be made now', async () => {
    const { onCheck } = show({ order: sale([paidCard, waiting]), offered: undefined, cashier: undefined, onChange: undefined });
    expect(screen.getByTestId('sale-payment-waiting-pay-1').textContent).toBe('Your store has not confirmed the change from Cash to Card machine. It still counts as Cash here.');
    expect(screen.queryByTestId('sale-payment-waiting-pay-2')).toBeNull();
    expect(screen.getByTestId('sale-payment-check-pay-1').textContent).toBe('Check again');
    await press('sale-payment-check-pay-1');
    expect(onCheck.mock.calls).toEqual([[{ orderId: 'sale', paymentId: 'pay-1' }]]);
  });

  const check = async (onCheck: Check, over: Partial<SalePaymentsProps> = {}) => {
    const shown = show({ order: sale([waiting]), onCheck, ...over });
    await press('sale-payment-check-pay-1');
    return shown;
  };
  it.each<[string, Awaited<ReturnType<Check>>, string | undefined]>([
    ['done', done, 'Payment changed to Card machine.'],
    ['not there', { kind: 'absent' }, 'Your store did not make this change. The payment is still Cash.'],
    ['nothing on record', { kind: 'none' }, undefined],
    ['gone', { kind: 'gone' }, 'Your store no longer has this order. The payment is still Cash.'],
  ])('SPM16: checked, %s', async (_name, outcome, sentence) => {
    await check(async () => outcome);
    expect(message()).toBe(sentence);
  });

  it.each<[string, Check, string]>([
    ['the payments were not shown', async () => ({ kind: 'refused', code: 'forbidden', message: 'No.', unread: true }), "Your store did not show this sale's payments. The change is still not confirmed."],
    ['no answer', async () => ({ kind: 'retry', reason: 'network', sent: true }), 'Your store could not be reached. The change is still not confirmed.'],
    ['nothing was sent', async () => ({ kind: 'retry', reason: 'network', sent: false }), 'Your store could not be reached. The change is still not confirmed.'],
    ['the call failed', async () => { throw new Error('storage'); }, 'Your store could not be reached. The change is still not confirmed.'],
    ['the sign-in was not taken', async () => { throw new ConnectorUnauthorizedError('expired', 401); }, 'Your store did not accept the sign-in. The change is still not confirmed.'],
  ])('SPM17: checked, %s: still waiting, never "did not change"', async (_name, onCheck, sentence) => {
    await check(onCheck);
    expect(message()).toBe(sentence);
    expect(document.body.textContent).not.toMatch(/did not (change|make)/);
    expect(screen.getByTestId('sale-payment-waiting-pay-1')).toBeTruthy();
    expect(disabled(screen.getByTestId('sale-payment-check-pay-1'))).toBe(false);
  });

  it.each<[string, string | undefined, string]>([
    ['', undefined, 'Your store did not change this payment. It said: Not today.'],
    [' because of a refund', 'refunded', "This sale has a refund, so its payment method can't be changed."],
  ])('SPM18: checked, refused%s', async (_name, reason, sentence) => {
    await check(async () => ({ kind: 'refused', code: 'x', message: 'Not today.', ...(reason && { reason }) }));
    expect(message()).toBe(sentence);
  });

  it('SPM8: "Check again" pressed twice at once: asked once', async () => {
    const { calls, answer } = held<Awaited<ReturnType<Check>>>(), onCheck = vi.fn<Check>(answer);
    show({ order: sale([waiting]), onCheck });
    const button = screen.getByTestId('sale-payment-check-pay-1');
    await act(async () => { fireEvent.click(button); fireEvent.click(button); });
    await settle();
    expect(onCheck).toHaveBeenCalledTimes(1);
    await act(async () => { calls[0].resolve({ kind: 'none' }); });
    await press('sale-payment-check-pay-1');
    expect(onCheck).toHaveBeenCalledTimes(2);
  });

  it('SPM19: changed twice: the row names the method before the last change', () => {
    const entry = { by: '7', at, storePaymentId: 'store-1' };
    show({ order: sale([{ ...paidCard, id: 'pay-1', methodId: 'pos_cheque', correctedFrom: [{ ...entry, method: 'cash', methodId: 'pos_cash' }, { ...entry, method: 'external', methodId: 'pos_card', storePaymentId: 'store-2' }] }, paidCard]) });
    expect(screen.getByTestId('sale-payment-pay-1').textContent).toContain('Cheque');
    expect(screen.getByTestId('sale-payment-changed-pay-1').textContent).toBe('Changed from Card machine');
    expect(screen.queryByTestId('sale-payment-changed-pay-2')).toBeNull();
  });
});

describe('a manager has to approve', () => {
  it.each<[string, NonNullable<SalePaymentsProps['approve']>]>([['says no', async () => null], ['fails', async () => { throw new Error('closed'); }]])('SPM20: %s: nothing is sent and the choice is kept', async (_name, approve) => {
    const { onChange } = show({ approve });
    await change();
    expect(onChange).not.toHaveBeenCalled();
    expect(confirm().textContent).toBe('Change to Card machine');
    expect(disabled(confirm())).toBe(false);
    expect(alert()).toBeUndefined();
  });
  it('SPM21: asked once per press and before the store, and the name goes with the change', async () => {
    const { calls, answer } = held<{ approvedBy: string; approvedByName?: string } | null>(), approve = vi.fn(answer), { onChange } = show({ approve });
    await change();
    await press('tender-change-confirm');
    expect(approve.mock.calls).toEqual([[{ orderId: 'sale', paymentId: 'pay-1' }]]);
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => { calls[0].resolve({ approvedBy: '2', approvedByName: 'Kim' }); });
    await settle();
    expect(onChange.mock.calls).toEqual([[{ orderId: 'sale', paymentId: 'pay-1', to: { method: 'external', methodId: 'pos_card' }, by: '7', byName: 'Pat', approvedBy: '2', approvedByName: 'Kim' }]]);
  });
});

describe('another sale is shown', () => {
  const other = sale([{ ...paidCash }], { id: 'other' });
  it('SPM22: the open sheet closes', async () => {
    const { update } = show();
    await pick('Cheque');
    update({ order: other });
    await waitFor(() => expect(sheet()).toBeNull());
  });
  it.each<[string, Awaited<ReturnType<Change>>]>([['done', done], ['refused', { kind: 'refused', code: 'x', message: 'Not today.' }]])('SPM22: a late answer (%s) says nothing on the other sale, and that one can be changed', async (_name, outcome) => {
    const { calls, answer } = held<Awaited<ReturnType<Change>>>(), { update } = show({ onChange: answer });
    await change();
    update({ order: other });
    await waitFor(() => expect(sheet()).toBeNull());
    await act(async () => { calls[0].resolve(outcome); });
    await settle();
    expect(message()).toBeUndefined();
    expect(sheet()).toBeNull();
    await change('Cheque');
    expect(calls).toHaveLength(2);
    await act(async () => { calls[1].resolve({ ...done, methodId: 'pos_cheque' }); });
    expect(message()).toBe('Payment changed to Cheque.');
  });
  it('SPM22: a late check says nothing on the other sale', async () => {
    const { calls, answer } = held<Awaited<ReturnType<Check>>>(), { update } = show({ order: sale([waiting]), onCheck: answer });
    await press('sale-payment-check-pay-1');
    update({ order: other });
    await act(async () => { calls[0].resolve({ kind: 'absent' }); });
    await settle();
    expect(message()).toBeUndefined();
  });
  it('SPM22: approved after the other sale was shown: nothing is sent', async () => {
    const { calls, answer } = held<{ approvedBy: string } | null>(), { onChange, update } = show({ approve: answer });
    await change();
    update({ order: other });
    await act(async () => { calls[0].resolve({ approvedBy: '2' }); });
    await settle();
    expect(onChange).not.toHaveBeenCalled();
  });
  it('SPM22: a sentence about the first sale does not stay', async () => {
    const { update } = show();
    await change();
    await waitFor(() => expect(message()).toBe('Payment changed to Card machine.'));
    update({ order: other });
    await settle();
    expect(message()).toBeUndefined();
  });
});

describe('a payment a reader took', () => {
  const byDevice = { capture: { mode: 'device', provider: 'reader', hardware: null } } as const;
  const listings: Array<[string, PaymentMethodDescriptor[]]> = [['manual', [cash, card, cheque]], ['device', [{ ...cash, ...byDevice }, { ...card, ...byDevice }, cheque]], ['not listed', [cheque]]];
  const rows: Array<[string, PosOrderPayment, boolean]> = [['1 cash', paidCash, true], ['2 card by hand', { ...paidCard, captureMode: 'manual' }, true],
    ...['device', 'server', 'unknown', 'gateway'].map((captureMode): [string, PosOrderPayment, boolean] => [`3 to 5 ${captureMode}`, { ...paidCard, captureMode }, false])];
  it.each(rows.flatMap(([row, payment, byHand]) => listings.map(([listed, paymentMethods]) => [row, listed, byHand && listed !== 'device', payment, paymentMethods] as const)))(
    'SPM24: row %s, method %s: button %s', (_row, _listed, button, payment, paymentMethods) => {
      show({ order: sale([{ ...payment, id: 'pay-1' }]), paymentMethods });
      expect(screen.getByTestId('sale-payment-pay-1')).toBeTruthy();
      expect(!!buttonOf()).toBe(button);
    });
});

describe('a sentence holds only while the order agrees', () => {
  const entry = { by: '7', at, method: 'cash' as const, methodId: 'pos_cash', storePaymentId: 'store-1' };
  const once: PosOrderPayment = { ...paidCash, correctedFrom: [entry] }, twice: PosOrderPayment = { ...paidCard, id: 'pay-1', correctedFrom: [entry, { ...entry, storePaymentId: 'store-2' }] };
  const fails: Change = async () => { throw new Error('storage'); };
  const unavailable = "This payment can't be changed now.";

  it('SPM25: the call failed and no change is on record: the sheet closes and the sale says so', async () => {
    const { update } = show({ order: sale([once]), onChange: fails });
    await change();
    await waitFor(() => expect(sheet()).toBeNull());
    expect(message()).toBe(unavailable);
    update({ order: sale([{ ...once }]) });
    expect(message()).toBe(unavailable);
  });
  it('SPM26: the call failed and the change is on record: only the row says it is not confirmed', async () => {
    const { update } = show({ onChange: fails });
    await change();
    expect(message()).toBe(unavailable);
    update({ order: sale([waiting]) });
    expect(message()).toBeUndefined();
    expect(screen.getByTestId('sale-payment-waiting-pay-1')).toBeTruthy();
  });
  it('SPM27: the call failed and the change was recorded meanwhile: neither is said', async () => {
    const { update } = show({ order: sale([once]), onChange: fails });
    await change();
    update({ order: sale([twice]) });
    expect(message()).toBeUndefined();
    expect(screen.queryByTestId('sale-payment-waiting-pay-1')).toBeNull();
    expect(screen.getByTestId('sale-payment-changed-pay-1')).toBeTruthy();
  });

  it('SPM28: "did not make this change" stays when the change leaves the order, and goes when it turns out recorded', async () => {
    const { update } = show({ order: sale([{ ...waiting, correctedFrom: [entry] }]), onCheck: async () => ({ kind: 'absent' }) });
    await press('sale-payment-check-pay-1');
    const sentence = 'Your store did not make this change. The payment is still Cash.';
    expect(message()).toBe(sentence);
    update({ order: sale([once]) });
    expect(message()).toBe(sentence);
    update({ order: sale([twice]) });
    expect(message()).toBeUndefined();
  });
  it('SPM29: "still not confirmed" goes when the change is settled', async () => {
    const { update } = show({ order: sale([waiting]), onCheck: async () => ({ kind: 'retry', reason: 'network', sent: true }) });
    await press('sale-payment-check-pay-1');
    expect(message()).toBe('Your store could not be reached. The change is still not confirmed.');
    update({ order: sale([twice]) });
    expect(message()).toBeUndefined();
  });
});

describe('what can be sent', () => {
  it.each<[string, Partial<SalePaymentsProps>]>([['offline', { online: false }], ['no longer offered', { offered: false }]])('SPM30: %s with the sheet open: nothing is asked', async (_name, over) => {
    const approve = vi.fn(async () => ({ approvedBy: '2' })), { onChange, update } = show({ approve });
    await pick('Card machine');
    expect(disabled(confirm())).toBe(false);
    update(over);
    expect(disabled(confirm())).toBe(true);
    await press('tender-change-confirm');
    expect(approve).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
  it('SPM31: the reason stands directly above the confirm button, outside the part that scrolls', async () => {
    show({ onChange: async () => ({ kind: 'gone' }) });
    await change();
    expect(within(sheet()!).getByRole('alert').nextElementSibling?.contains(confirm())).toBe(true);
  });
  it('SPM32: cash without a method id is not named after a card method with the id "cash", which can be chosen', async () => {
    show({ order: sale([{ ...paidCash, methodId: undefined }]), paymentMethods: [method('external', 'cash', 'Card desk'), cheque] });
    expect(screen.getByTestId('sale-payment-pay-1').textContent).toContain('Cash');
    expect(screen.getByTestId('sale-payment-pay-1').textContent).not.toContain('Card desk');
    await press('sale-payment-change-pay-1');
    expect(within(sheet()!).getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(['Card desk', 'Cheque']);
  });
  it('SPM33: a cashier with an empty id is no cashier: no button', () => {
    show({ cashier: { id: '' } });
    expect(buttonOf()).toBeNull();
  });
  it('SPM34: the rounding step of a card method stops nothing: it counts for cash only', async () => {
    const stepped = { ...card, defaults: { ...card.defaults, rounding: { incrementMinor: 10, mode: 'nearest' as const } } };
    const { onChange } = show({ paymentMethods: [cash, stepped], order: sale([{ ...paidCash, amountMinor: 1203 }]) });
    await pick('Card machine');
    expect(alert()).toBeUndefined();
    expect(disabled(confirm())).toBe(false);
    await press('tender-change-confirm');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
