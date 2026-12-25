import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import {
  closeSession, createOrderBuilder, EARLIER_CASH_UNPROVEN, orderDraftSchema, useParkedSales, useRegisterSession,
  uuidv7, writeClosure, writeOrderDraft, type ParkedOrderSummary,
} from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import { ParkedSales, type ParkedSalesProps } from '../sale/parked-sales';
import { createRegisterDb, registerOptions, seedSession } from './register-harness';

const sale = { order: { lineItems: [{}] }, park: vi.fn(), resume: vi.fn() } as unknown as ParkedSalesProps['sale'];
const rows: ParkedOrderSummary[] = ['a', 'b'].map(id => ({
  id, parkedAt: '2026-12-17T10:00:00.000Z', itemCount: 1, totalMinor: 1250, source: 'local',
}));
const question = { amountMinor: 400, alreadyGivenBackMinor: 0 };
const given = { answer: 'given_back', amountMinor: 400 };
const get = (id: string) => screen.getByTestId(`parked-${id}`);
const click = (id: string) => fireEvent.click(get(id));
const confirm = 'discard-confirm-a';
const cancel = 'discard-cancel-a';
const back = 'cash-given-back-a';
const kept = 'cash-kept-a';
const disabled = (id: string) => (get(id) as HTMLButtonElement).disabled;
afterEach(cleanup);

function setup(french = false) {
  const discardCash = vi.fn<NonNullable<ParkedSalesProps['discardCash']>>().mockResolvedValue(question);
  const onDiscard = vi.fn<ParkedSalesProps['onDiscard']>().mockResolvedValue(undefined);
  const panel = (open: boolean, parked = rows) => (
    <I18nProvider locale={french ? 'fr' : 'en'} resources={{ fr: { 'pos_sale.earlier_cash_unproven': 'Espèces non vérifiées.' } }}>
      <ParkedSales sale={sale} parked={parked} currency="EUR" open={open} onOpenChange={show}
        discardCash={discardCash} onDiscard={onDiscard} />
      <PortalHost />
    </I18nProvider>
  );
  function show(open: boolean, parked = rows) { view.rerender(panel(open, parked)); }
  const view = render(panel(true));
  return { discardCash, onDiscard, show };
}

async function ask(id = 'a') {
  click(`discard-${id}`);
  await screen.findByTestId(`parked-discard-confirm-${id}`);
}
function unanswered(id = 'a') {
  expect(get(`cash-given-back-${id}`).getAttribute('aria-checked')).toBe('false');
  expect(get(`cash-kept-${id}`).getAttribute('aria-checked')).toBe('false');
  expect(disabled(`discard-confirm-${id}`)).toBe(true);
}

it('K2: null confirms with just the id', async () => {
  const { discardCash, onDiscard } = setup();
  discardCash.mockResolvedValue(null);
  await ask();
  expect(discardCash.mock.calls).toEqual([['a']]);
  expect(screen.queryByRole('radio')).toBeNull();
  click(confirm);
  await screen.findByTestId('parked-discard-a');
  expect(onDiscard.mock.calls).toEqual([['a']]);
});

it('K3: shows the amount and requires an explicit answer', async () => {
  const { onDiscard } = setup();
  await ask();
  const prompt = 'This sale holds €4.00 in cash. Was it given back to the customer?';
  expect(screen.getByText(prompt)).toBeTruthy();
  expect(get('cash-a').getAttribute('aria-label')).toBe(prompt);
  expect(screen.getByText('The till no longer expects it in the drawer.')).toBeTruthy();
  expect(screen.getByText('It stays in the drawer. Nothing is recorded as given back.')).toBeTruthy();
  unanswered();
  click(confirm);
  expect(onDiscard).not.toHaveBeenCalled();
});

it.each([
  [back, 'Given back', 'given_back'], [kept, 'Kept', 'kept'],
] as const)('K4: %s by radio and label', async (radio, label, answer) => {
  const { onDiscard } = setup();
  for (const byLabel of [false, true]) {
    await ask();
    click(radio === back ? kept : back);
    fireEvent.click(byLabel ? screen.getByText(label) : get(radio));
    expect(get(radio).getAttribute('aria-checked')).toBe('true');
    click(confirm);
    await screen.findByTestId('parked-discard-a');
  }
  expect(onDiscard.mock.calls).toEqual([['a', { answer, amountMinor: 400 }], ['a', { answer, amountMinor: 400 }]]);
});

it('K5: shows prior returns only above zero and excludes them from the answer', async () => {
  const { discardCash, onDiscard } = setup();
  discardCash.mockResolvedValueOnce({ ...question, alreadyGivenBackMinor: 300 });
  await ask();
  expect(get('cash-already-a').textContent).toBe("€3.00 of this sale's cash was already given back and is recorded.");
  click(back);
  click(confirm);
  await screen.findByTestId('parked-discard-a');
  expect(onDiscard.mock.calls).toEqual([['a', given]]);
  await ask();
  expect(screen.queryByTestId('parked-cash-already-a')).toBeNull();
});

it('R20: shows the full return and discards without an answer', async () => {
  const { discardCash, onDiscard } = setup();
  discardCash.mockResolvedValueOnce({ amountMinor: 0, alreadyGivenBackMinor: 400 });
  await ask();
  expect(get('cash-already-a').textContent).toBe("€4.00 of this sale's cash was already given back and is recorded.");
  expect(screen.queryByText(/Was it given back to the customer/)).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(disabled(confirm)).toBe(false);
  click(confirm);
  await screen.findByTestId('parked-discard-a');
  expect(onDiscard.mock.calls).toEqual([['a']]);
});

it('R21: asks and answers only for the remaining cash', async () => {
  const { discardCash, onDiscard } = setup();
  discardCash.mockResolvedValueOnce({ amountMinor: 300, alreadyGivenBackMinor: 400 });
  await ask();
  expect(get('cash-already-a').textContent).toContain('€4.00');
  expect(get('cash-a').getAttribute('aria-label')).toContain('€3.00');
  unanswered();
  click(back);
  click(confirm);
  await screen.findByTestId('parked-discard-a');
  expect(onDiscard.mock.calls).toEqual([['a', { answer: 'given_back', amountMinor: 300 }]]);
});

it('K6: a failed lookup translates EARLIER_CASH_UNPROVEN and leaves the list', async () => {
  const { discardCash, onDiscard } = setup(true);
  discardCash.mockRejectedValue(new Error(EARLIER_CASH_UNPROVEN));
  click('discard-a');
  expect((await screen.findByTestId('parked-sales-error')).textContent).toBe('Espèces non vérifiées.');
  expect(disabled('discard-a')).toBe(false);
  expect(screen.queryByTestId('parked-discard-confirm-a')).toBeNull();
  expect(onDiscard).not.toHaveBeenCalled();
});

it('K7: two presses in one tick start only one lookup and one discard', async () => {
  const { discardCash, onDiscard } = setup();
  act(() => { click('discard-a'); click('discard-a'); });
  await screen.findByTestId('parked-cash-a');
  expect(discardCash.mock.calls).toEqual([['a']]);
  click(back);
  act(() => { click(confirm); click(confirm); });
  await screen.findByTestId('parked-discard-a');
  expect(onDiscard.mock.calls).toEqual([['a', given]]);
});

it.each(['lookup', 'discard'])('K8: blocks all other actions during %s but allows closing', async phase => {
  const { discardCash, onDiscard } = setup();
  expect(disabled('sales-park')).toBe(false);
  await ask();
  click(back);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  if (phase === 'lookup') {
    discardCash.mockReturnValueOnce(pending.then(() => question));
    click('discard-b');
  } else {
    onDiscard.mockReturnValueOnce(pending);
    click(confirm);
  }
  for (const button of ['sales-park', 'resume-b', 'discard-b', confirm, cancel]) expect(disabled(button)).toBe(true);
  for (const radio of [back, kept]) expect(get(radio).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByText('Kept'));
  expect(get(back).getAttribute('aria-checked')).toBe('true');
  click('sales-dismiss');
  expect(screen.queryByTestId('parked-sales')).toBeNull();
  await act(async () => finish());
});

it('K9: an unchanged question keeps the answer for a retry', async () => {
  const { discardCash, onDiscard } = setup();
  onDiscard.mockRejectedValueOnce(new Error('Try later'));
  await ask();
  click(back);
  discardCash.mockResolvedValueOnce({ ...question });
  click(confirm);
  expect((await screen.findByTestId('parked-sales-error')).textContent).toBe('Try later');
  expect(discardCash.mock.calls).toEqual([['a'], ['a']]);
  expect(get(back).getAttribute('aria-checked')).toBe('true');
  click(confirm);
  await screen.findByTestId('parked-discard-a');
  expect(onDiscard.mock.calls).toEqual([['a', given], ['a', given]]);
});

it('R22: shows the error alongside the full return found on rechecking', async () => {
  const { discardCash, onDiscard } = setup();
  onDiscard.mockRejectedValueOnce(new Error('Stamp failed'));
  await ask();
  click(back);
  discardCash.mockResolvedValueOnce({ amountMinor: 0, alreadyGivenBackMinor: 400 });
  click(confirm);
  expect((await screen.findByTestId('parked-cash-already-a')).textContent).toContain('€4.00');
  expect(get('sales-error').textContent).toBe('Stamp failed');
  expect(screen.queryByRole('radio')).toBeNull();
  expect(disabled(confirm)).toBe(false);
});

it.each([[500, 0, '€5.00'], [400, 300, '€4.00']] as const)(
  'K10: a change to either figure (%i, %i) clears the pick', async (amountMinor, alreadyGivenBackMinor, amount) => {
    const { discardCash, onDiscard } = setup();
    onDiscard.mockRejectedValueOnce(new Error('Changed'));
    await ask();
    click(back);
    discardCash.mockResolvedValueOnce({ amountMinor, alreadyGivenBackMinor });
    click(confirm);
    await screen.findByTestId('parked-sales-error');
    expect(get('cash-a').getAttribute('aria-label')).toContain(amount);
    if (alreadyGivenBackMinor) expect(get('cash-already-a').textContent).toContain('€3.00');
    unanswered();
  },
);

it.each(['null', 'rejection'])('K11: rechecking returns %s and preserves the first error', async result => {
  const { discardCash, onDiscard } = setup();
  onDiscard.mockRejectedValueOnce(new Error('First'));
  await ask();
  click(kept);
  if (result === 'null') discardCash.mockResolvedValueOnce(null);
  else discardCash.mockRejectedValueOnce(new Error('Second'));
  click(confirm);
  await waitFor(() => expect(screen.queryByRole('radio')).toBeNull());
  expect(get('sales-error').textContent).toBe('First');
  if (result === 'null') {
    click(confirm);
    await screen.findByTestId('parked-discard-a');
    expect(onDiscard.mock.calls[1]).toEqual(['a']);
  } else expect(disabled('discard-a')).toBe(false);
});

it.each(['cancel', 'close', 'remove'])('K12: %s clears the confirmation and pick', async action => {
  const { discardCash, show } = setup();
  await ask();
  click(kept);
  expect(get(kept).getAttribute('aria-checked')).toBe('true');
  if (action === 'cancel') click(cancel);
  else {
    if (action === 'close') click('sales-dismiss');
    else show(true, rows.slice(1));
    show(true);
  }
  expect(screen.queryByRole('radio')).toBeNull();
  await ask();
  expect(discardCash.mock.calls).toEqual([['a'], ['a']]);
  unanswered();
});

it('K13: a second row has its own amount and no pick', async () => {
  const { discardCash } = setup();
  await ask();
  click(kept);
  click(cancel);
  discardCash.mockResolvedValueOnce({ ...question, amountMinor: 800 });
  await ask('b');
  expect(discardCash.mock.calls).toEqual([['a'], ['b']]);
  expect(get('cash-b').getAttribute('aria-label')).toContain('€8.00');
  unanswered('b');
});

it('K14: giving back closed-session cash discards the parked sale and pays out once', async () => {
  const db = await createRegisterDb();
  try {
    const { pos_drafts } = await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
    const first = await seedSession(db);
    const id = uuidv7(), currency = 'EUR';
    const builder = createOrderBuilder({ id, currency, taxContext: { pricesIncludeTax: false, getTaxRatePpm: () => 0 } });
    builder.addLine({ custom: true, productId: 'custom:item', name: 'Item', taxStatus: 'none', unitPrice: { amount: 400, currency } });
    builder.addPayment({ id: uuidv7(), method: 'cash', status: 'captured', sessionId: first.id, amountMinor: 400, takenAt: '2026-12-17T10:00:00.000Z' });
    await writeOrderDraft(pos_drafts, builder.getSnapshot());
    const session = await closeSession(db.register_sessions, first.id, { counted: { cash: 10000 } });
    await writeClosure({ closures: db.closures, register: db.register_sessions, storeKey: 'store', session, counted: 10000, otherTenders: {},
      movements: [], orders: [], drafts: await pos_drafts.find().exec(), currency, softwareVersion: '1.0.0' });
    const current = await seedSession(db);
    function Harness() {
      const { actions } = useRegisterSession(registerOptions(db));
      const { parked, discardCash, discardWithApproval } = useParkedSales(pos_drafts, { cash: { earlierCash: actions, orders: db.pos_orders, currency } });
      return <ParkedSales sale={sale} parked={parked} currency={currency} open onOpenChange={vi.fn()} discardCash={discardCash}
        onDiscard={(draftId, cash) => discardWithApproval(draftId, { sessionId: current.id, approvedBy: 'manager', cash })} />;
    }
    render(<><Harness /><PortalHost /></>);
    await screen.findByTestId(`parked-row-${id}`);
    await ask(id);
    click(`cash-given-back-${id}`);
    click(`discard-confirm-${id}`);
    await screen.findByTestId('parked-sales-empty');
    expect(screen.queryByTestId(`parked-row-${id}`)).toBeNull();
    expect(await db.cash_movements.find().exec()).toMatchObject([{ type: 'paid_out', session_id: current.id, amountMinor: 400 }]);
  } finally {
    cleanup();
    await db.remove();
  }
});

it('K15: a discard that fails while closed reports the error on reopening', async () => {
  const { onDiscard, show } = setup();
  let fail!: (e: Error) => void;
  onDiscard.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await ask();
  click(kept);
  click(confirm);
  click('sales-dismiss');
  expect(screen.queryByTestId('parked-sales')).toBeNull();
  await act(async () => fail(new Error('Failed while closed')));
  show(true);
  expect(get('sales-error').textContent).toBe('Failed while closed');
});

it('R23: reopening during a discard keeps the confirmation and pick after failure', async () => {
  const { onDiscard, show } = setup();
  let fail!: (e: Error) => void;
  onDiscard.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await ask();
  click(kept);
  click(confirm);
  click('sales-dismiss');
  expect(screen.queryByTestId('parked-sales')).toBeNull();
  show(true);
  expect(disabled(confirm)).toBe(true);
  await act(async () => fail(new Error('Try later')));
  expect(get('sales-error').textContent).toBe('Try later');
  expect(get(kept).getAttribute('aria-checked')).toBe('true');
  expect(disabled(confirm)).toBe(false);
});
