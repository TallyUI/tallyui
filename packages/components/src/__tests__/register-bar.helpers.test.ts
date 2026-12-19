// Ported from WCPOS `next` `3b5331b5c` `register-bar.helpers.test.ts` (ADR-032 amendment 1,
// register-screens-a). `describeRegisterBar`'s `bindingStatus`/`sessionsOn`/`storeName` become
// `describeRegisterBarPill`'s plain `registerId` (`null` means unbound) and `sessionsOn`; there
// is no `place`/store-name concern here (TallyUI drops the store-switch/multi-store display,
// LEDGER 48 covers the pill only), and the returned pill is plain English, not an i18n key
// (ADR-064's neutral-copy rule).
import { describe, expect, it } from 'vitest';
import { describeRegisterBarPill } from '../register/register-bar.helpers';

const base = { registerId: 'register' as string | null, online: true };

it('shows no pill for a bound, online, session-less-off register', () => {
  expect(describeRegisterBarPill(base)).toBeNull();
});
it('asks for a register', () => {
  expect(describeRegisterBarPill({ ...base, registerId: null })).toBe('Choose a register');
});
it('shows offline', () => {
  expect(describeRegisterBarPill({ ...base, online: false })).toBe('Offline');
});
it('counts the sales to send when offline', () => {
  expect(describeRegisterBarPill({ ...base, online: false, awaitingStore: 3 })).toBe('Offline · 3 sales to send');
  expect(describeRegisterBarPill({ ...base, online: false, awaitingStore: 1 })).toBe('Offline · 1 sale to send');
});
it('reads the awaiting sales last when online', () => {
  expect(describeRegisterBarPill({ ...base, awaitingStore: 2 })).toBe('2 sales awaiting store');
  expect(describeRegisterBarPill({ ...base, awaitingStore: 1 })).toBe('1 sale awaiting store');
  expect(
    describeRegisterBarPill({ ...base, sessionsOn: true, sessionStatus: 'open', overdue: true, awaitingStore: 2 }),
  ).toBe('Overdue');
});
it('a choice or an unfinished close still outranks the count', () => {
  expect(
    describeRegisterBarPill({ ...base, registerId: null, online: false, awaitingStore: 2 }),
  ).toBe('Choose a register');
});
it('zero counts nothing', () => {
  expect(describeRegisterBarPill({ ...base, online: false, awaitingStore: 0 })).toBe('Offline');
  expect(describeRegisterBarPill({ ...base, awaitingStore: 0 })).toBeNull();
});
it('prioritises choosing over offline', () => {
  expect(describeRegisterBarPill({ ...base, registerId: null, online: false })).toBe('Choose a register');
});
describe.each([
  [{ registerId: null, registerList: 'empty' }, 'No register'],
  [{ registerId: null, registerList: 'empty', online: false }, 'No register'],
  [{ registerId: null, registerList: 'unreachable' }, 'Offline'],
  [{ registerId: null, registerList: 'unreachable', awaitingStore: 2 }, 'Offline · 2 sales to send'],
  [{ registerId: null }, 'Choose a register'],
  [{ registerId: null, registerList: undefined, online: false }, 'Choose a register'],
  [{ registerList: 'unreachable' }, null],
  [{ registerList: 'unreachable', sessionsOn: true, sessionStatus: 'closed' }, 'Close not finished'],
  [{ registerList: 'unreachable', sessionsOn: true, sessionStatus: 'open', overdue: true }, 'Overdue'],
  [{ registerList: 'unreachable', online: false }, 'Offline'],
  [{ registerList: 'unreachable', awaitingStore: 2 }, '2 sales awaiting store'],
  [{ registerList: 'empty' }, null],
] as const)('register list pill priority %j', (state, pill) => {
  it(`resolves to ${pill}`, () => {
    expect(describeRegisterBarPill({ ...base, ...state })).toBe(pill);
  });
});
describe.each([
  [{ sessionsOn: true, sessionStatus: null }, 'Register closed'],
  [{ sessionsOn: true, sessionStatus: 'open' as const, overdue: true }, 'Overdue'],
  [{ sessionsOn: true, sessionStatus: 'counting' as const, overdue: true }, 'Counting'],
  [{ sessionsOn: true, sessionStatus: 'counting' as const, online: false }, 'Offline'],
  [
    { sessionsOn: true, sessionStatus: 'counting' as const, online: false, registerId: null },
    'Choose a register',
  ],
  [{ sessionsOn: false, sessionStatus: null }, null],
  // TallyUI (close-in-flight): an unfinished close blocks selling, so it outranks offline, not choosing.
  [{ sessionsOn: true, sessionStatus: 'closed' as const, online: false }, 'Close not finished'],
  [{ sessionsOn: true, sessionStatus: 'closed' as const, registerId: null }, 'Choose a register'],
] as const)('session pill priority %j', (state, pill) => {
  it(`resolves to ${pill}`, () => {
    expect(describeRegisterBarPill({ ...base, ...state })).toBe(pill);
  });
});

it('shows approval needed on a refused counting session', () => {
  expect(
    describeRegisterBarPill({ ...base, sessionStatus: 'counting', approvalRequired: true }),
  ).toBe('Approval needed');
});
