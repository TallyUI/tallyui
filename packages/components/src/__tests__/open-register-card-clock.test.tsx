// The clock check on the opening card (#3570 (i)): the refusal, the two questions and "Open anyway".
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UseRegisterSessionOptions } from '@tallyui/pos';
import { OpenRegisterCard } from '../register/open-register-card';
import { createRegisterDb, RegisterHarness, seedHeldCash, type RegisterDb } from './register-harness';

let now = 0;
vi.mock('../lib/clock', () => ({ monotonicNow: () => now }));

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const HOUR = 3_600_000, DAY = 24 * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();
/** A time as the card shows it: the device's own zone, with the year. */
const shows = (ms: number) => new Date(ms).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
const refusal = (shown: number) =>
  `This device's clock shows ${shows(shown)}, which can't be right. Set the date and time on this device, then open the register.`;
const storeQuestion = (shown: number, store: number) =>
  `This device's clock shows ${shows(shown)}, but the online store's shows ${shows(store)}. Sales and reports would carry the wrong time. Set the date and time on this device first, or open the register anyway.`;
const lastQuestion = (shown: number, last: number) =>
  `This device's clock shows ${shows(shown)}, but this register was last used on ${shows(last)}. Sales and reports would carry the wrong time. Set the date and time on this device first, or open the register anyway.`;

let db: RegisterDb;
beforeEach(async () => {
  now = 0;
  db = await createRegisterDb();
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await db.remove();
});

const button = () => screen.getByTestId('open-register-button');
const type = (value: string) => fireEvent.change(screen.getByTestId('open-register-amount'), { target: { value } });
const openRows = async () =>
  (await db.register_sessions.find({ selector: { status: 'open' } }).exec()).map((row) => row.toJSON());
/** Lets the new press handlers in (#3310). */
let settle = () => {};
/** Waits for the sentence, then moves past the guard against a double press. */
async function asked(text: string) {
  await screen.findByText(text);
  settle();
  now += 500;
}
async function mount(deviceAt: number, overrides: Partial<UseRegisterSessionOptions>, configuredFloatMinor: number | null = 10000) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(deviceAt);
  const onOpened = vi.fn();
  const ui = (
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => <OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={configuredFloatMinor} keypad onOpened={onOpened} />}
    </RegisterHarness>
  );
  const { rerender } = render(ui);
  settle = () => rerender(ui);
  await waitFor(() => expect(button()).toBeTruthy());
  return onOpened;
}
const storeSays = (ms: number, refusesAhead?: true) =>
  ({ readStoreClock: async () => ({ at: iso(ms), ...(refusesAhead && { refusesAhead }) }) });

it('CKC1 a clock that cannot be right is refused in words, and there is no way past it', async () => {
  const early = Date.parse('2019-06-15T12:00:00Z');
  const onOpened = await mount(early, storeSays(NOW));
  fireEvent.click(button());
  await asked(refusal(early));
  expect(refusal(early)).toContain('2019');
  expect(button().textContent).toBe('Open register');
  fireEvent.click(button());
  await asked(refusal(early));
  expect(await openRows()).toHaveLength(0);
  expect(onOpened).not.toHaveBeenCalled();
});

it('CKC2 a clock the store would refuse gets the same words', async () => {
  await mount(NOW + 2 * DAY, storeSays(NOW, true));
  fireEvent.click(button());
  await asked(refusal(NOW + 2 * DAY));
  expect(button().textContent).toBe('Open register');
  expect(await openRows()).toHaveLength(0);
});

it('CKC3 a clock the store disagrees with is asked about, and "Open anyway" opens', async () => {
  const onOpened = await mount(NOW + 2 * HOUR, storeSays(NOW));
  fireEvent.click(button());
  await screen.findByText(storeQuestion(NOW + 2 * HOUR, NOW));
  settle();
  expect(button().textContent).toBe('Open anyway');
  // The second half of a double press is no answer.
  now = 499;
  fireEvent.click(button());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(await openRows()).toHaveLength(0);
  now = 500;
  fireEvent.click(button());
  await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  expect(await openRows()).toMatchObject([{ opening_clock: {
    by: '7', shown_at: iso(NOW + 2 * HOUR), compared_at: iso(NOW), compared_with: 'store',
  } }]);
});

it('CKC4 with no time from the store it names the last use, with the year', async () => {
  const last = NOW + 400 * DAY;
  await db.register_sessions.insert({
    id: 'old', register_id: 'register', status: 'superseded', opened_by: '7', opened_at_gmt: iso(last), business_day: '2028-02-03',
    expected_float_minor: 0, counted_float_minor: 0, opening_variance_minor: 0,
  } as never);
  const onOpened = await mount(NOW, {});
  fireEvent.click(button());
  await asked(lastQuestion(NOW, last));
  expect(lastQuestion(NOW, last)).toContain('2028');
  expect(button().textContent).toBe('Open anyway');
  fireEvent.click(button());
  await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  expect(await openRows()).toMatchObject([{ opening_clock: { shown_at: iso(NOW), compared_at: iso(last), compared_with: 'last_use' } }]);
});

it('CKC5 a question about the count and one about the clock are both answered', async () => {
  await seedHeldCash(db, 'first', 600);
  const onOpened = await mount(NOW + 2 * HOUR, storeSays(NOW), null);
  await screen.findByTestId('open-register-held-cash');
  type('4');
  fireEvent.click(button());
  await screen.findByText('Open €2.00 short');
  settle();
  now += 500;
  fireEvent.click(button());
  await asked(storeQuestion(NOW + 2 * HOUR, NOW));
  expect(button().textContent).toBe('Open anyway');
  fireEvent.click(button());
  await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  expect(await openRows()).toMatchObject([{ opening_counted_minor: 400, opening_clock: { compared_with: 'store' } }]);
});

it('CKC6 a new count takes the question down, and the clock is asked about again', async () => {
  await mount(NOW + 2 * HOUR, storeSays(NOW));
  fireEvent.click(button());
  await asked(storeQuestion(NOW + 2 * HOUR, NOW));
  type('90');
  expect(screen.queryByText(storeQuestion(NOW + 2 * HOUR, NOW))).toBeNull();
  expect(button().textContent).toBe('Open register');
  fireEvent.click(button());
  await asked(storeQuestion(NOW + 2 * HOUR, NOW));
  expect(await openRows()).toHaveLength(0);
});

it('CKC7 a clock put right before "Open anyway" opens without a record', async () => {
  const onOpened = await mount(NOW + 2 * HOUR, storeSays(NOW));
  fireEvent.click(button());
  await asked(storeQuestion(NOW + 2 * HOUR, NOW));
  vi.setSystemTime(NOW);
  fireEvent.click(button());
  await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  expect(await openRows()).toMatchObject([{ opening_clock: null }]);
});
