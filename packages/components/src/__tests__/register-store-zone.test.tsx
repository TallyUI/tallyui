// The register screens print a stored moment in the store's zone. No zone is set for the process: the expected text
// comes from `Intl` with the store's zone, or without one for the device rows.
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccessibilityInfo } from 'react-native';
import { closeSession, writeClosure, type Closure, type UnlistedRefund, type useRegisterSession } from '@tallyui/pos';
import { ClosureSheet } from '../register/closure-sheet';
import { OpenRegisterCard, type OpenRegisterCardProps } from '../register/open-register-card';
import { RegisterPanel } from '../register/register-panel';
import { RegisterPicker, type RegisterPickerRegister } from '../register/register-picker';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

type Register = ReturnType<typeof useRegisterSession>;
const AUCKLAND = 'Pacific/Auckland';
const LOS_ANGELES = 'America/Los_Angeles';
const DAY = { day: 'numeric', month: 'short' } as const;
const TIME = { hour: 'numeric', minute: '2-digit' } as const;
const text = (at: string, options: Intl.DateTimeFormatOptions, timeZone?: string) =>
  new Intl.DateTimeFormat('en', { ...options, timeZone }).format(new Date(at));

/** The row's moment, or a later one when the machine's own zone would print the store's text for it. */
function momentFor(timeZone: string, options: Intl.DateTimeFormatOptions, ...moments: string[]) {
  const offUtc = moments.filter((at) => text(at, options, timeZone) !== text(at, options, 'UTC'));
  const at = offUtc.find((moment) => text(moment, options, timeZone) !== text(moment, options)) ?? offUtc[0];
  expect(at).toBeDefined();
  return at!;
}
const aucklandMoment = (options: Intl.DateTimeFormatOptions) => momentFor(AUCKLAND, options, '2026-12-27T23:30:00Z', '2026-12-27T11:30:00Z');

let db: RegisterDb;
beforeEach(async () => {
  db = await createRegisterDb();
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.remove();
});

async function seedClosure(closedAt: string, breakdowns: Closure['breakdowns'] = {}) {
  const session = await seedSession(db);
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  await db.closures.findOne(closure.id).incrementalPatch({ closed_at: closedAt, breakdowns: { ...closure.breakdowns, ...breakdowns } });
}

const show = (timezone: string, children: (register: Register) => ReactNode) =>
  render(<RegisterHarness db={db} overrides={{ timezone }}>{children}</RegisterHarness>);

/** The panel's last-closure date, from the hook's own `timezone` unless `change` alters the object. */
async function panelDate(at: string, timezone: string, change: (register: Register) => Register = (register) => register) {
  await seedClosure(at);
  show(timezone, (register) => <RegisterPanel register={change(register)} currency="EUR" open onOpenChange={() => {}} />);
  return (await screen.findByTestId('register-panel-last-closure-detail')).textContent?.split(' · ')[1];
}

it.each([
  ['D1', AUCKLAND, aucklandMoment(DAY)],
  ['D2', LOS_ANGELES, momentFor(LOS_ANGELES, DAY, '2026-12-28T03:00:00Z')],
])('%s the panel dates the last closure in the store zone %s', async (_row, zone, at) => {
  expect(await panelDate(at, zone)).toBe(text(at, DAY, zone));
});

const deviceAt = '2026-12-27T23:30:00Z';
it.each([['D3', 'device'], ['D5', 'Nowhere/Unknown']])("%s the panel keeps the device's zone for %s", async (_row, zone) => {
  expect(await panelDate(deviceAt, zone)).toBe(text(deviceAt, DAY));
});

it("D4 the panel keeps the device's zone for a register object without a timezone", async () => {
  expect(await panelDate(deviceAt, AUCKLAND, ({ timezone: _timezone, ...rest }) => rest as Register)).toBe(text(deviceAt, DAY));
});

it('D6 the closure sheet dates a late card payment in the store zone', async () => {
  const at = aucklandMoment(DAY);
  await seedClosure(at, { late_card_payments: { lines: [{
    order_id: 'o', payment_id: 'p', state: 'captured', session_id: 's', method: 'card', closure_number: 12, closed_at: at, amount_minor: 800,
  }] } });
  show(AUCKLAND, (register) => <ClosureSheet register={register} currency="EUR" onDone={() => {}} />);
  expect((await screen.findByTestId('closure-late-card-p')).textContent).toContain(`session #12, ${text(at, DAY, AUCKLAND)} · `);
});

it('D7 the closure sheet gives the date and time of a held-out confirmation in the store zone', async () => {
  const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
  const at = aucklandMoment(options);
  await seedClosure(at, { held_out_sales: [{
    sale_id: 'local', amount_minor: 1000, cash_minor: 0, currency: 'EUR', confirmed_by: '7', confirmed_by_name: 'Sam', confirmed_at: at,
  }] });
  show(AUCKLAND, (register) => <ClosureSheet register={register} currency="EUR" onDone={() => {}} />);
  expect((await screen.findByTestId('closure-held-out-local')).textContent).toContain(`Confirmed by Sam${text(at, options, AUCKLAND)}`);
});

it('D8 the opening card gives the date and time of a late refund in the store zone', () => {
  const options = { dateStyle: 'medium', timeStyle: 'medium' } as const;
  const at = aucklandMoment(options);
  const refund: UnlistedRefund = {
    refundId: 'r', orderId: 'sale', sessionId: 'old', closureNumber: 44, closedAt: at,
    amountMinor: 400, cashMinor: 400, byMethod: { cash: 400 }, refundedAt: at, appliedAt: at,
  };
  const register = {
    heldCashMinor: 0, blind: false, timezone: AUCKLAND, unlistedRefunds: [refund], actions: { openSession: vi.fn() },
  } as unknown as OpenRegisterCardProps['register'];
  render(<OpenRegisterCard register={register} currency="EUR" configuredFloatMinor={10000} onOpened={vi.fn()} />);
  expect(screen.getByTestId('open-register-late-refund-r').textContent).toContain(`was made on ${text(at, options, AUCKLAND)}, in the session`);
});

function pickerLine(register: Omit<RegisterPickerRegister, 'id' | 'name'>, timezone?: string) {
  render(<RegisterPicker registers={[{ id: 'front', name: 'Front', ...register }]} onPick={() => {}} timezone={timezone} />);
  const line = screen.getByTestId('register-picker-row-front-status').textContent;
  cleanup();
  return line;
}

it('D9 the picker gives the last closure date and time in the store zone', () => {
  const at = aucklandMoment(DAY);
  expect(text(at, TIME, AUCKLAND)).not.toBe(text(at, TIME, 'UTC'));
  expect(pickerLine({ status: 'closed', lastClosure: { number: 41, closedAt: at } }, AUCKLAND))
    .toContain(`last closure #41, ${text(at, DAY, AUCKLAND)}, ${text(at, TIME, AUCKLAND)}`);
});

it("D10 the picker without a timezone keeps the device's zone", () => {
  expect(pickerLine({ status: 'closed', lastClosure: { number: 41, closedAt: deviceAt } }))
    .toContain(`last closure #41, ${text(deviceAt, DAY)}, ${text(deviceAt, TIME)}`);
  expect(pickerLine({ status: 'open', openedAt: deviceAt })).toContain(`Open since ${text(deviceAt, TIME)}`);
});

it('D11 the picker gives the time an open register opened in the store zone', () => {
  const at = aucklandMoment(TIME);
  expect(pickerLine({ status: 'open', openedAt: at }, AUCKLAND)).toContain(`Open since ${text(at, TIME, AUCKLAND)}`);
});
