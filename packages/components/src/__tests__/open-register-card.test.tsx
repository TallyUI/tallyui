// Ported from WCPOS `next` `3b5331b5c` `open-register-card.test.tsx` (ADR-032 amendment 1,
// register-screens-a; LEDGER 52). The harness changes: a real `useRegisterSession` over a real
// memory RxDB register instead of a mocked hook, and money is minor units (a '200' chip becomes
// 20000; '570.10' becomes 57010). `expectedFloat` comes from `configuredFloatMinor`/
// `register.lastClosure`, not a WooCommerce `default_float` binding lookup, and there is no
// receipt/printer, dialog or overlay-side concern to mock away (dropped from this port).
//
// Not ported: `Toast.show`'s success message — TallyUI has no imperative toast manager; the
// card opening the session is already visible through the caller swapping it out once
// `register.session` is set (RegisterColumn).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyFormatProvider } from '@tallyui/core';
import { closeSession, writeClosure } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { OpenRegisterCard, type OpenRegisterCardProps } from '../register/open-register-card';
import { ScaleProvider } from '../scale/scale-provider';
import { renderedClasses } from './fiber';
import { createRegisterDb, RegisterHarness, seedHeldCash, seedSession, type RegisterDb } from './register-harness';

let now = 0;
vi.mock('../lib/clock', () => ({ monotonicNow: () => now }));

let db: RegisterDb;
beforeEach(async () => {
  now = 0;
  db = await createRegisterDb();
});
afterEach(async () => {
  cleanup();
  await db.remove();
});

async function closeWithCount(cash: number) {
  const session = await seedSession(db, 10000);
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash } });
  await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: cash,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
}

it('prefills the configured float, offers the last count, shows variance only when they differ, and opens', async () => {
  await closeWithCount(57010);
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={20000} />}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('open-register-chip-last')).toBeTruthy());
  // The Front desk review (2026-09-28): the amount field had no visible label. Followup (2026-09-28,
  // medusapos): the label names the currency too, as MovementSheet's amount field shows the currency symbol.
  expect(screen.getByTestId('open-register-amount-label').textContent).toBe('Cash in the drawer (€)');
  expect(screen.getByTestId('open-register-amount').getAttribute('aria-label')).toBe(
    'Cash in the drawer (€)',
  );
  expect((screen.getByTestId('open-register-amount') as HTMLInputElement).value).toBe('200.00');
  expect(screen.queryByTestId('opening-variance')).toBeNull();
  fireEvent.click(screen.getByTestId('open-register-chip-last'));
  expect((screen.getByTestId('open-register-amount') as HTMLInputElement).value).toBe('570.10');
  expect(screen.getByTestId('opening-variance')).toBeTruthy();
  fireEvent.click(screen.getByTestId('open-register-button'));
  await waitFor(async () => {
    const rows = await db.register_sessions.find({ selector: { register_id: 'register', status: 'open' } }).exec();
    expect(rows).toHaveLength(1);
  });
});

describe('cash taken before opening', () => {
  const held = '€6.00 in cash was taken before this session opened. Put it in the drawer, then count everything in it.';
  const changed = 'The cash taken before this session opened has changed. Count the drawer again.';
  const recount = 'You counted €5.00, but €6.00 was taken before this session opened. Count the drawer again. If the count is right, open the register €1.00 short: it starts with no float, and the €1.00 shows as missing at the close.';
  const field = () => screen.getByTestId('open-register-amount') as HTMLInputElement;
  const button = () => screen.getByTestId('open-register-button') as HTMLButtonElement;
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  let settle = () => {};
  const mount = (blind = false, shown?: number, configuredFloatMinor: number | null = 10000) => {
    const onOpened = vi.fn();
    const ui = (
      <RegisterHarness db={db} overrides={{ blind }}>
        {(register) => (
          <OpenRegisterCard register={shown === undefined ? register : { ...register, heldCashMinor: shown }}
            currency="EUR" configuredFloatMinor={configuredFloatMinor} keypad onOpened={onOpened} />
        )}
      </RegisterHarness>
    );
    const { rerender } = render(ui);
    settle = () => rerender(ui);
    return onOpened;
  };
  // The refusal is drawn when the database answers, outside act, so the press handlers of that
  // render can still be waiting for their passive effect when findByText returns, and a press would
  // run the ones from before the refusal (#3310). React flushes pending effects before it renders
  // again, so the rerender puts the new handlers in.
  const refused = async (text = recount) => {
    await screen.findByText(text);
    settle();
  };
  const expectFullCount = async () => {
    const line = await screen.findByTestId('open-register-held-cash');
    expect(line.textContent).toBe(held);
    expect(renderedClasses(line)).toContain('text-foreground');
    expect(field().value).toBe('');
    expect(screen.queryByTestId('open-register-chip-configured')).toBeNull();
    expect(screen.queryByTestId('open-register-chip-last')).toBeNull();
    expect(screen.queryByText(changed)).toBeNull();
    expect(button().disabled).toBe(true);
    type('106');
    expect(button().disabled).toBe(false);
  };

  it.each([
    { name: 'V1 still held', last: 10600, extra: 0, configured: null, drawer: '106', expected: 10000, float: 10000, variance: 0 },
    { name: 'V2 short by €2', last: 10600, extra: 0, configured: null, drawer: '104', expected: 10000, float: 9800, variance: -200 },
    { name: 'V3 another sale after close', last: 10600, extra: 300, configured: null, drawer: '109', expected: 10000, float: 10000, variance: 0 },
    { name: 'V6 configured float', last: 10600, extra: 0, configured: 10000, drawer: '106', expected: 10000, float: 10000, variance: 0 },
    { name: 'V8 open short', last: 400, extra: 0, configured: null, drawer: '4', expected: 0, float: 0, variance: 0 },
  ])('$name', async ({ last, extra, configured, drawer, expected, float, variance }) => {
    const session = await seedSession(db);
    await seedHeldCash(db, 'first', 600);
    const closed = await closeSession(db.register_sessions, session.id, {
      counted: { cash: last },
      closedWithout: [{ sale_id: 'first', store_order_id: 'first', amount_minor: 600, cash_minor: 600, currency: 'EUR' }],
    });
    await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: last,
      otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
    });
    if (extra) await seedHeldCash(db, 'second', extra);
    const sent = vi.fn();
    const onOpened = vi.fn();
    render(
      <RegisterHarness db={db}>
        {(register) => (
          <OpenRegisterCard currency="EUR" configuredFloatMinor={configured} keypad onOpened={onOpened}
            register={{ ...register, actions: { ...register.actions, openSession: (input) => {
              sent(input);
              return register.actions.openSession(input);
            } } }} />
        )}
      </RegisterHarness>,
    );
    await screen.findByTestId('open-register-held-cash');
    type(drawer);
    if (variance) expect(screen.getByTestId('opening-variance').textContent).toBe('Opening variance -€2.00');
    else expect(screen.queryByTestId('opening-variance')).toBeNull();
    fireEvent.click(button());
    if (last === 400) {
      await screen.findByText('Open €2.00 short');
      now = 500;
      fireEvent.click(button());
    }
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(float));
    if (configured === null) expect(sent.mock.calls[0]![0]).toHaveProperty('lastCountHeldCashMinor', 600);
    else expect(sent.mock.calls[0]![0]).not.toHaveProperty('lastCountHeldCashMinor');
    const row = await db.register_sessions.findOne({ selector: { status: 'open' } }).exec(true);
    expect(row).toMatchObject({ expected_float_minor: expected, counted_float_minor: float, opening_variance_minor: variance });
  });

  it('1 keeps the float and chips with nothing held', async () => {
    await closeWithCount(10200);
    const onOpened = mount();
    const last = await screen.findByTestId('open-register-chip-last');
    expect(screen.queryByTestId('open-register-held-cash')).toBeNull();
    expect(field().value).toBe('100.00');
    expect(screen.getByTestId('open-register-chip-configured').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('opening-variance')).toBeNull();
    fireEvent.click(last);
    expect(screen.getByTestId('opening-variance').textContent).toBe('Opening variance €2.00');
    fireEvent.click(button());
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(10200));
    const row = await db.register_sessions.findOne({ selector: { status: 'open' } }).exec(true);
    expect(row.counted_float_minor).toBe(10200);
  });

  it('2 requires a full count with cash held', async () => {
    await closeWithCount(10200);
    await seedHeldCash(db, 'first', 600);
    mount();
    await expectFullCount();
  });

  it('3 stores the full count and reports the float', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount();
    await screen.findByText(held);
    type('106');
    expect(screen.queryByTestId('opening-variance')).toBeNull();
    fireEvent.click(button());
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(10000));
    expect(onOpened).toHaveBeenCalledTimes(1);
    const row = await db.register_sessions.findOne({ selector: { status: 'open' } }).exec(true);
    expect(row).toMatchObject({ counted_float_minor: 10000, opening_counted_minor: 10600, opening_held_minor: 600 });
  });

  it('4 subtracts held cash from opening variance', async () => {
    await seedHeldCash(db, 'first', 600);
    mount();
    await screen.findByText(held);
    type('104');
    expect(screen.getByTestId('opening-variance').textContent).toBe('Opening variance -€2.00');
  });

  it('5 asks for a recount only on Open below held cash', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount();
    await screen.findByText(held);
    type('5');
    expect(screen.queryByText(recount)).toBeNull();
    fireEvent.click(button());
    await refused();
    expect(await db.register_sessions.count().exec()).toBe(0);
    expect(onOpened).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('open-register-keypad-key-0'));
    expect(screen.queryByText(recount)).toBeNull();
    type('5');
    fireEvent.click(button());
    await refused();
    type('106');
    expect(screen.queryByText(recount)).toBeNull();
    fireEvent.click(button());
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(10000));
  });

  it('8 short shows the count, held cash and shortfall on the first refusal', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount();
    await screen.findByText(held);
    type('5.00');
    expect(button().textContent).toBe('Open register');
    fireEvent.click(button());
    await refused();
    expect(button().textContent).toBe('Open €1.00 short');
    expect(await db.register_sessions.count().exec()).toBe(0);
    expect(onOpened).not.toHaveBeenCalled();
  });

  it('9 short opens once with zero float at 500 ms', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount();
    await screen.findByText(held);
    type('5.00');
    fireEvent.click(button());
    await refused();
    now = 500;
    fireEvent.click(button());
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(0));
    expect(onOpened).toHaveBeenCalledTimes(1);
    const row = await db.register_sessions.findOne({ selector: { status: 'open' } }).exec(true);
    expect(row).toMatchObject({ counted_float_minor: 0, opening_counted_minor: 500, opening_held_minor: 600 });
  });

  it('10 short ignores a second press at 499 ms', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount();
    await screen.findByText(held);
    type('5.00');
    now = 1000;
    fireEvent.click(button());
    await refused();
    now = 1499;
    await act(async () => { fireEvent.click(button()); });
    expect(button().textContent).toBe('Open €1.00 short');
    expect(screen.getByText(recount)).toBeTruthy();
    expect(await db.register_sessions.count().exec()).toBe(0);
    expect(onOpened).not.toHaveBeenCalled();
  });

  it('11 short requires a fresh confirmation after editing the count', async () => {
    await seedHeldCash(db, 'first', 600);
    mount();
    await screen.findByText(held);
    type('5.00');
    fireEvent.click(button());
    await refused();
    now = 500;
    type('4.00');
    expect(screen.queryByText(recount)).toBeNull();
    expect(button().textContent).toBe('Open register');
    fireEvent.click(button());
    await refused(recount.replace('€5.00', '€4.00').replaceAll('€1.00', '€2.00'));
    expect(button().textContent).toBe('Open €2.00 short');
    expect(await db.register_sessions.count().exec()).toBe(0);
  });

  it.each(['edit', 'keypad'])('11 short forgets the refusal even with the same figure (%s)', async (action) => {
    await seedHeldCash(db, 'first', 600);
    mount();
    await screen.findByText(held);
    type('5.00');
    fireEvent.click(button());
    await refused();
    now = 500;
    if (action === 'edit') type('5');
    else fireEvent.click(screen.getByTestId('open-register-keypad-key-0'));
    expect(screen.queryByText(recount)).toBeNull();
    expect(button().textContent).toBe('Open register');
    fireEvent.click(button());
    await refused();
    expect(await db.register_sessions.count().exec()).toBe(0);
  });

  it('11 short drops a refusal that lands after the count was edited', async () => {
    await seedHeldCash(db, 'first', 600);
    let land = () => {};
    const sent = vi.fn();
    render(
      <RegisterHarness db={db}>
        {(register) => (
          <OpenRegisterCard currency="EUR" configuredFloatMinor={10000} register={{ ...register, actions: { ...register.actions,
            openSession: async (input) => {
              sent(input);
              if (sent.mock.calls.length === 1) await new Promise<void>((resolve) => { land = resolve; });
              return register.actions.openSession(input);
            } } }} />
        )}
      </RegisterHarness>,
    );
    await screen.findByText(held);
    type('5.00');
    fireEvent.click(button());
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    type('4.00');
    await act(async () => { land(); });
    await waitFor(() => expect(button().textContent).toBe('Open register'));
    expect(screen.queryByText(recount)).toBeNull();
    now = 500;
    fireEvent.click(button());
    await screen.findByText(recount.replace('€5.00', '€4.00').replaceAll('€1.00', '€2.00'));
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[1]![0]).toMatchObject({ countedFloatMinor: 400, heldCashMinor: 600 });
    expect(sent.mock.calls[1]![0]).not.toHaveProperty('acceptBelowHeld');
    expect(button().textContent).toBe('Open €2.00 short');
    expect(await db.register_sessions.count().exec()).toBe(0);
  });

  it('12 short forgets the refusal when more cash arrives', async () => {
    await seedHeldCash(db, 'first', 600);
    mount();
    await screen.findByText(held);
    type('5.00');
    fireEvent.click(button());
    await refused();
    now = 500;
    await act(() => seedHeldCash(db, 'second', 300));
    await screen.findByText(changed);
    expect(field().value).toBe('');
    expect(screen.queryByText(recount)).toBeNull();
    expect(button().textContent).toBe('Open register');
    type('5.00');
    fireEvent.click(button());
    await refused(recount.replace('€6.00', '€9.00').replaceAll('€1.00', '€4.00'));
    expect(button().textContent).toBe('Open €4.00 short');
    expect(await db.register_sessions.count().exec()).toBe(0);
  });

  it('13 short shows opening variance against a zero float', async () => {
    await seedHeldCash(db, 'first', 600);
    mount();
    await screen.findByText(held);
    type('5.00');
    expect(screen.getByTestId('opening-variance').textContent).toBe('Opening variance -€100.00');
  });

  it('6 drops a typed count when more cash arrives', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount();
    await screen.findByText(held);
    type('106');
    await act(() => seedHeldCash(db, 'second', 300));
    await screen.findByText(held.replace('€6.00', '€9.00'));
    expect(field().value).toBe('');
    expect(screen.getAllByText(changed)).toHaveLength(1);
    expect(button().disabled).toBe(true);
    expect(await db.register_sessions.count().exec()).toBe(0);
    type('109');
    expect(screen.queryByText(changed)).toBeNull();
    fireEvent.click(button());
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(10000));
    const row = await db.register_sessions.findOne({ selector: { status: 'open' } }).exec(true);
    expect(row.counted_float_minor).toBe(10000);
  });

  it('7 clears an untouched prefill when cash arrives', async () => {
    await closeWithCount(10200);
    mount();
    await screen.findByTestId('open-register-chip-last');
    expect(field().value).toBe('100.00');
    await act(() => seedHeldCash(db, 'first', 600));
    await expectFullCount();
  });

  it('8 shows held cash to a blind cashier', async () => {
    await seedHeldCash(db, 'first', 600);
    mount(true);
    expect((await screen.findByTestId('open-register-held-cash')).textContent).toBe(held);
  });

  it('9 clears the count when storage changes before the card sees it', async () => {
    await seedHeldCash(db, 'first', 600);
    const onOpened = mount(false, 600);
    type('106');
    await act(() => seedHeldCash(db, 'second', 300));
    expect(screen.getByText(held)).toBeTruthy();
    expect(screen.queryByText(changed)).toBeNull();
    fireEvent.click(button());
    expect(await screen.findAllByText(changed)).toHaveLength(1);
    expect(field().value).toBe('');
    expect(onOpened).not.toHaveBeenCalled();
    expect(await db.register_sessions.count().exec()).toBe(0);
  });
});

it('uses a last count that arrives after the local query, without replacing typed input', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" />}
    </RegisterHarness>,
  );
  expect((screen.getByTestId('open-register-amount') as HTMLInputElement).value).toBe('');
  await closeWithCount(57010);
  await waitFor(() =>
    expect((screen.getByTestId('open-register-amount') as HTMLInputElement).value).toBe('570.10'),
  );
  fireEvent.change(screen.getByTestId('open-register-amount'), { target: { value: '600' } });
  // A second, unrelated closure arriving afterwards must not replace what the cashier typed.
  await closeWithCount(12345);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect((screen.getByTestId('open-register-amount') as HTMLInputElement).value).toBe('600');
});

it('shows a thrown error by its message alone, without its class name or calling onOpened', async () => {
  const onOpened = vi.fn();
  class FooError extends Error {
    name = 'FooError';
  }
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <OpenRegisterCard
          register={{ ...register, actions: { ...register.actions, openSession: () => Promise.reject(new FooError('Finish first')) } }}
          onOpened={onOpened}
          currency="EUR"
          configuredFloatMinor={20000}
        />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect((screen.getByTestId('open-register-amount') as HTMLInputElement).value).toBe('200.00'));
  // RNW applies a new press config in an effect, so a press right after a re-render can be dropped (#1439).
  await waitFor(() => {
    if (!screen.queryByText('Finish first')) fireEvent.click(screen.getByTestId('open-register-button'));
    expect(screen.getByText('Finish first')).toBeTruthy();
  });
  expect(screen.queryByText(/FooError/)).toBeNull();
  expect(onOpened).not.toHaveBeenCalled();
});

// #1086: the amount is read in the store's money format, and the prefill and chips write its decimal separator.
describe('the amount in the store money format', () => {
  const DOT = { decimalSeparator: '.', thousandSeparator: ',' };
  const COMMA = { decimalSeparator: ',', thousandSeparator: '.' };
  const field = () => screen.getByTestId('open-register-amount') as HTMLInputElement;
  const openButton = () => screen.getByTestId('open-register-button') as HTMLButtonElement;
  const mount = (format: typeof COMMA, currency = 'EUR', configuredFloatMinor?: number, extra?: Partial<OpenRegisterCardProps>) => {
    const openSession = vi.fn();
    render(
      <MoneyFormatProvider format={format}>
        <RegisterHarness db={db}>
          {(register) => (
            <OpenRegisterCard
              register={{ ...register, actions: { ...register.actions, openSession: (input) => {
                openSession(input);
                return register.actions.openSession(input);
              } } }}
              currency={currency}
              configuredFloatMinor={configuredFloatMinor}
              {...extra}
            />
          )}
        </RegisterHarness>
      </MoneyFormatProvider>,
    );
    return openSession;
  };
  const opened = async (openSession: ReturnType<typeof vi.fn>, countedFloatMinor: number) => {
    fireEvent.click(openButton());
    await waitFor(() => expect(openSession).toHaveBeenCalledTimes(1));
    expect(openSession.mock.calls[0]![0]).toMatchObject({ countedFloatMinor });
  };

  it('OR1: COMMA opens with a grouped amount', async () => {
    const openSession = mount(COMMA);
    fireEvent.change(field(), { target: { value: '1.234,50' } });
    await opened(openSession, 123450);
  });

  it.each([
    ['OR2', COMMA, 'EUR', '1.234.56'],
    ['OR3', DOT, 'KWD', '0,500'],
  ] as const)('%s: %j in %s refuses %j', (_id, format, currency, text) => {
    mount(format, currency);
    fireEvent.change(field(), { target: { value: text } });
    expect(openButton().disabled).toBe(true);
  });

  it('OR4: COMMA writes the configured float in its separator, and opens with it', async () => {
    const openSession = mount(COMMA, 'EUR', 20000);
    fireEvent.change(field(), { target: { value: '5' } });
    fireEvent.click(screen.getByTestId('open-register-chip-configured'));
    expect(field().value).toBe('200,00');
    await opened(openSession, 20000);
  });

  it('OR5: COMMA, KWD: the configured float prefill opens as itself, not a thousand times it', async () => {
    const openSession = mount(COMMA, 'KWD', 1500);
    expect(field().value).toBe('1,500');
    await opened(openSession, 1500);
  });

  it('opens with both keypad digits entered after choosing the configured chip', async () => {
    const openSession = mount(DOT, 'EUR', 20000, { keypad: true });
    fireEvent.click(screen.getByTestId('open-register-chip-configured'));
    fireEvent.click(screen.getByTestId('open-register-keypad-key-9'));
    fireEvent.click(screen.getByTestId('open-register-keypad-key-5'));
    expect(field().value).toBe('95');
    await opened(openSession, 9500);
    await waitFor(async () => {
      const row = await db.register_sessions.findOne({ selector: { register_id: 'register', status: 'open' } }).exec();
      expect(row?.counted_float_minor).toBe(9500);
    });
  });

  it('opens with fifty cents when decimal then five are pressed on a comma keypad', async () => {
    const openSession = mount(COMMA, 'EUR', undefined, { keypad: true });
    expect(screen.getByTestId('open-register-keypad-key-decimal').textContent).toBe(',');
    fireEvent.click(screen.getByTestId('open-register-keypad-key-decimal'));
    fireEvent.click(screen.getByTestId('open-register-keypad-key-5'));
    expect(field().value).toBe('0,5');
    await opened(openSession, 50);
  });
});

it('replaces the prefill on the first key and reports the counted minor units once after opening', async () => {
  const onOpened = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={20000} keypad onOpened={onOpened} />}
    </RegisterHarness>,
  );
  const field = screen.getByTestId('open-register-amount') as HTMLInputElement;
  expect(field.value).toBe('200.00');
  for (const key of ['5', '0', 'backspace', '7']) fireEvent.click(screen.getByTestId(`open-register-keypad-key-${key}`));
  expect(field.value).toBe('57');
  fireEvent.click(screen.getByTestId('open-register-button'));
  expect(onOpened).not.toHaveBeenCalled();
  await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  expect(onOpened).toHaveBeenCalledWith(5700);
  const row = await db.register_sessions.findOne({ selector: { register_id: 'register', status: 'open' } }).exec();
  expect(row?.counted_float_minor).toBe(5700);
});

it('replaces the last-count chip value on the first key', async () => {
  await closeWithCount(57010);
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={20000} keypad />}
    </RegisterHarness>,
  );
  const field = screen.getByTestId('open-register-amount') as HTMLInputElement;
  fireEvent.click(await screen.findByTestId('open-register-chip-last'));
  expect(field.value).toBe('570.10');
  fireEvent.click(screen.getByTestId('open-register-keypad-key-9'));
  expect(field.value).toBe('9');
});

it('continues field input with the keypad even after a chip was chosen', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={20000} keypad />}
    </RegisterHarness>,
  );
  const field = screen.getByTestId('open-register-amount') as HTMLInputElement;
  fireEvent.click(screen.getByTestId('open-register-chip-configured'));
  fireEvent.change(field, { target: { value: '12' } });
  fireEvent.click(screen.getByTestId('open-register-keypad-key-3'));
  expect(field.value).toBe('123');
});

it('marks the matching chip as selected and names the opening variance', async () => {
  await closeWithCount(57010);
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={20000} />}
    </RegisterHarness>,
  );
  const configured = screen.getByTestId('open-register-chip-configured');
  const last = await screen.findByTestId('open-register-chip-last');
  expect(configured.getAttribute('aria-pressed')).toBe('true');
  expect(last.getAttribute('aria-pressed')).toBe('false');
  const lastClasses = renderedClasses(last);
  expect(lastClasses).toContain('rounded-full');
  expect(lastClasses).toContain('bg-muted');
  expect(lastClasses).not.toContain('bg-accent');
  fireEvent.click(last);
  expect(configured.getAttribute('aria-pressed')).toBe('false');
  expect(last.getAttribute('aria-pressed')).toBe('true');
  const configuredClasses = renderedClasses(configured);
  expect(configuredClasses).toContain('rounded-full');
  expect(configuredClasses).toContain('bg-muted');
  expect(configuredClasses).not.toContain('bg-accent');
  const selected = renderedClasses(last);
  expect(selected).toContain('rounded-full');
  expect(selected).toContain('bg-primary');
  expect(screen.getByTestId('opening-variance').textContent).toBe('Opening variance €370.10');
});

it('hides the last-count chip and closure cash for a blind cashier', async () => {
  await closeWithCount(57010);
  render(
    <RegisterHarness db={db} overrides={{ blind: true }}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" />}
    </RegisterHarness>,
  );
  const row = await screen.findByTestId('open-register-last-closure');
  expect(row.textContent).toContain('Closure 1');
  expect(row.textContent).not.toContain('570.10');
  expect(screen.queryByTestId('open-register-chip-last')).toBeNull();
});

it.each([true, false])('shows the last closure with cash and enables pressing only with a callback (callback: %s)', async (enabled) => {
  await closeWithCount(57010);
  const onLastClosure = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" onLastClosure={enabled ? onLastClosure : undefined} />}
    </RegisterHarness>,
  );
  const row = await screen.findByTestId('open-register-last-closure');
  expect(row.textContent).toContain('Last closure');
  expect(row.textContent).toContain('Closure 1 · €570.10');
  expect(row.getAttribute('role')).toBe(enabled ? 'button' : null);
  if (enabled) expect(row.querySelector('svg')).not.toBeNull();
  else expect(row.querySelector('svg')).toBeNull();
  fireEvent.click(row);
  expect(onLastClosure).toHaveBeenCalledTimes(enabled ? 1 : 0);
});

it("OR-C: the Last closure chevron is v2's default icon, 4.5 spacing units (18 Regular, 22.5 Spacious)", async () => {
  await closeWithCount(57010);
  for (const [scale, width] of [[undefined, '18'], ['spacious', '22.5']] as const) {
    const card = (
      <RegisterHarness db={db}>
        {(register) => <OpenRegisterCard register={register} currency="EUR" onLastClosure={vi.fn()} />}
      </RegisterHarness>
    );
    render(scale ? <ScaleProvider scale={scale}>{card}</ScaleProvider> : card);
    const row = await screen.findByTestId('open-register-last-closure');
    expect(row.querySelector('svg')?.getAttribute('width')).toBe(width);
    cleanup();
  }
});

it('the last closure row follows the locale', async () => {
  await closeWithCount(57010);
  render(
    <I18nProvider locale="fr" resources={{ fr: { 'register.closure_n': 'Clôture {n}', 'register.closure_amount': '{amount} ({closure})' } }}>
      <RegisterHarness db={db}>
        {(register) => <OpenRegisterCard register={register} currency="EUR" />}
      </RegisterHarness>
    </I18nProvider>,
  );
  const row = await screen.findByTestId('open-register-last-closure');
  expect(row.textContent).toContain(' (Clôture 1)');
  expect(row.textContent).not.toContain('Clôture 1 ·');
});

it('NK2: the opening amount label uses muted regular text at the base size', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" />}
    </RegisterHarness>,
  );
  const classes = renderedClasses(screen.getByTestId('open-register-amount-label'));
  expect(classes).toEqual(expect.arrayContaining(['text-base', 'font-normal', 'text-muted-foreground']));
  expect(classes).not.toContain('text-sm');
  expect(classes).not.toContain('font-medium');
  expect(classes).not.toContain('text-foreground');
});

it('omits the keypad by default', () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" />}
    </RegisterHarness>,
  );
  expect(screen.queryByTestId('open-register-keypad')).toBeNull();
});

describe('a register whose store may have another currency', () => {
  const card = (currencyMismatch: 'other' | 'unknown' | undefined, props: Partial<OpenRegisterCardProps> = {}) => render(
    <RegisterHarness db={db} overrides={{ storeRegister: { id: 'register', name: 'Front', currencyMismatch } }}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={10000} keypad {...props} />}
    </RegisterHarness>,
  );
  const notice = "The currency of this register's store could not be checked, so the store's totals are not used. This till counts its own.";

  it('R6 another currency: the reason and a way to another register, nothing to open with', async () => {
    const onChooseRegister = vi.fn();
    card('other', { onChooseRegister });
    expect((await screen.findByTestId('open-register-refused')).textContent)
      .toBe('This register belongs to a store with another currency. Choose another register.');
    for (const id of ['open-register-button', 'open-register-amount', 'open-register-keypad']) expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.queryByText(notice)).toBeNull();
    const choose = screen.getByTestId('open-register-choose');
    expect(choose.textContent).toBe('Choose another register');
    fireEvent.click(choose);
    expect(onChooseRegister).toHaveBeenCalledTimes(1);
  });

  it('R6 without onChooseRegister there is no button', async () => {
    card('other');
    await screen.findByTestId('open-register-refused');
    expect(screen.getByTestId('open-register-card').querySelector('button, [role="button"]')).toBeNull();
  });

  it('R6 a currency that is not known: one line, and the register opens', async () => {
    const onOpened = vi.fn();
    card('unknown', { onOpened });
    expect(await screen.findAllByText(notice)).toHaveLength(1);
    expect(screen.queryByTestId('open-register-refused')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('open-register-button').getAttribute('aria-disabled')).not.toBe('true'));
    fireEvent.click(screen.getByTestId('open-register-button'));
    await waitFor(() => expect(onOpened).toHaveBeenCalledWith(10000));
  });

  it('R6 a till without a mismatch shows neither', async () => {
    card(undefined, { onChooseRegister: vi.fn() });
    expect(await screen.findByTestId('open-register-button')).toBeTruthy();
    for (const id of ['open-register-refused', 'open-register-choose', 'open-register-totals-unused']) expect(screen.queryByTestId(id)).toBeNull();
  });
});
