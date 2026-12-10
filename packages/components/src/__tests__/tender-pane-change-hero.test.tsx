import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createRxDatabase, type RxCollection, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { formatMoney, paymentMethodOf } from '@tallyui/core';
import { createOrderBuilder, orderDraftSchema, writeOrderDraft } from '@tallyui/pos';
import { Tender } from '../sale/tender';
import { tillChangeMinor } from '../sale/till-change';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

// #1955 Q2: once Take leaves nothing due (the sale not yet completed), the change, or Paid in full, is the headline's hero.
afterEach(() => cleanup());

const settings = { ...pricing, taxRatesPpm: { default: 0 } };
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const taxContext = { getTaxRatePpm: () => 0, pricesIncludeTax: false };
const text = (id: string) => screen.getByTestId(id).textContent;
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
// jsdom renders no NativeWind classes: read the className the nearest component above the host node was rendered with
// (as catalogue-poster-tile.test.tsx does).
function classes(id: string) {
  const node = screen.getByTestId(id);
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'))!;
  type Fiber = { type?: unknown; memoizedProps?: { className?: string }; return?: Fiber };
  let fiber = (node as unknown as Record<string, Fiber>)[key];
  while (fiber && (typeof fiber.type === 'string' || fiber.memoizedProps?.className === undefined)) fiber = fiber.return!;
  return (fiber?.memoizedProps?.className ?? '').split(/\s+/);
}

/** A 12.50 sale at the tender stage, the pane on its own. */
function start() {
  render(<SaleHarness settings={settings}>{(sale) => <Tender sale={sale} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1250));
  act(() => sale.startTender('cash'));
}

/** Types an amount on the keypad and takes it in cash, as the cashier does. */
function takeCash(minor: number) {
  for (const digit of String(minor)) press(`tender-keypad-key-${digit}`);
  expect(text('tender-entry-amount')).toBe(money(minor));
  press('tender-take');
}

it('H1: cash 20.00 on 12.50 makes the change the hero', () => {
  start();
  takeCash(2000);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-change')).toBe(`Change ${money(750)}`);
  expect(classes('tender-change')).toEqual(expect.arrayContaining(['text-4xl', 'font-bold', 'text-success']));
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
});

it('H2: exact cash 12.50 on 12.50 makes Paid in full the hero and shows no Change 0.00', () => {
  start();
  takeCash(1250);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  expect(classes('tender-paid-in-full')).toContain('text-4xl');
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H3: card only, the full 12.50, makes Paid in full the hero', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 1250 }); });
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  expect(classes('tender-paid-in-full')).toContain('text-4xl');
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H4: a part payment of cash 5.00 on 12.50 keeps the entry figure and has no hero', () => {
  start();
  takeCash(500);
  expect(sale.order.balanceDueMinor).toBe(750);
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
  expect(screen.getByTestId('tender-figure')).toBeTruthy();
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H5: card 10.00 then cash 5.00 on 12.50 makes the 2.50 change the hero, as the ledger records it', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 1000 }); });
  takeCash(500);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(sale.order.payments.at(-1)).toMatchObject({ method: 'cash', amountMinor: 250, changeMinor: 250 });
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(250);
  expect(text('tender-change')).toBe(`Change ${money(250)}`);
  expect(classes('tender-change')).toEqual(expect.arrayContaining(['text-4xl', 'font-bold', 'text-success']));
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
});

it('H6: the hero sits after the caption and before the paid line', () => {
  start();
  takeCash(2000);
  const hero = screen.getByTestId('tender-change');
  expect(screen.getByTestId('tender-caption').compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(hero.compareDocumentPosition(screen.getByTestId('tender-paid')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

// H7 copies tender-pane-pay-back.test.tsx's openDraft for its V1 row: a reopened cash leg of 10.00 on a 6.00 total, so 4.00 is planned back in cash.
let db: RxDatabase<{ pos_drafts: RxCollection }> | undefined;
afterEach(async () => { cleanup(); await db?.remove(); db = undefined; });

it('H7: a planned pay-back leads and no Paid in full hero renders', async () => {
  db = await createRxDatabase({ name: `changehero${Math.random().toString(36).slice(2)}`,
    storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
  const builder = createOrderBuilder({ currency: 'EUR', taxContext });
  builder.addLine({ productId: 'coffee', name: 'Coffee', unitPrice: { amount: 600, currency: 'EUR' } });
  builder.addPayment({ method: 'cash', amountMinor: 1000, reopened: true });
  const draft = { ...builder.getSnapshot(), reopenedFor: 'unknown_variant' as const };
  await writeOrderDraft(db.pos_drafts, draft);
  const methods = [paymentMethodOf('cash'), { ...paymentMethodOf('external'), id: 'reader', title: 'Card' }];
  render(<SaleHarness settings={settings} drafts={db.pos_drafts} paymentMethods={methods}>{(live) => <Tender sale={live} methods={methods} />}</SaleHarness>);
  await act(async () => { expect(await sale.resume(draft.id)).toBeNull(); });
  act(() => sale.startTender('cash'));
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(tillChangeMinor(sale.order, sale.paymentMethods)).toBe(0);
  expect(text('tender-pay-back-0')).toBe(`Return ${money(400)} in cash`);
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H8: a refund due leads and no Paid in full hero renders', () => {
  // tender.test.tsx's "a locked €10 leg and a price cut to €2 shows Refund due €8.00, not change".
  const builder = createOrderBuilder({ currency: 'EUR', taxContext, storeOrder: { id: '41', revision: 'sha256:e9770195141c0459c5c766e9094d71e66766563f967c134c3a5449243749e298' } });
  builder.addLine({ productId: 'coffee', name: 'Coffee', storeLineId: '7', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addPayment({ method: 'external', amountMinor: 1000, reference: 'Cash', storePaymentId: 'p1', locked: true });
  render(<SaleHarness settings={settings}>{(sale) => <Tender sale={sale} />}</SaleHarness>);
  act(() => { expect(sale.openStoreOrder(builder.getSnapshot())).toBeNull(); });
  act(() => { expect(sale.setUnitPrice(sale.order.lineItems[0].id, 200)).toBeNull(); });
  act(() => sale.startTender('cash'));
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-refund-due')).toBe(`Refund due ${money(800)}`);
  expect(screen.queryByTestId('tender-paid-in-full')).toBeNull();
  expect(screen.queryByTestId('tender-change')).toBeNull();
});

it('H2b: exact cash puts Paid in full after the caption and before the paid line, in the foreground colour', () => {
  start();
  takeCash(1250);
  const hero = screen.getByTestId('tender-paid-in-full');
  expect(screen.getByTestId('tender-caption').compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(hero.compareDocumentPosition(screen.getByTestId('tender-paid')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(classes('tender-paid-in-full')).toContain('text-foreground');
});

// #1955 Q3: a split lists its counted legs under the hero, titled and priced as the ledger rows are.
it('H9: card 10.00 then cash 5.00 on 12.50 lists both legs in ledger order', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 1000 }); });
  takeCash(500);
  const [card, cash] = sale.order.payments;
  for (const leg of [card, cash]) expect(screen.getByTestId(`tender-leg-${leg.id}`).textContent).toContain(`${leg.method === 'cash' ? 'Cash' : 'Card terminal'}${money(leg.amountMinor)}`);
  expect(text('tender-paid-tenders')).toBe(`Card terminal ${money(1000)} · Cash ${money(250)}`);
});

it('H10: a voided and a failed leg stay out of the sub-line; one counted leg gives none', () => {
  start();
  let voided = '', failed = '';
  act(() => { voided = sale.addTender({ method: 'cash', amountMinor: 500 }) ?? ''; });
  act(() => { expect(sale.voidTender(voided)).toBe(true); });
  act(() => { failed = sale.addTender({ method: 'external', amountMinor: 300, status: 'pending' }) ?? ''; });
  act(() => { expect(sale.setTenderStatus(failed, 'failed')).toBe(true); });
  act(() => { sale.addTender({ method: 'external', amountMinor: 1250 }); });
  expect(sale.order.payments.map((leg) => leg.status ?? 'captured')).toEqual(['voided', 'failed', 'captured']);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  expect(screen.queryByTestId('tender-paid-tenders')).toBeNull();
});

it('H11: a voided leg between two captured ones stays out of the sub-line, which names both captured legs', () => {
  start();
  let voided = '';
  act(() => { sale.addTender({ method: 'external', amountMinor: 600 }); });
  act(() => { voided = sale.addTender({ method: 'cash', amountMinor: 300 }) ?? ''; });
  act(() => { expect(sale.voidTender(voided)).toBe(true); });
  takeCash(650);
  expect(sale.order.payments.map((leg) => leg.status ?? 'captured')).toEqual(['captured', 'voided', 'captured']);
  expect(text('tender-paid-tenders')).toBe(`Card terminal ${money(600)} · Cash ${money(650)}`);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
});

it('H12: an exact split, card 6.00 then cash 6.50, shows Paid in full with both legs and no change', () => {
  start();
  act(() => { sale.addTender({ method: 'external', amountMinor: 600 }); });
  takeCash(650);
  expect(text('tender-paid-in-full')).toBe('Paid in full');
  expect(text('tender-paid-tenders')).toBe(`Card terminal ${money(600)} · Cash ${money(650)}`);
  expect(screen.queryByTestId('tender-change')).toBeNull();
});
