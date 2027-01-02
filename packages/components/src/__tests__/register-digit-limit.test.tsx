// A barcode scanner in keyboard mode types its digits into whatever has the focus. In a register's cash amounts, 12 or
// more digits before the decimal separator are refused whole, and a scan behind typed decimals has too many places. Each row of the spec's combination table is named by its id.
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyFormatProvider, type MoneyFormat, type StoreClosure } from '@tallyui/core';
import { denominations, type MovementType, type useRegisterSession } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { MovementSheet } from '../register/movement-sheet';
import { OpenRegisterCard } from '../register/open-register-card';
import { RecountSheet, type RecountSheetProps } from '../register/recount-sheet';
import { RegisterCount, type RegisterCountProps } from '../register/register-count';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

type Register = ReturnType<typeof useRegisterSession>;
type Actions = Register['actions'];

const TOO_LARGE = 'That number is too large. Clear it to type an amount.';
const PLACES = 'Enter an amount with at most 2 decimal places.';
const WHOLE = 'Enter a whole amount.';
const INVALID = 'Enter a valid amount.';
const EAN = '4006381333931';
const UPC = '036000291452';
const GTIN = '14006381333938';
/** The largest whole part an amount may have, and what it is in cents. */
const MOST = '99999999999';
const MOST_MINOR = 9_999_999_999_900;
/** A tile of 100,000,000,000.00, which has 12 whole digits, in a currency with no tiles of its own. */
const TILE_CURRENCY = 'NZD';
const LARGE_TILE = 10_000_000_000_000;
const COMMA: MoneyFormat = { decimalSeparator: ',', thousandSeparator: '.' };

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
  denominations[TILE_CURRENCY] = [LARGE_TILE, 10000];
});
afterEach(async () => {
  cleanup();
  delete denominations[TILE_CURRENCY];
  await db.remove();
});

const input = (id: string) => screen.getByTestId<HTMLInputElement>(id);
const type = (id: string, value: string) => fireEvent.change(input(id), { target: { value } });
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const isOff = (id: string) => screen.getByTestId<HTMLButtonElement>(id).disabled;
const shown = (id: string) => screen.queryByTestId(id) !== null;
const messages = () => [TOO_LARGE, PLACES, WHOLE, INVALID].flatMap((text) => screen.queryAllByText(text)).length;

/** The message once, at `message`; `button` is off and calls nothing; the digits stay in the field. */
async function expectRefused(row: { field: string; typed: string; message: string; button: string; action: ReturnType<typeof vi.fn>; text?: string }) {
  expect(screen.queryByTestId(row.message)?.textContent).toBe(row.text ?? TOO_LARGE);
  expect(messages()).toBe(1);
  expect(isOff(row.button)).toBe(true);
  await act(async () => { press(row.button); });
  expect(row.action).not.toHaveBeenCalled();
  expect(input(row.field).value).toBe(row.typed);
}

function withFormat(format: MoneyFormat | undefined, children: ReactNode) {
  return <MoneyFormatProvider format={format}>{children}</MoneyFormatProvider>;
}

interface OpeningOptions { currency?: string; configured?: number; last?: number; format?: MoneyFormat; keypad?: boolean }
async function mountOpening({ currency = 'USD', configured, last, format, keypad }: OpeningOptions = {}) {
  const action = vi.fn<Actions['openSession']>(async () => ({}) as never);
  render(withFormat(format,
    <RegisterHarness db={db}>
      {(register) => (
        <OpenRegisterCard currency={currency} configuredFloatMinor={configured} keypad={keypad} register={{
          ...register, actions: { ...register.actions, openSession: action },
          ...(last !== undefined && { lastClosure: { number: 1, counted: { cash: last } } as unknown as Register['lastClosure'] }),
        }} />
      )}
    </RegisterHarness>));
  await screen.findByTestId('open-register-card');
  return action;
}
const opening = { field: 'open-register-amount', message: 'open-register-invalid', button: 'open-register-button' };

interface CountOptions { currency?: string; blind?: boolean; stored?: Record<string, number>; others?: Record<string, number>; format?: MoneyFormat; approve?: RegisterCountProps['approve'] }
async function mountCount({ currency = 'USD', blind = false, stored, others, format, approve }: CountOptions = {}) {
  const session = await seedSession(db, 10000);
  await (await db.register_sessions.findOne(session.id).exec())!.incrementalPatch({ status: 'counting', ...(stored && { counted: stored }) });
  const action = vi.fn<Actions['closeSession']>(async () => ({}) as never);
  render(withFormat(format,
    <RegisterHarness db={db} overrides={{ blind }}>
      {(register) => register.session && (
        <RegisterCount currency={currency} approve={approve} register={{
          ...register, expected: { ...register.expected, ...others }, actions: { ...register.actions, closeSession: action },
        }} />
      )}
    </RegisterHarness>));
  await screen.findByTestId('register-count');
  return action;
}
const count = { field: 'count-amount', message: 'count-invalid', button: 'count-close' };
/** Closes a count of 100.00 with a sale not booked yet: the offer to leave it out appears, and `action` starts afresh. */
async function offerLeaveOut(action: Awaited<ReturnType<typeof mountCount>>) {
  action.mockRejectedValueOnce(Object.assign(new Error('Wait.'), {
    name: 'RegisterPageSaleNotBookedError', sales: [{ saleId: 'local', amountMinor: 1000, cashMinor: 600, currency: 'USD' }],
  }));
  type(count.field, '100');
  press(count.button);
  await screen.findByTestId('count-leave-out');
  expect(isOff('count-leave-out')).toBe(false);
  action.mockClear();
}
const LEFT_OUT = [{ saleId: 'local', amountMinor: 1000 }];
const card = { field: 'count-tender-external', message: 'count-tender-external-invalid', button: 'count-close' };

function mountRecount({ currency = 'USD', stripe = false, format }: { currency?: string; stripe?: boolean; format?: MoneyFormat } = {}) {
  const amounts = { cash: 20000, ...(stripe && { stripe: 500 }) };
  const closure: StoreClosure = {
    id: 'z-1', number: 1, registerId: 'r-1', sessionId: 's-1', reason: 'close', openedAt: '2026-12-01T08:00:00.000Z',
    closedAt: '2026-12-01T17:00:00.000Z', printCount: 0, unsyncedCount: 0, expected: amounts, counted: amounts, variance: {}, corrections: [],
  };
  const action = vi.fn<RecountSheetProps['onRecount']>(async () => ({ closure }));
  render(withFormat(format, <>
    <RecountSheet closure={closure} currency={currency} online cashier={{ id: '1', name: 'Mo', permissions: ['manageClosures'] }}
      onRecount={action} onSaved={vi.fn()} onOpenChange={vi.fn()} />
    <PortalHost />
  </>));
  type('recount-reason', 'Miscount');
  return action;
}
const recount = { field: 'recount-tender-cash', message: 'recount-tender-cash-invalid', button: 'recount-save' };

async function mountMovement(first: MovementType, { reason = 'Float', format, keypad }: { reason?: string; format?: MoneyFormat; keypad?: boolean } = {}) {
  await seedSession(db, 10000);
  const action = vi.fn<Actions['recordMovement']>(async () => ({ id: 'm-1' }) as never);
  const tree = (movement: MovementType) => withFormat(format,
    <RegisterHarness db={db}>
      {(register) => register.session && (
        <MovementSheet type={movement} currency="USD" keypad={keypad} onOpenChange={vi.fn()}
          register={{ ...register, actions: { ...register.actions, recordMovement: action } }} />
      )}
    </RegisterHarness>);
  const { rerender } = render(tree(first));
  await screen.findByTestId('movement-sheet');
  if (reason) type('movement-reason', reason);
  return { action, change: (movement: MovementType) => rerender(tree(movement)) };
}
const movement = { field: 'movement-amount', message: 'movement-invalid', button: 'movement-confirm' };

describe('opening count', () => {
  it.each([EAN, UPC, GTIN])('G1: %s is refused', async (typed) => {
    const action = await mountOpening({ configured: 20000 });
    type(opening.field, typed);
    await expectRefused({ ...opening, typed, action });
    expect(shown('opening-variance')).toBe(false);
  });

  it('G2: 11 digits open the register', async () => {
    const action = await mountOpening();
    type(opening.field, MOST);
    expect(messages()).toBe(0);
    press(opening.button);
    await waitFor(() => expect(action).toHaveBeenCalledWith(expect.objectContaining({ countedFloatMinor: MOST_MINOR })));
  });

  it.each([
    { chip: 'open-register-chip-configured', options: { configured: 40_063_813_339_300 } },
    { chip: 'open-register-chip-last', options: { configured: 20000, last: 40_063_813_339_300 } },
  ])('G3: $chip with 12 whole digits is refused as if typed', async ({ chip, options }) => {
    const action = await mountOpening(options);
    type(opening.field, '100');
    expect(messages()).toBe(0);
    press(chip);
    await expectRefused({ ...opening, typed: '400638133393.00', action });
  });

  it('G4: an amount typed over the digits opens', async () => {
    const action = await mountOpening();
    type(opening.field, EAN);
    expect(messages()).toBe(1);
    type(opening.field, '100');
    expect(messages()).toBe(0);
    press(opening.button);
    await waitFor(() => expect(action).toHaveBeenCalledWith(expect.objectContaining({ countedFloatMinor: 10000 })));
  });

  it('G5: a currency without decimals has the same limit', async () => {
    const action = await mountOpening({ currency: 'JPY' });
    type(opening.field, '100000000000');
    await expectRefused({ ...opening, typed: '100000000000', action });
    type(opening.field, MOST);
    expect(messages()).toBe(0);
    press(opening.button);
    await waitFor(() => expect(action).toHaveBeenCalledWith(expect.objectContaining({ countedFloatMinor: 99_999_999_999 })));
  });

  it('G6: a configured float that is too large is refused before anything is typed', async () => {
    const action = await mountOpening({ configured: 400_638_133_393_100 });
    await expectRefused({ ...opening, typed: `${EAN}.00`, action });
  });
});

describe('closing count', () => {
  it.each([EAN, UPC, GTIN])('C1: %s is refused', async (typed) => {
    const action = await mountCount();
    type(count.field, typed);
    await expectRefused({ ...count, typed, action });
    expect(shown('count-result')).toBe(false);
    expect(screen.getByTestId('count-entry').contains(screen.getByTestId(count.message))).toBe(false);
  });

  it('C2: a blind count is refused without a word about the expected cash', async () => {
    const action = await mountCount({ blind: true });
    type(count.field, EAN);
    await expectRefused({ ...count, typed: EAN, action });
    for (const id of ['count-result', 'count-expected', 'count-variance']) expect(shown(id)).toBe(false);
    expect(screen.getByTestId('register-count').textContent).not.toContain('100');
  });

  it('C3: 11 digits close', async () => {
    const action = await mountCount();
    type(count.field, MOST);
    expect(messages()).toBe(0);
    expect(shown('count-result')).toBe(true);
    press(count.button);
    await waitFor(() => expect(action).toHaveBeenCalledWith({ counted: { cash: MOST_MINOR } }));
  });

  it.each([
    { row: 'C4', typed: EAN, tile: 10000, shows: '100.00' },
    { row: 'C5', typed: '', tile: LARGE_TILE, shows: '100000000000.00' },
  ])('$row: a tile sets the count to its total', async ({ typed, tile, shows }) => {
    const action = await mountCount({ currency: TILE_CURRENCY });
    if (typed) type(count.field, typed);
    expect(messages()).toBe(typed ? 1 : 0);
    press('count-denominations');
    press(`den-tile-${tile}`);
    expect(input(count.field).value).toBe(shows);
    expect(messages()).toBe(0);
    expect(isOff(count.button)).toBe(false);
    press(count.button);
    await waitFor(() => expect(action).toHaveBeenCalledWith({ counted: { cash: tile } }));
  });

  it('C6: another tender is refused under its field, and the cash is fine', async () => {
    const action = await mountCount({ others: { external: 500 } });
    type(count.field, '100');
    press('count-other-tenders');
    type(card.field, EAN);
    await expectRefused({ ...card, typed: EAN, action });
    expect(shown('count-result')).toBe(true);
  });

  it('C7: folding the section keeps the message, once', async () => {
    const action = await mountCount({ others: { external: 500 } });
    type(count.field, '100');
    press('count-other-tenders');
    type(card.field, EAN);
    press('count-other-tenders');
    expect(shown(card.field)).toBe(false);
    expect(screen.getByTestId('count-other-tenders-invalid').textContent).toBe(TOO_LARGE);
    expect(messages()).toBe(1);
    expect(isOff(card.button)).toBe(true);
    await act(async () => { press(card.button); });
    expect(action).not.toHaveBeenCalled();
  });

  it('C8: only the tender that is too large has the message', async () => {
    const action = await mountCount({ others: { external: 500, stripe: 500 } });
    type(count.field, '100');
    press('count-other-tenders');
    type('count-tender-stripe', '5');
    type(card.field, EAN);
    await expectRefused({ ...card, typed: EAN, action });
    expect(shown('count-tender-stripe-invalid')).toBe(false);
  });

  it('C9: a stored count that is too large waits until it is retyped', async () => {
    const action = await mountCount({ stored: { cash: 400_638_133_393_100 } });
    await expectRefused({ ...count, typed: `${EAN}.00`, action });
    type(count.field, '100');
    expect(messages()).toBe(0);
    press(count.button);
    await waitFor(() => expect(action).toHaveBeenCalledWith({ counted: { cash: 10000 } }));
  });

  it('C10: the sale cannot be left out with a count that is too large', async () => {
    const action = await mountCount();
    await offerLeaveOut(action);
    type(count.field, EAN);
    await expectRefused({ ...count, typed: EAN, action });
    expect(isOff('count-leave-out')).toBe(true);
  });

  it('C11: digits from the on-screen keypad are refused and the keypad stays open', async () => {
    const action = await mountCount();
    for (const digit of EAN) press(`count-key-${digit}`);
    fireEvent.blur(input(count.field));
    expect(shown('count-keypad')).toBe(true);
    await expectRefused({ ...count, typed: EAN, action });
  });

  it.each([
    { name: 'cash too large', row: count, typed: EAN, text: TOO_LARGE },
    { name: 'cash places', row: count, typed: `200.00${EAN}`, text: PLACES },
    { name: 'external too large', row: card, typed: EAN, text: TOO_LARGE },
    { name: 'external places', row: card, typed: `200.00${EAN}`, text: PLACES },
  ])('C12: the open leave-out dialog does not close the register, $name', async ({ row, typed, text }) => {
    const approve = vi.fn<NonNullable<RegisterCountProps['approve']>>(async () => ({ approvedBy: '1' }));
    const action = await mountCount({ others: { external: 500 }, approve });
    press('count-other-tenders');
    await offerLeaveOut(action);
    press('count-leave-out');
    await screen.findByTestId('count-leave-out-confirm');
    type(row.field, typed);
    await act(async () => { press('count-leave-out-confirm-confirm'); });
    expect(action).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    await expectRefused({ ...row, typed, text, action });
  });

  it('C13: the open leave-out dialog closes with a changed, valid count', async () => {
    const action = await mountCount();
    await offerLeaveOut(action);
    press('count-leave-out');
    await screen.findByTestId('count-leave-out-confirm');
    type(count.field, '120');
    await act(async () => { press('count-leave-out-confirm-confirm'); });
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith({ counted: { cash: 12000 }, leaveOut: LEFT_OUT });
  });

  it('C14: the sale cannot be left out with another tender that is too large', async () => {
    const action = await mountCount({ others: { external: 500 } });
    press('count-other-tenders');
    await offerLeaveOut(action);
    type(card.field, EAN);
    expect(shown(count.message)).toBe(false);
    expect(isOff('count-leave-out')).toBe(true);
  });
});

describe('a barcode behind an amount that has its decimals', () => {
  const typed = `200.00${EAN}`;

  it.each([
    { name: 'opening', row: opening, mount: () => mountOpening() },
    { name: 'closing cash', row: count, mount: () => mountCount() },
    { name: 'another tender', row: card, mount: async () => {
      const action = await mountCount({ others: { external: 500 } });
      type(count.field, '100');
      press('count-other-tenders');
      return action;
    } },
    { name: 'recount cash', row: recount, mount: async () => mountRecount() },
  ])('P1: the message is about the decimals, $name', async ({ row, mount }) => {
    const action = await mount();
    type(row.field, '200.00');
    expect(messages()).toBe(0);
    expect(isOff(row.button)).toBe(false);
    type(row.field, typed);
    await expectRefused({ ...row, typed, text: PLACES, action });
  });

  it('P2: behind the prefilled opening float', async () => {
    const action = await mountOpening({ configured: 20000 });
    expect(input(opening.field).value).toBe('200.00');
    type(opening.field, typed);
    await expectRefused({ ...opening, typed, text: PLACES, action });
  });

  it.each([
    { name: 'opening', row: opening, mount: () => mountOpening({ currency: 'JPY' }) },
    { name: 'closing cash', row: count, mount: () => mountCount({ currency: 'JPY' }) },
    { name: 'recount cash', row: recount, mount: async () => mountRecount({ currency: 'JPY' }) },
  ])('P3: a currency without decimals asks for a whole amount, $name', async ({ row, mount }) => {
    const action = await mount();
    type(row.field, '200.5');
    await expectRefused({ ...row, typed: '200.5', text: WHOLE, action });
  });

  it('P4: too large and too many decimals is too large only', async () => {
    const action = await mountCount();
    type(count.field, `${EAN}.12345`);
    await expectRefused({ ...count, typed: `${EAN}.12345`, action });
  });

  it('P5: a point with nothing behind it yet has no message', async () => {
    await mountOpening();
    type(opening.field, '200.');
    expect(shown(opening.message)).toBe(false);
    expect(messages()).toBe(0);
    expect(isOff(opening.button)).toBe(false);
  });

  it('P6: with comma decimals', async () => {
    const action = await mountOpening({ format: COMMA });
    type(opening.field, `200,00${EAN}`);
    await expectRefused({ ...opening, typed: `200,00${EAN}`, text: PLACES, action });
  });

  it('P7: folded, the message is under the section button; unfolded, under the field', async () => {
    const action = await mountCount({ others: { external: 500 } });
    type(count.field, '100');
    press('count-other-tenders');
    type(card.field, `20.00${EAN}`);
    press('count-other-tenders');
    expect(shown(card.field)).toBe(false);
    expect(screen.queryByTestId('count-other-tenders-invalid')?.textContent).toBe(PLACES);
    expect(messages()).toBe(1);
    press('count-other-tenders');
    expect(shown('count-other-tenders-invalid')).toBe(false);
    await expectRefused({ ...card, typed: `20.00${EAN}`, text: PLACES, action });
  });
});

describe('recount', () => {
  it.each([EAN, UPC])('R1: %s as cash is refused', async (typed) => {
    const action = mountRecount();
    type(recount.field, typed);
    await expectRefused({ ...recount, typed, action });
  });

  it('R2: another tender is refused under its own field', async () => {
    const action = mountRecount({ stripe: true });
    type(recount.field, '100');
    type('recount-tender-stripe', EAN);
    await expectRefused({ field: 'recount-tender-stripe', typed: EAN, message: 'recount-tender-stripe-invalid', button: recount.button, action });
  });

  it.each([10000, LARGE_TILE])('R3: a tile of %i after refused digits is the count', async (tile) => {
    const action = mountRecount({ currency: TILE_CURRENCY });
    type(recount.field, EAN);
    expect(messages()).toBe(1);
    press('recount-denominations');
    press(`den-tile-${tile}`);
    expect(messages()).toBe(0);
    await act(async () => { press(recount.button); });
    expect(action).toHaveBeenCalledWith({ counted: { cash: tile }, reason: 'Miscount' });
  });

  it('R4: an empty cash field has no message', () => {
    mountRecount();
    expect(messages()).toBe(0);
    expect(isOff(recount.button)).toBe(true);
  });
});

describe('paid in and paid out', () => {
  it.each(([['paid_in', 'Put cash in'], ['paid_out', 'Take cash out']] as const)
    .flatMap(([kind, verb]) => [EAN, UPC, GTIN].map((typed) => ({ kind, verb, typed }))))('M1: $typed as $kind is refused', async ({ kind, verb, typed }) => {
    const { action } = await mountMovement(kind);
    type(movement.field, typed);
    await expectRefused({ ...movement, typed, action });
    expect(screen.getByTestId(movement.button).textContent).toBe(verb);
    expect(shown('movement-after')).toBe(false);
    expect(shown('movement-overdraw')).toBe(false);
  });

  it.each([
    { row: 'M2 no reason', typed: EAN, reason: '' },
    { row: 'M3 more than 15 digits', typed: '12345678901234567', reason: 'Float' },
    { row: 'M6 too many decimals', typed: '400638133393.123', reason: 'Float' },
  ])('$row: the message is the too-large one', async ({ typed, reason }) => {
    const { action } = await mountMovement('paid_in', { reason });
    type(movement.field, typed);
    await expectRefused({ ...movement, typed, action });
  });

  it('M4: 11 digits are recorded', async () => {
    const { action } = await mountMovement('paid_in');
    type(movement.field, MOST);
    expect(shown(movement.message)).toBe(false);
    await act(async () => { press(movement.button); });
    expect(action).toHaveBeenCalledWith({ type: 'paid_in', amountMinor: MOST_MINOR, reason: 'Float' });
  });

  it('M5: a no sale ignores the digits left in the hidden amount', async () => {
    const { action, change } = await mountMovement('paid_in');
    type(movement.field, EAN);
    change('no_sale');
    expect(shown(movement.field)).toBe(false);
    expect(shown(movement.message)).toBe(false);
    await act(async () => { press(movement.button); });
    expect(action).toHaveBeenCalledWith({ type: 'no_sale', amountMinor: 0, reason: 'Float' });
  });
});

describe('a store format with comma decimals and dot thousands', () => {
  const screens = [
    { name: 'opening count', row: opening, mount: () => mountOpening({ format: COMMA }), sent: { countedFloatMinor: MOST_MINOR } },
    { name: 'closing count', row: count, mount: () => mountCount({ format: COMMA }), sent: { counted: { cash: MOST_MINOR } } },
    { name: 'closing count, other tender', row: card, sent: { counted: { cash: 10000, external: MOST_MINOR } }, mount: async () => {
      const action = await mountCount({ format: COMMA, others: { external: 500 } });
      type(count.field, '100');
      press('count-other-tenders');
      return action;
    } },
    { name: 'recount', row: recount, mount: async () => mountRecount({ format: COMMA }), sent: { counted: { cash: MOST_MINOR } } },
    { name: 'paid in', row: movement, mount: async () => (await mountMovement('paid_in', { format: COMMA })).action, sent: { amountMinor: MOST_MINOR } },
  ];

  it.each(screens)('F1: 13 digits with separators are refused, $name', async ({ row, mount }) => {
    const action = await mount();
    type(row.field, '4.006.381.333.931,00');
    await expectRefused({ ...row, typed: '4.006.381.333.931,00', action });
  });

  it.each(screens)('F2: 11 digits with separators are accepted, $name', async ({ row, mount, sent }) => {
    const action = await mount();
    type(row.field, '99.999.999.999,00');
    expect(messages()).toBe(0);
    await act(async () => { press(row.button); });
    expect(action).toHaveBeenCalledWith(expect.objectContaining(sent));
  });
});

// #3690: without a store format a comma with one or two digits behind it is a decimal comma, as in Paid in. Any other
// text the field cannot read is refused with a reason, and never guessed.
describe('an amount typed with a comma', () => {
  const DOT: MoneyFormat = { decimalSeparator: '.', thousandSeparator: ',' };
  const formats = { 'no format': undefined, 'a comma format': COMMA, 'a point format': DOT };
  const texts = ['100,00', '100.00', '1.234,50', '1,234.50', '1,234'];
  /** What each of `texts` is: minor units, or the reason it is refused with. */
  const table: [keyof typeof formats, string, (number | string)[]][] = [
    ['no format', 'USD', [10000, 10000, INVALID, INVALID, INVALID]],
    ['no format', 'JPY', [WHOLE, WHOLE, INVALID, INVALID, INVALID]],
    ['no format', 'KWD', [100000, 100000, INVALID, INVALID, INVALID]],
    ['a comma format', 'USD', [10000, 10000, 123450, INVALID, PLACES]],
    ['a comma format', 'JPY', [WHOLE, WHOLE, WHOLE, INVALID, WHOLE]],
    ['a comma format', 'KWD', [100000, 100000, 1234500, INVALID, 1234]],
    ['a point format', 'USD', [10000, 10000, INVALID, 123450, 123400]],
    ['a point format', 'JPY', [WHOLE, WHOLE, INVALID, WHOLE, 1234]],
    ['a point format', 'KWD', [100000, 100000, INVALID, 1234500, 1234000]],
  ];
  const withCard = async (currency: string, format?: MoneyFormat) => {
    const action = await mountCount({ currency, format, others: { external: 500 } });
    type(count.field, '0');
    press('count-other-tenders');
    return action;
  };
  const stripe = { field: 'recount-tender-stripe', message: 'recount-tender-stripe-invalid', button: 'recount-save' };
  const places = {
    'opening count': { row: opening, mount: (currency: string, format?: MoneyFormat) => mountOpening({ currency, format }), sent: (minor: number): object => ({ countedFloatMinor: minor }) },
    'closing count': { row: count, mount: (currency: string, format?: MoneyFormat) => mountCount({ currency, format }), sent: (minor: number): object => ({ counted: { cash: minor } }) },
    'closing count, other tender': { row: card, mount: withCard, sent: (minor: number): object => ({ counted: { cash: 0, external: minor } }) },
    recount: { row: recount, mount: async (currency: string, format?: MoneyFormat) => mountRecount({ currency, format }), sent: (minor: number): object => ({ counted: { cash: minor } }) },
    'recount, other tender': {
      row: stripe,
      mount: async (currency: string, format?: MoneyFormat) => {
        const action = mountRecount({ currency, format, stripe: true });
        type(recount.field, '0');
        return action;
      },
      sent: (minor: number): object => ({ counted: { cash: 0, stripe: minor } }),
    },
  };
  const names = Object.keys(places) as (keyof typeof places)[];
  const rows = names.flatMap((place) => table.flatMap(([format, currency, wanted]) =>
    texts.map((typed, i) => ({ place, format, currency, typed, wanted: wanted[i]! }))));

  it.each(rows.filter((row) => typeof row.wanted === 'number'))('CMA1: $place, $format, $currency: $typed is $wanted', async ({ place, format, currency, typed, wanted }) => {
    const { row, mount, sent } = places[place];
    const action = await mount(currency, formats[format]);
    type(row.field, typed);
    expect(messages()).toBe(0);
    expect(isOff(row.button)).toBe(false);
    await act(async () => { press(row.button); });
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith(expect.objectContaining(sent(wanted as number)));
  });

  it.each(rows.filter((row) => typeof row.wanted === 'string'))('CMA2: $place, $format, $currency: $typed is refused, "$wanted"', async ({ place, format, currency, typed, wanted }) => {
    const { row, mount } = places[place];
    const action = await mount(currency, formats[format]);
    type(row.field, typed);
    await expectRefused({ ...row, typed, action, text: wanted as string });
  });

  it.each(names.flatMap((place) => ['-1', '.', ',', '100,', ',5', '1 2', 'abc'].map((typed) => ({ place, typed }))))('CMA3: $place: $typed is refused with a reason', async ({ place, typed }) => {
    const { row, mount } = places[place];
    const action = await mount('USD');
    type(row.field, typed);
    await expectRefused({ ...row, typed, action, text: INVALID });
  });

  it.each(names)('CMA4: %s: an empty field has no reason, before and after typing', async (place) => {
    const { row, mount } = places[place];
    await mount('USD');
    expect(messages()).toBe(0);
    for (const text of ['abc', '', 'abc', ' ']) {
      type(row.field, text);
      expect(messages()).toBe(text === 'abc' ? 1 : 0);
    }
  });

  it.each(names)('CMA5: %s: a format that names no separators reads the comma as no format does', async (place) => {
    const { row, mount, sent } = places[place];
    const action = await mount('USD', { symbol: '$' });
    type(row.field, '100,5');
    await act(async () => { press(row.button); });
    expect(action).toHaveBeenCalledWith(expect.objectContaining(sent(10050)));
  });

  it('CMA6: folded, the reason for another tender is under the section button', async () => {
    await withCard('USD');
    type(card.field, '1,234');
    press('count-other-tenders');
    expect(shown(card.field)).toBe(false);
    expect(screen.queryByTestId('count-other-tenders-invalid')?.textContent).toBe(INVALID);
    expect(messages()).toBe(1);
  });

  const keyed = [
    { typed: '100,5', keys: ['0'], currency: 'USD', left: '100.50', minor: 10050 },
    { typed: '100,50', keys: ['5'], currency: 'USD', left: '100.50', minor: 10050 },
    { typed: '100,50', keys: ['decimal'], currency: 'USD', left: '100.50', minor: 10050 },
    { typed: '100,50', keys: ['backspace'], currency: 'USD', left: '100.5', minor: 10050 },
    { typed: '100,', keys: ['5', '0'], currency: 'USD', left: '100.50', minor: 10050 },
    { typed: '1,23', keys: ['4'], currency: 'KWD', left: '1.234', minor: 1234 },
    { typed: '5,00', keys: ['1'], currency: 'JPY', left: '5.00', minor: WHOLE },
  ];
  it.each([
    ...keyed.map((row) => ({ place: 'opening count' as const, pad: 'open-register-keypad-key', ...row })),
    ...keyed.map((row) => ({ place: 'closing count' as const, pad: 'count-key', ...row })),
    { place: 'closing count' as const, pad: 'count-key', typed: '0,00', keys: ['5'], currency: 'USD', left: '5', minor: 500 },
    { place: 'closing count' as const, pad: 'count-key', typed: '1,234', keys: ['5'], currency: 'USD', left: '1,2345', minor: INVALID },
  ])('CMA7: $place, $currency: $typed then the keys $keys is $left', async ({ place, pad, typed, keys, currency, left, minor }) => {
    const { row, sent } = places[place];
    const action = place === 'opening count' ? await mountOpening({ currency, keypad: true }) : await mountCount({ currency });
    type(row.field, typed);
    for (const key of keys) press(`${pad}-${key}`);
    expect(input(row.field).value).toBe(left);
    if (typeof minor === 'string') {
      await expectRefused({ ...row, typed: left, action, text: minor });
    } else {
      await act(async () => { press(row.button); });
      expect(action).toHaveBeenCalledWith(expect.objectContaining(sent(minor)));
    }
  });

  it('CMA8: paid in: the keypad continues a typed comma amount', async () => {
    const { action } = await mountMovement('paid_in', { keypad: true });
    type(movement.field, '100,50');
    press('movement-keypad-key-5');
    expect(input(movement.field).value).toBe('100.50');
    await act(async () => { press(movement.button); });
    expect(action).toHaveBeenCalledWith({ type: 'paid_in', amountMinor: 10050, reason: 'Float' });
  });

  it('CMA9: another tender holding only spaces is not counted, and Close stays on', async () => {
    const action = await withCard('USD');
    type(card.field, ' ');
    expect(isOff(card.button)).toBe(false);
    await act(async () => { press(card.button); });
    expect(action).toHaveBeenCalledWith(expect.objectContaining({ counted: { cash: 0 } }));
  });
});
