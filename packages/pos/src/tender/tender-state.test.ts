import { describe, it, expect } from 'vitest';
import { paymentMethodOf } from '@tallyui/core';
import {
  activePlan,
  appliedMinor,
  changeMinor,
  evenSplitShareMinor,
  initialTenderState,
  initTenderState,
  MAX_TENDER_MINOR,
  percentOfMinor,
  planLegs,
  quickTenderedAmounts,
  tenderReducer,
  type TenderAction,
  type TenderKey,
  type TenderState,
} from './tender-state';
import { paidUnitsByLine } from './split-units';
import { tenderFigures } from './tender-figures';

it.each([
  [18250, 25, 4563],
  [18250, -1, 0],
  [18250, 100, 18250],
  [18250, 120, 0],
  [0, 25, 0],
])('S3: rounds %i minor × %i percent to %i, and a percent outside 0 to 100 to nothing', (balance, percent, want) => {
  expect(percentOfMinor(balance, percent)).toBe(want);
});

it('plans a first amount followed by three equal shares, then replans short legs', () => {
  const plan = { kind: 'fixed' as const, firstMinor: 2000, thenWays: 3, title: null, from: 0 };
  const figures = planLegs(plan, [], 18250);
  expect(figures.legs.map(({ minor }) => minor)).toEqual([2000, 5417, 5417, 5416]);
  expect(figures.label.ways).toBe(4);
  expect(
    planLegs(plan, [{ minor: 2000, title: 'Cash' }], 16250).legs.map(({ minor }) => minor),
  ).toEqual([2000, 5417, 5417, 5416]);
  expect(planLegs(plan, [{ minor: 1000, title: 'Cash' }], 17250).thisPaymentMinor).toBe(5750);
  expect(activePlan(plan, 3, 5416)).toBe(plan);
  expect(activePlan(plan, 4, 1)).toBeNull();
});

it('starts in money mode, clears the entry on a mode change, and resets mode with the tender flow', () => {
  expect(initialTenderState.entryMode).toBe('money');
  const percent = tenderReducer(
    { ...initialTenderState, entryMinor: 250, entryDirty: true },
    { type: 'set-entry-mode', mode: 'percent' },
  );
  expect(percent).toMatchObject({ entryMode: 'percent', entryMinor: 0, entryDirty: false });
  const actions: TenderAction[] = [
    { type: 'tender-started' },
    { type: 'back' },
    { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1000 },
    { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 1000 },
    { type: 'clear-plan', balanceMinor: 1000 },
    { type: 'arm-custom' },
  ];
  for (const action of actions) {
    expect(tenderReducer(percent, action).entryMode).toBe('money');
  }
});

it.each([
  ['select', 'percent', 25, true, 0, false],
  ['cancel', 'percent', 25, true, 0, false],
  ['select', 'money', 250, true, 250, true],
  ['cancel', 'money', 250, false, 250, false],
  ['amount', 'percent', 25, true, 500, false],
  ['amount', 'money', 250, true, 500, false],
] as const)('#1475: set-plan in %s with a %s entry', (view, entryMode, entryMinor, entryDirty, wantMinor, wantDirty) => {
  const next = tenderReducer(
    { ...initialTenderState, view, entryMode, entryMinor, entryDirty },
    { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 1000 },
  );
  expect(next).toMatchObject({ entryMode: 'money', entryMinor: wantMinor, entryDirty: wantDirty });
});

describe('a percent stops at 100', () => {
  const percent = { ...initialTenderState, view: 'amount' as const, methodId: 'cash', entryMode: 'percent' as const, entryMinor: 12, entryDirty: true };

  it('a digit that would pass 100 refuses the entry', () => {
    expect(tenderReducer(percent, { type: 'key', key: '5' })).toEqual({ ...percent, entryMinor: 0, entryRefused: true });
    expect(tenderReducer({ ...percent, entryMinor: 10 }, { type: 'key', key: '0' }).entryMinor).toBe(100);
  });

  it('S1: set-entry over 100 returns the same state in percent entry only', () => {
    expect(tenderReducer(percent, { type: 'set-entry', minor: 125 })).toBe(percent);
    expect(tenderReducer(percent, { type: 'set-entry', minor: 101 })).toBe(percent);
    expect(tenderReducer(percent, { type: 'set-entry', minor: 100 })).toMatchObject({ entryMinor: 100, entryDirty: true });
    expect(tenderReducer({ ...percent, entryMode: 'money' }, { type: 'set-entry', minor: 125 })).toMatchObject({ entryMinor: 125, entryDirty: true });
  });

  it.each([['percent', 0], ['money', 952]] as const)('S2: pick-method with nothing typed in %s entry holds %i', (entryMode, want) => {
    const untouched = { ...percent, entryMode, entryMinor: 0, entryDirty: false };
    expect(tenderReducer(untouched, { type: 'pick-method', methodId: 'external', prefillMinor: 952, readerId: null }))
      .toMatchObject({ methodId: 'external', entryMode, entryMinor: want, entryDirty: false });
  });
});

describe('tenderReducer', () => {
  it('replaces the pre-fill on the first digit, then shifts later digits in from the right', () => {
    const picked = tenderReducer(initialTenderState, {
      type: 'pick-method',
      readerId: null,
      methodId: 'cash',
      prefillMinor: 4295,
    });

    const firstDigit = tenderReducer(picked, { type: 'key', key: '5' });
    const secondDigit = tenderReducer(firstDigit, { type: 'key', key: '0' });

    expect(firstDigit).toMatchObject({ entryMinor: 5, entryDirty: true });
    expect(secondDigit).toMatchObject({ entryMinor: 50, entryDirty: true });
  });

  it('refuses the entry when another digit would exceed the tender cap', () => {
    const atCap = tenderReducer(
      { ...initialTenderState, view: 'amount' },
      { type: 'set-entry', minor: MAX_TENDER_MINOR },
    );

    expect(tenderReducer(atCap, { type: 'key', key: '9' })).toEqual({ ...atCap, entryMinor: 0, entryRefused: true });
  });

  it('backspaces and clears keypad entries', () => {
    const state = {
      ...initialTenderState,
      view: 'amount' as const,
      methodId: 'cash',
      entryMinor: 4295,
    };

    expect(tenderReducer(state, { type: 'key', key: 'backspace' })).toMatchObject({
      entryMinor: 429,
      entryDirty: true,
    });
    expect(tenderReducer(state, { type: 'key', key: 'clear' })).toMatchObject({
      entryMinor: 0,
      entryDirty: true,
    });
  });

  it('ignores keypad input outside the amount view', () => {
    expect(tenderReducer(initialTenderState, { type: 'key', key: '5' })).toBe(initialTenderState);
  });

  it('clamps quick-entry amounts and marks them dirty', () => {
    expect(tenderReducer(initialTenderState, { type: 'set-entry', minor: -1 })).toMatchObject({
      entryMinor: 0,
      entryDirty: true,
    });
    expect(
      tenderReducer(initialTenderState, {
        type: 'set-entry',
        minor: MAX_TENDER_MINOR + 1,
      }),
    ).toMatchObject({ entryMinor: MAX_TENDER_MINOR, entryDirty: true });
  });
});

// Digits that do not fit refuse the whole entry: dropping only those past the cap would leave a scanned barcode's first digits.
describe('a refused entry', () => {
  const SCAN = '9780201379624';
  const keys = (state: TenderState, typed: string) => [...typed].reduce((now, key) => tenderReducer(now, { type: 'key', key: key as TenderKey }), state);
  const REFUSED = { entryMinor: 0, entryDirty: true, entryRefused: true };
  const prefilled = initTenderState({ methodId: 'cash', balanceMinor: 4295 });
  const percent = tenderReducer(prefilled, { type: 'set-entry-mode', mode: 'percent' });
  const refused = keys(prefilled, SCAN);
  const refusedPercent = keys(percent, SCAN);

  it('a state that is not refused does not carry the mark', () => {
    expect(prefilled).not.toHaveProperty('entryRefused');
    expect(keys(prefilled, '1000')).not.toHaveProperty('entryRefused');
  });

  it.each([
    ['T1: a scan over the untouched prefill', prefilled, SCAN],
    ['T2: a scan after a typed 10.00', keys(prefilled, '1000'), SCAN],
    ['T2: a scan after a full balance chip', tenderReducer(prefilled, { type: 'set-entry', minor: 4295, share: true }), SCAN],
    ['T9: a 0 after 100 percent', keys(percent, '100'), '0'],
    ['T10: a scan in percent entry', percent, SCAN],
    ['T10: a scan after a percent chip', tenderReducer(percent, { type: 'set-entry', minor: 50 }), SCAN],
  ])('%s is refused whole', (_row, from, typed) => {
    expect(keys(from, typed)).toEqual({ ...from, ...REFUSED, entryShare: undefined });
  });

  it.each([['money', prefilled, SCAN.slice(0, 10)], ['percent', percent, '978']])('T3: in %s entry every further digit stays refused', (_mode, from, overflow) => {
    const first = keys(from, overflow);
    expect(first).toMatchObject(REFUSED);
    for (const key of '0123456789') expect(tenderReducer(first, { type: 'key', key: key as TenderKey })).toBe(first);
  });

  it.each([['backspace', refused], ['clear', refused], ['backspace', refusedPercent], ['clear', refusedPercent]] as const)('T4: %s lifts the refusal and digits work again', (key, from) => {
    const lifted = tenderReducer(from, { type: 'key', key });
    expect(lifted).toMatchObject({ entryMinor: 0, entryDirty: true });
    expect(lifted).not.toHaveProperty('entryRefused');
    expect(keys(lifted, '15')).toMatchObject({ entryMinor: 15, entryDirty: true });
  });

  it('T5: a chip sets its amount', () => {
    const next = tenderReducer(refused, { type: 'set-entry', minor: 5000 });
    expect(next).toMatchObject({ entryMinor: 5000, entryDirty: true });
    expect(next).not.toHaveProperty('entryRefused');
  });

  it('T6: another method starts from the prefill, untouched', () => {
    const pick: TenderAction = { type: 'pick-method', methodId: 'external', prefillMinor: 4295, readerId: null };
    const next = tenderReducer(refused, pick);
    expect(next).toMatchObject({ methodId: 'external', entryMinor: 4295, entryDirty: false });
    expect(next).not.toHaveProperty('entryRefused');
    // The prefill is money, so percent entry starts from nothing.
    expect(tenderReducer(refusedPercent, pick)).toMatchObject({ entryMode: 'percent', entryMinor: 0, entryDirty: false });
    expect(tenderReducer(refusedPercent, pick)).not.toHaveProperty('entryRefused');
  });

  const even: TenderAction = { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 1000 };
  it.each<[string, TenderAction, number]>([
    ['set-entry-mode', { type: 'set-entry-mode', mode: 'percent' }, 0],
    ['back', { type: 'back' }, 0],
    ['tender-started', { type: 'tender-started' }, 0],
    ['tender-recorded', { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1000 }, 1000],
    ['set-plan', even, 500],
    ['clear-plan', { type: 'clear-plan', balanceMinor: 1000 }, 1000],
    ['arm-custom', { type: 'arm-custom' }, 0],
    ['reset', { type: 'reset' }, 0],
  ])('T7: %s writes the entry and lifts the refusal', (_name, action, entryMinor) => {
    for (const from of [refused, refusedPercent]) {
      const next = tenderReducer(from, action);
      expect(next).toMatchObject({ entryMinor, entryDirty: false });
      expect(next).not.toHaveProperty('entryRefused');
    }
  });

  it('T7: set-plan from the cancel view leaves an untouched entry', () => {
    const next = tenderReducer(tenderReducer(refused, { type: 'request-cancel' }), even);
    expect(next).toMatchObject({ view: 'cancel', entryMinor: 0, entryDirty: false });
    expect(next).not.toHaveProperty('entryRefused');
  });

  it.each<TenderAction>([
    { type: 'pick-transport', transport: 'usb' },
    { type: 'pick-reader', readerId: 'r1' },
    { type: 'open-split' },
    { type: 'close-split' },
    { type: 'set-split-tab', tab: 'item' },
    { type: 'toggle-split-line', lineId: 'l1' },
    { type: 'set-split-units', lineId: 'l1', units: 1, unpaidUnits: 2 },
    { type: 'request-cancel' },
  ])('T7: $type leaves the entry alone, so it stays refused', (action) => {
    expect(tenderReducer(refused, action)).toMatchObject(REFUSED);
  });

  it('T7: set-entry over 100 percent is itself refused, so it changes nothing', () => {
    expect(tenderReducer(refusedPercent, { type: 'set-entry', minor: 125 })).toBe(refusedPercent);
  });

  it('T8: 9,999,999.99 typed is allowed', () => {
    const typed = keys(prefilled, '999999999');
    expect(typed).toMatchObject({ entryMinor: MAX_TENDER_MINOR, entryDirty: true });
    expect(typed).not.toHaveProperty('entryRefused');
  });

  it('T11, T12: 10 then 0 is 100 percent, and a digit after a chip starts a new number', () => {
    expect(keys(percent, '100')).toMatchObject({ entryMinor: 100 });
    expect(keys(tenderReducer(percent, { type: 'set-entry', minor: 50 }), '5')).toMatchObject({ entryMinor: 5 });
  });

  it.each([['cash', refused], ['external', refused], ['cash', refusedPercent], ['external', refusedPercent]] as const)('T16: tenderFigures on %s reads nothing, not the whole balance', (id, state) => {
    expect(tenderFigures({ dp: 2, balanceMinor: 4295, payments: [], rowsSinceFrom: [], method: paymentMethodOf(id), state }))
      .toMatchObject({ entryMinor: 0, entryAppliedMinor: 0, entryChangeMinor: 0, nowMinor: 0, shownMinor: 0, typed: false, noChange: false });
  });
});

describe('scan-read after a run of fast digits', () => {
  const cash = initTenderState({ methodId: 'cash', balanceMinor: 1700 });
  const percent = tenderReducer(cash, { type: 'set-entry-mode', mode: 'percent' });
  const first = { type: 'key', key: '9' } as const;
  const start = { type: 'run-start' } as const;
  const on = { ...first, run: true } as const;
  const scan = { type: 'scan-read' } as const;
  const running = tenderReducer(cash, on);
  const scanned = tenderReducer(running, scan);

  it('run-start forgets only the saved entry and does nothing without one', () => {
    expect(tenderReducer(scanned, start)).toBe(scanned);
    const refused = { ...running, entryRefused: true as const };
    expect(tenderReducer(refused, start)).toStrictEqual({ ...tenderReducer(cash, first), entryRefused: true });
    expect(tenderReducer(running, start)).not.toHaveProperty('entryBefore');
  });

  describe('between an unmounted pane and the next', () => {
    const ended = tenderReducer(running, { type: 'run-end', at: 1000 });
    const startAt = (at: number) => tenderReducer(ended, { type: 'run-start', at });

    it('run-end does nothing without a saved entry', () => {
      expect(tenderReducer(scanned, { type: 'run-end', at: 1000 })).toBe(scanned);
      expect(tenderReducer(scanned, { type: 'run-end' })).toBe(scanned);
    });

    it('run-end stores its time with the saved entry and changes nothing else', () => {
      expect(ended).toStrictEqual({ ...running, entryBefore: { ...running.entryBefore, endedAt: 1000 } });
      expect(tenderReducer(ended, { type: 'run-end', at: 2000 }).entryBefore?.endedAt).toBe(2000);
      const refused = { ...running, entryRefused: true as const };
      expect(tenderReducer(refused, { type: 'run-end', at: 1000 })).toStrictEqual({ ...ended, entryRefused: true });
    });

    it('run-end without a time keeps an earlier time, and the saved entry when there is none', () => {
      expect(tenderReducer(ended, { type: 'run-end' })).toStrictEqual(ended);
      expect(tenderReducer(running, { type: 'run-end' })).toStrictEqual(running);
      expect(tenderReducer(tenderReducer(running, { type: 'run-end', at: 1000, open: true }), { type: 'run-end' })).toStrictEqual(ended);
    });

    it('run-start less than 150 ms from the last key keeps the saved entry and drops the time', () => {
      for (const at of [1149, 1010, 990]) expect(startAt(at)).toStrictEqual(running);
    });

    it('run-start 150 ms or more from the last key, either way, forgets the saved entry', () => {
      for (const at of [1150, 850]) expect(startAt(at)).toStrictEqual(tenderReducer(running, start));
      expect(tenderReducer(ended, start)).toStrictEqual(tenderReducer(running, start));
    });

    it('a run-start in the middle of a scan keeps the saved entry, however late, only when the pane left with a scan possibly running', () => {
      const open = tenderReducer(running, { type: 'run-end', at: 1000, open: true });
      expect(tenderReducer(open, { type: 'run-start', at: 9000, midScan: true })).toStrictEqual(running);
      expect(tenderReducer(open, { type: 'run-start', at: 9000 })).toStrictEqual(tenderReducer(running, start));
      expect(tenderReducer(ended, { type: 'run-start', at: 9000, midScan: true })).toStrictEqual(tenderReducer(running, start));
      const later = tenderReducer(open, { type: 'run-end', at: 2000 });
      expect(tenderReducer(later, { type: 'run-start', at: 9000, midScan: true })).toStrictEqual(tenderReducer(running, start));
    });

    it('run-start with a time does nothing when no pane has ended', () => {
      expect(tenderReducer(running, { type: 'run-start', at: 5000 })).toBe(running);
      expect(tenderReducer(scanned, { type: 'run-start', at: 5000 })).toBe(scanned);
    });

    it('scan-read gives the same state with and without them', () => {
      expect(tenderReducer(startAt(1010), scan)).toStrictEqual(scanned);
      expect(tenderReducer(ended, scan)).toStrictEqual(scanned);
    });
  });

  it('the first run key after run-start replaces the earlier entry and the next keeps it', () => {
    const restarted = tenderReducer(tenderReducer(running, start), on);
    expect(restarted.entryBefore).toMatchObject({ entryMinor: 9, entryDirty: true });
    expect(tenderReducer(restarted, on).entryBefore).toEqual(restarted.entryBefore);
    expect(tenderReducer(cash, on)).toEqual(running);
  });

  it('keeps the entry from before a run that starts with set-entry', () => {
    const adjusted = tenderReducer(cash, { type: 'set-entry', minor: 1600, run: true });
    const next = tenderReducer(adjusted, { type: 'set-entry', minor: 1500, run: true });
    expect(tenderReducer(tenderReducer(next, on), scan)).toEqual({ ...cash, entryScanned: true });
  });

  it('restores untouched money and marks it until a digit replaces it', () => {
    expect(scanned).toEqual({ ...cash, entryScanned: true });
    expect(scanned).not.toHaveProperty('entryBefore');
    expect(tenderReducer(scanned, first)).toEqual(tenderReducer(cash, first));
  });

  it('restores a percent chip and its next digit starts a new number', () => {
    const entry = tenderReducer(percent, { type: 'set-entry', minor: 25 });
    const next = tenderReducer(tenderReducer(entry, on), scan);
    expect(next).toEqual({ ...entry, entryScanned: true });
    expect(tenderReducer(next, first)).toEqual(tenderReducer(percent, first));
  });

  it('restores a typed percent even if the first scan digit refused it', () => {
    const entry = { ...percent, entryMinor: 25, entryDirty: true };
    const refused = tenderReducer(entry, on);
    expect(refused.entryRefused).toBe(true);
    expect(tenderReducer(refused, scan)).toEqual({ ...entry, entryScanned: true });
  });

  it('restores the first entry after a later digit refuses it and more digits follow', () => {
    const two = tenderReducer(tenderReducer(percent, on), on);
    const refused = tenderReducer(two, on);
    expect(refused.entryRefused).toBe(true);
    expect(tenderReducer(tenderReducer(refused, on), scan)).toEqual({ ...percent, entryScanned: true });
    expect(tenderReducer(refused, first)).not.toHaveProperty('entryBefore');
  });

  it('keeps only the earlier refusal', () => {
    const entry = { ...cash, entryMinor: 0, entryDirty: true, entryRefused: true as const };
    const next = tenderReducer(entry, on);
    expect(next.entryBefore?.entryRefused).toBe(true);
    expect(tenderReducer(next, scan)).toEqual(entry);
    expect(tenderReducer(entry, scan)).toBe(entry);
  });

  it('marks the current entry when a mode change has forgotten the money entry', () => {
    const changed = tenderReducer(running, { type: 'set-entry-mode', mode: 'percent' });
    expect(tenderReducer(changed, scan)).toEqual({ ...percent, entryScanned: true });
  });

  it('keeps a typed amount and marks the scan without a remembered entry', () => {
    const typed = tenderReducer(cash, first);
    expect(tenderReducer(typed, scan)).toEqual({ ...typed, entryScanned: true });
  });

  it.each([initialTenderState, tenderReducer(running, { type: 'request-cancel' })])(
    'does nothing in $entryMode / $view', (state) => {
      expect(tenderReducer(state, scan)).toBe(state);
    });

  it.each<TenderAction>([
    first,
    { type: 'key', key: 'backspace' },
    { type: 'key', key: 'clear' },
    { type: 'set-entry', minor: 5000 },
    { type: 'pick-method', methodId: 'external', prefillMinor: 1700, readerId: null },
    { type: 'set-entry-mode', mode: 'percent' },
    { type: 'back' },
    { type: 'tender-started' },
    { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1000 },
    { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 1000 },
    { type: 'clear-plan', balanceMinor: 1000 },
    { type: 'arm-custom' },
    { type: 'reset' },
  ])('$type clears the scan message and only pick-method keeps a valid earlier entry', action => {
    const state = { ...scanned, entryDirty: true, entryMinor: 12 };
    expect(tenderReducer(state, action)).not.toHaveProperty('entryScanned');
    if (action.type === 'pick-method') {
      expect(tenderReducer(running, action).entryBefore).toBe(running.entryBefore);
      const refused = tenderReducer({ ...cash, entryMinor: 0, entryDirty: true, entryRefused: true }, on);
      expect(tenderReducer(refused, action)).not.toHaveProperty('entryBefore');
      return;
    }
    expect(tenderReducer(running, action)).not.toHaveProperty('entryBefore');
  });
});

describe('initTenderState', () => {
  it('P2-U2: rebuilds allocations from payments and keeps the default without payments', () => {
    const payments = [{ id: 'p1', method: 'cash', amountMinor: 300, units: { l1: 2 } }];
    const before = { ...initialTenderState, view: 'amount', methodId: 'cash', entryMinor: 500 };
    expect(initTenderState({ methodId: 'cash', balanceMinor: 500, payments })).toEqual({
      ...before, unitAllocations: { p1: { l1: 2 } },
    });
    expect(initTenderState({ methodId: 'cash', balanceMinor: 500 })).toEqual(before);
    expect(initTenderState({ methodId: null, balanceMinor: 500, payments }).unitAllocations).toEqual({ p1: { l1: 2 } });
  });

  it('starts from scratch without a stored method', () => {
    expect(initTenderState({ methodId: null, balanceMinor: 1234 })).toBe(initialTenderState);
  });
  it('reopens the keypad for a stored method with the balance prefilled', () => {
    expect(initTenderState({ methodId: 'pos_cash', balanceMinor: 1234 })).toEqual({
      ...initialTenderState,
      view: 'amount',
      methodId: 'pos_cash',
      entryMinor: 1234,
    });
  });
});

describe('tender money helpers', () => {
  it('caps a cash overtender at the balance and returns the excess as change', () => {
    const applied = appliedMinor(5000, 4295);

    expect(applied).toBe(4295);
    expect(changeMinor(5000, applied, true)).toBe(705);
  });

  it('applies a card partial without change', () => {
    const applied = appliedMinor(2000, 4295);

    expect(applied).toBe(2000);
    expect(changeMinor(2000, applied, false)).toBe(0);
  });

  it('dedupes and sorts rounded quick amounts without duplicating a whole step', () => {
    expect(quickTenderedAmounts(4295, [500, 1000, 5000])).toEqual([4295, 4500, 5000]);
    expect(quickTenderedAmounts(5000, [500, 1000, 5000])).toEqual([5000]);
  });

  it('offers no quick amounts for a zero balance', () => {
    expect(quickTenderedAmounts(0, [500, 1000, 5000])).toEqual([]);
  });

  it('rounds even split shares half-up in minor units', () => {
    expect(evenSplitShareMinor(4295, 2)).toBe(2148);
    expect(evenSplitShareMinor(0, 3)).toBe(0);
    expect(evenSplitShareMinor(4295, 1)).toBe(4295);
  });
});

it('carries and changes the reader; starting clears entry but preserves the split plan', () => {
  const picked = tenderReducer(initialTenderState, {
    type: 'pick-method',
    methodId: 'terminal',
    prefillMinor: 500,
    readerId: 'a',
  });
  expect(picked.readerId).toBe('a');
  const changed = tenderReducer(picked, { type: 'pick-reader', readerId: 'b' });
  expect(changed.readerId).toBe('b');
  const started = tenderReducer(
    { ...changed, plan: { kind: 'even', ways: 2, from: 0 } },
    { type: 'tender-started' },
  );
  // Starting a leg keeps the method and reader for the next one; only the entry clears.
  expect(started).toMatchObject({
    view: 'amount',
    methodId: 'terminal',
    readerId: 'b',
    entryMinor: 0,
    entryDirty: false,
    plan: { kind: 'even', ways: 2, from: 0 },
  });
  for (const type of ['back', 'reset'] as const) {
    expect(tenderReducer(changed, { type }).readerId).toBeNull();
  }
  // A recorded leg keeps the method and reader for the next leg.
  expect(
    tenderReducer(changed, { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1000 })
      .readerId,
  ).toBe(changed.readerId);
});

it('keeps the chosen transport with the keypad and clears it when going back', () => {
  const chosen = tenderReducer(initialTenderState, {
    type: 'pick-transport',
    transport: 'tap_to_pay',
  });
  expect(chosen.transport).toBe('tap_to_pay');
  expect(tenderReducer(chosen, { type: 'back' }).transport).toBeNull();
});

it('opens tabs, toggles unpaid lines, sets, clears and arms plans', () => {
  const state = { ...initialTenderState, view: 'amount' as const, linesPaidBy: { 1: ['Cash'] } };
  const open = tenderReducer(state, { type: 'open-split' });
  expect(open.splitView).toBe(true);
  // The legacy WooCommerce tab ('set-tab') was dropped along with it; only the split-plan
  // tab ('set-split-tab') is platform-neutral and stays.
  const tab = tenderReducer(open, { type: 'set-split-tab', tab: 'item' });
  expect(tab.splitTab).toBe('item');
  expect(tenderReducer(tab, { type: 'toggle-split-line', lineId: 1 })).toBe(tab);
  const picked = tenderReducer(tab, { type: 'toggle-split-line', lineId: 2 });
  expect(picked.pickedLineIds).toEqual([2]);
  expect(tenderReducer(picked, { type: 'toggle-split-line', lineId: 2 }).pickedLineIds).toEqual([]);
  const set = tenderReducer(picked, {
    type: 'set-plan',
    plan: { kind: 'even', ways: 3, from: 1 },
    balanceMinor: 1000,
  });
  expect(set).toMatchObject({
    splitView: false,
    pickedLineIds: [],
    entryMinor: 333,
    entryDirty: false,
  });
  expect(tenderReducer(set, { type: 'clear-plan', balanceMinor: 1000 })).toMatchObject({
    plan: null,
    entryMinor: 1000,
  });
  expect(tenderReducer(set, { type: 'arm-custom' })).toMatchObject({
    plan: null,
    splitView: false,
    entryMinor: 0,
    entryDirty: false,
  });
  expect(tenderReducer(open, { type: 'close-split' }).splitView).toBe(false);
});

it('derives even shares again after a short leg, with the rounding on the last', () => {
  const plan = { kind: 'even' as const, ways: 3, from: 0 };
  expect(planLegs(plan, [], 1000).legs.map((l) => l.minor)).toEqual([333, 333, 334]);
  expect(planLegs(plan, [{ minor: 100, title: 'Cash' }], 900)).toMatchObject({
    thisPaymentMinor: 450,
    label: { n: 2, ways: 3 },
    legs: [
      { minor: 100, state: 'done', title: 'Cash' },
      { minor: 450, state: 'now' },
      { minor: 450, state: 'todo' },
    ],
  });
  expect(activePlan(plan, 3, 1)).toBeNull();
  expect(activePlan(plan, 0, 0)).toBeNull();
});

it('derives a fixed first payment and then the entire rest', () => {
  const plan = { kind: 'fixed' as const, firstMinor: 250, title: '25 %', from: 0 };
  expect(planLegs(plan, [], 1000)).toMatchObject({
    thisPaymentMinor: 250,
    label: { n: 1, ways: 2, title: '25 %' },
  });
  expect(planLegs(plan, [], 100).thisPaymentMinor).toBe(100);
  expect(planLegs(plan, [{ minor: 100, title: 'Card' }], 900)).toMatchObject({
    thisPaymentMinor: 900,
    label: { n: 2, ways: 2, title: null },
  });
  expect(activePlan(plan, 2, 10)).toBeNull();
});

it('loops item groups, preserves their paying methods, and only marks covered groups', () => {
  const plan = { kind: 'items' as const, lineIds: [1, 2], firstMinor: 1000, ways: 3, from: 0 };
  const rows = [{ minor: 100, title: 'Card' }];
  expect(planLegs(plan, rows, 1500).legs.map((l) => [l.minor, l.state])).toEqual([
    [100, 'done'],
    [450, 'now'],
    [450, 'todo'],
    [600, 'rest'],
  ]);
  const state = { ...initialTenderState, plan };
  const record = (amounts: number[]) =>
    tenderReducer(state, {
      type: 'tender-recorded',
      balanceMinor: 1500 - amounts.reduce((sum, a) => sum + a, 0),
      rowsSinceFrom: amounts.map((amountMinor) => ({
        amountMinor,
        title: amountMinor === 100 ? 'Card' : 'SumUp',
      })),
    });
  expect(record([100, 450]).linesPaidBy).toEqual({});
  const done = record([100, 450, 450]);
  expect(done.plan).toEqual(plan);
  expect(done.linesPaidBy).toEqual({ 1: ['Card', 'SumUp'], 2: ['Card', 'SumUp'] });
  const legs = planLegs(
    plan,
    [...rows, { minor: 450, title: 'SumUp' }, { minor: 450, title: 'SumUp' }],
    600,
  );
  expect(legs).toMatchObject({ thisPaymentMinor: 600, label: { rest: true } });
  expect(legs.legs.at(-1)).toMatchObject({ minor: 600, state: 'now' });
  expect(activePlan(plan, 3, 600)).toBe(plan);
  const next = tenderReducer(done, {
    type: 'set-plan',
    plan: { ...plan, from: 3, lineIds: [3], firstMinor: 600, ways: 1 },
    balanceMinor: 600,
  });
  expect(next.linesPaidBy).toEqual(done.linesPaidBy);
  expect(planLegs(plan, [...rows, ...rows, ...rows], 1300).thisPaymentMinor).toBe(700);
});

describe('a voided leg frees its plan\'s lines (#1133)', () => {
  const plan = { kind: 'items' as const, lineIds: [1, 2], firstMinor: 1000, ways: 3, from: 0 };
  const record = (state: typeof initialTenderState, rows: { title: string; amountMinor: number }[]) =>
    tenderReducer(state, {
      type: 'tender-recorded',
      rowsSinceFrom: rows,
      balanceMinor: 1500 - rows.reduce((sum, row) => sum + row.amountMinor, 0),
    });

  it('CL1: a void below firstMinor frees the lines', () => {
    const paid = record({ ...initialTenderState, plan }, [{ title: 'Cash', amountMinor: 1000 }]);
    expect(paid.linesPaidBy).toEqual({ 1: ['Cash'], 2: ['Cash'] });
    const voided = record(paid, []);
    expect(voided.linesPaidBy).toEqual({});
    expect(tenderReducer(voided, { type: 'open-split' }).pickedLineIds).toEqual([1, 2]);
    expect(tenderReducer(voided, { type: 'toggle-split-line', lineId: 1 }).pickedLineIds).toEqual([1]);
  });

  it('CL2: a void that leaves the sum covered keeps the lines and their first titles', () => {
    const paid = record({ ...initialTenderState, plan }, [{ title: 'Cash', amountMinor: 1000 }]);
    expect(paid.linesPaidBy).toEqual({ 1: ['Cash'], 2: ['Cash'] });
    const extra = record(paid, [
      { title: 'Cash', amountMinor: 1000 },
      { title: 'Card', amountMinor: 200 },
    ]);
    expect(extra.linesPaidBy).toEqual({ 1: ['Cash'], 2: ['Cash'] });
    const voided = record(extra, [{ title: 'Cash', amountMinor: 1000 }]);
    expect(voided.linesPaidBy).toEqual({ 1: ['Cash'], 2: ['Cash'] });
  });

  it('CL3: lines of an earlier plan survive a void in the current plan', () => {
    const paid = record(
      { ...initialTenderState, plan, linesPaidBy: { 9: ['Card'] } },
      [{ title: 'Cash', amountMinor: 1000 }],
    );
    expect(paid.linesPaidBy).toEqual({ 9: ['Card'], 1: ['Cash'], 2: ['Cash'] });
    expect(record(paid, []).linesPaidBy).toEqual({ 9: ['Card'] });
  });

  it('CL4: a partial void, then a later leg covers the plan again with the new titles', () => {
    const paid = record({ ...initialTenderState, plan }, [
      { title: 'Cash', amountMinor: 600 },
      { title: 'Card', amountMinor: 400 },
    ]);
    expect(paid.linesPaidBy).toEqual({ 1: ['Cash', 'Card'], 2: ['Cash', 'Card'] });
    const voided = record(paid, [{ title: 'Cash', amountMinor: 600 }]);
    expect(voided.linesPaidBy).toEqual({});
    const covered = record(voided, [
      { title: 'Cash', amountMinor: 600 },
      { title: 'SumUp', amountMinor: 400 },
    ]);
    expect(covered.linesPaidBy).toEqual({ 1: ['Cash', 'SumUp'], 2: ['Cash', 'SumUp'] });
  });
});

describe('split by units', () => {
  const pick = (state: typeof initialTenderState, units: number, unpaidUnits = 3) =>
    tenderReducer(state, { type: 'set-split-units', lineId: 'a', units, unpaidUnits });

  it('S1: starts with no picked units and no allocations', () => {
    expect(initialTenderState.pickedUnits).toEqual({});
    expect(initialTenderState.unitAllocations).toEqual({});
  });

  it('S2: picks units into a new object, clamps to the unpaid units, and deletes a zero pick', () => {
    const before = initialTenderState;
    const two = pick(before, 2);
    expect(two.pickedUnits).toEqual({ a: 2 });
    expect(before.pickedUnits).toEqual({});
    const five = pick(two, 5);
    expect(five.pickedUnits).toEqual({ a: 3 });
    expect(two.pickedUnits).toEqual({ a: 2 });
    expect(pick(five, 0).pickedUnits).toEqual({});
  });

  it('S3: refuses a fractional or negative count with the same state object', () => {
    const state = pick(initialTenderState, 1);
    expect(pick(state, 1.5)).toBe(state);
    expect(pick(state, -1)).toBe(state);
    expect(pick(state, 1, 2.5)).toBe(state);
  });

  const pressed = () => {
    const p1 = tenderReducer(pick(initialTenderState, 1), { type: 'tender-started', paymentId: 'p1' });
    return { p1, p2: tenderReducer(pick(p1, 1), { type: 'tender-started', paymentId: 'p2' }) };
  };

  it('S4: freezes the picks to the pressed payment id and clears them', () => {
    const { p1, p2 } = pressed();
    expect(p1.unitAllocations).toEqual({ p1: { a: 1 } });
    expect(p1.pickedUnits).toEqual({});
    expect(p2.unitAllocations).toEqual({ p1: { a: 1 }, p2: { a: 1 } });
  });

  it('S5: keeps both fields without a payment id, or with no picks', () => {
    const picked = pick(initialTenderState, 1);
    const started = tenderReducer(picked, { type: 'tender-started' });
    expect(started.pickedUnits).toEqual({ a: 1 });
    expect(started.unitAllocations).toBe(picked.unitAllocations);
    expect(started.unitAllocations).toEqual({});
    const { p1 } = pressed();
    const empty = tenderReducer(p1, { type: 'tender-started', paymentId: 'p2' });
    expect(empty.unitAllocations).toBe(p1.unitAllocations);
    expect(empty.unitAllocations).toEqual({ p1: { a: 1 } });
  });

  it('S6: keeps allocations through tender-recorded, set-plan and clear-plan; reset clears both', () => {
    const { p2 } = pressed();
    const allocations = { p1: { a: 1 }, p2: { a: 1 } };
    const recorded = tenderReducer(p2, {
      type: 'tender-recorded',
      rowsSinceFrom: [{ title: 'Cash', amountMinor: 100 }],
      balanceMinor: 100,
    });
    expect(recorded.unitAllocations).toEqual(allocations);
    const planned = tenderReducer(recorded, {
      type: 'set-plan',
      plan: { kind: 'even', ways: 2, from: 0 },
      balanceMinor: 100,
    });
    expect(planned.unitAllocations).toEqual(allocations);
    const cleared = tenderReducer(planned, { type: 'clear-plan', balanceMinor: 100 });
    expect(cleared.unitAllocations).toEqual(allocations);
    const reset = tenderReducer(cleared, { type: 'reset' });
    expect(reset.pickedUnits).toEqual({});
    expect(reset.unitAllocations).toEqual({});
  });

  it('S7: keys allocations by payment id, so two Cash payments never collide', () => {
    let state = initialTenderState;
    for (const paymentId of ['p1', 'p2']) {
      state = tenderReducer(state, { type: 'pick-method', methodId: 'cash', prefillMinor: 0, readerId: null });
      state = pick(state, 1, 2);
      state = tenderReducer(state, { type: 'tender-started', paymentId });
      state = tenderReducer(state, {
        type: 'tender-recorded',
        rowsSinceFrom: [{ title: 'Cash', amountMinor: 100 }],
        balanceMinor: 100,
      });
    }
    expect(paidUnitsByLine(state.unitAllocations, ['p1', 'p2'])).toEqual({ a: 2 });
    expect(paidUnitsByLine(state.unitAllocations, ['p2'])).toEqual({ a: 1 });
  });

  it('T1: tender-recorded keeps Split as it is while units are picked, and closes it when none are', () => {
    const allocations = { p1: { a: 1 } };
    const state = { ...pick(initialTenderState, 1), splitView: true, unitAllocations: allocations };
    expect(state.pickedUnits).toEqual({ a: 1 });
    const recorded = tenderReducer(state, { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 100 });
    expect(recorded.splitView).toBe(true);
    expect(recorded.pickedUnits).toEqual({ a: 1 });
    expect(recorded.unitAllocations).toEqual(allocations);
    const none = tenderReducer({ ...state, pickedUnits: {} }, { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 100 });
    expect(none.splitView).toBe(false);
    expect(none.pickedUnits).toEqual({});
    expect(none.unitAllocations).toEqual(allocations);
    const closed = tenderReducer({ ...state, splitView: false }, { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 100 });
    expect(closed.splitView).toBe(false);
    expect(closed.pickedUnits).toEqual({ a: 1 });
  });

  it.each<TenderAction>([
    { type: 'close-split' },
    { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 100 },
    { type: 'clear-plan', balanceMinor: 100 },
    { type: 'arm-custom' },
    { type: 'request-cancel' },
  ])('T2: %s closes Split and clears picked units, keeping allocations', (action) => {
    const state = {
      ...initialTenderState, view: 'amount' as const, methodId: 'cash', entryMinor: 100,
      splitView: true, pickedUnits: { a: 1 }, unitAllocations: { p1: { b: 1 } },
    };
    const closed = tenderReducer(state, action);
    expect(closed.splitView).toBe(false);
    expect(closed.pickedUnits).toEqual({});
    expect(closed.unitAllocations).toEqual({ p1: { b: 1 } });
  });

  it.each([
    { kind: 'even' as const, ways: 2, from: 0 },
    { kind: 'fixed' as const, firstMinor: 50, title: null, from: 0 },
    { kind: 'items' as const, lineIds: ['a'], firstMinor: 50, ways: 1, from: 0 },
  ].map((plan) => [plan.kind, plan] as const))('T3: under a %s plan, set-split-units refuses a count above 0 and still accepts 0', (_kind, plan) => {
    const state = { ...initialTenderState, plan, pickedUnits: {} };
    expect(tenderReducer(state, { type: 'set-split-units', lineId: 'a', units: 1, unpaidUnits: 2 })).toBe(state);
    const cleared = tenderReducer(
      { ...state, pickedUnits: { a: 1 } },
      { type: 'set-split-units', lineId: 'a', units: 0, unpaidUnits: 2 },
    );
    expect(cleared.pickedUnits).toEqual({});
  });

  it("T4: tender-started freezes the leg's own units when given", () => {
    const state = { ...initialTenderState, pickedUnits: { a: 1, b: 1 }, unitAllocations: { p0: { c: 1 } } };
    const picked = tenderReducer(state, { type: 'tender-started', paymentId: 'p1', units: { b: 1 } });
    expect(picked.unitAllocations).toEqual({ p0: { c: 1 }, p1: { b: 1 } });
    expect(picked.pickedUnits).toEqual({});
    const moneyOnly = tenderReducer(state, { type: 'tender-started', paymentId: 'p1', units: {} });
    expect(moneyOnly.unitAllocations).toBe(state.unitAllocations);
    expect(moneyOnly.pickedUnits).toEqual({});
  });
});

describe('tender-recorded with the payments it pre-types for', () => {
  const recorded = { type: 'tender-recorded' as const, rowsSinceFrom: [], balanceMinor: 1700 };
  const saved = tenderReducer(initialTenderState, { ...recorded, legsKey: 'p1:captured' });

  it('saves them, also when there are none, and keeps them when an action names none', () => {
    expect(saved.preTypedLegs).toBe('p1:captured');
    expect(tenderReducer(saved, { ...recorded, legsKey: '' }).preTypedLegs).toBe('');
    expect(tenderReducer(saved, recorded).preTypedLegs).toBe('p1:captured');
  });

  it('adds no key when neither the action nor the state names them, and reset drops them', () => {
    expect('preTypedLegs' in tenderReducer(initialTenderState, recorded)).toBe(false);
    expect('preTypedLegs' in tenderReducer(saved, { type: 'reset' })).toBe(false);
  });
});

describe('tender-recorded clears a plan with no legs left (#2050)', () => {
  const even = { kind: 'even' as const, ways: 2, from: 0 };
  const fixedThen2 = { kind: 'fixed' as const, firstMinor: 300, title: null, thenWays: 2, from: 0 };
  const items = { kind: 'items' as const, lineIds: [1, 2], firstMinor: 500, ways: 1, from: 0 };
  const legs = (...minors: number[]) => minors.map((amountMinor) => ({ title: 'Cash', amountMinor }));
  const record = (state: typeof initialTenderState, rowsSinceFrom: { title: string; amountMinor: number }[], balanceMinor: number) =>
    tenderReducer(state, { type: 'tender-recorded', rowsSinceFrom, balanceMinor });
  const pickOne = (state: typeof initialTenderState) =>
    tenderReducer(state, { type: 'set-split-units', lineId: 'a', units: 1, unpaidUnits: 2 });

  it('X1: an even 2 plan with both legs taken and a balance due is cleared; the entry is the balance and a pick is accepted', () => {
    const next = record({ ...initialTenderState, plan: even }, legs(500, 500), 400);
    expect(next.plan).toBeNull();
    expect(next.entryMinor).toBe(400);
    expect(pickOne(next).pickedUnits).toEqual({ a: 1 });
  });

  it('X2: an even 2 plan with one leg taken is kept; the entry is the plan share and a pick is refused', () => {
    const next = record({ ...initialTenderState, plan: even }, legs(500), 500);
    expect(next.plan).toBe(even);
    expect(next.entryMinor).toBe(planLegs(even, [{ minor: 500, title: 'Cash' }], 500).thisPaymentMinor);
    expect(next.entryMinor).toBe(500);
    expect(pickOne(next).pickedUnits).toEqual({});
  });

  it('X3: a fixed plan then 2 ways with three legs taken is cleared, and a pick is accepted', () => {
    const next = record({ ...initialTenderState, plan: fixedThen2 }, legs(300, 200, 200), 400);
    expect(next.plan).toBeNull();
    expect(pickOne(next).pickedUnits).toEqual({ a: 1 });
  });

  it('X4: a fixed plan then 2 ways with two legs taken is kept, and a pick is refused', () => {
    const next = record({ ...initialTenderState, plan: fixedThen2 }, legs(300, 200), 400);
    expect(next.plan).toBe(fixedThen2);
    expect(pickOne(next).pickedUnits).toEqual({});
  });

  it('X5: an items plan short of its first payment is kept, and linesPaidBy is as today', () => {
    const state = { ...initialTenderState, plan: items, linesPaidBy: { 1: ['Card'], 3: ['Cash'] } };
    const next = record(state, legs(200), 800);
    expect(next.plan).toBe(items);
    expect(next.linesPaidBy).toEqual({ 3: ['Cash'] });
  });

  it('X5b: an items plan is never cleared here, even at a balance of 0 where activePlan is null', () => {
    const next = record({ ...initialTenderState, plan: items }, legs(500), 0);
    expect(next.plan).toBe(items);
    expect(next.linesPaidBy).toEqual({ 1: ['Cash'], 2: ['Cash'] });
  });

  it('X6: at a balance of 0 the even plan is cleared, and the effect re-dispatching the same action changes nothing', () => {
    const action: TenderAction = { type: 'tender-recorded', rowsSinceFrom: legs(500, 500), balanceMinor: 0 };
    const first = tenderReducer({ ...initialTenderState, view: 'amount', methodId: 'cash', plan: even }, action);
    expect(first.plan).toBeNull();
    expect(first.entryMinor).toBe(0);
    expect(tenderReducer(first, action)).toEqual(first);
  });

  it('X7: clearing touches only plan; linesPaidBy and unitAllocations stay, pickedUnits and splitView follow today\'s rule', () => {
    const linesPaidBy = { 1: ['Cash'], 2: ['Card'] };
    const unitAllocations = { p1: { a: 1 }, p2: { b: 2 } };
    const state = { ...initialTenderState, plan: even, splitView: true, linesPaidBy, unitAllocations, pickedUnits: { c: 1 } };
    const next = record(state, legs(500, 500), 400);
    expect(next.plan).toBeNull();
    expect(next.linesPaidBy).toEqual({ 1: ['Cash'], 2: ['Card'] });
    expect(next.unitAllocations).toEqual({ p1: { a: 1 }, p2: { b: 2 } });
    expect(next.pickedUnits).toEqual({ c: 1 });
    expect(next.splitView).toBe(true);
    const unpicked = record({ ...state, pickedUnits: {} }, legs(500, 500), 400);
    expect(unpicked.plan).toBeNull();
    expect(unpicked.pickedUnits).toEqual({});
    expect(unpicked.splitView).toBe(false);
  });
});

describe('an entry set by the chip of a method without change (#3173)', () => {
  const marked = tenderReducer({ ...initialTenderState, view: 'amount', methodId: 'external' }, { type: 'set-entry', minor: 1000, share: true });

  it('is marked as an amount to pay', () => {
    expect(marked).toMatchObject({ entryMinor: 1000, entryDirty: true, entryShare: true });
  });

  it.each<TenderAction>([
    { type: 'pick-method', methodId: 'cash', prefillMinor: 500, readerId: null },
    { type: 'pick-transport', transport: 'usb' },
    { type: 'pick-reader', readerId: 'reader-1' },
  ])('$type keeps the mark and the entry', (action) => {
    expect(tenderReducer(marked, action)).toMatchObject({ entryMinor: 1000, entryShare: true });
  });

  it.each<TenderAction>([
    { type: 'key', key: '5' },
    { type: 'key', key: 'backspace' },
    { type: 'key', key: 'clear' },
    { type: 'set-entry', minor: 1000 },
    { type: 'set-entry-mode', mode: 'percent' },
    { type: 'tender-started' },
    { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1000 },
    { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 1000 },
    { type: 'clear-plan', balanceMinor: 1000 },
    { type: 'arm-custom' },
    { type: 'back' },
    { type: 'reset' },
  ])('$type $key clears the mark', (action) => {
    expect(tenderReducer(marked, action).entryShare).toBeUndefined();
  });
});

describe('an entry set by a percent chip (#3189)', () => {
  const percent = tenderReducer({ ...initialTenderState, view: 'amount', methodId: 'external' }, { type: 'set-entry-mode', mode: 'percent' });
  const chip = tenderReducer(percent, { type: 'set-entry', minor: 25 });

  it.each([undefined, false, true])('is marked in percent entry with share %s', (share) => {
    expect(tenderReducer(percent, { type: 'set-entry', minor: 25, share })).toMatchObject({ entryMinor: 25, entryDirty: true, entryShare: true });
  });

  it('is not marked in money entry without share', () => {
    const money = tenderReducer({ ...initialTenderState, view: 'amount' }, { type: 'set-entry', minor: 25 });
    expect(money.entryMinor).toBe(25);
    expect(money.entryShare).toBeUndefined();
  });

  it('the first digit replaces the number, the next one is added', () => {
    const first = tenderReducer(chip, { type: 'key', key: '1' });
    expect(first).toMatchObject({ entryMode: 'percent', entryMinor: 1, entryDirty: true });
    expect(first.entryShare).toBeUndefined();
    expect(tenderReducer(first, { type: 'key', key: '5' }).entryMinor).toBe(15);
  });

  it('a digit on a marked money entry is added', () => {
    const money = tenderReducer({ ...initialTenderState, view: 'amount' }, { type: 'set-entry', minor: 952, share: true });
    expect(money.entryShare).toBe(true);
    expect(tenderReducer(money, { type: 'key', key: '5' }).entryMinor).toBe(9525);
  });

  it('another method keeps the number and the mark', () => {
    expect(tenderReducer(chip, { type: 'pick-method', methodId: 'cash', prefillMinor: 952, readerId: null }))
      .toMatchObject({ entryMode: 'percent', entryMinor: 25, entryShare: true });
  });

  it.each<TenderAction>([
    { type: 'key', key: '5' },
    { type: 'key', key: 'backspace' },
    { type: 'key', key: 'clear' },
    { type: 'set-entry-mode', mode: 'money' },
    { type: 'set-entry-mode', mode: 'percent' },
    { type: 'tender-started' },
    { type: 'tender-recorded', rowsSinceFrom: [], balanceMinor: 1000 },
    { type: 'set-plan', plan: { kind: 'even', ways: 2, from: 0 }, balanceMinor: 1000 },
    { type: 'clear-plan', balanceMinor: 1000 },
    { type: 'arm-custom' },
    { type: 'back' },
    { type: 'reset' },
  ])('$type $key $mode clears the mark', (action) => {
    expect(chip.entryShare).toBe(true);
    expect(tenderReducer(chip, action).entryShare).toBeUndefined();
  });

  it('counts as entered, so the rest of 9.52 after 25 % is 7.14', () => {
    const figures = tenderFigures({ dp: 2, balanceMinor: 952, payments: [], rowsSinceFrom: [], method: null, state: chip });
    expect(figures).toMatchObject({ entryMinor: 238, typed: true, restMinor: 714 });
  });
});
