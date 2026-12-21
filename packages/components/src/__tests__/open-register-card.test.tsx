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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoneyFormatProvider } from '@tallyui/core';
import { closeSession, writeClosure } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { OpenRegisterCard, type OpenRegisterCardProps } from '../register/open-register-card';
import { ScaleProvider } from '../scale/scale-provider';
import { renderedClasses } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

let db: RegisterDb;
beforeEach(async () => {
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
