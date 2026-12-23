import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, planPayBack, uuidv7, writeOrderDraft } from '@tallyui/pos';
import { Cart } from '../sale/cart';
import { Tender } from '../sale/tender';
import { tillChangeMinor } from '../sale/till-change';
import { pricing, SaleHarness, sale } from './sale-harness';

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const taxContext = { getTaxRatePpm: () => 0, pricesIncludeTax: false };
type Leg = Parameters<ReturnType<typeof createOrderBuilder>['addPayment']>[0];
const cash = { method: 'cash', amountMinor: 1000 };
const card = { method: 'external', methodId: 'reader', amountMinor: 1000 };
let db: RxDatabase<{ pos_drafts: RxCollection }> | undefined;
afterEach(async () => { cleanup(); await db?.remove(); db = undefined; });

async function openDraft(legs: Leg[], overpaid: number, title: string, kind: 'pay-back' | 'store' | 'ordinary' | 'resend' = 'pay-back',
  methods = [paymentMethodOf('cash'), { ...paymentMethodOf('external'), id: 'reader', title }], paneMethods = methods, cart = false) {
  db = await createRxDatabase({ name: `paybackpane${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, ...(kind === 'store' ? {
    storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' },
  } : {}) });
  const total = legs.reduce((sum, leg) => sum + leg.amountMinor, 0) - overpaid;
  builder.addLine({ productId: 'coffee', name: 'Coffee', unitPrice: { amount: total, currency: 'EUR' } });
  for (const leg of legs) builder.addPayment({ ...leg, ...(kind === 'ordinary' ? {} : kind === 'store' ? { locked: true, storePaymentId: 'store-leg' } : { reopened: 'reopened' in leg ? leg.reopened : true }) });
  const draft = { ...builder.getSnapshot(), ...(kind === 'pay-back' ? { reopenedFor: 'unknown_variant' as const } : {}) };
  await writeOrderDraft(db.pos_drafts, draft);
  render(<SaleHarness settings={settings} drafts={db.pos_drafts} paymentMethods={methods}>{(live) => cart ? <>
    <Tender sale={live} methods={paneMethods} ledger={false} />
    <Cart sale={live} showTotal={false} tenderLedger={{ methods: paneMethods }} />
  </> : <Tender sale={live} methods={paneMethods} />}</SaleHarness>);
  await act(async () => { expect(await sale.resume(draft.id)).toBeNull(); });
  act(() => sale.startTender('cash'));
  expect(sale.stage.kind).toBe('tender');
  return draft;
}

it.each<[string, Leg[], number, string, string[]]>([
  ['V1', [cash], 400, 'Card', ['Return €4.00 in cash']],
  ['V3', [card], 400, 'Card', ['Refund €4.00 to Card']],
  ['V3N', [card], 400, '', ['Refund €4.00 to this payment method']],
  ['V5', [card, { ...cash, amountMinor: 200 }], 600, 'Card', ['Return €2.00 in cash', 'Refund €4.00 to Card']],
  ['V26', [cash, { ...cash, amountMinor: 200 }], 600, 'Card', ['Return €2.00 in cash', 'Return €4.00 in cash']],
])('%s: replaces Change with each planned pay-back in cashier order', async (_row, legs, overpaid, title, labels) => {
  await openDraft(legs, overpaid, title);
  expect(screen.queryByTestId('tender-change')).toBeNull();
  expect(screen.queryByTestId('tender-refund-due')).toBeNull();
  expect(screen.getAllByTestId(/^tender-pay-back-/).map((row) => row.textContent)).toEqual(labels);
  labels.forEach((label, index) => expect(screen.getByTestId(`tender-pay-back-${index}`).textContent).toBe(label));
  expect(screen.queryByTestId(/refund-owed-action/)).toBeNull();
});

it('V8: a hand-built draft reaching a server leg shows the existing figures', async () => {
  await openDraft([{ ...card, captureMode: 'server', paymentIntentId: 'intent' }], 400, 'Card');
  expect(screen.queryByTestId(/^tender-pay-back-/)).toBeNull();
  expect(screen.getByTestId('tender-change').textContent).toBe('Change €4.00');
});

it.each(['ordinary', 'resend', 'store'] as const)('V0: %s keeps its original change or locked refund due', async (kind) => {
  await openDraft([kind === 'store' ? card : cash], 400, 'Card', kind);
  expect(screen.queryByTestId(/^tender-pay-back-/)).toBeNull();
  if (kind === 'store') expect(screen.getByTestId('tender-refund-due').textContent).toBe('Refund due €4.00');
  else expect(screen.getByTestId('tender-change').textContent).toBe('Change €4.00');
});

it.each<[string, PaymentMethodDescriptor[] | undefined]>([['V27', undefined], ['V29', [paymentMethodOf('cash')]]])('%s: a device refund shows the reader title and matches the planned cut', async (_row, paneMethods) => {
  const external = paymentMethodOf('external');
  const methods: PaymentMethodDescriptor[] = [paymentMethodOf('cash'), { ...external, id: 'reader', title: 'Reader',
    capture: { mode: 'device', provider: 'stripe', hardware: null },
    capabilities: { ...external.capabilities, refunds: { via: 'device', partial: true } } }];
  const draft = await openDraft([card], 400, 'Reader', 'pay-back', methods, paneMethods);
  expect(planPayBack(draft.payments, 400, sale.paymentMethods)).toEqual({ cuts: [{ paymentId: draft.payments[0].id, minor: 400, kind: 'terminal_refund_owed' }] });
  expect(screen.queryByTestId('tender-change')).toBeNull();
  expect(screen.getAllByTestId(/^tender-pay-back-/).map((row) => row.textContent)).toEqual(['Refund €4.00 to Reader']);
});

it('V28: tendered cash change stays separate from the planned cash return', async () => {
  await openDraft([{ ...cash, amountMinor: 1500, tenderedMinor: 2000, changeMinor: 500 }], 300, 'Card');
  expect(screen.getByTestId('tender-change').textContent).toBe('Change €5.00');
  expect(screen.getAllByTestId(/^tender-pay-back-/).map((row) => row.textContent)).toEqual(['Return €3.00 in cash']);
});

it('V30: a full cash return keeps the original change beside it', async () => {
  const draft = await openDraft([card, { ...cash, amountMinor: 500, tenderedMinor: 1000, changeMinor: 500 }], 500, 'Card');
  expect(planPayBack(draft.payments, 500, sale.paymentMethods)).toEqual({ cuts: [{ paymentId: draft.payments[1].id, minor: 500, kind: 'cash_returned' }] });
  expect(screen.getByTestId('tender-change').textContent).toBe('Change €5.00');
  expect(screen.getAllByTestId(/^tender-pay-back-/).map((row) => row.textContent)).toEqual(['Return €5.00 in cash']);
});

it.each<[string, Leg[], number, number, Parameters<typeof openDraft>[3]?]>([
  ['V1', [cash], 400, 0],
  ['V3', [card], 400, 0],
  ['V5', [card, { ...cash, amountMinor: 200 }], 600, 0],
  ['V28', [{ ...cash, amountMinor: 1500, tenderedMinor: 2000, changeMinor: 500 }], 300, 500],
  ['V30', [card, { ...cash, amountMinor: 500, tenderedMinor: 1000, changeMinor: 500 }], 500, 500],
  ['V8', [{ ...card, captureMode: 'server', paymentIntentId: 'intent' }], 400, 400],
  ['V0 ordinary', [cash], 400, 400, 'ordinary'],
  ['V0 store', [card], 400, 0, 'store'],
])('M10 %s: tillChangeMinor reports the change handed back', async (_row, legs, overpaid, expected, kind) => {
  await openDraft(legs, overpaid, 'Card', kind);
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(expected);
});

it.each<[string, Leg[], number, Parameters<typeof openDraft>[3], number | null]>([
  ['V1', [cash], 400, 'pay-back', null],
  ['V3', [card], 400, 'pay-back', null],
  ['V28', [{ ...cash, amountMinor: 1500, tenderedMinor: 2000, changeMinor: 500 }], 300, 'pay-back', 500],
  ['V0 ordinary', [cash], 400, 'ordinary', 400],
  ['V0 store', [card], 400, 'store', null],
])('M11 %s: the Cart shows Change only for cash handed back', async (_row, legs, overpaid, kind, expected) => {
  await openDraft(legs, overpaid, 'Card', kind, undefined, undefined, true);
  if (expected === null) expect(screen.queryByTestId('tender-ledger-change')).toBeNull();
  else expect(screen.getByTestId('tender-ledger-change').textContent).toBe(`Change${money(expected)}`);
});

it.each<[string, Leg[], number, string, Parameters<typeof openDraft>[3], string[], string | undefined, string | undefined]>([
  ['P1 V28', [{ ...cash, amountMinor: 1500, tenderedMinor: 2000, changeMinor: 500 }], 300, 'Card', 'pay-back', ['Return €3.00 in cash'], undefined, 'Change€5.00'],
  ['P2 V5', [card, { ...cash, amountMinor: 200 }], 600, 'Card', 'pay-back', ['Return €2.00 in cash', 'Refund €4.00 to Card'], undefined, undefined],
  ['P3 V3', [card], 400, '', 'pay-back', ['Refund €4.00 to this payment method'], undefined, undefined],
  ['P4 V26', [cash, { ...cash, amountMinor: 200 }], 600, 'Card', 'pay-back', ['Return €2.00 in cash', 'Return €4.00 in cash'], undefined, undefined],
  ['P5 V0 store', [card], 400, 'Card', 'store', [], 'Refund due €4.00', undefined],
  ['P6 V0 ordinary', [cash], 400, 'Card', 'ordinary', [], undefined, 'Change€4.00'],
  ['P7 V8', [{ ...card, captureMode: 'server', paymentIntentId: 'intent' }], 400, 'Card', 'pay-back', [], undefined, 'Change€4.00'],
])('%s: the closing ledger separates pay-back, refund due and change', async (_row, legs, overpaid, title, kind, lines, refundDue, change) => {
  await openDraft(legs, overpaid, title, kind, undefined, undefined, true);
  expect(screen.queryAllByTestId(/^tender-ledger-pay-back-/).map((row) => row.textContent)).toEqual(lines);
  expect(screen.queryByTestId('tender-ledger-refund-due')?.textContent).toBe(refundDue);
  expect(screen.queryByTestId('tender-ledger-change')?.textContent).toBe(change);
});

it.each<[string, Leg[], number]>([
  ['V1', [cash], 400],
  ['V3', [card], 400],
  ['V5', [card, { ...cash, amountMinor: 200 }], 600],
  ['V26', [cash, { ...cash, amountMinor: 200 }], 600],
  ['V28', [{ ...cash, amountMinor: 1500, tenderedMinor: 2000, changeMinor: 500 }], 300],
  ['V30', [card, { ...cash, amountMinor: 500, tenderedMinor: 1000, changeMinor: 500 }], 500],
])('P8 %s: closing ledger lines match the Tender pane in order', async (_row, legs, overpaid) => {
  await openDraft(legs, overpaid, 'Card', 'pay-back', undefined, [paymentMethodOf('cash')], true);
  expect(screen.queryAllByTestId(/^tender-ledger-pay-back-/).map((row) => row.textContent))
    .toEqual(screen.getAllByTestId(/^tender-pay-back-/).map((row) => row.textContent));
});

it('P9 V1: the non-closing ledger does not repeat the pay-back', async () => {
  await openDraft([cash], 400, 'Card');
  expect(screen.queryAllByTestId(/^tender-ledger-pay-back-/)).toEqual([]);
  expect(screen.queryByTestId('tender-ledger-refund-due')).toBeNull();
});

// REOPEN-CHEAPER (#3215): a coupon_invalid or total_mismatch sale, reopened with a lower total than was paid.
const reopenedCard = { ...card, sessionId: 's-1' }, reopenedCash = { ...cash, sessionId: 's-1' };
const paidInFull = () => screen.queryAllByText(/Paid in full/);

it.each<[string, Leg[], number, string[]]>([
  ['a card', [reopenedCard], 400, ['Refund €4.00 to Card']],
  ['cash a session counted', [reopenedCash], 400, ['Return €4.00 in cash']],
  ['cash first, then the card', [reopenedCard, { ...reopenedCash, amountMinor: 200 }], 600, ['Return €2.00 in cash', 'Refund €4.00 to Card']],
])('G: %s shows its pay-back, never Paid in full or Change', async (_name, legs, overpaid, labels) => {
  await openDraft(legs, overpaid, 'Card', 'resend');
  expect(screen.getAllByTestId(/^tender-pay-back-\d/).map((row) => row.textContent)).toEqual(labels);
  expect(screen.queryByTestId('tender-change')).toBeNull();
  expect(screen.queryByTestId('tender-pay-back-refused')).toBeNull();
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(0);
});

const newCash: Leg = { ...cash, amountMinor: 300, reopened: undefined }, tenderedCash: Leg = { ...newCash, tenderedMinor: 500, changeMinor: 200 };
const newPaymentSentence = (minor: number) => `The new total is ${money(minor)} less than was paid, and a new payment was added. Give the new payment back first.`;
/** "Bank card", whose method gives no part refund. */
function wholeOnly() {
  const method = paymentMethodOf('external');
  return [paymentMethodOf('cash'), { ...method, id: 'reader', title: 'Bank card', capabilities: { ...method.capabilities, refunds: { via: 'manual' as const, partial: false } } }];
}
function expectNoChange() {
  for (const id of ['tender-change', 'tender-ledger-change', 'tender-ledger-lead']) expect(screen.queryByTestId(id)).toBeNull();
  expect(paidInFull()).toEqual([]);
  expect(screen.queryByText(/^Change/)).toBeNull();
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(0);
}
it.each<[string, Leg, number, PaymentMethodDescriptor[] | undefined]>([
  ['words row 1: new cash beside a possible pay-back', newCash, 400, undefined],
  ['words row 4: new cash beside a payment without part refunds', newCash, 400, wholeOnly()],
  ['words row 4: the same with an amount handed over', tenderedCash, 700, wholeOnly()],
])('%s: the pane says what complete() says, once, and shows no change', async (_name, added, owed, methods) => {
  await openDraft([card, added], 700, 'Card', 'resend', methods, methods, true);
  expect(screen.getByTestId('tender-pay-back-refused').textContent).toBe(newPaymentSentence(owed));
  expectNoChange();
  await act(async () => { await sale.complete(); });
  expect(sale.error).toBe(newPaymentSentence(owed));
  // The pane's one line and the cart's own error alert.
  expect(screen.getAllByText(newPaymentSentence(owed))).toHaveLength(2);
  expectNoChange();
});

it('words row 4, the cart ledger: a refused pay-back never says Paid in full there', async () => {
  await openDraft([card], 400, 'Bank card', 'resend', wholeOnly());
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(screen.getAllByTestId(/^tender-leg-/).length).toBeGreaterThan(0);
  expect(paidInFull()).toEqual([]);
});
it('words row 3: new cash with an amount handed over keeps its change beside the pay-back', async () => {
  await openDraft([reopenedCard, tenderedCash], 700, 'Card', 'resend');
  expect(screen.queryByTestId('tender-pay-back-refused')).toBeNull();
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(200);
  expect(screen.getByTestId('tender-change').textContent).toBe('Change €2.00');
  expect(screen.getAllByTestId(/^tender-pay-back-\d/).map((row) => row.textContent)).toEqual(['Refund €7.00 to Card']);
});

it('words row 8: a reader payment that may still be cancelled keeps its own sentence, with no change for the new cash', async () => {
  await openDraft([{ ...reopenedCard, id: uuidv7(), captureMode: 'server', paymentIntentId: 'intent' }, newCash], 700, 'Card', 'resend', undefined, undefined, true);
  expect(screen.getByTestId('tender-pay-back-refused').textContent)
    .toBe("The new total is €4.00 less than was paid, and that part can't come off a card payment on the reader. Cancel the card payment, then take the new total.");
  expectNoChange();
});

it('words row 9: a new reader payment keeps the sentence of the payment that blocks', async () => {
  await openDraft([reopenedCard, { ...card, amountMinor: 300, id: uuidv7(), captureMode: 'server', reopened: undefined }], 700, 'Card', 'resend', wholeOnly(), wholeOnly(), true);
  expect(screen.getByTestId('tender-pay-back-refused').textContent)
    .toBe("The new total is €7.00 less than was paid, and Bank card can't give a part refund. Discard this sale and pay the customer back, then ring it up again.");
  expectNoChange();
});

it.each<[string, PaymentMethodDescriptor[] | undefined, string[], string]>([
  ['possible', undefined, ['Return €3.00 in cash', 'Refund €4.00 to Card'], ''],
  ['refused', wholeOnly(), [], 'Change €7.00'],
])('words row 10: an unknown_variant sale with new cash is shown as before: pay-back %s', async (_name, methods, lines, change) => {
  await openDraft([reopenedCard, newCash], 700, 'Card', 'pay-back', methods, methods);
  expect(screen.queryByTestId('tender-pay-back-refused')).toBeNull();
  expect(screen.queryAllByTestId(/^tender-pay-back-\d/).map((row) => row.textContent)).toEqual(lines);
  expect(screen.queryByTestId('tender-change')?.textContent ?? '').toBe(change);
});

it.each<[string, Leg[], boolean, string]>([
  ['the reader holds the payment', [{ ...card, id: uuidv7(), captureMode: 'server', paymentIntentId: 'intent' }], true,
    "The new total is €4.00 less than was paid, and that part can't come off a card payment on the reader. Cancel the card payment, then take the new total."],
  ['the method gives no part refund', [card], false,
    "The new total is €4.00 less than was paid, and Bank card can't give a part refund. Discard this sale and pay the customer back, then ring it up again."],
])('G: %s: the pane shows the refusal once, with neither Paid in full nor Change', async (_name, legs, partial, sentence) => {
  const method = paymentMethodOf('external');
  const methods = [paymentMethodOf('cash'), { ...method, id: 'reader', title: 'Bank card', capabilities: { ...method.capabilities, refunds: { via: 'manual' as const, partial } } }];
  await openDraft(legs, 400, 'Bank card', 'resend', methods, methods, true);
  const refusal = screen.getByTestId('tender-pay-back-refused');
  expect(refusal.textContent).toBe(sentence);
  expect(refusal.getAttribute('role')).toBe('alert');
  expect(paidInFull()).toEqual([]);
  for (const id of ['tender-change', 'tender-ledger-change', 'tender-ledger-lead']) expect(screen.queryByTestId(id)).toBeNull();
  await act(async () => { await sale.complete(); });
  expect(sale.error).toBe(sentence);
  // The pane's one line and the cart's own error alert: the pane does not repeat it under Complete.
  expect(screen.getAllByText(sentence)).toHaveLength(2);
});
