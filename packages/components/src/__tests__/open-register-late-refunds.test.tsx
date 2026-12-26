import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { RxDatabase } from 'rxdb';
import { MoneyFormatProvider } from '@tallyui/core';
import { addPosRefundCollection, closeSession, writeClosure, type UnlistedRefund } from '@tallyui/pos';
import { OpenRegisterCard, type OpenRegisterCardProps } from '../register/open-register-card';
import { Button } from '../ui/button';
import { findFiber } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession } from './register-harness';

let now = 0;
vi.mock('../lib/clock', () => ({ monotonicNow: () => now }));
afterEach(() => {
  cleanup();
  now = 0;
});

const first: UnlistedRefund = {
  refundId: 'r', orderId: 'sale', sessionId: 'old', closureNumber: 44, closedAt: '2026-12-20T08:00:00Z',
  amountMinor: 400, cashMinor: 400, byMethod: { cash: 400 }, refundedAt: '2026-12-20T07:58:10Z', appliedAt: '2026-12-20T11:00:00Z',
};
const second = { ...first, refundId: 's', closureNumber: 45 };
const paid = { refundId: 'r', cashMinor: 400, answer: 'paid_out' };
const date = new Date(first.refundedAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'medium' });
const sentence = `A cash refund of €4.00 was made on ${date}, in the session of closure 44, and is on no closure yet.`;
const question = 'Was this refund paid out already?';
const button = () => screen.getByTestId('open-register-button') as HTMLButtonElement;
const needed = () => screen.queryByTestId('open-register-late-refund-needed');
const block = () => screen.queryByTestId('open-register-late-refund-r');
const already = (id = 'r') => screen.getByTestId(`open-register-late-refund-paid-out-${id}`);
const later = (id = 'r') => screen.getByTestId(`open-register-late-refund-not-yet-${id}`);
const open = () => act(async () => { fireEvent.click(button()); });
function expectUnpicked(id = 'r') {
  expect(already(id).getAttribute('aria-checked')).toBe('false');
  expect(later(id).getAttribute('aria-checked')).toBe('false');
}

function mount(rows: UnlistedRefund[] | null = [first], { heldCashMinor = 0, blind = false, currency = 'EUR', comma = false } = {}) {
  const openSession = vi.fn().mockResolvedValue(undefined);
  const onOpened = vi.fn();
  const view = (unlistedRefunds: UnlistedRefund[] | null) => {
    const register = {
      heldCashMinor, blind, actions: { openSession }, ...(unlistedRefunds && { unlistedRefunds }),
    } as unknown as OpenRegisterCardProps['register'];
    const card = <OpenRegisterCard register={register} currency={currency} configuredFloatMinor={10000} onOpened={onOpened} />;
    return comma ? <MoneyFormatProvider format={{ decimalSeparator: ',', thousandSeparator: '.' }}>{card}</MoneyFormatProvider> : card;
  };
  const { rerender } = render(view(rows));
  return { openSession, onOpened, update: (next: UnlistedRefund[]) => rerender(view(next)) };
}

const { closureNumber: _number, closedAt: _closed, ...withoutClosure } = first;
const noClosureSentence = `A cash refund of €4.00 was made on ${date}, in a session that has no closure on this till.`;
const noClosureHelp = "It stays out of this drawer's figures. This session's report lists it.";

it('E20 asks about a refund without a closure and sends its answer', async () => {
  const { openSession } = mount([withoutClosure]);
  expect(block()?.textContent).toContain(noClosureSentence);
  expect(screen.getByText(noClosureHelp)).toBeTruthy();
  expect(screen.getByRole('radiogroup', { name: `${noClosureSentence} ${question}` })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/closure \d|\{n\}|undefined/);
  fireEvent.click(already());
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toStrictEqual([paid]);
});

it('E21 shows numbered and unnumbered questions with their own help on one card', () => {
  mount([first, { ...withoutClosure, refundId: 's', sessionId: 'B' }]);
  expect(screen.getAllByText(question)).toHaveLength(2);
  expect(block()?.textContent).toContain(sentence);
  expect(block()?.textContent).toContain("It stays out of this drawer's figures. This session's report lists it with the closure it belongs to.");
  const other = screen.getByTestId('open-register-late-refund-s');
  expect(other.textContent).toContain(noClosureSentence);
  expect(other.textContent).toContain(noClosureHelp);
});

it.each([{ rows: null }, { rows: [] }])('A1 missing or empty refunds ($rows) leave the call unchanged', async ({ rows }) => {
  const { openSession } = mount(rows);
  expect(block()).toBeNull();
  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(button().disabled).toBe(false);
  await open();
  expect(openSession.mock.calls[0]?.[0]).toStrictEqual({ expectedFloatMinor: 10000, countedFloatMinor: 10000, heldCashMinor: 0 });
});

it('A2 shows the cash, origin and question with no default and requires an answer', async () => {
  const { openSession } = mount();
  expect(block()?.textContent).toContain(sentence);
  expect(block()?.textContent).toContain(question);
  expect(screen.getByTestId('open-register-late-refund-pick-r').getAttribute('aria-label')).toBe(`${sentence} ${question}`);
  expectUnpicked();
  expect(button().disabled).toBe(true);
  await open();
  expect(openSession).not.toHaveBeenCalled();
  // Exercise the handler's own guard even though the disabled button blocks clicks.
  const card = screen.getByTestId('open-register-card');
  const before = card.textContent;
  const onPress = findFiber(button(), fiber => fiber.type === Button)?.memoizedProps?.onPress as () => Promise<void>;
  await act(onPress);
  expect(openSession).not.toHaveBeenCalled();
  expect(card.textContent).toBe(before);
  expect(needed()?.textContent).toBe('Answer for each refund to open the register.');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('W14 gives the refund date including the year in the cash sentence', () => {
  mount();
  expect(screen.getByText(sentence).textContent).toBe(sentence);
  expect(screen.getByText(sentence).textContent).toContain('2026');
});

it('W15 separates equal refunds on one closure by seconds in both sentences and accessible names', () => {
  const other = { ...first, refundId: 's', refundedAt: '2026-12-20T07:58:30Z' };
  mount([first, other]);
  const otherDate = new Date(other.refundedAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'medium' });
  const otherSentence = sentence.replace(date, otherDate);
  expect(screen.getByText(sentence).textContent).not.toBe(screen.getByText(otherSentence).textContent);
  expect(screen.getByRole('radiogroup', { name: `${sentence} ${question}` })).toBe(screen.getByTestId('open-register-late-refund-pick-r'));
  expect(screen.getByRole('radiogroup', { name: `${otherSentence} ${question}` })).toBe(screen.getByTestId('open-register-late-refund-pick-s'));
});

it.each(['radio', 'label'])('A3 Already paid by %s', async (target) => {
  const { openSession } = mount();
  fireEvent.click(target === 'radio' ? already() : screen.getByText('Already paid'));
  expect(needed()).toBeNull();
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toEqual([paid]);
});

it('A4 Not yet', async () => {
  const { openSession } = mount();
  fireEvent.click(screen.getByText('Not yet'));
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toEqual([{ ...paid, answer: 'not_yet' }]);
});

it('A5 requires both answers and sends them in refund order', async () => {
  const { openSession } = mount([first, second]);
  fireEvent.click(later('s'));
  expect(button().disabled).toBe(true);
  fireEvent.click(already());
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toEqual([paid, { refundId: 's', cashMinor: 400, answer: 'not_yet' }]);
});

it('A6 notes card-only refunds without asking', async () => {
  const { openSession } = mount([{ ...first, cashMinor: 0, byMethod: { card: 400 } }]);
  expect(block()).toBeNull();
  expect(needed()).toBeNull();
  expect(button().disabled).toBe(false);
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toEqual([]);
});

it('A7 shows and sends only the cash part of a mixed refund', async () => {
  const { openSession } = mount([{ ...first, amountMinor: 1000, cashMinor: 300, byMethod: { cash: 300, card: 700 } }]);
  expect(block()?.textContent).toContain('A cash refund of €3.00');
  fireEvent.click(already());
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toEqual([{ ...paid, cashMinor: 300 }]);
});

it('A8 forgets the answer when the cash amount changes', () => {
  const { update } = mount();
  fireEvent.click(already());
  expect(button().disabled).toBe(false);
  update([{ ...first, cashMinor: 300, byMethod: { cash: 300, card: 100 } }]);
  expectUnpicked();
  expect(button().disabled).toBe(true);
  update([first]);
  expectUnpicked();
});

it('A9 forgets a row that leaves and returns', () => {
  const { update } = mount();
  fireEvent.click(already());
  expect(button().disabled).toBe(false);
  update([]);
  expect(block()).toBeNull();
  update([first]);
  expectUnpicked();
});

it('A10 keeps the existing pick when a second refund arrives', () => {
  const { update } = mount();
  fireEvent.click(already());
  update([first, second]);
  expect(already().getAttribute('aria-checked')).toBe('true');
  expectUnpicked('s');
  expect(button().disabled).toBe(true);
  fireEvent.click(later('s'));
  expect(button().disabled).toBe(false);
});

it('A11 clears all answers after a changed list and clears the error on a pick', async () => {
  const { openSession, onOpened } = mount([first, second]);
  openSession.mockRejectedValueOnce(Object.assign(new Error(), { name: 'RegisterLateRefundsChangedError' }));
  fireEvent.click(already());
  fireEvent.click(later('s'));
  await open();
  const changed = 'The refunds changed while the register was opening. Answer for them again.';
  expect(screen.getByText(changed)).toBeTruthy();
  expect(onOpened).not.toHaveBeenCalled();
  expectUnpicked();
  expectUnpicked('s');
  fireEvent.click(later());
  expect(screen.queryByText(changed)).toBeNull();
});

it('W16 prompts another opening when the last question disappears after refusal', async () => {
  const { openSession, onOpened, update } = mount();
  openSession.mockRejectedValueOnce(Object.assign(new Error(), { name: 'RegisterLateRefundsChangedError' }));
  fireEvent.click(already());
  await open();
  const changed = 'The refunds changed while the register was opening. Answer for them again.';
  expect(screen.getByText(changed)).toBeTruthy();
  update([]);
  expect(screen.queryByText(changed)).toBeNull();
  expect(screen.getByText('The refunds changed while the register was opening. Open the register again.')).toBeTruthy();
  expect(button().disabled).toBe(false);
  await open();
  expect(openSession).toHaveBeenCalledTimes(2);
  expect(onOpened).toHaveBeenCalledWith(10000);
});

it('W19 does not ask for answers again when only a card refund is left', async () => {
  const { openSession, update } = mount();
  openSession.mockRejectedValueOnce(Object.assign(new Error(), { name: 'RegisterLateRefundsChangedError' }));
  fireEvent.click(already());
  await open();
  update([{ ...second, cashMinor: 0, byMethod: { card: 400 } }]);
  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.queryByText('The refunds changed while the register was opening. Answer for them again.')).toBeNull();
  expect(screen.getByText('The refunds changed while the register was opening. Open the register again.')).toBeTruthy();
});

it.each([false, true])('A12 short second press at 500 ms sends the current answer (changed = %s)', async (change) => {
  const { openSession } = mount([first], { heldCashMinor: 600 });
  openSession.mockRejectedValueOnce(Object.assign(new Error(), { name: 'RegisterOpeningCountBelowHeldError' }));
  fireEvent.change(screen.getByTestId('open-register-amount'), { target: { value: '5' } });
  fireEvent.click(already());
  await open();
  expect(openSession.mock.calls[0]?.[0].lateRefunds).toEqual([paid]);
  if (change) fireEvent.click(later());
  now = 500;
  await open();
  expect(openSession.mock.calls[1]?.[0]).toMatchObject({
    acceptBelowHeld: true, lateRefunds: [change ? { ...paid, answer: 'not_yet' } : paid],
  });
});

it('A13 shows only the amount error when invalid', () => {
  mount();
  fireEvent.change(screen.getByTestId('open-register-amount'), { target: { value: '5.123' } });
  expect(screen.getByTestId('open-register-invalid').textContent).toBe('Enter an amount with at most 2 decimal places.');
  expect(needed()).toBeNull();
});

it('A14 two presses in one tick open only once', async () => {
  const { openSession } = mount();
  fireEvent.click(already());
  await act(async () => {
    button().click();
    button().click();
  });
  expect(openSession).toHaveBeenCalledTimes(1);
});

it('A15 shows the refund amount blind', () => {
  mount([first], { blind: true });
  expect(block()?.textContent).toContain(sentence);
});

it.each([
  { currency: 'JPY', comma: false, amount: '¥400' },
  { currency: 'EUR', comma: true, amount: '€4,00' },
])('A16 formats $amount in the card currency and host format', ({ currency, comma, amount }) => {
  mount([first], { currency, comma });
  expect(block()?.textContent).toContain(`A cash refund of ${amount}`);
});

it.each([
  { row: 'A17', label: 'Already paid', answer: 'paid_out', expected: 10000 },
  { row: 'A18', label: 'Not yet', answer: 'not_yet', expected: 9600 },
])('$row real session records $answer and expects $expected', async ({ label, answer, expected }) => {
  const db = await createRegisterDb();
  try {
    const refunds = await addPosRefundCollection(db as unknown as RxDatabase);
    const { id: sessionId } = await seedSession(db);
    const session = await closeSession(db.register_sessions, sessionId, { counted: { cash: 10000 } });
    await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000,
      otherTenders: {}, movements: [], orders: [], refunds: [], softwareVersion: '1.0.0',
    });
    const createdAt = new Date().toISOString();
    await refunds.insert({
      id: 'r', commandId: 'r', orderId: 'sale', sessionId, registerId: 'register', status: 'applied', createdAt, updatedAt: createdAt,
      envelope: {
        id: 'r', type: 'order.refund', version: 2, createdAt, deviceId: 'till', attempt: 1,
        payload: { clientRefundId: 'r', orderId: 'sale', sessionId, registerId: 'register', createdAt, lines: [],
          shippingMinor: 400, adjustmentMinor: 0, totalMinor: 400, destination: 'original_method', reason: 'Return' },
      },
      result: { byMethod: { cash: 400 }, totalMinor: 400, refunds: [{ id: 'r', paymentId: 'payment', totalMinor: 400, state: 'Settled' }] },
    });
    render(
      <RegisterHarness db={db} overrides={{ refunds, capabilities: { orderCreate: 1, register: 7 } }}>
        {(register) => <>
          <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={10000} />
          {register.session && <span data-testid="expected">{register.expected.cash}</span>}
        </>}
      </RegisterHarness>,
    );
    fireEvent.click(await screen.findByText(label));
    await open();
    await waitFor(() => expect(screen.getByTestId('expected').textContent).toBe(String(expected)));
    expect((await refunds.findOne('r').exec(true)).lateAnswer?.answer).toBe(answer);
    expect(block()).toBeNull();
  } finally {
    cleanup();
    await db.remove();
  }
});

it('A19 disables the radios and labels while opening', async () => {
  const { openSession } = mount();
  let finish!: () => void;
  openSession.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  fireEvent.click(already());
  fireEvent.click(button());
  expect(already().getAttribute('aria-disabled')).toBe('true');
  expect(later().getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByText('Not yet'));
  expect(already().getAttribute('aria-checked')).toBe('true');
  await act(async () => { finish(); });
});
