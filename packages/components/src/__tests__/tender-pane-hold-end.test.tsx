// #3222: the tender pane when the last payment that holds a parked sale's tax rates ends (use-sale-paid-resume-moved.test.tsx has the hook's rows).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRxDatabase, type RxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { createOrderBuilder, createTaxContext, orderDraftSchema, taxProviderProps, writeOrderDraft, type Payment } from '@tallyui/pos';
import { TenderPane } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';
import { sale, SaleHarness } from './sale-harness';

const settingsAt = (ratePpm: number) => ({ currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: ratePpm } });
const TOLD = 'The total of this sale was €23.80 when it was parked. It is now €23.90.';
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);

let db: RxDatabase;
let complete: ReturnType<typeof vi.fn<() => Promise<void>>>;
beforeEach(async () => {
  complete = vi.fn(() => sale.complete());
  db = await createRxDatabase({ name: `holdend${Math.random().toString(36).slice(2)}`, storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }), multiInstance: false });
  await db.addCollections({ pos_drafts: { schema: orderDraftSchema } });
});
afterEach(async () => { cleanup(); await db.remove(); });

function Pane({ completeOnPaid }: { completeOnPaid: boolean }) {
  const { state, dispatch } = useTender(sale);
  return <TenderPane sale={{ ...sale, complete }} state={state} dispatch={dispatch} completeOnPaid={completeOnPaid} />;
}

/** A line and a fee of 10.00 each with `payment`, parked at 19 % and resumed at 20 %, in the tender stage. */
async function start(payment: Omit<Payment, 'id'>, completeOnPaid: boolean) {
  const builder = createOrderBuilder({ currency: 'EUR', taxContext: createTaxContext(taxProviderProps(settingsAt(190000))) });
  builder.addLine({ productId: 'p1', variantId: 'v1', name: 'Shirt', unitPrice: { amount: 1000, currency: 'EUR' } });
  builder.addFee({ name: 'Wrapping', amountMinor: 1000, taxStatus: 'taxable' });
  builder.addPayment(payment);
  const order = builder.getSnapshot();
  await writeOrderDraft(db.pos_drafts, order);
  render(<SaleHarness settings={settingsAt(200000)} capabilities={{ orderCreate: 12 }} drafts={db.pos_drafts}>{() => <Pane completeOnPaid={completeOnPaid} />}</SaleHarness>);
  await act(async () => { expect(await sale.resume(order.id)).toBeNull(); });
  act(() => { sale.startTender('cash'); });
  expect(sale.order.totalMinor).toBe(2380);
  expect(alerts()).not.toContain(TOLD);
}

it.each([true, false])('a voided pending card tells the total in an alert, and Complete sale is as it was (completeOnPaid %s)', { timeout: 20_000 }, async (completeOnPaid) => {
  await start({ method: 'external', status: 'pending', amountMinor: 1880 }, completeOnPaid);
  await act(async () => { expect(sale.voidTender(sale.order.payments[0].id)).toBe(true); });
  expect(sale.order.totalMinor).toBe(2390);
  expect(alerts()).toContain(TOLD);
  expect(screen.getByTestId('tender-complete').textContent).toBe('Complete sale');
  expect(complete).not.toHaveBeenCalled();
  // The next payment pays the total of now, and completes the sale by itself only where the pane does that.
  for (const digit of '2390') press(`tender-keypad-key-${digit}`);
  await act(async () => { press('tender-take'); });
  const { payments } = sale.stage.kind === 'receipt' ? sale.stage.order : sale.order;
  expect(payments.filter(({ status }) => status !== 'voided')).toMatchObject([{ method: 'cash', amountMinor: 2390 }]);
  expect(alerts()).not.toContain(TOLD);
  expect(complete).toHaveBeenCalledTimes(completeOnPaid ? 1 : 0);
  expect(sale.stage.kind).toBe(completeOnPaid ? 'receipt' : 'tender');
});
