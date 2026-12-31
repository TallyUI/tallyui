// Ported from WCPOS `next` `3b5331b5c` `closure-sheet.test.tsx` (ADR-032 amendment 1,
// register-screens-b; LEDGER 54, 62). Harness change: a real `useRegisterSession` over a real
// memory RxDB register instead of a mocked hook and `@wcpos/query`'s `useDocField`; money is
// minor units and per tender, not one decimal-string cash figure.
//
// Not ported (3), each for the reason given:
// - 'blind closure hides expected and variance': adapted below as 'blind closure hides every
//   figure, but still shows the closure number' — this design hides ALL figures while blind
//   (not just expected/variance), since TallyUI's closure lists every tender, not only cash; see
//   the BEHAVIOUR CHANGES note.
// - 'shows the minted number offline, prints and acknowledges the printed time': no offline/
//   printed-time state — replaced below by 'renders no print button without onPrint, and calls
//   onPrint, showing a busy state, when given one'.
// - 'updates the title to the server number once acknowledged': no server-number adoption
//   (registers c2); the local `number` never changes after the closure is written.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo } from 'react-native';
import { I18nProvider } from '../i18n';
import { ClosureSheet } from '../register/closure-sheet';
import { ownClassName } from './fiber';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';
import { closeSession, closureCommand, recordMovement, registerCommandCollection, writeClosure, type Closure, type PosOrder, type RegisterCommandCollection } from '@tallyui/pos';
import { paymentMethodOf, type PaymentMethodDescriptor, type TaxRounding } from '@tallyui/core';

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

async function closeWithCount(
  counted: number,
  otherTenders: Record<string, number> = {},
  approval?: { approvedBy?: string; approvedByName?: string },
) {
  const session = await seedSession(db, 10000);
  const closed = await closeSession(db.register_sessions, session.id, {
    counted: { cash: counted, ...otherTenders }, approvedBy: approval?.approvedBy,
  });
  return writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted,
    otherTenders, movements: [], orders: [], softwareVersion: '1.0.0',
    labels: approval?.approvedByName
      ? { register_name: '', closed_by_name: '', approved_by_name: approval.approvedByName }
      : undefined,
  });
}

async function closeWithMovements(
  counted: number,
  moves: { type: 'paid_in' | 'paid_out'; amountMinor: number }[],
  extra: { tillExpected?: Record<string, number>; otherTenders?: Record<string, number> } = {},
) {
  const session = await seedSession(db, 10000);
  for (const move of moves) {
    await recordMovement(db.register_sessions, db.cash_movements, db.closures, { sessionId: session.id, ...move, reason: 'Test', actor: '7' });
  }
  const otherTenders = extra.otherTenders ?? {};
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: counted, ...otherTenders } });
  return writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted, otherTenders,
    movements: (await db.cash_movements.find().exec()).map((row) => row.toJSON()), orders: [], softwareVersion: '1.0.0',
    ...(extra.tillExpected ? { tillExpected: extra.tillExpected } : {}),
  });
}

async function renderSideClosure(overrides?: Parameters<typeof RegisterHarness>[0]['overrides']) {
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => <ClosureSheet register={register} currency="EUR" presentation="side" onDone={() => {}} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('closure-sheet');
}

async function renderClosure(overrides?: Parameters<typeof RegisterHarness>[0]['overrides'], onPrint?: () => void | Promise<void>, paymentMethods?: PaymentMethodDescriptor[]) {
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => <ClosureSheet register={register} currency="EUR" onPrint={onPrint} paymentMethods={paymentMethods} onDone={() => {}} />}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('closure-sheet')).toBeTruthy());
}

it('shows the closure number, and figures and variance per tender, and dismisses with Done', async () => {
  await closeWithCount(6330, { external: 2200 });
  const onDone = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <ClosureSheet register={register} currency="EUR" onDone={onDone} />}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('closure-title').textContent).toBe('Register closed'));
  expect(screen.getByTestId('closure-number').textContent).toBe('Closure #1');
  expect(screen.getByTestId('closure-counted-cash').textContent).toBe('€63.30');
  expect(screen.getByTestId('closure-expected-cash').textContent).toBe('€100.00');
  expect(screen.getByTestId('closure-variance-cash').textContent).toBe('−€36.70');
  expect(screen.getByTestId('closure-variance-eyebrow').textContent).toBe('Variance · short');
  expect(screen.getByTestId('closure-counted-external').textContent).toBe('Counted €22.00');
  fireEvent.click(screen.getByTestId('closure-done'));
  expect(onDone).toHaveBeenCalledTimes(1);
});

it('leads with an over variance as a plus figure, and an exact count as zero', async () => {
  await closeWithCount(12345);
  await renderClosure();
  expect(screen.getByTestId('closure-variance-cash').textContent).toBe('+€23.45');
  expect(screen.getByTestId('closure-variance-eyebrow').textContent).toBe('Variance · over');
  // A second render on a fresh register: the exact count.
  cleanup();
  await db.remove();
  db = await createRegisterDb();
  await closeWithCount(10000);
  await renderClosure();
  expect(screen.getByTestId('closure-variance-cash').textContent).toBe('€0.00');
  expect(screen.getByTestId('closure-variance-eyebrow').textContent).toBe('Variance · Exact');
});

it('shows a large count and variance in full', async () => {
  await closeWithCount(123456789);
  await renderClosure();
  expect(screen.getByTestId('closure-counted-cash').textContent).toBe('€1,234,567.89');
  expect(screen.getByTestId('closure-variance-cash').textContent).toBe('+€1,234,467.89');
});

it('blind closure hides every figure, but still shows the closure number', async () => {
  await closeWithCount(6330);
  await renderClosure({ blind: true }, vi.fn());
  expect(screen.getByTestId('closure-title').textContent).toBe('Register closed');
  expect(screen.getByTestId('closure-number').textContent).toBe('Closure #1');
  expect(screen.queryByTestId('closure-figures')).toBeNull();
  expect(screen.queryByTestId('closure-print')).toBeNull();
});

it.each([false, true])('shows frozen card payments to check only when not blind (blind: %s)', async (blind) => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, cards_to_check: { count: 1, amount_minor: 700 } } });
  await renderClosure({ blind });
  if (blind) expect(screen.queryByTestId('closure-cards-to-check')).toBeNull();
  else expect(screen.getByTestId('closure-cards-to-check').textContent).toBe('Card payments to check · 1€7.00');
});

it('omits the card payments to check row without a frozen summary', async () => {
  await closeWithCount(10000);
  await renderClosure({ blind: false });
  expect(screen.queryByTestId('closure-cards-to-check')).toBeNull();
  expect(screen.queryByTestId('closure-terminal-refunds-owed')).toBeNull();
});

it.each([
  { blind: false, recorded: true },
  { blind: true, recorded: true },
  { blind: false, recorded: false },
])('11 unbooked shows held cash only when recorded and visible (blind $blind, recorded $recorded)', async ({ blind, recorded }) => {
  const closure = await closeWithCount(10600);
  if (recorded) await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    held_cash_not_in_sales: { amount_minor: 600, order_ids: ['local'] },
  } });
  await renderClosure({ blind });
  if (blind || !recorded) expect(screen.queryByTestId('closure-held-not-in-sales')).toBeNull();
  else expect(screen.getByTestId('closure-held-not-in-sales').textContent).toBe('Held at opening, not in these sales€6.00');
});

describe('sales left for the next session', () => {
  const entry = {
    sale_id: 'local', store_order_id: '42', amount_minor: 1000, cash_minor: 600, currency: 'EUR',
    confirmed_by: '7', confirmed_by_name: 'Sam', confirmed_at: '2026-12-21T11:00:00Z',
  };
  const heading = 'Sale held out of this close: €10.00 (store order 42)';
  const reason = 'It could not be added to this session. It is added to the next one.';
  const cash = '€6.00 of it was paid in cash and is not in the expected amount.';

  it('14 held out shows the sale, reason, confirmer and time', async () => {
    const closure = await closeWithCount(10600);
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, held_out_sales: [entry] } });
    await renderClosure({ blind: false });
    const time = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(entry.confirmed_at));
    expect(screen.getByTestId('closure-held-out-local').textContent).toBe(heading + reason + cash + 'Confirmed by Sam' + time);
  });

  it.each([600, 0])('15 held out explains only cash in the drawer (%i minor units)', async (cashMinor) => {
    const closure = await closeWithCount(10000 + cashMinor);
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, held_out_sales: [{ ...entry, cash_minor: cashMinor }] } });
    await renderClosure({ blind: false });
    const block = screen.getByTestId('closure-held-out-local');
    if (cashMinor) expect(block.textContent).toContain(cash);
    else expect(block.textContent).not.toContain('of it was paid in cash');
  });

  it('16 held out remains visible on a blind closure', async () => {
    const closure = await closeWithCount(10600);
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, held_out_sales: [entry] } });
    await renderClosure({ blind: true });
    const block = screen.getByTestId('closure-held-out-local');
    expect(block.textContent).toContain(heading + reason + cash + 'Confirmed by Sam');
    expect(screen.queryByTestId('closure-expected-cash')).toBeNull();
  });

  it.each([true, false])('17 held out uses the id without a name or order and needs a recorded sale (recorded %s)', async (recorded) => {
    const closure = await closeWithCount(10600);
    if (recorded) await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, held_out_sales: [{
      sale_id: 'local', amount_minor: 1000, cash_minor: 600, currency: 'EUR', confirmed_by: '7', confirmed_at: entry.confirmed_at,
    }] } });
    await renderClosure({ blind: false });
    if (!recorded) expect(screen.queryByTestId(/^closure-held-out-/)).toBeNull();
    else {
      const block = screen.getByTestId('closure-held-out-local');
      expect(within(block).getByText('Sale held out of this close: €10.00')).toBeTruthy();
      expect(block.textContent).toContain('Confirmed by 7');
    }
  });
});

it('VR2: prints frozen refunds owed below the cards to check', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, cards_to_check: { count: 1, amount_minor: 700 }, terminal_refunds_owed: { count: 2, amount_minor: 450 } } });
  await renderClosure({ blind: false });
  const owed = screen.getByTestId('closure-terminal-refunds-owed');
  expect(owed.textContent).toBe('Refunds owed · 2€4.50');
  expect(screen.getByTestId('closure-cards-to-check').compareDocumentPosition(owed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByTestId(/refund-owed-action/)).toBeNull();
});

it('DS1: shows the discarded sale and its paid amount below refunds owed', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'sale-1', by_method: { cash: 300, card: 400 }, approved_by: 'mgr', approved_by_name: 'Sam', total_minor: 1500 }],
    terminal_refunds_owed: { count: 1, amount_minor: 100 },
  } });
  await renderClosure({ blind: false });
  const row = screen.getByTestId('closure-discarded-sale-1');
  expect(row.textContent).toContain('Discarded parked sale sale-1');
  expect(row.textContent).toContain('Approved by Sam');
  expect(screen.getByTestId('closure-discarded-sale-1-amount').textContent).toBe('€7.00');
  expect(screen.getByTestId('closure-terminal-refunds-owed').compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByTestId('closure-discarded-sale-1-note')).toBeNull();
});

it('DS2: hides discarded parked sales while blind', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'sale-1', by_method: { cash: 300, card: 400 }, approved_by: 'mgr', approved_by_name: 'Sam', total_minor: 1500 }],
  } });
  await renderClosure({ blind: true });
  expect(screen.queryByTestId('closure-discarded-sale-1')).toBeNull();
});

it('DS3: shows the recorded total, unreadable note and approver ID', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'raw', by_method: {}, total_minor: 850, unreadable: true, approved_by: 'mgr' }],
  } });
  await renderClosure({ blind: false });
  expect(screen.getByTestId('closure-discarded-raw-amount').textContent).toBe('€8.50');
  expect(screen.getByTestId('closure-discarded-raw-note').textContent).toBe('Recorded at park, payments unreadable');
  expect(screen.getByTestId('closure-discarded-raw').textContent).toContain('Approved by mgr');
});

it('DS4: formats the discarded amount in the currency of the sale', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'yen', currency: 'JPY', by_method: { cash: 1500 } }],
  } });
  await renderClosure({ blind: false });
  const amount = screen.getByTestId('closure-discarded-yen-amount').textContent;
  expect(amount).toContain('1,500');
  expect(amount).not.toContain('€');
});

it('L1: shows only the recorded cash figures in each discarded sale’s currency', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, discarded_parked_sales: [
    { draft_id: 'both', by_method: {}, cash_given_back_minor: 400, cash_kept_minor: 300 },
    { draft_id: 'one', by_method: {}, cash_kept_minor: 300 },
    { draft_id: 'yen', by_method: {}, currency: 'JPY', cash_given_back_minor: 1500 },
    { draft_id: 'none', by_method: {} },
  ] } });
  await renderClosure({ blind: false });
  expect(screen.getByTestId('closure-discarded-both-given-back').textContent).toBe('Cash given back €4.00');
  expect(screen.getByTestId('closure-discarded-both-kept').textContent).toBe('Cash kept in the drawer €3.00');
  expect(screen.getByTestId('closure-discarded-one-kept').textContent).toBe('Cash kept in the drawer €3.00');
  expect(screen.queryByTestId('closure-discarded-one-given-back')).toBeNull();
  expect(screen.getByTestId('closure-discarded-yen-given-back').textContent).toBe('Cash given back ¥1,500');
  expect(screen.queryByTestId('closure-discarded-yen-kept')).toBeNull();
  expect(screen.getByTestId('closure-discarded-none').textContent).toBe('Discarded parked sale none');
});

it('L2: blind closure hides both cash figures', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'both', by_method: {}, cash_given_back_minor: 400, cash_kept_minor: 300 }],
  } });
  await renderClosure({ blind: true });
  expect(screen.queryByTestId('closure-discarded-both-given-back')).toBeNull();
  expect(screen.queryByTestId('closure-discarded-both-kept')).toBeNull();
});

it('DS5: omits discarded sale rows without a frozen summary', async () => {
  await closeWithCount(10000);
  await renderClosure({ blind: false });
  expect(screen.queryByTestId(/closure-discarded-/)).toBeNull();
});

it('DS6: an unreadable sale without a recorded total shows its row and note but no amount', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'raw', by_method: {}, unreadable: true }],
  } });
  await renderClosure({ blind: false });
  expect(screen.getByTestId('closure-discarded-raw')).toBeTruthy();
  expect(screen.getByTestId('closure-discarded-raw-note').textContent).toBe('Recorded at park, payments unreadable');
  expect(screen.queryByTestId('closure-discarded-raw-amount')).toBeNull();
});

it('DS7: a readable discarded sale with no money on this Z shows its name and approver but no amount or note', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
    discarded_parked_sales: [{ draft_id: 'earlier', by_method: {}, approved_by: 'mgr' }],
  } });
  await renderClosure({ blind: false });
  const row = screen.getByTestId('closure-discarded-earlier');
  expect(row.textContent).toContain('Discarded parked sale earlier');
  expect(row.textContent).toContain('Approved by mgr');
  expect(screen.queryByTestId('closure-discarded-earlier-amount')).toBeNull();
  expect(screen.queryByTestId('closure-discarded-earlier-note')).toBeNull();
});

describe('changes of payment method (#3618)', () => {
  const entry = { order_id: 'order', sale: '1001', payment_id: 'p', amount_minor: 1200, from_method: 'cash', from_method_id: 'pos_cash', to_method: 'external', to_method_id: 'pos_card', by: '7', by_name: 'Pat', at: '2026-12-31T11:00:00.000Z' };
  const cheque = { ...entry, from_method: 'external', from_method_id: 'pos_card', to_method_id: 'cheque' };
  const texts = (id: string) => Array.from(screen.getByTestId(id).querySelectorAll('[data-testid^="closure-tender-change-"]')).map((node) => node.textContent);
  async function show(breakdowns: Record<string, unknown>, blind = false, paymentMethods?: PaymentMethodDescriptor[]) {
    const closure = await closeWithCount(10000);
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, ...breakdowns } });
    await renderClosure({ blind }, undefined, paymentMethods);
    return closure;
  }

  it('TCR22: lists confirmed changes with the cashier, and the approver when there was one', async () => {
    await show({ tender_corrections: [entry, { ...cheque, approved_by: '2', approved_by_name: 'Kim' }, { ...entry, payment_id: 'q', by_name: undefined, amount_minor: 1500, currency: 'JPY' }, { ...entry, amount_minor: '5' }] });
    const list = screen.getByTestId('closure-tender-changes');
    expect(list.textContent).toContain('Payment methods changed');
    expect(texts('closure-tender-changes')).toEqual(['Sale 1001: €12.00, Cash to Card, Pat', 'Sale 1001: €12.00, pos_card to cheque, PatApproved by Kim', 'Sale 1001: ¥1,500, Cash to Card, 7']);
    expect(list.textContent).not.toContain('counted under the old method');
    expect(screen.queryByTestId('closure-tender-changes-unconfirmed')).toBeNull();
  });

  it('TCR23: lists the changes the store has not confirmed, and says how they count', async () => {
    await show({ tender_corrections_unconfirmed: [entry] });
    const list = screen.getByTestId('closure-tender-changes-unconfirmed');
    expect(list.textContent).toContain('Payment changes not confirmed');
    expect(texts('closure-tender-changes-unconfirmed')).toEqual(['Sale 1001: €12.00, Cash to Card']);
    expect(list.textContent).toContain('These amounts are counted under the old method. Your store may count them under the new one.');
    expect(screen.queryByTestId('closure-tender-changes')).toBeNull();
  });

  it('TCR24: the names come from the shop\'s methods when the app passes them', async () => {
    await show({ tender_corrections: [cheque] }, false, [
      { ...paymentMethodOf('external'), id: 'pos_card', title: 'Terminal' }, { ...paymentMethodOf('external'), id: 'cheque', title: 'Cheque' }]);
    expect(texts('closure-tender-changes')).toEqual(['Sale 1001: €12.00, Terminal to Cheque, Pat']);
  });

  it('TCR25: shows neither list without a change, nor on a blind close', async () => {
    const closure = await show({});
    for (const id of ['closure-tender-changes', 'closure-tender-changes-unconfirmed']) expect(screen.queryByTestId(id)).toBeNull();
    cleanup();
    await closure.incrementalPatch({ breakdowns: { ...closure.getLatest().breakdowns, tender_corrections: [entry], tender_corrections_unconfirmed: [entry] } });
    await renderClosure({ blind: true });
    for (const id of ['closure-tender-changes', 'closure-tender-changes-unconfirmed']) expect(screen.queryByTestId(id)).toBeNull();
  });
});

it('NS19: names payments taken outside a session, counted, not counted and discarded, and drops a bad row', async () => {
  const closure = await closeWithCount(10000);
  const entry = { payment_id: 'p', sale_id: 'sale-1', method: 'cash', amount_minor: 600, taken_at: '2026-12-21T11:00:00.000Z', counted: true };
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, taken_outside_session: [entry,
    { ...entry, payment_id: 'q', method: 'external', amount_minor: 400, counted: false },
    { ...entry, payment_id: 'r', counted: false, discarded: true }, { ...entry, payment_id: 'bad', amount_minor: '600' }] } });
  await renderClosure({ blind: false });
  const text = (id: string) => screen.getByTestId(`closure-outside-session-${id}`).textContent;
  expect(text('p')).toContain('Cash taken outside a session sale-1');
  expect(text('p')).toContain('21, 2026');
  expect(text('p-amount')).toBe('€6.00');
  expect(text('p-note')).toBe('Counted in this session');
  expect(text('q')).toContain('Payment taken outside a session sale-1');
  expect(text('q-amount')).toBe('€4.00');
  expect(text('q-note')).toBe('Not counted in this session');
  expect(text('r-note')).toBe('Not counted in this session; The sale was discarded');
  expect(screen.queryByTestId('closure-outside-session-bad')).toBeNull();
  cleanup();
  await renderClosure({ blind: true });
  expect(screen.queryByTestId('closure-outside-session-p')).toBeNull();
});

it('PW56: says a payment sent without a session is in the sales total', async () => {
  const closure = await closeWithCount(10000);
  const entry = { payment_id: 'p', sale_id: 'sale-1', method: 'cash', amount_minor: 600, taken_at: '2026-12-21T11:00:00.000Z', counted: false };
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, taken_outside_session: [{ ...entry, in_sales: true }, { ...entry, payment_id: 'q' }] } });
  await renderClosure({ blind: false });
  expect(screen.getByTestId('closure-outside-session-p-note').textContent).toBe('Not counted in this session; In the sales total');
  expect(screen.getByTestId('closure-outside-session-q-note').textContent).toBe('Not counted in this session');
});

it('renders no print button without onPrint, and calls onPrint, showing a busy state, when given one', async () => {
  await closeWithCount(10000);
  await renderClosure();
  expect(screen.queryByTestId('closure-print')).toBeNull();
  cleanup();
  let resolvePrint: () => void = () => {};
  const onPrint = vi.fn(() => new Promise<void>((resolve) => (resolvePrint = resolve)));
  await renderClosure(undefined, onPrint);
  fireEvent.click(screen.getByTestId('closure-print'));
  expect(screen.getByTestId('closure-print').textContent).toBe('Printing…');
  resolvePrint();
  await waitFor(() => expect(screen.getByTestId('closure-print').textContent).not.toBe('Printing…'));
  expect(onPrint).toHaveBeenCalledTimes(1);
});

it('CS-LG: the dialog close draws Print and Done at the lg commit size', async () => {
  await closeWithCount(10000);
  await renderClosure(undefined, vi.fn());
  for (const id of ['closure-print', 'closure-done']) {
    const classes = ownClassName(screen.getByTestId(id)).split(' ');
    expect(classes).toEqual(expect.arrayContaining(['h-14', 'px-6']));
    expect(classes).not.toContain('min-h-14');
    expect(classes).not.toContain('min-h-11');
  }
});

it('shows a failed print as its own message', async () => {
  await closeWithCount(10000);
  const onPrint = vi.fn(async () => {
    throw new Error('Printer offline');
  });
  await renderClosure(undefined, onPrint);
  fireEvent.click(screen.getByTestId('closure-print'));
  await waitFor(() => expect(screen.getByTestId('closure-print-error').textContent).toBe('Printer offline'));
});

it('shows who approved the close, under the figures, blind or not', async () => {
  await closeWithCount(10000, {}, { approvedByName: 'Morgan Lee' });
  await renderClosure();
  const figures = screen.getByTestId('closure-figures');
  const approved = screen.getByTestId('closure-approved-by');
  const done = screen.getByTestId('closure-done');
  expect(approved.textContent).toBe('Approved by Morgan Lee');
  expect(figures.compareDocumentPosition(approved) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(approved.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  cleanup();
  // The blind variant: same closure, re-rendered blind — not a figure, so it still shows.
  await renderClosure({ blind: true });
  expect(screen.getByTestId('closure-approved-by').textContent).toBe('Approved by Morgan Lee');
});

it('falls back to the approver id without a name', async () => {
  await closeWithCount(10000, {}, { approvedBy: 'mgr-9' });
  await renderClosure();
  expect(screen.getByTestId('closure-approved-by').textContent).toBe('Approved by mgr-9');
});

it('marks the approver "not yet verified" until the store applies the closure with its proof (ADR-082 d9)', async () => {
  await db.addCollections({ register_commands: registerCommandCollection() });
  const commands = (db as unknown as { register_commands: RegisterCommandCollection }).register_commands;
  // The closure must predate the till's commands_since, which the hook stamps from the real clock on mount.
  // In the same millisecond, reconcile enqueues closure.submit itself and the queued insert below conflicts.
  let closure: Awaited<ReturnType<typeof closeWithCount>>;
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-11-10T11:00:00.000Z'));
    closure = await closeWithCount(9000, {}, { approvedBy: 'mgr-1', approvedByName: 'Morgan Lee' });
  } finally {
    vi.useRealTimers();
  }
  await renderClosure({ commands, capabilities: { orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 500 } } });
  await waitFor(() => expect(screen.getByTestId('closure-approval-unverified')).toBeTruthy()); // offline: no row yet
  const at = '2026-11-10T12:00:00.000Z';
  await commands.insert({ ...closureCommand(closure.toJSON() as Closure, { registerContract: 3 }), registerId: 'register', seq: 2,
    commandId: 'closure-command', createdAt: at, updatedAt: at, syncStatus: 'pending' }); // queued
  expect((await commands.findOne(`closure.submit:${closure.id}`).exec(true)).syncStatus).toBe('pending');
  await waitFor(() => expect(screen.getByTestId('closure-approval-unverified').textContent).toBe('Approval not yet verified by the store'));
  expect(screen.getByTestId('closure-approved-by').textContent).toBe('Approved by Morgan Lee');
  await (await commands.findOne(`closure.submit:${closure.id}`).exec(true)).incrementalModify((doc) => ({
    ...doc, syncStatus: 'applied', version: 3, payload: { ...doc.payload, approval: 'proof-z' },
  }));
  await waitFor(() => expect(screen.queryByTestId('closure-approval-unverified')).toBeNull());
  expect(screen.getByTestId('closure-approved-by').textContent).toBe('Approved by Morgan Lee');
  expect(screen.getByTestId('closure-sheet').textContent).not.toContain('proof-z');
});

describe('a closing the store has not received (#3570)', () => {
  const waiting = 'The store has not received this closing yet. It is saved on this device.';
  const refused = 'The store has not received this closing. It is saved on this device.';
  /** Closes a session, then shows the sheet over the command rows of its register. */
  async function shown(show: typeof renderClosure | typeof renderSideClosure, blind = false) {
    await db.addCollections({ register_commands: registerCommandCollection() });
    const commands = (db as unknown as { register_commands: RegisterCommandCollection }).register_commands;
    let closure: Awaited<ReturnType<typeof closeWithCount>>;
    vi.useFakeTimers({ toFake: ['Date'] }); // Closed before the till's commands_since, so the till adds no row of its own.
    try {
      vi.setSystemTime(new Date('2026-11-10T11:00:00.000Z'));
      closure = await closeWithCount(10000);
    } finally {
      vi.useRealTimers();
    }
    await show({ commands, capabilities: { orderCreate: 1, register: 3 }, blind });
    const at = '2026-11-10T12:00:00.000Z';
    await commands.insert({ ...closureCommand(closure.toJSON() as Closure, { registerContract: 3 }), registerId: 'register', seq: 2,
      commandId: 'closure-command', createdAt: at, updatedAt: at, syncStatus: 'pending' });
    const patch = async (change: Record<string, unknown>) => {
      await (await commands.findOne(`closure.submit:${closure.id}`).exec(true)).incrementalPatch(change);
    };
    return { patch };
  }

  it.each([['CNS23', 'dialog', false], ['CNS24', 'dialog', true], ['CNS25', 'side', false], ['CNS26', 'side', true]] as const)(
    '%s the %s sheet says it, blind %s, until the store has it', async (_, presentation, blind) => {
      const { patch } = await shown(presentation === 'side' ? renderSideClosure : renderClosure, blind);
      await waitFor(() => expect(screen.getByTestId('closure-not-received').textContent).toBe(waiting));
      await patch({ syncStatus: 'rejected', error: { code: 'invalid_payload', message: 'createdAt' } });
      await waitFor(() => expect(screen.getByTestId('closure-not-received').textContent).toBe(refused));
      await patch({ syncStatus: 'applied' });
      await waitFor(() => expect(screen.queryByTestId('closure-not-received')).toBeNull());
    });

  it('CNS27 a till that sends no register commands says nothing', async () => {
    await closeWithCount(10000);
    await renderClosure();
    expect(screen.queryByTestId('closure-not-received')).toBeNull();
  });
});

it('shows the variance note when there is one', async () => {
  const session = await seedSession(db, 10000);
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 9000 }, note: 'Float short' });
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 9000,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0' });
  await renderClosure({ blind: true });
  expect(screen.getByTestId('closure-variance-note').textContent).toBe('Note · Float short');
});

it('draws no note line for a blank or missing note', async () => {
  const closure = await closeWithCount(10000);
  await renderClosure();
  expect(screen.queryByTestId('closure-variance-note')).toBeNull();
  cleanup();
  // closeSession already nulls a blank note, so the blank reaches the frozen breakdowns by hand.
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, variance_note: '  ' } });
  await renderClosure();
  expect(screen.queryByTestId('closure-variance-note')).toBeNull();
});

it('shows no approved-by line without an approver', async () => {
  await closeWithCount(10000);
  await renderClosure();
  expect(screen.queryByTestId('closure-approved-by')).toBeNull();
});

// A custom sale used the default figures, so beside a default sale it is not mixed.
it.each([
  [{ granularity: 'per_line_items', mode: 'half_up' }, true],
  [{ granularity: 'per_order', mode: 'half_away_from_zero' }, false],
  [{ granularity: 'custom' }, false],
] as Array<[TaxRounding, boolean]>)("says when the session's sales used more than one tax rounding method (beside the default, %o: mixed %s, #287)", async (other, mixed) => {
  const session = await seedSession(db, 10000);
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
  // Only what a closure reads from a sale; no payments, so the count is unchanged.
  const sale = (id: string, taxRounding: TaxRounding) => ({ id, sessionId: session.id, syncStatus: 'applied', pricesIncludeTax: false,
    lines: [], payments: [], taxMinor: 0, taxRounding }) as unknown as PosOrder;
  const closure = await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
    otherTenders: {}, movements: [], softwareVersion: '1.0.0',
    orders: [sale('a', { granularity: 'per_order', mode: 'half_away_from_zero' }),
      sale('b', other)],
  });
  expect(closure.breakdowns.tax_rounding_mixed).toBe(mixed ? true : undefined);
  await renderClosure();
  const line = screen.queryByTestId('closure-tax-rounding-mixed');
  expect(line?.textContent ?? null).toBe(mixed
    ? "This register's sales used more than one tax rounding method. Each sale's tax is as its receipt showed." : null);
});

// ADR-090 ruling 38: a session holding a reopened sale says its tax rates include what was paid earlier in the store.
it.each([[true], [false]])('shows the store-paid tax note only when the flag is set (reopened sale: %s)', async (reopened) => {
  const session = await seedSession(db, 10000);
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
  // Only what a closure reads from a sale. A reopened sale carries one locked leg (storePaymentId set): the label needs it, and it is
  // the store's earlier money, not takings, so the count is unchanged. A till sale has no payments.
  const sale = { id: 'a', sessionId: session.id, syncStatus: 'applied', pricesIncludeTax: false, lines: [], taxMinor: 0,
    payments: reopened ? [{ id: 'p1', storePaymentId: 'p1', method: 'cash', amountMinor: 500 }] : [],
    ...(reopened ? { storeOrderId: '41' } : {}) } as unknown as PosOrder;
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
    otherTenders: {}, movements: [], softwareVersion: '1.0.0', orders: [sale] });
  await renderClosure();
  expect(screen.queryByTestId('closure-tax-store-paid')?.textContent ?? null)
    .toBe(reopened ? 'Tax rates include tax on amounts paid earlier in the store.' : null);
});

it.each([true, false])('B6: the closure sheet shows the refund tax note only when refund tax is not all by rate (%s)', async (partial) => {
  const session = await seedSession(db, 10000);
  const counted = partial ? 9450 : 10000;
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: counted } });
  const createdAt = '2026-10-07T10:00:00.000Z', sessionId = session.id, registerId = session.register_id;
  await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted,
    otherTenders: {}, movements: [], softwareVersion: '1.0.0', orders: [], refunds: partial ? [{
      id: 'refund', commandId: 'command', orderId: 'order', sessionId, registerId, createdAt, updatedAt: createdAt,
      status: 'applied', tax: { taxMinor: 50 }, result: { byMethod: { cash: 550 }, totalMinor: 550, refunds: [] },
      envelope: { id: 'command', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
        payload: { clientRefundId: 'refund', orderId: 'order', sessionId, registerId, createdAt, lines: [],
          shippingMinor: 550, adjustmentMinor: 0, totalMinor: 550, destination: 'cash', reason: 'Return' } },
    }] : [] });
  await renderClosure();
  expect(screen.queryByTestId('closure-refund-tax-note')?.textContent ?? null).toBe(partial
    ? 'Refund tax is shown by rate for returned items and shipping. Refund tax with no recorded rate is listed separately; adjustment refunds and older refunds are in the refund total only.' : null);
});

it.each([true, false])('#1537: the closure sheet shows the late refund note only when a late refund was paid out (%s), blind too', async (late) => {
  const session = await seedSession(db, 10000);
  const counted = late ? 9000 : 10000;
  const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: counted } });
  // Made in an earlier session, applied while this one was open.
  const createdAt = '2026-10-07T10:00:00.000Z', sessionId = 'earlier-session', registerId = session.register_id;
  const closure = await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted,
    otherTenders: {}, movements: [], softwareVersion: '1.0.0', orders: [], refunds: late ? [{
      id: 'refund', commandId: 'command', orderId: 'order', sessionId, appliedSessionId: session.id, registerId, createdAt, updatedAt: createdAt,
      status: 'applied', tax: { taxMinor: 91, rates: [{ ratePpm: 100000, netMinor: 909, taxMinor: 91 }] },
      result: { byMethod: { cash: 1000 }, totalMinor: 1000, refunds: [] },
      envelope: { id: 'command', type: 'order.refund', version: 2, createdAt, deviceId: 'till', attempt: 1,
        payload: { clientRefundId: 'refund', orderId: 'order', sessionId, registerId, createdAt, lines: [],
          shippingMinor: 1000, adjustmentMinor: 0, totalMinor: 1000, destination: 'cash', reason: 'Return' } },
    }] : [] });
  expect(closure.variance.cash).toBe(0);
  await renderClosure({ blind: true });
  expect(screen.queryByTestId('closure-late-refund-note')?.textContent ?? null).toBe(late
    ? "Late refunds were made in an earlier session and paid out from this drawer. Their tax and rounding are listed with them, not in this report's tax and rounding totals." : null);
});

it('renders nothing before any session has closed', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <ClosureSheet register={register} currency="EUR" onDone={() => {}} />}
    </RegisterHarness>,
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(screen.queryByTestId('closure-sheet')).toBeNull();
});

it('the completion checkmark appears at once under reduced motion', async () => {
  await closeWithCount(10000);
  await renderClosure();
  expect(screen.getByText('✓').getAttribute('aria-hidden')).toBe('true');
  await waitFor(() => expect(screen.getByTestId('closure-check').style.opacity).toBe('1'));
});

it('the completion checkmark animates in when motion is not reduced', async () => {
  vi.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  await closeWithCount(10000);
  await renderClosure();
  await waitFor(() => expect(screen.getByTestId('closure-check').style.opacity).toBe('1'));
});

it('CS1: side presentation titles the sheet with the closure number and keeps the figures in the body', async () => {
  await closeWithCount(10000);
  render(
    <RegisterHarness db={db}>
      {(register) => <ClosureSheet register={register} currency="EUR" presentation="side" onDone={() => {}} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('closure-sheet');
  expect(screen.getByTestId('closure-title').textContent).toBe('Closure #1 written');
  expect(screen.queryByTestId('closure-number')).toBeNull();
  const body = within(screen.getByTestId('closure-body'));
  expect(body.getByTestId('closure-variance-cash')).toBeTruthy();
  expect(body.getByTestId('closure-counted-cash')).toBeTruthy();
});

it('CS2: side footer holds Print closure and Done in one row; Done calls onDone and Print calls onPrint', async () => {
  await closeWithCount(10000);
  const onPrint = vi.fn();
  const onDone = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <ClosureSheet register={register} currency="EUR" presentation="side" onPrint={onPrint} onDone={onDone} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('closure-sheet');
  const footer = within(screen.getByTestId('closure-footer'));
  expect(footer.getByTestId('closure-print').textContent).toBe('Print closure');
  expect(footer.getByTestId('closure-done').textContent).toBe('Done');
  fireEvent.click(footer.getByTestId('closure-print'));
  await waitFor(() => expect(onPrint).toHaveBeenCalledTimes(1));
  fireEvent.click(footer.getByTestId('closure-done'));
  expect(onDone).toHaveBeenCalledTimes(1);
});

it('CS3: side presentation while blind shows the numbered title and Done, but no figures or Print', async () => {
  await closeWithCount(10000);
  const onPrint = vi.fn();
  render(
    <RegisterHarness db={db} overrides={{ blind: true }}>
      {(register) => <ClosureSheet register={register} currency="EUR" presentation="side" onPrint={onPrint} onDone={() => {}} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('closure-sheet');
  expect(screen.getByTestId('closure-title').textContent).toBe('Closure #1 written');
  expect(screen.queryByTestId('closure-print')).toBeNull();
  expect(screen.queryByTestId('closure-figures')).toBeNull();
  expect(within(screen.getByTestId('closure-footer')).getByTestId('closure-done')).toBeTruthy();
});

it('CS4: the default dialog keeps its title, number line and Z-report label, with no side footer', async () => {
  await closeWithCount(10000);
  await renderClosure(undefined, vi.fn());
  expect(screen.getByTestId('closure-title').textContent).toBe('Register closed');
  expect(screen.getByTestId('closure-number').textContent).toBe('Closure #1');
  expect(screen.getByTestId('closure-print').textContent).toBe('Print the Z report');
  expect(screen.queryByTestId('closure-footer')).toBeNull();
  expect(within(screen.getByTestId('closure-body')).queryByTestId('closure-print')).toBeNull();
});

it('CS5: side Print shows Printing… and is disabled while printing', async () => {
  await closeWithCount(10000);
  const onPrint = vi.fn(() => new Promise<void>(() => {}));
  render(
    <RegisterHarness db={db}>
      {(register) => <ClosureSheet register={register} currency="EUR" presentation="side" onPrint={onPrint} onDone={() => {}} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('closure-sheet');
  const print = () => screen.getByTestId('closure-print') as HTMLButtonElement;
  expect(print().disabled).toBe(false);
  fireEvent.click(print());
  await waitFor(() => expect(print().textContent).toBe('Printing…'));
  expect(print().disabled).toBe(true);
});

it('CS6: a failed side print shows its error as an alert outside the scrolling body', async () => {
  await closeWithCount(10000);
  const onPrint = vi.fn(async () => { throw new Error('Printer offline'); });
  render(
    <RegisterHarness db={db}>
      {(register) => <ClosureSheet register={register} currency="EUR" presentation="side" onPrint={onPrint} onDone={() => {}} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('closure-sheet');
  fireEvent.click(screen.getByTestId('closure-print'));
  await waitFor(() => expect(screen.getByTestId('closure-print-error').textContent).toBe('Printer offline'));
  expect(screen.getByTestId('closure-print-error').getAttribute('role')).toBe('alert');
  expect(within(screen.getByTestId('closure-body')).queryByTestId('closure-print-error')).toBeNull();
});

it('DL1: the side sheet shows the drawer ledger in v2 order, with signed refunds and paid out', async () => {
  const { breakdowns, expected, counted } = await closeWithMovements(10400, [
    { type: 'paid_in', amountMinor: 700 }, { type: 'paid_out', amountMinor: 300 },
  ]);
  await renderSideClosure();
  const ledger = screen.queryByTestId('closure-drawer-ledger');
  expect(ledger, JSON.stringify({ breakdowns, expected, counted })).not.toBeNull();
  expect(screen.getByTestId('closure-drawer-eyebrow').textContent).toBe('Drawer');
  const rows = Array.from(ledger!.querySelectorAll('[data-testid^="closure-ledger-"]'));
  expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
    'float', 'cash-sales', 'cash-refunds', 'paid-in', 'paid-out', 'expected', 'counted',
  ].map((key) => `closure-ledger-${key}`));
  expect(rows.map((row) => row.textContent)).toEqual([
    'Float€100.00', 'Cash sales€0.00', 'Cash refunds€0.00', 'Paid in€7.00',
    'Paid out−€3.00', 'Expected€104.00', 'Counted€104.00',
  ]);
});

it("DL2: no ledger when the closure's terms do not add up (a host tillExpected override)", async () => {
  await closeWithMovements(10000, [], { tillExpected: { cash: 99999 } });
  await renderSideClosure();
  expect(screen.queryByTestId('closure-drawer-ledger')).toBeNull();
  expect(screen.getByTestId('closure-variance-cash')).toBeTruthy();
});

it('DL3: no ledger and no Other tenders heading while blind', async () => {
  await closeWithMovements(10000, [], { otherTenders: { external: 0 } });
  await renderSideClosure({ blind: true });
  expect(screen.queryByTestId('closure-drawer-ledger')).toBeNull();
  expect(screen.queryByTestId('closure-other-tenders')).toBeNull();
});

it('DL4: the dialog presentation draws no ledger and no Other tenders heading', async () => {
  await closeWithMovements(10000, [{ type: 'paid_in', amountMinor: 700 }], { otherTenders: { external: 0 } });
  await renderClosure();
  expect(screen.queryByTestId('closure-drawer-ledger')).toBeNull();
  expect(screen.queryByTestId('closure-other-tenders')).toBeNull();
  expect(screen.getByTestId('closure-counted-external')).toBeTruthy();
});

it('DL5: the side sheet heads the non-cash tenders with Other tenders', async () => {
  await closeWithMovements(10000, [], { otherTenders: { external: 2200 } });
  await renderSideClosure();
  const heading = screen.getByTestId('closure-other-tenders');
  expect(heading.textContent).toBe('Other tenders');
  expect(heading.compareDocumentPosition(screen.getByTestId('closure-counted-external')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('DL6: a cash-only side sheet has no Other tenders heading', async () => {
  await closeWithMovements(10000, []);
  await renderSideClosure();
  expect(screen.queryByTestId('closure-other-tenders')).toBeNull();
});

it('DL7: the side ledger signs cash and late refunds, with the late refunds row after Cash refunds', async () => {
  const closure = await closeWithMovements(10400, [
    { type: 'paid_in', amountMinor: 700 }, { type: 'paid_out', amountMinor: 300 },
  ]);
  await closure.incrementalPatch({
    breakdowns: {
      ...closure.breakdowns,
      payment_methods: { ...(closure.breakdowns.payment_methods as Record<string, unknown>), cash: { sales_minor: 2000, refunds_minor: 500 } },
      late_refunds: [{ refund_id: 'late-1', order_id: 'order-1', session_id: 'earlier', by_method: { cash: 300, card: 100 }, amount_minor: 400 }],
    },
    expected: { ...closure.expected, cash: 11600 },
    counted: { ...closure.counted, cash: 11600 },
  });
  await renderSideClosure();
  const ledger = screen.getByTestId('closure-drawer-ledger');
  const rows = Array.from(ledger.querySelectorAll('[data-testid^="closure-ledger-"]'));
  expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
    'float', 'cash-sales', 'cash-refunds', 'late-refunds', 'paid-in', 'paid-out', 'expected', 'counted',
  ].map((key) => `closure-ledger-${key}`));
  expect(rows.map((row) => row.textContent)).toEqual([
    'Float€100.00', 'Cash sales€20.00', 'Cash refunds−€5.00', 'Late refunds−€3.00',
    'Paid in€7.00', 'Paid out−€3.00', 'Expected€116.00', 'Counted€116.00',
  ]);
});

describe('#2746 per-method sales and refunds', () => {
  describe('card sale with a partial refund', () => {
    beforeEach(async () => {
      const session = await seedSession(db, 10000);
      const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000, card: 640 } });
      const createdAt = '2026-10-07T10:00:00.000Z', sessionId = session.id, registerId = session.register_id;
      const sale = { id: 'order', sessionId, syncStatus: 'applied', pricesIncludeTax: false, lines: [], taxMinor: 0,
        payments: [{ id: 'p1', method: 'card', amountMinor: 1395 }] } as unknown as PosOrder;
      const closure = await writeClosure({
        closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
        otherTenders: { card: 640 }, movements: [], softwareVersion: '1.0.0', orders: [sale], refunds: [{
          id: 'refund', commandId: 'command', orderId: sale.id, sessionId, registerId, createdAt, updatedAt: createdAt,
          status: 'applied', tax: { taxMinor: 0 }, result: { byMethod: { card: 755 }, totalMinor: 755, refunds: [] },
          envelope: { id: 'command', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
            payload: { clientRefundId: 'refund', orderId: sale.id, sessionId, registerId, createdAt, lines: [],
              shippingMinor: 755, adjustmentMinor: 0, totalMinor: 755, destination: 'original_method', reason: 'Return' } },
        }],
      });
      expect(closure.expected.card).toBe(640);
    });

    it.each(['dialog', 'side'])('R1: a card sale and a card refund show Sales, Refunds and Expected (%s)', async (presentation) => {
      if (presentation === 'side') await renderSideClosure();
      else await renderClosure();
      const sales = screen.getByTestId('closure-sales-card');
      const refunds = screen.getByTestId('closure-refunds-card');
      const expected = screen.getByTestId('closure-expected-card');
      expect(sales.textContent).toBe('Sales €13.95');
      expect(refunds.textContent).toBe('Refunds −€7.55');
      expect(expected.textContent).toBe('Expected €6.40');
      expect(sales.compareDocumentPosition(refunds) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(refunds.compareDocumentPosition(expected) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('R7: a blind closer sees no Sales or Refunds rows', async () => {
      await renderClosure({ blind: true });
      expect(screen.queryByTestId('closure-sales-card')).toBeNull();
      expect(screen.queryByTestId('closure-refunds-card')).toBeNull();
    });
  });

  it('R2: a session with no refunds shows no Refunds row', async () => {
    const session = await seedSession(db, 10000);
    const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000, card: 1395 } });
    const sale = { id: 'order', sessionId: session.id, syncStatus: 'applied', pricesIncludeTax: false, lines: [], taxMinor: 0,
      payments: [{ id: 'p1', method: 'card', amountMinor: 1395 }] } as unknown as PosOrder;
    const closure = await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
      otherTenders: { card: 1395 }, movements: [], softwareVersion: '1.0.0', orders: [sale],
    });
    expect(closure.expected.card).toBe(1395);
    expect(closure.breakdowns).toHaveProperty('payment_methods.card.refunds_minor', 0);
    await renderClosure();
    expect(screen.getByTestId('closure-sales-card').textContent).toBe('Sales €13.95');
    expect(screen.queryByTestId('closure-refunds-card')).toBeNull();
    expect(screen.getByTestId('closure-expected-card').textContent).toBe('Expected €13.95');
  });

  it('R3: a refund-only method shows Sales €0.00 and its Refunds', async () => {
    const closure = await closeWithMovements(10000, [], {
      otherTenders: { card: -300 }, tillExpected: { cash: 10000, card: -300 },
    });
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
      payment_methods: { card: { sales_minor: 0, refunds_minor: 300 } },
    } });
    await renderClosure();
    expect(screen.getByTestId('closure-sales-card').textContent).toBe('Sales €0.00');
    expect(screen.getByTestId('closure-refunds-card').textContent).toBe('Refunds −€3.00');
  });

  it('R4: a method with no payment_methods entry shows no Sales or Refunds row', async () => {
    await closeWithMovements(10000, [], {
      otherTenders: { card: 2200 }, tillExpected: { cash: 10000, card: 2200 },
    });
    await renderClosure();
    expect(screen.queryByTestId('closure-sales-card')).toBeNull();
    expect(screen.queryByTestId('closure-refunds-card')).toBeNull();
    expect(screen.getByTestId('closure-expected-card').textContent).toBe('Expected €22.00');
  });

  it('R5: each method shows its own Sales, and Refunds only where it has some', async () => {
    const closure = await closeWithMovements(10000, [], {
      otherTenders: { card: 640, gift: 500 }, tillExpected: { cash: 10000, card: 640, gift: 500 },
    });
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, payment_methods: {
      card: { sales_minor: 1395, refunds_minor: 755 }, gift: { sales_minor: 500, refunds_minor: 0 },
    } } });
    await renderClosure();
    expect(screen.getByTestId('closure-sales-card').textContent).toBe('Sales €13.95');
    expect(screen.getByTestId('closure-refunds-card').textContent).toBe('Refunds −€7.55');
    expect(screen.getByTestId('closure-expected-card').textContent).toBe('Expected €6.40');
    expect(screen.getByTestId('closure-sales-gift').textContent).toBe('Sales €5.00');
    expect(screen.queryByTestId('closure-refunds-gift')).toBeNull();
    expect(screen.getByTestId('closure-expected-gift').textContent).toBe('Expected €5.00');
  });

  describe.each(['dialog', 'side'])('%s', (presentation) => {
    it('R6: cash gets no Sales or Refunds row; its figures stay in the hero and the drawer ledger', async () => {
      const closure = await closeWithMovements(11500, [], { tillExpected: { cash: 11500 } });
      await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
        payment_methods: { cash: { sales_minor: 2000, refunds_minor: 500 } },
      } });
      if (presentation === 'side') {
        await renderSideClosure();
        expect(screen.getByTestId('closure-ledger-cash-sales').textContent).toBe('Cash sales€20.00');
        expect(screen.getByTestId('closure-ledger-cash-refunds').textContent).toBe('Cash refunds−€5.00');
      } else await renderClosure();
      expect(screen.getByTestId('closure-expected-cash').textContent).toBe('€115.00');
      expect(screen.queryByTestId('closure-sales-cash')).toBeNull();
      expect(screen.queryByTestId('closure-refunds-cash')).toBeNull();
    });
  });

  it('R8: a negative refund total shows its Refunds as a plus figure', async () => {
    const closure = await closeWithMovements(10000, [], {
      otherTenders: { card: 1700 }, tillExpected: { cash: 10000, card: 1700 },
    });
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns,
      payment_methods: { card: { sales_minor: 1400, refunds_minor: -300 } },
    } });
    await renderClosure();
    expect(screen.getByTestId('closure-sales-card').textContent).toBe('Sales €14.00');
    expect(screen.getByTestId('closure-refunds-card').textContent).toBe('Refunds +€3.00');
    expect(screen.getByTestId('closure-expected-card').textContent).toBe('Expected €17.00');
  });
});

const pageMethods = { 'external:stripe': { name: 'Card (Stripe)', sales_minor: 1000, refunds_minor: 0 } };

it('1 shows page sales without drawer figures', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, payment_methods: pageMethods } });
  await renderClosure();
  expect(screen.getByText('Card (Stripe)')).toBeTruthy();
  const sales = screen.getByTestId('closure-sales-external:stripe');
  expect(sales.textContent).toBe('Sales €10.00');
  expect(sales.parentElement?.textContent).toBe('Card (Stripe)Sales €10.00');
  for (const row of ['counted', 'expected', 'variance', 'refunds']) {
    expect(screen.queryByTestId(`closure-${row}-external:stripe`)).toBeNull();
  }
  expect(screen.queryByText('Not counted')).toBeNull();
});

it('2 lists counted card before page sales', async () => {
  const closure = await closeWithMovements(10000, [], {
    otherTenders: { external: 500 }, tillExpected: { cash: 10000, external: 500 },
  });
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, payment_methods: {
    ...pageMethods, external: { sales_minor: 500, refunds_minor: 0 },
  } } });
  await renderClosure();
  expect(screen.getByText('Card')).toBeTruthy();
  expect(screen.getByTestId('closure-counted-external').textContent).toBe('Counted €5.00');
  expect(screen.getByTestId('closure-sales-external').textContent).toBe('Sales €5.00');
  expect(screen.getByTestId('closure-expected-external').textContent).toBe('Expected €5.00');
  const variance = screen.getByTestId('closure-variance-external');
  expect(variance.compareDocumentPosition(screen.getByText('Card (Stripe)')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId('closure-sales-external:stripe').textContent).toBe('Sales €10.00');
});

it('3 heads page sales alone with Other tenders', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, payment_methods: pageMethods } });
  await renderSideClosure();
  const heading = screen.getByTestId('closure-other-tenders');
  expect(heading.textContent).toBe('Other tenders');
  expect(heading.compareDocumentPosition(screen.getByText('Card (Stripe)')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('4 shows a refund-only page method by name without drawer figures', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, payment_methods: {
    'external:stripe': { sales_minor: 0, refunds_minor: 300, name: 'Card (Stripe)' },
  } } });
  await renderClosure();
  expect(screen.getByText('Card (Stripe)')).toBeTruthy();
  expect(screen.getByTestId('closure-sales-external:stripe').textContent).toBe('Sales €0.00');
  expect(screen.getByTestId('closure-refunds-external:stripe').textContent).toBe('Refunds −€3.00');
  expect(screen.queryByTestId('closure-counted-external:stripe')).toBeNull();
  expect(screen.queryByTestId('closure-expected-external:stripe')).toBeNull();
  expect(screen.queryByTestId('closure-variance-external:stripe')).toBeNull();
});

it('5 hides page sales on a blind closure', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, payment_methods: pageMethods } });
  await renderSideClosure({ blind: true });
  expect(screen.queryByTestId('closure-other-tenders')).toBeNull();
  expect(screen.queryByText('Card (Stripe)')).toBeNull();
  expect(screen.queryByTestId('closure-sales-external:stripe')).toBeNull();
});

it('6 preserves counted-only and expected-only tenders and omits zero page figures', async () => {
  const closure = await closeWithCount(10000, { external: 500 });
  await closure.incrementalPatch({ expected: { cash: 10000, gift: 300 }, breakdowns: {
    ...closure.breakdowns, payment_methods: {
      external: { sales_minor: 500, refunds_minor: 0, name: 'Terminal' },
      gift: { sales_minor: 300, refunds_minor: 0, name: 'Voucher' },
      'external:stripe': { sales_minor: 0, refunds_minor: 0, name: 'Card (Stripe)' },
    },
  } });
  await renderClosure();
  expect(screen.getByText('Card')).toBeTruthy();
  expect(screen.getByText('Gift')).toBeTruthy();
  expect(screen.getByTestId('closure-counted-external').textContent).toBe('Counted €5.00');
  expect(screen.getByTestId('closure-counted-gift').textContent).toBe('Not counted');
  expect(screen.getByTestId('closure-expected-gift').textContent).toBe('Expected €3.00');
  expect(screen.getAllByTestId(/^closure-sales-/).map((line) => line.textContent)).toEqual(['Sales €5.00', 'Sales €3.00']);
  expect(screen.queryByText('Card (Stripe)')).toBeNull();
});

it('10 excludes cash missing from both drawer maps', async () => {
  const closure = await closeWithCount(10000);
  await closure.incrementalPatch({ counted: {}, expected: {}, breakdowns: {
    ...closure.breakdowns, payment_methods: { cash: { sales_minor: 1000, refunds_minor: 0 } },
  } });
  await renderSideClosure();
  expect(screen.queryByTestId('closure-other-tenders')).toBeNull();
  expect(screen.queryByTestId('closure-sales-cash')).toBeNull();
  expect(screen.queryByTestId('closure-counted-cash')).toBeNull();
});

it('OT1: an uncounted other tender shows Not counted and its expected amount without a variance', async () => {
  const closure = await closeWithMovements(10000, [], { otherTenders: { external: 2200 } });
  await closure.incrementalPatch({ expected: { ...closure.expected, cardx: 531 } });
  await renderSideClosure();
  expect(screen.getByTestId('closure-other-tenders')).toBeTruthy();
  expect(screen.getByTestId('closure-counted-cardx').textContent).toContain('Not counted');
  expect(screen.getByTestId('closure-expected-cardx').textContent).toContain('€5.31');
  expect(screen.queryByTestId('closure-variance-cardx')).toBeNull();
  expect(screen.getByTestId('closure-variance-external')).toBeTruthy();
});

it('OT2: the dialog shows Not counted and no variance for an uncounted other tender', async () => {
  const closure = await closeWithMovements(10000, [], { otherTenders: { external: 2200 } });
  await closure.incrementalPatch({ expected: { ...closure.expected, cardx: 531 } });
  await renderClosure();
  expect(screen.getByTestId('closure-counted-cardx').textContent).toContain('Not counted');
  expect(screen.queryByTestId('closure-variance-cardx')).toBeNull();
});

const noSale = { type: 'no_sale', amountMinor: 0, reason: 'Change', voids: null, created_at_gmt: '2026-12-17T10:00:00Z', created_by: null };
const sessionBreakdowns = {
  transaction_count: 2,
  cashiers: [{ id: 'c1', name: 'Ana' }, { id: 'c2', name: 'Ben' }],
  movements: [{ ...noSale, id: 'm1', voided_by: null }, { ...noSale, id: 'm2', voided_by: 'v1' }],
};

it('SS1: the Session block shows cashiers, sales, average sale and only live No sale opens', async () => {
  const closure = await closeWithMovements(10000, []);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, ...sessionBreakdowns }, period_sales_total_minor: 1001 });
  await renderSideClosure();
  expect(screen.getByTestId('closure-session').textContent).toBe('Session');
  expect(screen.getByTestId('closure-session-cashiers').textContent).toBe('CashiersAna, Ben');
  expect(screen.getByTestId('closure-session-sales').textContent).toBe('Sales2');
  expect(screen.getByTestId('closure-session-average-sale').textContent).toBe('Average sale€5.01');
  expect(screen.getByTestId('closure-session-no-sale').textContent).toBe('No sale1');
});

it('SS2: an empty session shows zero sales, items and discounts', async () => {
  const closure = await closeWithMovements(10000, []);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, transaction_count: 0, cashiers: [], movements: [] } });
  await renderSideClosure();
  expect(screen.getByTestId('closure-session')).toBeTruthy();
  expect(screen.getByTestId('closure-session-sales').textContent).toBe('Sales0');
  expect(screen.getByTestId('closure-session-items-sold').textContent).toBe('Items sold0');
  expect(screen.getByTestId('closure-session-discounts').textContent).toBe('Discounts0 · €0.00');
  expect(screen.queryByTestId('closure-session-average-sale')).toBeNull();
  expect(screen.queryByTestId('closure-session-cashiers')).toBeNull();
  expect(screen.queryByTestId('closure-session-no-sale')).toBeNull();
});

it('SS2b: an older closure with no transaction count or other Session rows omits the heading', async () => {
  const closure = await closeWithMovements(10000, []);
  const { transaction_count: _count, items_sold: _items, discount_minor: _discount, discount_count: _discountCount, ...breakdowns } = closure.breakdowns;
  await closure.incrementalPatch({ breakdowns: { ...breakdowns, cashiers: [], movements: [] } });
  await renderSideClosure();
  expect(screen.queryByTestId('closure-session')).toBeNull();
  expect(screen.queryByTestId('closure-session-items-sold')).toBeNull();
  expect(screen.queryByTestId('closure-session-discounts')).toBeNull();
});

it('SS3: blind side sheets and dialogs omit the Session block even when figures are present', async () => {
  const closure = await closeWithMovements(10000, []);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, ...sessionBreakdowns }, period_sales_total_minor: 1001 });
  await renderSideClosure({ blind: true });
  expect(screen.queryByTestId('closure-session')).toBeNull();
  cleanup();
  await renderClosure();
  expect(screen.queryByTestId('closure-session')).toBeNull();
});

it('SS4: the side sheet shows cards to check before the Session heading', async () => {
  const closure = await closeWithMovements(10000, []);
  await closure.incrementalPatch({
    breakdowns: { ...closure.breakdowns, ...sessionBreakdowns, cards_to_check: { count: 1, amount_minor: 531 } },
    period_sales_total_minor: 1001,
  });
  await renderSideClosure();
  const cards = screen.getByTestId('closure-cards-to-check');
  expect(cards.compareDocumentPosition(screen.getByTestId('closure-session')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('SS5: the side sheet shows Items sold and Discounts between Sales and Average sale', async () => {
  const closure = await closeWithMovements(10000, []);
  await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, transaction_count: 2, items_sold: 6, discount_minor: 150, discount_count: 1 } });
  await renderSideClosure();
  const sales = screen.getByTestId('closure-session-sales');
  const items = screen.getByTestId('closure-session-items-sold');
  const discounts = screen.getByTestId('closure-session-discounts');
  const average = screen.getByTestId('closure-session-average-sale');
  expect(items.textContent).toBe('Items sold6');
  expect(discounts.textContent).toBe('Discounts1 · €1.50');
  expect(sales.compareDocumentPosition(items) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(items.compareDocumentPosition(discounts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(discounts.compareDocumentPosition(average) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('SS6: items sold alone shows the Session heading but no Discounts row', async () => {
  const closure = await closeWithMovements(10000, []);
  await closure.incrementalPatch({ breakdowns: { items_sold: 6 } });
  await renderSideClosure();
  expect(screen.getByTestId('closure-session')).toBeTruthy();
  expect(screen.getByTestId('closure-session-items-sold').textContent).toBe('Items sold6');
  expect(screen.queryByTestId('closure-session-discounts')).toBeNull();
});

describe('noted late refunds', () => {
  const paid = { refund_id: 'p', amount_minor: 1000, closure_number: 44, answer: 'paid_out', by_method: { cash: 300, card: 700 } };
  const card = { refund_id: 'c', amount_minor: 700, closure_number: 45, answer: 'no_cash', by_method: { card: 700 } };
  const note = () => screen.queryByTestId('closure-noted-late-refund-note');
  const first = 'These refunds were made in an earlier session and are in no figure of this report.';
  const both = first + ' Cash paid out before this session opened can show as a shortage where the drawer was next counted: at an earlier close, or at this opening.';
  const lines = () => screen.queryAllByTestId(/^closure-noted-late-refund-(?!note$)/);
  async function show(breakdowns: Record<string, unknown>, blind = false) {
    const closure = await closeWithCount(10000);
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, ...breakdowns } });
    await renderClosure({ blind });
  }

  it('E22 shows paid and card refunds without closure numbers and mentions the other till', async () => {
    const { closure_number: _paid, ...cashRow } = paid;
    const { closure_number: _card, ...cardRow } = card;
    await show({ noted_late_refunds: [cashRow, cardRow] });
    expect(screen.getByTestId('closure-noted-late-refund-p').textContent)
      .toBe('Refund paid out before this session, from a session without a closure: €10.00');
    expect(screen.getByTestId('closure-noted-late-refund-c').textContent)
      .toBe('Late refund, no cash, from a session without a closure: €7.00');
    expect(note()?.textContent).toBe(first + ' Cash paid out before this session opened can show as a shortage where the drawer was next counted: at an earlier close, at this opening, or on another till that took the register over.');
    expect(document.body.textContent).not.toContain('undefined');
  });

  it('S1 shows both closures, whole refund amounts and the note', async () => {
    await show({ noted_late_refunds: [paid, card] });
    expect(screen.getByTestId('closure-noted-late-refund-p').textContent).toBe('Refund paid out before this session, closure 44: €10.00');
    expect(screen.getByTestId('closure-noted-late-refund-c').textContent).toBe('Late refund, no cash, closure 45: €7.00');
    expect(note()?.textContent).toBe(both);
  });

  it.each([
    { row: paid, blind: false, text: both }, { row: card, blind: false, text: first },
    { row: paid, blind: true, text: both }, { row: card, blind: true, text: first },
  ])('W17 shows the note for $row.answer with blind = $blind', async ({ row, blind, text }) => {
    await show({ noted_late_refunds: [row] }, blind);
    expect(note()?.textContent).toBe(text);
  });

  it('S2 shows only the note blind', async () => {
    await show({ noted_late_refunds: [paid, card] }, true);
    expect(note()).toBeTruthy();
    expect(lines()).toHaveLength(0);
  });

  it.each([{}, { noted_late_refunds: [] }, { noted_late_refunds: 'invalid' }])('S3 ignores absent, empty or non-array data %j', async (data) => {
    await show(data);
    expect(note()).toBeNull();
    expect(lines()).toHaveLength(0);
  });

  it('S4 skips broken rows beside a good one', async () => {
    await show({ noted_late_refunds: [
      null, 'bad', { ...paid, refund_id: 1 }, { ...paid, amount_minor: '1000' }, { ...paid, answer: 'unknown' }, card,
    ] });
    expect(lines()).toEqual([screen.getByTestId('closure-noted-late-refund-c')]);
  });

  it('S5 shows both notes alongside each other', async () => {
    await show({ late_refunds: [{ refund_id: 'l', amount_minor: 300, by_method: { cash: 300 } }], noted_late_refunds: [paid] });
    expect(screen.getByTestId('closure-late-refund-note')).toBeTruthy();
    expect(note()).toBeTruthy();
  });
});

describe('card payments from earlier sessions', () => {
  const confirmed = { order_id: 'o', payment_id: 'p', state: 'captured', session_id: 's', method: 'card',
    closure_number: 12, closed_at: '2026-12-21T12:00:00Z', amount_minor: 800, sale_count: 1 };
  const failed = { ...confirmed, order_id: 'f', payment_id: 'q', state: 'failed', amount_minor: -500, sale_count: -1 };
  const unknown = [{ ...failed, payment_id: 'u', amount_minor: 700 }];
  const vat = { rate_ppm: 200000, code: 'VAT', net_minor: 667, tax_minor: 133 };
  const late = { lines: [confirmed, failed], in_minor: 800, out_minor: 500, net_minor: 300, sale_count: 0,
    tax_rates: [vat, { rate_ppm: 0, net_minor: -500, tax_minor: 0 }] };
  const heading = 'Card payments decided after their session closed';
  const note = "These payments belong to earlier sessions. They are not in this report's sales, takings or tax.";
  const cards = { count: 1, amount_minor: 800, carried: [confirmed] };
  const totals = 'Added€8.00Taken off-€5.00Net change€3.00Sales0Tax 20% on €6.67€1.33Tax 0% on -€5.00€0.00';

  async function show(breakdowns: Closure['breakdowns'], presentation: 'dialog' | 'side' = 'dialog', blind = false) {
    const closure = await closeWithCount(10000);
    await closure.incrementalPatch({ breakdowns: { ...closure.breakdowns, ...breakdowns } });
    render(<I18nProvider locale="en-GB">
      <RegisterHarness db={db} overrides={{ blind }}>
        {register => <ClosureSheet register={register} currency="EUR" presentation={presentation} onDone={vi.fn()} />}
      </RegisterHarness>
    </I18nProvider>);
    await screen.findByTestId('closure-sheet');
  }

  it.each(['dialog', 'side'] as const)('S1 shows the signed changes and separate totals in %s', async presentation => {
    await show({ late_card_payments: late }, presentation);
    const block = within(screen.getByTestId('closure-late-card-payments'));
    expect(block.getByText(heading)).toBeTruthy();
    expect(block.getByTestId('closure-late-card-note').textContent).toBe(note);
    expect(block.getByTestId('closure-late-card-p').textContent)
      .toBe('Confirmed · session #12, 21 Dec · €8.00Counts this sale and its tax in the totals of this list.');
    expect(block.getByTestId('closure-late-card-q').textContent)
      .toBe('Not taken · session #12, 21 Dec · -€5.00Takes this sale and its tax off the totals of this list.');
    expect(block.getByTestId('closure-late-card-totals').textContent).toBe(totals);
  });

  it('S2 blind shows just the heading and note, hiding carried and decided payments', async () => {
    await show({ late_card_payments: { ...late, unknown }, cards_to_check: cards }, 'side', true);
    expect(screen.getByTestId('closure-late-card-payments').textContent).toBe(heading + note);
    expect(screen.getByTestId('closure-late-card-note').textContent).toBe(note);
    for (const id of ['late-card-p', 'late-card-q', 'late-card-totals', 'late-card-unknown-u', 'cards-to-check', 'cards-to-check-carried-p']) {
      expect(screen.queryByTestId(`closure-${id}`)).toBeNull();
    }
    expect(screen.getByTestId('closure-sheet').textContent).not.toContain('€');
  });

  it.each([true, false])('S3 puts unsigned unknown payments after any totals (has lines: %s)', async hasLines => {
    await show({ late_card_payments: { ...late, lines: hasLines ? late.lines : [], unknown } });
    const row = screen.getByTestId('closure-late-card-unknown-u');
    expect(row.textContent).toBe("Not taken · session #12, 21 Dec · €7.00Session #12 was closed by an earlier version, so this till can't tell whether its report counted this payment.");
    if (hasLines) {
      const summary = screen.getByTestId('closure-late-card-totals');
      expect(summary.textContent).toBe(totals);
      expect(summary.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } else expect(screen.queryByTestId('closure-late-card-totals')).toBeNull();
  });

  it.each([1, -1])('S4 says what a sale-only change of %i does even at zero', async sale_count => {
    const line = sale_count === 1 ? confirmed : failed;
    await show({ late_card_payments: { lines: [{ ...line, amount_minor: 0 }], sale_count, in_minor: 0, out_minor: 0 } });
    expect(screen.getByTestId(`closure-late-card-${line.payment_id}`).textContent).toBe(sale_count === 1
      ? 'Confirmed · session #12, 21 Dec · €0.00Counts this sale and its tax in the totals of this list.'
      : 'Not taken · session #12, 21 Dec · €0.00Takes this sale and its tax off the totals of this list.');
    expect(screen.getByTestId('closure-late-card-totals').textContent).toBe(sale_count === 1 ? 'Sales+1' : 'Sales-1');
  });

  it.each([true, false])('S5 adds tax codes only for a repeated percentage (repeated: %s)', async repeated => {
    await show({ late_card_payments: { lines: [confirmed], tax_rates: repeated ? [vat, { ...vat, code: 'GST' }] : [vat] } });
    expect(screen.getByTestId('closure-late-card-totals').textContent).toBe(repeated
      ? 'Tax 20% (VAT) on €6.67€1.33Tax 20% (GST) on €6.67€1.33' : 'Tax 20% on €6.67€1.33');
  });

  it('S6 leaves the ordinary closure body alone without late payments', async () => {
    await show({});
    expect(screen.queryByTestId('closure-late-card-payments')).toBeNull();
    expect(screen.getByTestId('closure-body').textContent).toBe('Closure #1Variance · Exact€0.00Counted€100.00Expected€100.00');
  });

  it('S7 lists carried rows under the summary with the available origin information', async () => {
    const older = { order_id: 'old', payment_id: 'c', session_id: 'old', amount_minor: 100 };
    await show({ cards_to_check: { count: 3, amount_minor: 1000, carried: [confirmed, { ...older, payment_id: 'b', closure_number: 11 }, older] } });
    const summary = screen.getByTestId('closure-cards-to-check');
    expect(summary.textContent).toBe('Card payments to check · 3€10.00');
    expect(summary.nextElementSibling).toBe(screen.getByTestId('closure-cards-to-check-carried-p'));
    expect(screen.getByTestId('closure-cards-to-check-carried-p').textContent).toBe('Of these, session #12, 21 Dec€8.00');
    expect(screen.getByTestId('closure-cards-to-check-carried-b').textContent).toBe('Of these, session #11€1.00');
    expect(screen.getByTestId('closure-cards-to-check-carried-c').textContent).toBe('Of these, from an earlier session€1.00');
  });

  it('S8 omits the comma and date for an unreadable closed_at', async () => {
    const row = { ...failed, closed_at: 'bad-date', hold_released: false, sale_count: null };
    await show({ late_card_payments: { lines: [row] }, cards_to_check: { ...cards, carried: [{ ...confirmed, closed_at: 'bad-date' }] } });
    expect(screen.getByTestId('closure-late-card-q').textContent).toBe('Not taken, hold still open · session #12 · -€5.00');
    expect(screen.getByTestId('closure-cards-to-check-carried-p').textContent).toBe('Of these, session #12€8.00');
    expect(screen.getByTestId('closure-sheet').textContent).not.toContain('Invalid Date');
  });
});
