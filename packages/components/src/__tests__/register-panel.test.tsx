// Ported from WCPOS `next` `3b5331b5c` `register-panel.test.tsx` (ADR-032 amendment 1,
// register-screens-a). Harness change: a real `useRegisterSession` over a real memory RxDB
// register (register-harness.tsx) instead of a mocked hook and mocked `@wcpos/components`; money
// is minor units, and there is no printer/receipt, reports, capabilities or router to mock away.
//
// Ported (8, titles kept word for word): 'records paid out and Undo inserts a void', 'no sale
// hides amount and opens the resolved drawer', 'will not record a movement the server would
// refuse for a blank reason', 'will not open the drawer for a no sale the server would refuse',
// 'normalises %s to the amount grammar the server accepts', 'keeps confirm dead for %s, which the
// server would refuse', 'Close register starts counting and dismisses the panel', 'coalesces
// same-tick movement taps before React renders saving state'.
//
// Not ported (12), each for the reason given:
// - the X-report (a later job, per design item 5's "Leave out"): 'hides every amount and the X
//   report for blind cashiers' (blind hiding every amount is covered by a new test below instead),
//   'translates a failed X-report dispatch in the register panel'.
// - refused movements and retry (no outbox here; `useRegisterSession`'s own "Not ported" note):
//   'shows refused movements at the top of the pane and offers a retry', 'keeps the refused
//   banner and its retry after the session has closed', 'says nothing about refused movements
//   when every row is delivered'.
// - closure sync/print/reprint (no outbox or printer, per design item 5's "Leave out"): 'shows
//   Unsynced until every named row is acknowledged, then offers Reprint', 'shows the server
//   number and offers Reprint for an acknowledged superseded closure', 'hides acknowledged
//   closure reprinting from blind cashiers', 'shows the dead-lettered closure movement error'.
// - the Reports deep link and its capability gating (a later job, per design item 5's "Leave
//   out"): 'opens the last closure in Reports Closures and dismisses the register panel',
//   'explains the closure restriction only while blind counting is enabled', 'keeps unknown
//   report capabilities navigable, but hides blind amounts (%j)'.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApprovalNeeded, DrawerTerms, RegisterSession } from '@tallyui/pos';
import { closeSession, writeClosure } from '@tallyui/pos';
import { I18nProvider, useT } from '../i18n';
import { RegisterPanel, type RegisterPanelProps } from '../register/register-panel';
import { ageText, describeSession, RegisterSideLedger } from '../register/register-side-sheet';
import { renderedClasses } from './fiber';
import { backdateSession, createRegisterDb, RegisterHarness, seedMovement, seedSession, type RegisterDb } from './register-harness';

// react-native-web turns nativewind classes into generated ones, so the sheet's placement is read
// from the className DialogContent hands the primitive; the primitive itself still renders.
const contentClasses = vi.hoisted(() => [] as string[]);
vi.mock('@tallyui/primitives', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tallyui/primitives')>();
  const { createElement, forwardRef } = await import('react');
  const Content = forwardRef<unknown, { className?: string }>(function RecordedContent(props, ref) {
    contentClasses.push(props.className ?? '');
    return createElement(actual.Dialog.Content as never, { ...props, ref });
  });
  return { ...actual, Dialog: { ...actual.Dialog, Content } };
});
const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

// react-native-web drops ScrollView's native-only props before the DOM, so K4 reads them as RegisterPanel passed them.
const scrollProps = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const dimensions = vi.hoisted(() => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const { createElement, forwardRef } = await import('react');
  const ScrollView = forwardRef<unknown, { testID?: string }>(function RecordedScrollView(props, ref) {
    if (props.testID) scrollProps.set(props.testID, props);
    return createElement(rn.ScrollView as never, { ...props, ref });
  });
  return { ...rn, ScrollView, useWindowDimensions: () => dimensions };
});

let db: RegisterDb;
let sessionId = '';
beforeEach(async () => {
  db = await createRegisterDb();
  const session = await seedSession(db);
  sessionId = session.id;
  await seedMovement(db, sessionId, 'paid_out', 700, 'Milk');
});
afterEach(async () => {
  cleanup();
  Object.assign(dimensions, { width: 1280, height: 800 });
  await db.remove();
});
afterEach(() => setInnerHeight(innerHeight));

/** A hand-built pending sale stamped to the seeded session, enough for `salesCount` to count it. */
function seedSale(id: string) {
  return db.pos_orders.insert({
    id, commandId: `command-${id}`, createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 1000, discountMinor: 0, taxMinor: 0,
    totalMinor: 1000, customer: null, syncStatus: 'pending', sessionId, cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: [{ id: `${id}-payment-0`, method: 'cash', amountMinor: 1000 }],
  });
}

async function renderPanel(
  overrides?: Parameters<typeof RegisterHarness>[0]['overrides'],
  onOpenChange: (open: boolean) => void = () => {},
) {
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={onOpenChange} />}
    </RegisterHarness>,
  );
  // The hook's first snapshot arrives asynchronously (an RxDB subscription, not a render-time
  // value); every interaction below waits for the panel — and the seeded session — to be there.
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
}
const confirmButton = () => screen.getByTestId('movement-confirm') as HTMLButtonElement;

it('blind mode hides every amount', async () => {
  await db.pos_orders.insert({
    id: 'card-sale', commandId: 'command-card-sale', createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 952, discountMinor: 0, taxMinor: 0,
    totalMinor: 952, customer: null, syncStatus: 'pending', sessionId, cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: [{ id: 'card-payment-0', method: 'external', amountMinor: 952 }],
  });
  await renderPanel({ blind: true });
  await waitFor(() => expect(screen.getByTestId('register-panel-sales-count').textContent).toBe('1 sale this session'));
  await waitFor(() => expect(screen.getByTestId('register-panel-amount').textContent).toBe('Front'));
  fireEvent.click(screen.getByTestId('register-panel-movements'));
  expect(screen.getByTestId('register-panel').textContent).not.toContain('€');
  expect(screen.queryByTestId('register-panel-expected')).toBeNull();
  expect(screen.queryByTestId('register-panel-other-tenders')).toBeNull();
});

it('splits card takings out of Expected in the drawer into Other tenders', async () => {
  await db.pos_orders.insert({
    id: 'card-sale', commandId: 'command-card-sale', createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 952, discountMinor: 0, taxMinor: 0,
    totalMinor: 952, customer: null, syncStatus: 'pending', sessionId, cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: [{ id: 'card-payment-0', method: 'external', amountMinor: 952 }],
  });
  await renderPanel();
  await waitFor(() => expect(screen.getByTestId('register-panel-other-tenders').textContent).toContain('€9.52'));
  const expectedSection = screen.getByTestId('register-panel-expected');
  expect(expectedSection.textContent).toContain('Cash');
  expect(expectedSection.textContent).not.toContain('Card');
  expect(expectedSection.textContent).not.toContain('External');
  expect(expectedSection.textContent).not.toContain('€9.52');
  const otherTenders = screen.getByTestId('register-panel-other-tenders');
  expect(otherTenders.textContent).toContain('Other tenders');
  expect(otherTenders.textContent).toContain('Card');
  expect(otherTenders.textContent).toContain('€9.52');
});

const uncertainCardSale = {
  id: 'card-sale', commandId: 'command-card-sale', createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
  currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 700, discountMinor: 0, taxMinor: 0,
  totalMinor: 700, customer: null, syncStatus: 'applied' as const, cashierRef: '7',
  taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' } as const,
  payments: [{ id: 'card-payment-0', method: 'external' as const, amountMinor: 700 }],
  warnings: [{ code: 'payment_capture_uncertain' as const, clientPaymentId: 'card-payment-0', paymentIntentId: 'pi_2' }],
};

it('dialog: lists card payments to check with their count and amount', async () => {
  await db.pos_orders.insert({ ...uncertainCardSale, sessionId });
  await renderPanel();
  await waitFor(() => expect(screen.getByTestId('register-panel-cards-to-check').textContent).toBe('Card payments to check · 1€7.00'));
});

it('dialog: blind shows no card payments to check, and the uncertain sale leaves the count', async () => {
  await db.pos_orders.insert({ ...uncertainCardSale, sessionId });
  const { warnings: _warnings, ...plainSale } = uncertainCardSale;
  await db.pos_orders.insert({
    ...plainSale,
    id: 'cash-sale',
    commandId: 'command-cash-sale',
    payments: [{ id: 'cash-payment-0', method: 'cash' as const, amountMinor: 700 }],
    sessionId,
  });
  await renderPanel({ blind: true });
  await waitFor(() => expect(screen.getByTestId('register-panel-sales-count').textContent).toBe('1 sale this session'));
  expect(screen.queryByTestId('register-panel-cards-to-check')).toBeNull();
});

it('omits Other tenders without a non-cash sale', async () => {
  await renderPanel();
  expect(screen.queryByTestId('register-panel-other-tenders')).toBeNull();
  expect(screen.queryByTestId('register-panel-cards-to-check')).toBeNull();
});

// The Front desk review (2026-09-28): a bare, unlabelled headline amount duplicated the Cash
// row below it. The heading is the register name and the sales count in both modes; only a
// labelled section, hidden while blind, lists the expected figures.
it('labels the heading with the register name and sales count, and the figures under Expected in the drawer', async () => {
  await renderPanel();
  await waitFor(() => expect(screen.getByTestId('register-panel-amount').textContent).toBe('Front'));
  expect(screen.getByTestId('register-panel-sales-count').textContent).toBe('0 sales this session');
  const expectedSection = screen.getByTestId('register-panel-expected');
  expect(expectedSection.textContent).toContain('Expected in the drawer');
  expect(expectedSection.textContent).toContain('Cash');
  expect(expectedSection.textContent).toContain('€93.00');
});

// The Front desk review (2026-09-28): "1 sales this session" reads wrong; "sale" pluralises for
// 0, 1 and more.
it.each([
  [0, '0 sales this session'],
  [1, '1 sale this session'],
  [2, '2 sales this session'],
])('pluralises the sales count for %i', async (count, expected) => {
  for (let i = 0; i < count; i += 1) {
    await seedSale(`sale-${i}`);
  }
  await renderPanel();
  await waitFor(() => expect(screen.getByTestId('register-panel-sales-count').textContent).toBe(expected));
});

// The Front desk review (2026-09-28): at 360x640 the dialog was taller than the viewport and its
// top went under the page header, hiding the heading. The dialog now caps its own height (tied
// to the window) and puts everything but the heading in a scrolling body.
it('caps the dialog height and scrolls the body, leaving the heading outside the scroller', async () => {
  await renderPanel();
  await waitFor(() => expect(screen.getByTestId('register-panel-amount').textContent).toBe('Front'));
  const dialog = screen.getByTestId('register-panel');
  expect(dialog.style.maxHeight).not.toBe('');
  const body = screen.getByTestId('register-panel-body');
  expect(body.contains(screen.getByTestId('register-panel-close'))).toBe(true);
  expect(body.contains(screen.getByTestId('register-panel-amount'))).toBe(false);
});

it('BC4 keeps the movement Undo label at text-sm', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-movements'));
  const undo = await screen.findByTestId(/^movement-void-/);
  const classes = renderedClasses(within(undo).getByText('Undo'));
  expect(classes).toContain('text-sm');
  expect(classes).not.toContain('text-base');
});

it('records paid out and Undo inserts a void', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-paid-out'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Milk' } });
  fireEvent.click(confirmButton());
  await waitFor(async () => expect(await db.cash_movements.count().exec()).toBe(2));
  fireEvent.click(screen.getByTestId('register-panel-movements'));
  const rows = await db.cash_movements.find({ selector: { type: 'paid_out', amountMinor: 2000 } }).exec();
  fireEvent.click(screen.getByTestId(`movement-void-${rows[0].id}`));
  await waitFor(async () => expect((await db.cash_movements.findOne(rows[0].id).exec())?.voided_by).toBeTruthy());
});

it('joins a movement row type, amount and reason with the catalogue separator', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-movements'));
  const [row] = await db.cash_movements.find().exec();
  expect((await screen.findByTestId(`movement-row-${row!.id}`)).textContent).toBe('Paid out · €7.00 · Milk');
});

it('no sale hides amount and opens the resolved drawer', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-no-sale'));
  expect(screen.queryByTestId('movement-amount')).toBeNull();
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Wrong change' } });
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const rows = await db.cash_movements.find({ selector: { type: 'no_sale' } }).exec();
    expect(rows).toHaveLength(1);
  });
});

it('will not record a movement the server would refuse for a blank reason', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  expect(confirmButton().disabled).toBe(true);
  expect(screen.getByTestId('movement-invalid').textContent).toContain('reason');
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
  expect(confirmButton().disabled).toBe(false);
});

it('will not open the drawer for a no sale the server would refuse', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-no-sale'));
  expect(confirmButton().disabled).toBe(true);
  fireEvent.click(confirmButton());
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(await db.cash_movements.count().exec()).toBe(1); // only the seeded paid-out
});

it.each([
  ['10,50', 1050],
  ['10.', 1000],
  ['.5', 50],
  [' 10 ', 1000],
])('normalises %s to the amount grammar the server accepts', async (typed, minor) => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: typed } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
  expect(confirmButton().disabled).toBe(false);
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const rows = await db.cash_movements.find({ selector: { type: 'paid_in' } }).exec();
    expect(rows[0]?.amountMinor).toBe(minor);
  });
});

it.each(['1e2', '1 0', '10.50.1', '0'])(
  'keeps confirm dead for %s, which the server would refuse',
  async (typed) => {
    await renderPanel();
    fireEvent.click(screen.getByTestId('register-panel-paid-in'));
    fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: typed } });
    fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
    expect(confirmButton().disabled).toBe(true);
    expect(screen.getByTestId('movement-invalid').textContent).toContain('amount');
  },
);

it('the close button dismisses the panel without closing the register', async () => {
  const onOpenChange = vi.fn();
  await renderPanel(undefined, onOpenChange);
  fireEvent.click(screen.getByTestId('register-panel-dismiss'));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  const [row] = await db.register_sessions.find({ selector: { id: sessionId } }).exec();
  expect(row?.status).toBe('open');
});

it('Escape dismisses the panel', async () => {
  const onOpenChange = vi.fn();
  await renderPanel(undefined, onOpenChange);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('Close register starts counting and dismisses the panel', async () => {
  let closed = false;
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel
          register={register}
          currency="EUR"
          registerName="Front"
          open
          onOpenChange={(open) => {
            closed = !open;
          }}
        />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-panel-close')).toBeTruthy());
  fireEvent.click(screen.getByTestId('register-panel-close'));
  await waitFor(() => expect(closed).toBe(true));
  const [row] = await db.register_sessions.find({ selector: { id: sessionId } }).exec();
  expect(row?.status).toBe('counting');
});

it('coalesces same-tick movement taps before React renders saving state', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-paid-out'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Milk' } });
  act(() => {
    fireEvent.click(confirmButton());
    fireEvent.click(confirmButton());
  });
  await waitFor(async () => expect(await db.cash_movements.count().exec()).toBe(2)); // seeded row + one new
  expect(await db.cash_movements.count().exec()).toBe(2);
});

it('shows a thrown error by its message alone, without its class name', async () => {
  class FooError extends Error {
    name = 'FooError';
  }
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel
          register={{ ...register, actions: { ...register.actions, startCounting: () => Promise.reject(new FooError('Finish first')) } }}
          currency="EUR"
          registerName="Front"
          open
          onOpenChange={() => {}}
        />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect((screen.getByTestId('register-panel-close') as HTMLButtonElement).disabled).toBe(false));
  // RNW applies a new press config in an effect, so a press right after a re-render can be dropped (#1439).
  await waitFor(() => {
    if (!screen.queryByText('Finish first')) fireEvent.click(screen.getByTestId('register-panel-close'));
    expect(screen.getByText('Finish first')).toBeTruthy();
  });
  expect(screen.queryByText(/FooError/)).toBeNull();
});

/** The open panel of a real session, with `startCounting` faked. */
async function renderClosePress(startCounting: () => Promise<never>, presentation: 'dialog' | 'side' = 'dialog') {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel register={{ ...register, actions: { ...register.actions, startCounting } }}
          currency="EUR" registerName="Front" open presentation={presentation} onOpenChange={onOpenChange} />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect((screen.getByTestId('register-panel-close') as HTMLButtonElement).disabled).toBe(false));
  await act(async () => {}); // RNW applies a press config in an effect (#1439).
  return onOpenChange;
}

it.each(['dialog', 'side'] as const)('CP2 %s: a second press on Close register while the first runs does nothing (#3523)', async (presentation) => {
  let end!: () => void;
  const startCounting = vi.fn()
    .mockImplementationOnce(() => new Promise<void>((resolve) => { end = resolve; }))
    .mockImplementation(() => Promise.reject(new Error('invalid_session_transition:counting->counting')));
  const onOpenChange = await renderClosePress(startCounting, presentation);
  await act(async () => {
    fireEvent.click(screen.getByTestId('register-panel-close'));
    fireEvent.click(screen.getByTestId('register-panel-close'));
  });
  expect(screen.queryByText(/invalid_session_transition/)).toBeNull();
  expect(startCounting).toHaveBeenCalledTimes(1);
  expect(onOpenChange).not.toHaveBeenCalled();
  await act(async () => { end(); });
  expect(screen.queryByText(/invalid_session_transition/)).toBeNull();
  expect(startCounting).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it('CP4 a refused press on Close register says why, and the next press tries again (#3523)', async () => {
  const startCounting = vi.fn()
    .mockImplementationOnce(() => Promise.reject(new Error('Finish first')))
    .mockImplementation(() => Promise.resolve());
  const onOpenChange = await renderClosePress(startCounting);
  await act(async () => { fireEvent.click(screen.getByTestId('register-panel-close')); });
  expect(screen.getByText('Finish first')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByTestId('register-panel-close')); });
  expect(startCounting).toHaveBeenCalledTimes(2);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

// ADR-082 d7: the card for a closure the store refused. `approvalNeeded` comes from command rows
// this harness has no collection for, so it is set on the register value, with
// `reapproveClosure` spied; the hook's own tests cover building it and requeueing the row.
const needed: ApprovalNeeded = {
  closureId: 'closure-1', sessionId: 'session-1', variance: { cash: -700 },
  code: 'register_approval_invalid', reason: 'expired', liveAtStore: true,
};
async function renderReapproval(approvalNeeded: ApprovalNeeded | null, reapprove?: RegisterPanelProps['reapprove']) {
  const reapproveClosure = vi.fn(async (_input: { closureId: string; approval: string; approvedBy: string }) => {});
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel
          register={{ ...register, approvalNeeded, actions: { ...register.actions, reapproveClosure } }}
          currency="EUR"
          open
          onOpenChange={() => {}}
          reapprove={reapprove}
        />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
  return reapproveClosure;
}

it('shows no re-approval card without approvalNeeded', async () => {
  await renderReapproval(null, async () => ({ approvedBy: 'mgr-2', approval: 'proof-2' }));
  expect(screen.queryByTestId('register-panel-reapproval')).toBeNull();
});

it('shows the re-approval card from approvalNeeded, with no button without reapprove', async () => {
  await renderReapproval(needed);
  const card = screen.getByTestId('register-panel-reapproval');
  expect(card.textContent).toBe(
    "Approval neededThe store refused this closure's manager approval. A manager must approve it again.",
  );
  expect(screen.queryByTestId('register-panel-reapprove')).toBeNull();
});

it("sends reapprove's proof and approver to reapproveClosure", async () => {
  const reapprove = vi.fn(async (_needed: ApprovalNeeded) => ({ approvedBy: 'mgr-2', approval: 'proof-2' }));
  const reapproveClosure = await renderReapproval(needed, reapprove);
  fireEvent.click(screen.getByTestId('register-panel-reapprove'));
  await waitFor(() => expect(reapproveClosure).toHaveBeenCalledTimes(1));
  expect(reapprove).toHaveBeenCalledWith(needed);
  expect(reapproveClosure).toHaveBeenCalledWith({ closureId: 'closure-1', approval: 'proof-2', approvedBy: 'mgr-2' });
});

it('changes nothing when reapprove resolves null', async () => {
  const reapprove = vi.fn(async (_needed: ApprovalNeeded) => null);
  const reapproveClosure = await renderReapproval(needed, reapprove);
  fireEvent.click(screen.getByTestId('register-panel-reapprove'));
  await waitFor(() => expect(reapprove).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((screen.getByTestId('register-panel-reapprove') as HTMLButtonElement).disabled).toBe(false));
  expect(reapproveClosure).not.toHaveBeenCalled();
  expect(screen.getByTestId('register-panel-reapproval')).toBeTruthy();
});

it.each(['dialog', 'side'] as const)('keeps the e2e testIDs in the %s presentation', async (presentation) => {
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={() => {}} presentation={presentation} />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
  expect(screen.getByTestId('register-panel-amount').textContent).toBe('Front');
  if (presentation === 'side') {
    expect(screen.queryByTestId('register-panel-movements')).toBeNull();
    expect(screen.getByTestId('register-panel-title').textContent).toBe('Front');
    expect(screen.queryByTestId('register-panel-sales-count')).toBeNull();
    expect(screen.getByTestId('register-panel-session-sales').textContent).toBe('Session sales €0.00 · 0 sales');
  } else {
    expect(screen.getByTestId('register-panel-movements')).toBeTruthy();
    expect(screen.getByTestId('register-panel-sales-count').textContent).toBe('0 sales this session');
  }
});

// TallyUI#716: `presentation="side"`, WCPOS v2's right-hand register sheet.
async function renderSide(props: Partial<RegisterPanelProps> = {}, overrides?: Parameters<typeof RegisterHarness>[0]['overrides']) {
  render(
    <RegisterHarness db={db} overrides={overrides}>
      {(register) => (
        <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={() => {}} presentation="side" {...props} />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
}
async function seedSideFixture() {
  await seedSale('sale-0');
  await seedSale('sale-1');
  await seedMovement(db, sessionId, 'paid_in', 500, 'Change');
}

it('RSM1 side: no Paid in / out toggle; the tiles still start each movement', async () => {
  await renderSide();
  expect(screen.queryByTestId('register-panel-movements')).toBeNull();
  for (const tile of ['register-panel-paid-in', 'register-panel-paid-out', 'register-panel-no-sale']) {
    expect((screen.getByTestId(tile) as HTMLButtonElement).disabled).toBe(false);
  }
});

it('RSM2 side blind: keeps the Paid in / out toggle and its Undo', async () => {
  const [milk] = await db.cash_movements.find().exec();
  await renderSide({}, { blind: true });
  fireEvent.click(screen.getByTestId('register-panel-movements'));
  expect(await screen.findByTestId(`movement-void-${milk.id}`)).toBeTruthy();
});

it('RSM3 side: the Expected ledger lists each movement with its reason, amount and Undo', async () => {
  await seedSideFixture();
  const [milk] = await db.cash_movements.find({ selector: { type: 'paid_out' } }).exec();
  const [change] = await db.cash_movements.find({ selector: { type: 'paid_in' } }).exec();
  await renderSide();
  const expected = await screen.findByTestId('register-panel-expected');
  fireEvent.click(expected);
  const lines = within(screen.getByTestId('register-panel-ledger-lines'));
  const paidOut = await lines.findByTestId(`movement-row-${milk.id}`);
  expect(paidOut.textContent).toBe('Milk');
  expect(paidOut.parentElement?.textContent).toBe('Milk−€7.00Undo');
  const paidIn = await lines.findByTestId(`movement-row-${change.id}`);
  expect(paidIn.parentElement?.textContent).toBe('Change€5.00Undo');
  expect(lines.getByText('Paid in · 1').compareDocumentPosition(paidIn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(paidIn.compareDocumentPosition(lines.getByText('Paid out · 1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await waitFor(() => expect(expected.textContent).toBe('Expected in the drawer€118.00'));
});

it('RSM4 side: Undo in the ledger voids the movement and its sub-line goes', async () => {
  await seedSideFixture();
  const [milk] = await db.cash_movements.find({ selector: { type: 'paid_out' } }).exec();
  await renderSide();
  fireEvent.click(await screen.findByTestId('register-panel-expected'));
  fireEvent.click(await screen.findByTestId(`movement-void-${milk.id}`));
  await waitFor(async () => expect((await db.cash_movements.findOne(milk.id).exec())?.voided_by).toBeTruthy());
  expect(await db.cash_movements.findOne({ selector: { type: 'void', voids: milk.id } }).exec()).toBeTruthy();
  await waitFor(() => expect(screen.queryByTestId(`movement-row-${milk.id}`)).toBeNull());
});

it('RSM5 side: a refused movement is marked in the ledger', async () => {
  const [milk] = await db.cash_movements.find().exec();
  await renderSide({ refusedMovementIds: new Set([milk.id]) });
  fireEvent.click(await screen.findByTestId('register-panel-expected'));
  const refused = await screen.findByTestId(`movement-refused-${milk.id}`);
  expect(refused.textContent).toBe('Refused');
  expect(refused.parentElement).toBe(screen.getByTestId(`movement-row-${milk.id}`).parentElement);
});

it('RSM6 side: a no sale is listed under its line with its reason and Undo, and no amount', async () => {
  await seedMovement(db, sessionId, 'no_sale', 0, 'Drawer check');
  const [noSale] = await db.cash_movements.find({ selector: { type: 'no_sale' } }).exec();
  await renderSide();
  fireEvent.click(await screen.findByTestId('register-panel-expected'));
  const lines = within(screen.getByTestId('register-panel-ledger-lines'));
  const row = await lines.findByTestId(`movement-row-${noSale.id}`);
  expect(lines.getByText('No sale · 1').compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(row.parentElement?.textContent).toBe('Drawer checkUndo');
  fireEvent.click(lines.getByTestId(`movement-void-${noSale.id}`));
  await waitFor(() => expect(screen.queryByTestId(`movement-row-${noSale.id}`)).toBeNull());
});

it('RSM7 side: Undo in the ledger is disabled while the session is being counted', async () => {
  const [milk] = await db.cash_movements.find().exec();
  await db.register_sessions.findOne(sessionId).incrementalPatch({ status: 'counting' });
  await renderSide();
  fireEvent.click(await screen.findByTestId('register-panel-expected'));
  await waitFor(() => expect((screen.getByTestId(`movement-void-${milk.id}`) as HTMLButtonElement).disabled).toBe(true));
});

it('side: the hero shows the cash expected in the drawer, and session sales their amount and count', async () => {
  await seedSideFixture();
  await renderSide();
  // 100.00 float + 20.00 cash sales + 5.00 paid in − 7.00 paid out.
  await waitFor(() => expect(screen.getByTestId('register-panel-hero').textContent).toBe('in the drawer€118.00'));
  const sales = screen.getByTestId('register-panel-session-sales');
  expect(sales.textContent).toBe('Session sales €20.00 · 2 sales');
  expect(renderedClasses(within(sales).getByText('€20.00'))).toContain('font-semibold');
  expect(renderedClasses(sales)).not.toContain('font-semibold');
  expect(renderedClasses(sales)).toContain('text-muted-foreground');
});

it('side: Expected in the drawer is a regular-weight row with a › chevron and no rule under it', async () => {
  await seedSideFixture();
  await renderSide();
  const expected = await screen.findByTestId('register-panel-expected');
  expect(renderedClasses(expected)).not.toContain('border-b');
  for (const text of [within(expected).getByText('Expected in the drawer'), await within(expected).findByText('€118.00')]) {
    expect(renderedClasses(text)).toContain('font-normal');
    expect(renderedClasses(text)).not.toContain('font-semibold');
  }
  expect(expected.querySelector('polyline')?.getAttribute('points')).toBe('9 18 15 12 9 6');
  fireEvent.click(expected);
  expect(expected.querySelector('polyline')?.getAttribute('points')).toBe('6 9 12 15 18 9');
});

it('side: Expected in the drawer opens the lines that make it up, omitting zero-count rows', async () => {
  await seedSideFixture();
  await renderSide();
  fireEvent.click(await screen.findByTestId('register-panel-expected'));
  await waitFor(() => expect(screen.getByTestId('register-panel-ledger').textContent).toContain('Cash sales · 2€20.00'));
  const ledger = screen.getByTestId('register-panel-ledger').textContent;
  expect(ledger).toContain('Float€100.00');
  expect(ledger).toContain('Paid in · 1€5.00');
  expect(ledger).toContain('Paid out · 1−€7.00');
  expect(ledger).not.toContain('Cash refunds');
  expect(ledger).not.toContain('No sale');
  expect(screen.getByTestId('register-panel-expected').textContent).toBe('Expected in the drawer€118.00');
});

it.each([1, 0])('side #1537: the ledger shows Late refunds with its amount only when its count is above 0 (count %i)', (count) => {
  const none = { amountMinor: 0, count: 0 };
  const late = count > 0 ? { amountMinor: 1000, count } : none;
  const terms: DrawerTerms = {
    floatMinor: 10000, cashSales: { amountMinor: 2000, count: 2 }, cashRefunds: none, lateCashRefunds: late,
    paidIn: none, paidOut: none, noSales: 0, otherTenders: {}, sessionSalesMinor: 2000,
    expected: { cash: 12000 - late.amountMinor },
  };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  fireEvent.click(screen.getByTestId('register-panel-expected'));
  const ledger = screen.getByTestId('register-panel-ledger').textContent;
  if (count > 0) expect(ledger).toContain('Late refunds · 1−€10.00');
  else expect(ledger).not.toContain('Late refunds');
  expect(ledger).not.toContain('Cash refunds');
  expect(screen.getByTestId('register-panel-expected').textContent).toBe(`Expected in the drawer${count > 0 ? '€110.00' : '€120.00'}`);
});

const emptyTerm = { amountMinor: 0, count: 0 };
const emptyLedger: DrawerTerms = {
  floatMinor: 10000, cashSales: emptyTerm, cashRefunds: emptyTerm, lateCashRefunds: emptyTerm,
  paidIn: emptyTerm, paidOut: emptyTerm, noSales: 0, otherTenders: {}, sessionSalesMinor: 0, expected: { cash: 10000 },
};

it('RL1: Expected toggles the drawer lines without hiding Other tenders or cards to check', () => {
  const sale = { amountMinor: 1000, count: 1 };
  const terms = { ...emptyLedger, cashSales: sale, otherTenders: { external: sale }, cardsToCheck: sale,
    sessionSalesMinor: 2000, expected: { cash: 11000 } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const expected = screen.getByTestId('register-panel-expected');
  expect(expected.textContent).toBe('Expected in the drawer€110.00');
  expect(screen.queryByTestId('register-panel-ledger-lines')).toBeNull();
  expect(screen.queryByText('Float')).toBeNull();
  expect(screen.getByTestId('register-panel-other-tenders')).toBeTruthy();
  expect(screen.getByTestId('register-panel-cards-to-check')).toBeTruthy();

  expect(expected.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(expected);
  expect(expected.getAttribute('aria-expanded')).toBe('true');
  const lines = screen.getByTestId('register-panel-ledger-lines');
  expect(expected.compareDocumentPosition(lines) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(lines.contains(screen.getByText('Float'))).toBe(true);
  expect(screen.getByTestId('register-panel-other-tenders')).toBeTruthy();
  expect(screen.getByTestId('register-panel-cards-to-check')).toBeTruthy();

  fireEvent.click(expected);
  expect(expected.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByTestId('register-panel-ledger-lines')).toBeNull();
  expect(screen.queryByText('Float')).toBeNull();
});

it('RL2: the Expected toggle has no label of its own, so its name carries the amount', () => {
  const sale = { amountMinor: 1000, count: 1 };
  const terms = { ...emptyLedger, cashSales: sale, otherTenders: { external: sale }, cardsToCheck: sale,
    sessionSalesMinor: 2000, expected: { cash: 11000 } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  expect(screen.getByTestId('register-panel-expected').getAttribute('aria-label')).toBeNull();
  expect(screen.getByTestId('register-panel-expected').textContent).toBe('Expected in the drawer€110.00');
});

const pageTenders = { 'external:stripe': { amountMinor: 1000, count: 1, name: 'Card (Stripe)' } };

it('5 key renders separate till and page lines for the same method without duplicate React keys', () => {
  const terms = { ...emptyLedger, otherTenders: { external: { amountMinor: 500, count: 1 } },
    pageTenders: { external: { amountMinor: 1000, count: 1, name: 'Gateway' } } };
  const error = vi.spyOn(console, 'error');
  try {
    render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
    fireEvent.click(screen.getByTestId('register-panel-other-tenders-toggle'));
    const lines = screen.getByTestId('register-panel-other-tenders-lines');
    expect(lines.children).toHaveLength(2);
    expect(lines.textContent).toBe('Card · 1€5.00Gateway · 1€10.00');
    expect(error).not.toHaveBeenCalled();
  } finally {
    error.mockRestore();
  }
});

it('5 hides page tenders on a blind panel', () => {
  const terms = { ...emptyLedger, pageTenders };
  const view = render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  fireEvent.click(screen.getByTestId('register-panel-other-tenders-toggle'));
  expect(screen.getByText('Card (Stripe) · 1')).toBeTruthy();
  view.rerender(<RegisterSideLedger terms={terms} blind currency="EUR" />);
  expect(screen.queryByTestId('register-panel-other-tenders')).toBeNull();
  expect(screen.queryByText('Card (Stripe) · 1')).toBeNull();
  expect(screen.queryByText('€10.00')).toBeNull();
});

it('7 expands page tenders alone with the gateway count', () => {
  render(<RegisterSideLedger terms={{ ...emptyLedger, pageTenders }} blind={false} currency="EUR" />);
  const toggle = screen.getByTestId('register-panel-other-tenders-toggle');
  expect(toggle.textContent).toBe('Other tenders€10.00');
  expect(screen.queryByTestId('register-panel-other-tenders-lines')).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByTestId('register-panel-other-tenders-lines').textContent).toBe('Card (Stripe) · 1€10.00');
});

it('8 totals card and page tenders in order and omits zero amounts', () => {
  const terms = { ...emptyLedger, otherTenders: { external: { amountMinor: 500, count: 1 } },
    pageTenders: { ...pageTenders, 'external:zero': { amountMinor: 0, count: 2, name: 'Zero' } } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const toggle = screen.getByTestId('register-panel-other-tenders-toggle');
  expect(toggle.textContent).toBe('Other tenders€15.00');
  fireEvent.click(toggle);
  expect(screen.getByTestId('register-panel-other-tenders-lines').textContent).toBe('Card · 1€5.00Card (Stripe) · 1€10.00');
});

it('shows a negative page tender by name and count and lowers Other tenders', () => {
  const terms = { ...emptyLedger, otherTenders: { external: { amountMinor: 500, count: 1 } },
    pageTenders: { 'external:stripe': { amountMinor: -300, count: 1, name: 'Card (Stripe)' } } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const toggle = screen.getByTestId('register-panel-other-tenders-toggle');
  expect(toggle.textContent).toBe('Other tenders€2.00');
  fireEvent.click(toggle);
  expect(screen.getByTestId('register-panel-other-tenders-lines').textContent).toBe('Card · 1€5.00Card (Stripe) · 1-€3.00');
});

it('9 keeps the card line alone without page tenders', () => {
  const terms = { ...emptyLedger, otherTenders: { external: { amountMinor: 500, count: 1 } } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const toggle = screen.getByTestId('register-panel-other-tenders-toggle');
  expect(toggle.textContent).toBe('Other tenders€5.00');
  fireEvent.click(toggle);
  expect(screen.getByTestId('register-panel-other-tenders-lines').textContent).toBe('Card · 1€5.00');
});

it('OT1: Other tenders nets a refunded tender into its total and toggles its lines independently of Expected', () => {
  const terms = { ...emptyLedger, otherTenders: {
    external: { amountMinor: 952, count: 1 }, bacs: { amountMinor: -500, count: 1 },
  } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const toggle = screen.getByTestId('register-panel-other-tenders-toggle');
  expect(toggle.textContent).toBe('Other tenders€4.52');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByTestId('register-panel-other-tenders-lines')).toBeNull();

  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  const lines = screen.getByTestId('register-panel-other-tenders-lines');
  expect(lines.textContent).toContain('Card · 1€9.52');
  expect(lines.textContent).toContain('Bacs · 1-€5.00');
  expect(screen.queryByTestId('register-panel-ledger-lines')).toBeNull();

  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByTestId('register-panel-other-tenders-lines')).toBeNull();
});

it('OT2: a net-negative Other tenders total keeps its sign', () => {
  const terms = { ...emptyLedger, otherTenders: {
    external: { amountMinor: 300, count: 1 }, bacs: { amountMinor: -500, count: 1 },
  } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  expect(screen.getByTestId('register-panel-other-tenders-toggle').textContent).toBe('Other tenders-€2.00');
});

it('ZM1: a method whose net is zero is left out of Other tenders (v2)', () => {
  const terms = { ...emptyLedger, otherTenders: {
    external: { amountMinor: 952, count: 1 }, bacs: { amountMinor: 0, count: 2 },
  } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  const toggle = screen.getByTestId('register-panel-other-tenders-toggle');
  expect(toggle.textContent).toBe('Other tenders€9.52');
  fireEvent.click(toggle);
  expect(screen.getByTestId('register-panel-other-tenders-lines').textContent).toBe('Card · 1€9.52');
});

it('ZM2: Other tenders is not drawn when every method nets to zero', () => {
  const terms = { ...emptyLedger, otherTenders: { bacs: { amountMinor: 0, count: 2 } } };
  render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  expect(screen.queryByTestId('register-panel-other-tenders')).toBeNull();
  expect(screen.queryByTestId('register-panel-other-tenders-toggle')).toBeNull();
});

it('shows card payments to check', () => {
  const terms = { ...emptyLedger, cardsToCheck: { amountMinor: 1250, count: 2 } };
  const view = render(<RegisterSideLedger terms={terms} blind={false} currency="EUR" />);
  expect(screen.getByTestId('register-panel-cards-to-check').textContent).toBe('Card payments to check · 2€12.50');
  view.rerender(<RegisterSideLedger terms={terms} blind currency="EUR" />);
  expect(screen.queryByTestId('register-panel-cards-to-check')).toBeNull();
});

it.each([
  ['dialog', false, 2], ['side', false, 2], ['dialog', true, 2], ['side', true, 2], ['dialog', false, 0], ['side', false, 0],
] as const)('VR1: %s, blind=%s, count=%s shows only one visible owed figure below cards to check', async (presentation, blind, count) => {
  const terms = { ...emptyLedger, cardsToCheck: { count: 1, amountMinor: 700 }, terminalRefundsOwed: { count, amountMinor: count ? 450 : 0 } };
  render(<RegisterHarness db={db}>{(register) => <RegisterPanel register={{ ...register, terms, blind }} currency="EUR" open
    onOpenChange={() => {}} presentation={presentation} />}</RegisterHarness>);
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
  if (blind || !count) expect(screen.queryByTestId('register-panel-terminal-refunds-owed')).toBeNull();
  else {
    const owed = screen.getByTestId('register-panel-terminal-refunds-owed');
    expect(owed.textContent).toBe('Refunds owed · 2€4.50');
    expect(screen.getByTestId('register-panel-cards-to-check').compareDocumentPosition(owed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(screen.queryByTestId(/refund-owed-action/)).toBeNull();
});

it('SC1: side shows the sales count without session sales when terms are null and the cashier is not blind', async () => {
  render(<RegisterHarness db={db}>{(register) => <RegisterPanel register={{ ...register, terms: null, blind: false }}
    currency="EUR" open onOpenChange={() => {}} presentation="side" />}</RegisterHarness>);
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
  expect(screen.getByTestId('register-panel-sales-count')).toBeTruthy();
  expect(screen.queryByTestId('register-panel-session-sales')).toBeNull();
});

it('no card payments to check line when there are none', () => {
  const view = render(<RegisterSideLedger terms={emptyLedger} blind={false} currency="EUR" />);
  expect(screen.queryByTestId('register-panel-cards-to-check')).toBeNull();
  view.rerender(<RegisterSideLedger terms={{ ...emptyLedger, cardsToCheck: emptyTerm }} blind={false} currency="EUR" />);
  expect(screen.queryByTestId('register-panel-cards-to-check')).toBeNull();
});

it('side: lists Other tenders with their count', async () => {
  await db.pos_orders.insert({
    id: 'card-sale', commandId: 'command-card-sale', createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 952, discountMinor: 0, taxMinor: 0,
    totalMinor: 952, customer: null, syncStatus: 'pending', sessionId, cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: [{ id: 'card-payment-0', method: 'external', amountMinor: 952 }],
  });
  await renderSide();
  await waitFor(() => expect(screen.getByTestId('register-panel-other-tenders').textContent).toBe('Other tenders€9.52'));
  fireEvent.click(screen.getByTestId('register-panel-other-tenders-toggle'));
  expect(screen.getByTestId('register-panel-other-tenders').textContent).toBe('Other tenders€9.52Card · 1€9.52');
});

it('side: blind shows a dash in the hero and no ledger, session sales or Other tenders', async () => {
  await seedSideFixture();
  await db.pos_orders.insert({
    id: 'card-sale', commandId: 'command-card-sale', createdAt: '2026-09-20T10:00:00.000Z', updatedAt: '2026-09-20T10:00:00.000Z',
    currency: 'EUR', pricesIncludeTax: false, lines: [], subtotalMinor: 952, discountMinor: 0, taxMinor: 0,
    totalMinor: 952, customer: null, syncStatus: 'pending', sessionId, cashierRef: '7',
    taxRounding: { granularity: 'per_order', mode: 'half_away_from_zero' },
    payments: [{ id: 'card-payment-0', method: 'external', amountMinor: 952 }],
  });
  await renderSide({ onPrintXReport: vi.fn() }, { blind: true });
  expect(screen.getByTestId('register-panel-hero').textContent).toBe('in the drawer—');
  expect(screen.queryByTestId('register-panel-ledger')).toBeNull();
  expect(screen.queryByTestId('register-panel-session-sales')).toBeNull();
  expect(screen.getByTestId('register-panel-sales-count')).toBeTruthy();
  expect(screen.queryByTestId('register-panel-other-tenders')).toBeNull();
  expect(screen.getByTestId('register-panel').textContent).not.toContain('€');
  expect((screen.getByTestId('register-panel-print') as HTMLButtonElement).disabled).toBe(true);
});

it('side: in blind mode Cancel stays enabled and dismisses the panel', async () => {
  const onOpenChange = vi.fn();
  await renderSide({ onPrintXReport: vi.fn(), onOpenChange }, { blind: true });
  const cancel = screen.getByTestId('register-panel-cancel') as HTMLButtonElement;
  expect(cancel.disabled).toBe(false);
  fireEvent.click(cancel);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

it('side: the wide footer reads Cancel, Print X-report, Close register, and Cancel closes the panel', async () => {
  const onOpenChange = vi.fn();
  const startCounting = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel register={{ ...register, actions: { ...register.actions, startCounting: () => {
          startCounting();
          return register.actions.startCounting();
        } } }} currency="EUR" open presentation="side" onOpenChange={onOpenChange} onPrintXReport={vi.fn()} />
      )}
    </RegisterHarness>,
  );
  const footer = within(await screen.findByTestId('register-panel-footer'));
  const cancel = footer.getByRole('button', { name: 'Cancel' });
  const print = footer.getByTestId('register-panel-print');
  const close = footer.getByRole('button', { name: 'Close register' });
  expect(cancel.compareDocumentPosition(print)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(print.compareDocumentPosition(close)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(print.querySelector('svg')?.compareDocumentPosition(within(print).getByText('Print X-report'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(footer.getByTestId('register-panel-cancel'));
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(startCounting).not.toHaveBeenCalled();
  const [row] = await db.register_sessions.find({ selector: { id: sessionId } }).exec();
  expect(row?.status).toBe('open');
});

it('side: on a phone the footer stacks Close register, Print X-report, Cancel', async () => {
  Object.assign(dimensions, { width: 390, height: 844 });
  await renderSide({ onPrintXReport: vi.fn() });
  const footer = within(screen.getByTestId('register-panel-footer'));
  const close = footer.getByTestId('register-panel-close');
  const print = footer.getByTestId('register-panel-print');
  const cancel = footer.getByTestId('register-panel-cancel');
  expect(close.compareDocumentPosition(print)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(print.compareDocumentPosition(cancel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('side: a landscape phone (844x390) stacks the footer as on a phone', async () => {
  Object.assign(dimensions, { width: 844, height: 390 });
  setInnerHeight(390);
  await renderSide({ onPrintXReport: vi.fn() });
  const footer = within(screen.getByTestId('register-panel-footer'));
  const close = footer.getByTestId('register-panel-close');
  const print = footer.getByTestId('register-panel-print');
  const cancel = footer.getByTestId('register-panel-cancel');
  expect(close.compareDocumentPosition(print)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(print.compareDocumentPosition(cancel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('side: an on-screen keyboard (visual 1024x300, layout 768 tall) keeps the wide footer', async () => {
  Object.assign(dimensions, { width: 1024, height: 300 });
  setInnerHeight(768);
  await renderSide({ onPrintXReport: vi.fn() });
  const footer = within(screen.getByTestId('register-panel-footer'));
  const cancel = footer.getByTestId('register-panel-cancel');
  const print = footer.getByTestId('register-panel-print');
  const close = footer.getByTestId('register-panel-close');
  expect(cancel.compareDocumentPosition(print)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(print.compareDocumentPosition(close)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it('the Paid in, Paid out and No sale tiles show an icon above their label', async () => {
  await renderPanel();
  const drawings = ['Paid in', 'Paid out', 'No sale'].map((label) => {
    const tile = screen.getByTestId(`register-panel-${label.toLowerCase().replace(' ', '-')}`);
    const svg = tile.querySelector('svg');
    expect(svg?.compareDocumentPosition(within(tile).getByText(label))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    return svg?.innerHTML;
  });
  expect(drawings[0]).not.toBe(drawings[1]);
  expect(drawings[2]).not.toBe(drawings[0]);
  expect(drawings[2]).not.toBe(drawings[1]);
});

it("the Paid in, Paid out and No sale tile icons are v2's 18 px Icon default (v2 register-panel.tsx:416-420)", async () => {
  await renderPanel();
  for (const label of ['Paid in', 'Paid out', 'No sale']) {
    const tile = screen.getByTestId(`register-panel-${label.toLowerCase().replace(' ', '-')}`);
    const svg = tile.querySelector('svg');
    expect(svg?.getAttribute('width')).toBe('18');
    expect(svg?.getAttribute('height')).toBe('18');
  }
});

it('side: Print X-report calls onPrintXReport, and a rejection says printing failed', async () => {
  const onPrintXReport = vi.fn(async () => {});
  await renderSide({ onPrintXReport });
  fireEvent.click(screen.getByTestId('register-panel-print'));
  await waitFor(() => expect(onPrintXReport).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('register-panel-print-error')).toBeNull();
  cleanup();
  let reject: (error: Error) => void = () => {};
  const failing = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
  await renderSide({ onPrintXReport: failing });
  fireEvent.click(screen.getByTestId('register-panel-print'));
  await waitFor(() => expect((screen.getByTestId('register-panel-print') as HTMLButtonElement).disabled).toBe(true));
  await act(async () => reject(new Error('offline')));
  await waitFor(() => expect(screen.getByTestId('register-panel-print-error').textContent).toBe('Printing failed. Try again.'));
  expect((screen.getByTestId('register-panel-print') as HTMLButtonElement).disabled).toBe(false);
});

it('side: without onPrintXReport there is no Print X-report button', async () => {
  await renderSide();
  expect(screen.queryByTestId('register-panel-print')).toBeNull();
});

it('side: an overdue session keeps the plain Close register label, the hook giving no close time', async () => {
  await backdateSession(db, sessionId);
  let overdue = false;
  render(
    <RegisterHarness db={db} overrides={{ expectedCloseTime: '00:00' }}>
      {(register) => {
        overdue = register.overdue;
        return <RegisterPanel register={register} currency="EUR" open onOpenChange={() => {}} presentation="side" />;
      }}
    </RegisterHarness>,
  );
  await waitFor(() => expect(overdue).toBe(true));
  expect(screen.getByTestId('register-panel-close').textContent).toBe('Close register');
});

it('side: the header line holds the store, open since, the age and the opener', async () => {
  const [row] = await db.register_sessions.find({ selector: { id: sessionId } }).exec();
  const opened = new Date(row!.opened_at_gmt);
  const time = `${String(opened.getUTCHours()).padStart(2, '0')}:${String(opened.getUTCMinutes()).padStart(2, '0')}`;
  await renderSide({ storeName: 'Main Street', now: () => new Date(opened.getTime() + 75 * 60_000) });
  expect(screen.getByTestId('register-panel-title').textContent).toBe('Front');
  expect(screen.getByTestId('register-panel-description').textContent).toBe(`Main Street · open since ${time} · 1 h 15 m · Cashier`);
});

it('side: openedBy names the opener in the header and adds the opened-by line', async () => {
  const [row] = await db.register_sessions.find({ selector: { id: sessionId } }).exec();
  const opened = new Date(row!.opened_at_gmt);
  const time = `${String(opened.getUTCHours()).padStart(2, '0')}:${String(opened.getUTCMinutes()).padStart(2, '0')}`;
  await renderSide({
    storeName: 'Main Street', now: () => new Date(opened.getTime() + 75 * 60_000), openedBy: { name: 'Ada Lovelace' },
  });
  expect(screen.getByTestId('register-panel-description').textContent).toBe(`Main Street · open since ${time} · 1 h 15 m · Ada Lovelace`);
  expect(screen.getByTestId('register-panel-opened-by').textContent).toBe(`opened ${time} byAL`);
  expect(screen.getByTestId('register-panel-opener-avatar').getAttribute('aria-label')).toBe('Ada Lovelace');
});

it('side: without openedBy there is no opened-by line', async () => {
  await renderSide();
  expect(screen.queryByTestId('register-panel-opened-by')).toBeNull();
});

// `describeSession` alone: the age at the hour boundary, and a closed session's age to its close.
// Times are local wall-clock values, as the header shows them.
const at = (hours: number, minutes: number) => new Date(2026, 9, 20, hours, minutes);
const englishT = () => renderHook(() => useT()).result.current;
const headerSession = (fields: Partial<RegisterSession>) =>
  ({ status: 'open', opened_at_gmt: at(9, 0).toISOString(), ...fields }) as RegisterSession;

it('ageText clamps negative ages to zero and switches to hours at 60 minutes', () => {
  const t = englishT();
  expect(ageText(t, 60_000, 0)).toBe('0 m');
  expect(ageText(t, 0, 59 * 60_000)).toBe('59 m');
  expect(ageText(t, 0, 60 * 60_000)).toBe('1 h 0 m');
});

it('side: an open session exactly 60 minutes old reads 1 h 0 m', () => {
  expect(describeSession(englishT(), headerSession({}), undefined, at(10, 0))).toBe('open since 09:00 · 1 h 0 m · Cashier');
});

it('side: an open session 59 minutes old reads 59 m', () => {
  expect(describeSession(englishT(), headerSession({}), undefined, at(9, 59))).toBe('open since 09:00 · 59 m · Cashier');
});

it('side: a closed session reads its close time and its age to the close, not to now', () => {
  const closed = headerSession({ status: 'closed', closed_at_gmt: at(10, 30).toISOString() });
  expect(describeSession(englishT(), closed, undefined, at(15, 0))).toBe('closed 10:30 · 1 h 30 m · Cashier');
});

it('side: describeSession names the opener when given one', () => {
  expect(describeSession(englishT(), headerSession({}), undefined, at(10, 0), 'Ada')).toBe('open since 09:00 · 1 h 0 m · Ada');
});

it('side: renders a right-hand sheet, its footer outside the scrolling body', async () => {
  contentClasses.length = 0;
  await renderSide({ onPrintXReport: vi.fn() });
  const sheet = contentClasses.at(-1) ?? '';
  expect(sheet).toContain('right-0');
  expect(sheet).toContain('h-full');
  expect(sheet).not.toContain('translate');
  const body = screen.getByTestId('register-panel-body');
  expect(body.contains(screen.getByTestId('register-panel-close'))).toBe(false);
  expect(screen.getByTestId('register-panel-footer').contains(screen.getByTestId('register-panel-print'))).toBe(true);
});

// v2 register.jpg: content 16 px in, the footer rule the full sheet width, the ✕ a 44 px corner target.
it('side E1: the side sheet sets its own insets, not the shared p-6', async () => {
  contentClasses.length = 0;
  await renderSide();
  const sheet = (contentClasses.at(-1) ?? '').split(/\s+/);
  expect(sheet).toEqual(expect.arrayContaining(['p-0', 'gap-0']));
  expect(sheet).not.toContain('p-6');
  expect(String(scrollProps.get('register-panel-body')?.contentContainerClassName).split(/\s+/)).toEqual(expect.arrayContaining(['px-4', 'pb-4']));
  const header = renderedClasses(screen.getByTestId('register-panel-dismiss').parentElement!);
  expect(header).toEqual(expect.arrayContaining(['relative', 'pl-4', 'pr-14']));
});

it('side E2: the ✕ is a 44 px corner target', async () => {
  await renderSide();
  expect(renderedClasses(screen.getByTestId('register-panel-dismiss'))).toEqual(expect.arrayContaining(['absolute', 'right-1', 'top-1', 'h-11', 'w-11']));
});

it('CC3: centred keeps its insets and places the 44 px close button in the corner directly after the title', async () => {
  contentClasses.length = 0;
  await renderPanel();
  expect((contentClasses.at(-1) ?? '').split(/\s+/)).not.toContain('p-0');
  const close = screen.getByTestId('register-panel-dismiss');
  const classes = renderedClasses(close);
  expect(classes).toEqual(expect.arrayContaining(['absolute', 'right-1', 'top-3', 'h-11', 'w-11']));
  expect(classes).not.toContain('h-8');
  expect(classes).not.toContain('w-8');
  expect(close.parentElement).toBe(screen.getByTestId('register-panel'));
  expect(screen.getByTestId('register-panel-amount').nextElementSibling).toBe(close);
  expect(String(scrollProps.get('register-panel-body')?.contentContainerClassName)).toBe('gap-3');
});

it('the default presentation renders no side-sheet hero', async () => {
  await seedSideFixture();
  await renderPanel();
  expect(screen.queryByTestId('register-panel-hero')).toBeNull();
  expect(screen.queryByTestId('register-panel-ledger')).toBeNull();
});

it("movementReasons replaces the chips for that type, and the chip's label records as the reason", async () => {
  const chipIds = () =>
    Array.from(screen.getByTestId('movement-reason-chips').querySelectorAll('[data-testid^="movement-reason-"]')).map((el) =>
      el.getAttribute('data-testid'),
    );
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={() => {}}
          movementReasons={{ paid_in: ['Till top-up'] }} />
      )}
    </RegisterHarness>,
  );
  await waitFor(() => expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy());
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  expect(chipIds()).toEqual(['movement-reason-till-top-up', 'movement-reason-other']);
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '5' } });
  fireEvent.click(screen.getByTestId('movement-reason-till-top-up'));
  fireEvent.click(confirmButton());
  await waitFor(async () =>
    expect((await db.cash_movements.find({ selector: { type: 'paid_in' } }).exec()).map((r) => r.reason)).toContain('Till top-up'),
  );
  await waitFor(() => expect(screen.queryByTestId('movement-sheet')).toBeNull());
  fireEvent.click(screen.getByTestId('register-panel-paid-out'));
  expect(chipIds()[0]).toBe('movement-reason-supplier');
});

it('K11: movementKeypad shows the Paid in keypad', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} movementKeypad />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  expect(screen.getByTestId('movement-keypad')).toBeTruthy();
});

it('K12: Paid in has no keypad by default', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  expect(screen.getByTestId('movement-amount')).toBeTruthy();
  expect(screen.queryByTestId('movement-keypad')).toBeNull();
});

it('K13: a recorded no sale calls onOpenDrawer once', async () => {
  const onOpenDrawer = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  await screen.findByTestId('register-panel-paid-in');
  fireEvent.click(screen.getByTestId('register-panel-no-sale'));
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Wrong change' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(1));
});

it('K14: a paid in does not call onOpenDrawer', async () => {
  const onOpenDrawer = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '20' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Till top-up' } });
  fireEvent.click(confirmButton());
  await waitFor(async () => {
    const rows = await db.cash_movements.find({ selector: { type: 'paid_in' } }).exec();
    expect(rows).toHaveLength(1);
  });
  expect(onOpenDrawer).not.toHaveBeenCalled();
});

async function writeLastClosure(cash: number) {
  const closed = await closeSession(db.register_sessions, sessionId, { counted: { cash } });
  await writeClosure({
    closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: cash,
    otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
  });
  return (await db.closures.find().exec())[0]!.toJSON();
}

it('formats the last closure date in the app language', async () => {
  const closure = await writeLastClosure(10000);
  const closedAt = '2026-09-11T09:30:00Z';
  await db.closures.findOne(closure.id).incrementalPatch({ closed_at: closedAt });
  render(
    <I18nProvider locale="de">
      <RegisterHarness db={db}>
        {(register) => <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} />}
      </RegisterHarness>
    </I18nProvider>,
  );
  const date = new Date(closedAt);
  const options = { day: 'numeric', month: 'short' } as const;
  const shown = (await screen.findByTestId('register-panel-last-closure-detail')).textContent?.split(' · ')[1];
  expect(shown).toBe(new Intl.DateTimeFormat('de', options).format(date));
  expect(shown).not.toBe(new Intl.DateTimeFormat('en', options).format(date));
});

it("LC1 shows the last closure's number, date, count and Exact", async () => {
  const c = await writeLastClosure(10000);
  expect(c.variance.cash, JSON.stringify({ expected: c.expected, variance: c.variance })).toBe(0);
  await renderPanel();
  const detail = (await screen.findByTestId('register-panel-last-closure-detail')).textContent;
  expect(detail).toContain(`Closure ${c.number}`);
  expect(detail).toContain(new Date(c.closed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }));
  expect(detail).toContain('100.00');
  expect(detail).toContain('Exact');
  expect(detail).not.toMatch(/Short|Over/);
  expect(screen.getByTestId('register-panel-last-closure').textContent).toContain('Last closure');
});

it("LC1b the last closure detail takes the locale's separator", async () => {
  const c = await writeLastClosure(10000);
  render(
    <I18nProvider locale="en" resources={{ en: { 'common.detail_separator': ' / ' } }}>
      <RegisterHarness db={db}>
        {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={() => {}} />}
      </RegisterHarness>
    </I18nProvider>,
  );
  const detail = (await screen.findByTestId('register-panel-last-closure-detail')).textContent;
  expect(detail).toBe([
    `Closure ${c.number}`, new Date(c.closed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }), '€100.00', 'Exact',
  ].join(' / '));
});

it('LC2 says Short when the count was under', async () => {
  const c = await writeLastClosure(9500);
  expect(c.variance.cash).toBeLessThan(0);
  await renderPanel();
  const detail = (await screen.findByTestId('register-panel-last-closure-detail')).textContent;
  expect(detail).toContain('95.00');
  expect(detail).toContain('Short');
});

it('LC3 says Over when the count was over', async () => {
  const c = await writeLastClosure(10500);
  expect(c.variance.cash).toBeGreaterThan(0);
  await renderPanel();
  const detail = (await screen.findByTestId('register-panel-last-closure-detail')).textContent;
  expect(detail).toContain('105.00');
  expect(detail).toContain('Over');
});

it('LC4 blind shows the number and date but no count or word', async () => {
  const c = await writeLastClosure(9500);
  await renderPanel({ blind: true });
  const detail = (await screen.findByTestId('register-panel-last-closure-detail')).textContent;
  expect(detail).toContain(`Closure ${c.number}`);
  expect(detail).toContain(new Date(c.closed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }));
  expect(detail).not.toContain('95.00');
  expect(detail).not.toMatch(/Short|Over|Exact/);
  expect(detail).toBe([`Closure ${c.number}`, new Date(c.closed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })].join(' · '));
});

it('LC5 keeps the previous closure while a new session is open', async () => {
  const c = await writeLastClosure(10000);
  await seedSession(db);
  await renderPanel();
  await waitFor(() => expect(screen.getByTestId('register-panel-close').getAttribute('aria-disabled')).not.toBe('true'));
  expect((await screen.findByTestId('register-panel-last-closure-detail')).textContent).toContain(`Closure ${c.number}`);
});

it('LC6 shows no last-closure row before any closure', async () => {
  await renderPanel();
  await screen.findByTestId('register-panel-body');
  expect(screen.queryByTestId('register-panel-last-closure')).toBeNull();
});

it('MI5: movementInline shows Paid in as a step inside the panel body, and Back returns', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={vi.fn()} movementInline />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  expect(within(screen.getByTestId('register-panel-body')).getByTestId('movement-sheet')).toBeTruthy();
  expect(screen.queryByTestId('register-panel-paid-out')).toBeNull();
  expect(screen.queryByTestId('register-panel-sales-count')).toBeNull();
  expect(screen.getByTestId('register-panel-dismiss')).toBeTruthy();
  fireEvent.click(screen.getByTestId('movement-back'));
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
  expect(screen.getByTestId('register-panel-paid-out')).toBeTruthy();
  expect(screen.getByTestId('register-panel-sales-count')).toBeTruthy();
});

it('MI6: side presentation hides the footer during the step and records the movement', async () => {
  await renderSide({ movementInline: true });
  expect(screen.getByTestId('register-panel-footer')).toBeTruthy();
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  expect(screen.queryByTestId('register-panel-footer')).toBeNull();
  expect(within(screen.getByTestId('register-panel-body')).getByTestId('movement-sheet')).toBeTruthy();
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '5' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Change' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(screen.queryByTestId('movement-sheet')).toBeNull());
  expect(screen.getByTestId('register-panel-footer')).toBeTruthy();
  expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy();
  expect(await db.cash_movements.find({ selector: { type: 'paid_in', reason: 'Change', amountMinor: 500 } }).exec()).toHaveLength(1);
});

it('MI7: without movementInline the movement opens over the panel body, which stays drawn', async () => {
  await renderPanel();
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  expect(screen.queryByTestId('movement-back')).toBeNull();
  expect(screen.getByTestId('register-panel-paid-out')).toBeTruthy();
  expect(screen.getByTestId('register-panel-sales-count')).toBeTruthy();
});

it('MI9: closing the panel mid-step and reopening it shows the overview, not the step', async () => {
  const ui = (open: boolean) => (
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open={open} onOpenChange={vi.fn()} movementInline />}
    </RegisterHarness>
  );
  const { rerender } = render(ui(true));
  fireEvent.click(await screen.findByTestId('register-panel-paid-out'));
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  rerender(ui(false));
  rerender(ui(true));
  expect(await screen.findByTestId('register-panel-paid-in')).toBeTruthy();
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
});

it('MI10: an inline no sale calls onOpenDrawer once and returns to the panel', async () => {
  const onOpenDrawer = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={vi.fn()} movementInline onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-no-sale'));
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Wrong change' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByTestId('movement-sheet')).toBeNull());
  expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy();
});

it('MI11: the inline step uses movementReasons and movementKeypad', async () => {
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={vi.fn()} movementInline movementKeypad movementReasons={{ paid_in: ['Till top-up'] }} />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  const body = within(screen.getByTestId('register-panel-body'));
  expect(body.getByTestId('movement-keypad')).toBeTruthy();
  expect(body.getByTestId('movement-reason-till-top-up')).toBeTruthy();
});

it('K1: with movementInline, Escape closes the Paid in step and leaves the panel open', async () => {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={onOpenChange} movementInline />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
  expect(screen.getByTestId('register-panel')).toBeTruthy();
  expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

it('K2: with movementInline and no step showing, Escape dismisses the panel', async () => {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={onOpenChange} movementInline />}
    </RegisterHarness>,
  );
  await screen.findByTestId('register-panel-paid-in');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('K3: without movementInline, Escape closes the movement dialog and not the panel', async () => {
  const onOpenChange = vi.fn();
  await renderPanel(undefined, onOpenChange);
  fireEvent.click(screen.getByTestId('register-panel-paid-in'));
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
  expect(screen.getByTestId('register-panel')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

it("K4: the panel body keeps taps 'handled' while the native keyboard is up", async () => {
  await renderPanel();
  expect(scrollProps.get('register-panel-body')?.keyboardShouldPersistTaps).toBe('handled');
});

it('K5: with movementInline, Escape in the amount field closes the step and leaves the panel open', async () => {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" registerName="Front" open onOpenChange={onOpenChange} movementInline />}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  // react-native-web's TextInput reports keydown as onKeyPress and stops it there, so it never reaches document.
  fireEvent.keyDown(screen.getByTestId('movement-amount'), { key: 'Escape' });
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
  expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

it('K6: with movementInline, Escape in the amount field while recording keeps the step', async () => {
  const onOpenChange = vi.fn();
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel
          register={{ ...register, actions: { ...register.actions, recordMovement: () => new Promise<never>(() => {}) } }}
          currency="EUR" registerName="Front" open onOpenChange={onOpenChange} movementInline
        />
      )}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '5' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Float top-up' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect((screen.getByTestId('movement-back') as HTMLButtonElement).disabled).toBe(true));
  fireEvent.keyDown(screen.getByTestId('movement-amount'), { key: 'Escape' });
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

it('K7: with movementInline, Escape outside a field while recording keeps the step, and works again after a failure', async () => {
  const onOpenChange = vi.fn();
  let reject: (error: Error) => void = () => {};
  const recordMovement = () => new Promise<never>((_, fail) => { reject = fail; });
  render(
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel
          register={{ ...register, actions: { ...register.actions, recordMovement } }}
          currency="EUR" registerName="Front" open onOpenChange={onOpenChange} movementInline
        />
      )}
    </RegisterHarness>,
  );
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '5' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Float top-up' } });
  fireEvent.click(confirmButton());
  await waitFor(() => expect((screen.getByTestId('movement-back') as HTMLButtonElement).disabled).toBe(true));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);

  await act(async () => reject(new Error('offline')));
  await waitFor(() => expect((screen.getByTestId('movement-back') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
  expect(screen.getByTestId('register-panel-paid-in')).toBeTruthy();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});

it('K8: with movementInline, a first recording that fails after the panel was reopened leaves a second recording guarded', async () => {
  const rejects: ((error: Error) => void)[] = [];
  const recordMovement = () => new Promise<never>((_, reject) => { rejects.push(reject); });
  const ui = (open: boolean) => (
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel
          register={{ ...register, actions: { ...register.actions, recordMovement } }}
          currency="EUR" registerName="Front" open={open} onOpenChange={vi.fn()} movementInline
        />
      )}
    </RegisterHarness>
  );
  const { rerender } = render(ui(true));
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '5' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Float top-up' } });
  fireEvent.click(confirmButton());
  expect(rejects).toHaveLength(1);

  rerender(ui(false));
  rerender(ui(true));
  fireEvent.click(await screen.findByTestId('register-panel-paid-in'));
  fireEvent.change(screen.getByTestId('movement-amount'), { target: { value: '10' } });
  fireEvent.change(screen.getByTestId('movement-reason'), { target: { value: 'Float top-up' } });
  fireEvent.click(confirmButton());
  expect(rejects).toHaveLength(2);

  await act(async () => rejects[0](new Error('offline')));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();

  await act(async () => rejects[1](new Error('offline')));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByTestId('movement-sheet')).toBeNull();
});

it('PD1: the movement dialog stays open on drawer failure and closes after retry', async () => {
  const onOpenDrawer = vi.fn().mockRejectedValueOnce(new Error('Printer offline')).mockResolvedValueOnce(undefined);
  const ui = (
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(ui);
  fireEvent.click(await screen.findByTestId('register-panel-no-sale'));
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  expect(await screen.findByTestId('movement-drawer-error')).toBeTruthy();
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  // The refusal is drawn when the drawer answers, outside act, so the new press handler can still be
  // waiting for its passive effect, and a press would run the one from before it (#3338). React
  // flushes pending effects before it renders again, so the rerender puts the new handler in.
  rerender(ui);
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByTestId('movement-sheet')).toBeNull());
  const rows = await db.cash_movements.find().exec();
  expect(rows.filter((row) => row.type === 'no_sale')).toHaveLength(1);
});

it('PD2: the inline step stays open on drawer failure and restores the panel buttons after retry', async () => {
  const onOpenDrawer = vi.fn().mockRejectedValueOnce(new Error('Printer offline')).mockResolvedValueOnce(undefined);
  const ui = (
    <RegisterHarness db={db}>
      {(register) => <RegisterPanel register={register} currency="EUR" open onOpenChange={vi.fn()} movementInline onOpenDrawer={onOpenDrawer} />}
    </RegisterHarness>
  );
  const { rerender } = render(ui);
  fireEvent.click(await screen.findByTestId('register-panel-no-sale'));
  fireEvent.click(screen.getByTestId('movement-reason-change'));
  fireEvent.click(confirmButton());
  expect(await screen.findByTestId('movement-drawer-error')).toBeTruthy();
  expect(screen.getByTestId('movement-sheet')).toBeTruthy();
  rerender(ui); // the new press handler is in place (#3338)
  fireEvent.click(confirmButton());
  await waitFor(() => expect(onOpenDrawer).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByTestId('movement-sheet')).toBeNull());
  for (const id of ['register-panel-paid-in', 'register-panel-paid-out', 'register-panel-no-sale']) {
    expect(screen.getByTestId(id)).toBeTruthy();
  }
  const rows = await db.cash_movements.find().exec();
  expect(rows.filter((row) => row.type === 'no_sale')).toHaveLength(1);
});

// #3523 item 5: a refusal goes with the next action or with the panel. The session is real, the actions are faked.
const refuse = (text: string) => () => Promise.reject(new Error(text));
const pressClose = () => act(async () => { fireEvent.click(screen.getByTestId('register-panel-close')); });
const pressUndo = (id: string) => act(async () => { fireEvent.click(screen.getByTestId(`movement-void-${id}`)); });

/** The panel with `voidMovement` and `startCounting` faked and its movements listed; `setOpen` rerenders the same mounted panel. */
async function renderRefusals(fakes: { startCounting?: () => Promise<never>; voidMovement?: (id: string) => Promise<never> }) {
  const ui = (open: boolean) => (
    <RegisterHarness db={db}>
      {(register) => (
        <RegisterPanel register={{ ...register, actions: { ...register.actions, ...fakes } }}
          currency="EUR" registerName="Front" open={open} onOpenChange={() => {}} />
      )}
    </RegisterHarness>
  );
  const { rerender } = render(ui(true));
  await waitFor(() => expect((screen.getByTestId('register-panel-close') as HTMLButtonElement).disabled).toBe(false));
  await act(async () => { fireEvent.click(screen.getByTestId('register-panel-movements')); });
  for (const row of await db.cash_movements.find().exec()) await screen.findByTestId(`movement-void-${row.id}`);
  await act(async () => {}); // RNW applies a press config in an effect (#1439).
  return async (open: boolean) => {
    await act(async () => rerender(ui(open)));
    expect(!!screen.queryByTestId('register-panel-close')).toBe(open);
  };
}

it('(RP3) an accepted press on Close register removes the refusal of the press before it', async () => {
  const startCounting = vi.fn().mockImplementationOnce(refuse('Finish first')).mockImplementation(() => Promise.resolve());
  const onOpenChange = await renderClosePress(startCounting);
  await pressClose();
  expect(screen.getByText('Finish first')).toBeTruthy();
  await pressClose();
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(screen.queryByText('Finish first')).toBeNull();
});

it('(RP4) the refusal is gone from the next press on, while that press still runs', async () => {
  const startCounting = vi.fn().mockImplementationOnce(refuse('Finish first')).mockImplementation(() => new Promise<never>(() => {}));
  const onOpenChange = await renderClosePress(startCounting);
  await pressClose();
  expect(screen.getByText('Finish first')).toBeTruthy();
  await pressClose();
  expect(startCounting).toHaveBeenCalledTimes(2);
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.queryByText('Finish first')).toBeNull();
});

it('(RP5) a second refusal with another text replaces the first', async () => {
  const startCounting = vi.fn().mockImplementationOnce(refuse('Finish first')).mockImplementation(refuse('Still paying'));
  await renderClosePress(startCounting);
  await pressClose();
  expect(screen.getByText('Finish first')).toBeTruthy();
  await pressClose();
  expect(screen.getByText('Still paying')).toBeTruthy();
  expect(screen.queryByText('Finish first')).toBeNull();
});

it('(RP6) closing the panel drops its refusal, so the next opening shows none', async () => {
  const setOpen = await renderRefusals({ startCounting: refuse('Finish first') });
  await pressClose();
  expect(screen.getByText('Finish first')).toBeTruthy();
  await setOpen(false);
  await setOpen(true);
  expect(screen.queryByText('Finish first')).toBeNull();
});

it('(RP7) an Undo refused while the panel is open says why', async () => {
  const [milk] = await db.cash_movements.find().exec();
  const voidMovement = vi.fn(refuse('Undo refused'));
  await renderRefusals({ voidMovement });
  await pressUndo(milk.id);
  expect(voidMovement).toHaveBeenCalledExactlyOnceWith(milk.id);
  expect(screen.getByText('Undo refused')).toBeTruthy();
});

it('(RP8) an Undo refused after the panel closed says why at the next opening', async () => {
  const [milk] = await db.cash_movements.find().exec();
  let fail!: (error: Error) => void;
  const setOpen = await renderRefusals({ voidMovement: () => new Promise<never>((_, reject) => { fail = reject; }) });
  await pressUndo(milk.id);
  await setOpen(false);
  await act(async () => { fail(new Error('Undo refused')); });
  await setOpen(true);
  expect(screen.getByText('Undo refused')).toBeTruthy();
});

it.each(['dialog', 'side'] as const)('(RP9) %s: Close register while the count already runs only closes the panel', async (presentation) => {
  await db.register_sessions.findOne(sessionId).incrementalPatch({ status: 'counting' });
  const startCounting = vi.fn(refuse('invalid_session_transition:counting->counting'));
  const onOpenChange = await renderClosePress(startCounting, presentation);
  expect((screen.getByTestId('register-panel-paid-in') as HTMLButtonElement).disabled).toBe(true); // the panel has the counting session
  await pressClose();
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(startCounting).not.toHaveBeenCalled();
  expect(screen.queryByText(/invalid_session_transition/)).toBeNull();
});

it('(RP10) Close register on an open session starts the count, then closes the panel', async () => {
  const startCounting = vi.fn().mockImplementation(() => Promise.resolve());
  const onOpenChange = await renderClosePress(startCounting);
  await pressClose();
  expect(startCounting).toHaveBeenCalledTimes(1);
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  expect(startCounting.mock.invocationCallOrder[0]).toBeLessThan(onOpenChange.mock.invocationCallOrder[0]!);
});

it('(RP11) an Undo accepted after another was refused leaves that refusal shown', async () => {
  await seedMovement(db, sessionId, 'paid_in', 500, 'Change');
  const [a, b] = await db.cash_movements.find().exec();
  const settle: Record<string, { accept: (value: never) => void; fail: (error: Error) => void }> = {};
  await renderRefusals({ voidMovement: (id) => new Promise<never>((accept, fail) => { settle[id] = { accept, fail }; }) });
  await pressUndo(a.id);
  await pressUndo(b.id);
  await act(async () => { settle[a.id].fail(new Error('Undo refused')); });
  expect(screen.getByText('Undo refused')).toBeTruthy();
  await act(async () => { settle[b.id].accept(undefined as never); });
  expect(screen.getByText('Undo refused')).toBeTruthy();
});
