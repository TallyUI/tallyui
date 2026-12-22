import { forwardRef, useReducer, type ElementType, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultPaymentMethods, formatMoney, paymentMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { catalogueEntries, createPaymentDriverRegistry, createSimulatedDriver, initTenderState, SIMULATED_PROVIDER, tenderReducer, type PaymentDriverRegistry, type TenderAction, type TenderState } from '@tallyui/pos';
import { Cart } from '../sale/cart';
import { Tender } from '../sale/tender';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { pickFigure, useTender } from '../sale/use-tender';
import { blue, SaleHarness, sale, traits } from './sale-harness';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: ElementType) => forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View) };
});

afterEach(() => cleanup());

// TenderPane's `pickList`: v2's phone Pay by item (split-payments.mdx #by-item). The list is Cart with useTender's picker,
// so its picks reach the pane through the one shared reducer, as on the tablet bill.
let tender: ReturnType<typeof useTender>;
// As the demo's stacked layout: the list is passed whenever `withList`, even with no picker (a return line), so the toggle shows greyed.
// `list` overrides it (PI8's `false`); `withBill` draws a tablet bill beside the pane (PI9).
type Extra = { list?: ReactNode; withBill?: boolean; methods?: PaymentMethodDescriptor[]; drivers?: PaymentDriverRegistry; beforeTake?: TenderPaneProps['beforeTake'] };
function SharedTender({ withList, list, withBill = false, methods, drivers, beforeTake }: { withList: boolean } & Extra) {
  tender = useTender(sale, methods);
  return <>
    {withBill ? <Cart sale={sale} picker={tender.picker} /> : null}
    <Tender sale={sale} tender={tender} methods={methods} drivers={drivers} beforeTake={beforeTake}
      pickList={list !== undefined ? list : withList ? <Cart sale={sale} showTotal={false} picker={tender.picker} /> : undefined} />
  </>;
}
const money = (amount: number) => formatMoney({ amount, currency: 'EUR' }) ?? '';
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
const toggle = () => screen.getByTestId('tender-pick-items');
const query = (id: string) => screen.queryByTestId(id);
// A return line is a negative-priced line (display-totals.test.ts "a negative-priced (return) line"). sale.add refuses a
// negative regular price, so the line comes from a Medusa sale price list: base €0.00, sale −€3.00 (product.ts calculatedPrices).
const [returned] = catalogueEntries(
  [{ id: 'return', title: 'Return', status: 'published', variants: [{ id: 'return-1', title: 'Return', sku: 'RET',
    calculated_price: { currency_code: 'eur', original_amount: 0, calculated_amount: -3, calculated_price: { price_list_type: 'sale' } } }] }],
  traits,
);
function start({ withList = true, withReturn = false, discount, ...extra }: { withList?: boolean; withReturn?: boolean; discount?: 'line' | 'order' } & Extra = {}) {
  // A sale refuses discounts below orderCreate 2.
  render(<SaleHarness capabilities={discount ? { orderCreate: 5 } : undefined}>{() => <SharedTender withList={withList} {...extra} />}</SaleHarness>);
  act(() => { sale.add(blue, traits); });
  const id = sale.order.lineItems[0].id;
  act(() => sale.setQuantity(id, 2));
  if (withReturn) act(() => { sale.add(returned, traits); });
  if (discount) act(() => { expect(sale.applyDiscount(discount === 'line' ? id : null, { type: 'fixed', value: 50 })).toBeNull(); });
  act(() => sale.startTender('cash'));
  return id;
}

it('PI1: offers Pick items only while Split is open, starting on the keypad', () => {
  start();
  expect(query('tender-pick-items')).toBeNull();
  press('tender-split-chip');
  expect(toggle().textContent).toBe('Pick items');
  expect(toggle().getAttribute('aria-pressed')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI2: swaps the quick chips and keypad for the pick list, and Back to keypad swaps them back', () => {
  start();
  press('tender-split-chip');
  expect(query('tender-quick')).not.toBeNull();
  press('tender-pick-items');
  expect(query('tender-pick-list')).not.toBeNull();
  expect(query('tender-keypad')).toBeNull();
  expect(query('tender-quick')).toBeNull();
  expect(toggle().textContent).toBe('Back to keypad');
  expect(toggle().getAttribute('aria-pressed')).toBeNull();
  press('tender-pick-items');
  expect(query('tender-keypad')).not.toBeNull();
  expect(query('tender-pick-list')).toBeNull();
  expect(toggle().textContent).toBe('Pick items');
});

it('KF-5: the entry grows with the keypad but not with the pick list', () => {
  start();
  press('tender-split-chip');
  press('tender-pick-items');
  expect(screen.getByTestId('tender-entry').getAttribute('data-class')!.split(/\s+/)).not.toContain('grow');
  press('tender-pick-items');
  expect(screen.getByTestId('tender-entry').getAttribute('data-class')!.split(/\s+/)).toContain('grow');
});

it('PI3: a pick in the pane\'s list sets the same leg as a tablet bill pick', () => {
  const id = start();
  press('tender-split-chip');
  press('tender-pick-items');
  fireEvent.click(within(screen.getByTestId('tender-pick-list')).getByTestId(`cart-line-${id}-pick-plus`));
  const figure = pickFigure(sale.order, { [id]: 1 })!.minor;
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(money(figure));
  press('tender-pick-items');
  press('tender-take');
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0]).toMatchObject({ amountMinor: figure, units: { [id]: 1 } });
});

it('C5, C8, C1, C3: the keypad shows the pick before the amounts and removing it restores the entry', () => {
  const id = start();
  press('tender-split-chip');
  const before = screen.getByTestId('tender-entry-amount').textContent;
  expect(screen.queryAllByTestId(/^tender-picked-/)).toHaveLength(0);
  expect(Array.from(screen.getByTestId('tender-quick').children, (child) => child.getAttribute('data-testid')))
    .toEqual(['tender-quick-3500', 'tender-quick-4000', 'tender-quick-5000', 'tender-quick-exact']);
  press('tender-pick-items');
  press(`cart-line-${id}-pick-plus`);
  expect(tender.state.pickedUnits).toEqual({ [id]: 1 });
  expect(screen.queryAllByTestId(/^tender-picked-/)).toHaveLength(0);
  press('tender-pick-items');
  const row = screen.getByTestId('tender-quick');
  const chip = within(row).getByTestId(`tender-picked-${id}`);
  expect(chip.textContent).toBe('1 Shirt');
  expect(row.firstElementChild).toBe(chip);
  expect(within(row).getByTestId('tender-quick-exact')).toBeTruthy();
  expect(screen.getByTestId('tender-entry-amount').textContent).not.toBe(before);
  fireEvent.click(within(chip).getByText('1 Shirt'));
  expect(tender.state.pickedUnits).toEqual({ [id]: 1 });
  press(`tender-picked-${id}-remove`);
  expect(tender.state.pickedUnits).toEqual({});
  expect(screen.queryAllByTestId(/^tender-picked-/)).toHaveLength(0);
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(before);
});

it('C2, C4: picks follow sale order and removing one leaves the other pick and its amount', () => {
  start({ withBill: true });
  act(() => { sale.addCustomLine({ name: 'Alteration', priceMinor: 360 }); });
  const [first, second] = sale.order.lineItems;
  press('tender-split-chip');
  press(`cart-line-${second.id}-pick-plus`);
  press(`cart-line-${first.id}-pick-plus`);
  const row = screen.getByTestId('tender-quick');
  expect(Array.from(row.children).slice(0, 2).map((child) => child.getAttribute('data-testid')))
    .toEqual([`tender-picked-${first.id}`, `tender-picked-${second.id}`]);
  press(`tender-picked-${first.id}-remove`);
  expect(query(`tender-picked-${first.id}`)).toBeNull();
  expect(screen.getByTestId(`tender-picked-${second.id}`).textContent).toBe(`1 ${second.name}`);
  expect(tender.state.pickedUnits).toEqual({ [second.id]: 1 });
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(money(pickFigure(sale.order, { [second.id]: 1 })!.minor));
});

it('C7: the pick stays visible and cannot be removed while Take is pending', async () => {
  let settle!: (approved: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { settle = resolve; });
  const id = start({ withBill: true, beforeTake: () => pending });
  press('tender-split-chip');
  press(`cart-line-${id}-pick-plus`);
  press('tender-take');
  const chip = screen.getByTestId(`tender-picked-${id}`);
  expect(within(chip).getByRole('button', { name: 'Remove' }).getAttribute('aria-disabled')).toBe('true');
  press(`tender-picked-${id}-remove`);
  expect(tender.state.pickedUnits).toEqual({ [id]: 1 });
  expect(screen.getByTestId(`tender-picked-${id}`).textContent).toBe('1 Shirt');
  await act(async () => { settle(false); });
});

it('C9: an external method shows the pick followed by the balance chip', () => {
  const id = start({ withBill: true });
  press('tender-method-external');
  press('tender-split-chip');
  press(`cart-line-${id}-pick-plus`);
  expect(Array.from(screen.getByTestId('tender-quick').children, (child) => child.getAttribute('data-testid')))
    .toEqual([`tender-picked-${id}`, 'tender-quick-balance']);
});

it('N1, N2, N5: a line discount shows the note only between picking a unit and removing it', () => {
  const id = start({ withBill: true, discount: 'line' });
  press('tender-split-chip');
  expect(query('tender-discount-note')).toBeNull();
  press(`cart-line-${id}-pick-plus`);
  expect(screen.getByTestId('tender-discount-note').textContent).toBe('Prices include the discount');
  const row = screen.getByTestId('tender-quick');
  expect(Array.from(row.children, (child) => child.getAttribute('data-testid')).slice(0, 3))
    .toEqual([`tender-picked-${id}`, 'tender-discount-note', expect.stringMatching(/^tender-quick-/)]);
  press(`tender-picked-${id}-remove`);
  expect(query('tender-discount-note')).toBeNull();
});

it('N3: an order discount alone shows the note for a picked unit', () => {
  const id = start({ withBill: true, discount: 'order' });
  press('tender-split-chip');
  press(`cart-line-${id}-pick-plus`);
  expect(query('tender-discount-note')).not.toBeNull();
});

it('N4: a picked unit without a discount shows no note', () => {
  const id = start({ withBill: true });
  press('tender-split-chip');
  press(`cart-line-${id}-pick-plus`);
  expect(query(`tender-picked-${id}`)).not.toBeNull();
  expect(query('tender-discount-note')).toBeNull();
});

it('N6: a host-supplied plan with raw picks hides the discount note', () => {
  render(<SaleHarness capabilities={{ orderCreate: 5 }}>{(current) => {
    if (current.stage.kind !== 'tender') return null;
    const state = initTenderState({ methodId: 'cash', balanceMinor: current.order.balanceDueMinor });
    return <TenderPane sale={current} dispatch={vi.fn()} state={{ ...state, plan: { kind: 'even', ways: 2, from: 0 },
      pickedUnits: { [current.order.lineItems[0].id]: 1 } }} />;
  }}</SaleHarness>);
  act(() => { sale.add(blue, traits); });
  act(() => { sale.applyDiscount(sale.order.lineItems[0].id, { type: 'fixed', value: 50 }); });
  act(() => sale.startTender('cash'));
  expect(sale.order.display.discountMinor).toBeGreaterThan(0);
  expect(query('tender-quick')).not.toBeNull();
  expect(query('tender-discount-note')).toBeNull();
});

it('PI4: greys out Pick items while the sale has a return line', () => {
  start({ withReturn: true });
  expect(sale.order.lineItems.some((line) => line.unitPriceMinor < 0)).toBe(true);
  press('tender-split-chip');
  expect(toggle().getAttribute('aria-disabled')).toBe('true');
  press('tender-pick-items');
  expect(query('tender-pick-list')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI5: without pickList there is no toggle and the keypad shows', () => {
  start({ withList: false });
  press('tender-split-chip');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI6: a set plan hides the toggle and brings the keypad back', () => {
  start();
  press('tender-split-chip');
  press('tender-pick-items');
  expect(query('tender-keypad')).toBeNull();
  press('tender-split-even-2');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-pick-list')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI7: closing Split in the pick view and reopening it starts on the keypad', () => {
  start();
  press('tender-split-chip');
  press('tender-pick-items');
  expect(query('tender-pick-list')).not.toBeNull();
  press('tender-split-chip');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
  press('tender-split-chip');
  expect(toggle().textContent).toBe('Pick items');
  expect(query('tender-keypad')).not.toBeNull();
  expect(query('tender-pick-list')).toBeNull();
});

it('PI8: a false pickList (the `cond && <Cart/>` idiom) is no list: no toggle, and the keypad shows', () => {
  start({ list: false });
  press('tender-split-chip');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

it('PI9: a return line turns the picker off, so the tablet bill shows no steppers; without it the bill has them', () => {
  const id = start({ withList: false, withBill: true, withReturn: true });
  press('tender-split-chip');
  expect(tender.picker).toBeUndefined();
  expect(query(`cart-line-${id}-pick-plus`)).toBeNull();
  cleanup();
  const control = start({ withList: false, withBill: true });
  press('tender-split-chip');
  expect(tender.picker).toBeDefined();
  expect(query(`cart-line-${control}-pick-plus`)).not.toBeNull();
});

// The driver fixture of tender-pane-terminal.test.tsx, cut to the minimum: a simulated reader, connected and picked.
const reader: PaymentMethodDescriptor = {
  ...paymentMethodOf('external'), id: 'reader', title: 'Simulated card reader',
  capture: { mode: 'device', provider: SIMULATED_PROVIDER, hardware: { discovery: 'sdk', transports: [{ transport: 'bluetooth', offline: 'none', tips: 'none' }] } },
};

it('PI10: the reader line stays above the pick list in the pick view', async () => {
  const driver = createSimulatedDriver({ timing: { connectMs: 0, decisionMs: 0, readWindowMs: 0 } });
  const drivers = createPaymentDriverRegistry();
  drivers.register(driver);
  start({ methods: [...defaultPaymentMethods(), reader], drivers });
  await act(async () => {
    const [found] = await driver.discoverReaders!('bluetooth');
    await driver.connect!(found, null);
  });
  press('tender-method-reader');
  press('tender-split-chip');
  expect(query('reader-connection')).not.toBeNull();
  press('tender-pick-items');
  expect(query('tender-pick-list')).not.toBeNull();
  expect(query('reader-connection')).not.toBeNull();
  expect(query('tender-keypad')).toBeNull();
});

const enter = (minor: number) => { for (const digit of String(minor)) press(`tender-keypad-key-${digit}`); };

it('PI11: a return line added mid-split on the phone drops the picks and goes back to the keypad', () => {
  const id = start();
  press('tender-split-chip');
  press('tender-pick-items');
  fireEvent.click(within(screen.getByTestId('tender-pick-list')).getByTestId(`cart-line-${id}-pick-plus`));
  const figure = money(pickFigure(sale.order, { [id]: 1 })!.minor);
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(figure);
  let added: unknown;
  act(() => { added = sale.add(returned, traits); });
  expect(added).toEqual({ lineId: expect.any(String) });
  expect(sale.stage.kind).toBe('tender');
  expect(tender.state.pickedUnits).toEqual({});
  expect(query('tender-keypad')).not.toBeNull();
  expect(query('tender-pick-list')).toBeNull();
  expect(toggle().textContent).toBe('Pick items');
  expect(toggle().getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByTestId('tender-entry-amount').textContent).not.toBe(figure);
});

it('PI12: a return line added after a tablet bill pick clears it, so no units reach the next leg even once the line is removed', () => {
  const id = start({ withList: false, withBill: true });
  press('tender-split-chip');
  fireEvent.click(screen.getByTestId(`cart-line-${id}-pick-plus`));
  expect(tender.state.pickedUnits).toEqual({ [id]: 1 });
  let added: unknown;
  act(() => { added = sale.add(returned, traits); });
  expect(added).toEqual({ lineId: expect.any(String) });
  // The pane hides picks on a return sale whatever its reducer (PI15); removing the line shows whether useTender cleared them.
  act(() => sale.remove((added as { lineId: string }).lineId));
  expect(sale.order.lineItems.some((line) => line.unitPriceMinor < 0)).toBe(false);
  // Take on the default entry: a stale pick would make it the pick figure and put its units on the leg.
  const balance = sale.order.balanceDueMinor;
  press('tender-take');
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0].amountMinor).toBe(balance);
  expect(Object.keys(sale.order.payments[0].units ?? {})).toEqual([]);
});

// Even 2 with both legs typed below the balance: the plan has no legs left while a balance is still due (#2050).
function exhaustEven2() {
  const id = start();
  press('tender-split-chip');
  press('tender-split-even-2');
  for (let leg = 0; leg < 2; leg += 1) { enter(500); press('tender-take'); }
  expect(sale.order.payments).toHaveLength(2);
  expect(sale.order.balanceDueMinor).toBeGreaterThan(0);
  expect(tender.state.splitView).toBe(false);
  return id;
}

it('PI13: a plan with no legs left is cleared, and reopening Split shows Pick items', () => {
  exhaustEven2();
  press('tender-split-chip');
  expect(tender.state.splitView).toBe(true);
  expect(tender.state.plan).toBeNull();
  expect(tender.picker).toBeDefined();
  expect(query('tender-pick-items')).not.toBeNull();
});

it('PI13b: a pick after the plan with no legs left is cleared takes exactly its figure, with its unit', () => {
  const id = exhaustEven2();
  press('tender-split-chip');
  press('tender-pick-items');
  fireEvent.click(within(screen.getByTestId('tender-pick-list')).getByTestId(`cart-line-${id}-pick-plus`));
  expect(tender.state.pickedUnits).toEqual({ [id]: 1 });
  const figure = pickFigure(sale.order, { [id]: 1 })!.minor;
  const before = sale.order.balanceDueMinor;
  expect(figure).toBeGreaterThan(0);
  expect(figure).toBeLessThan(before);
  press('tender-pick-items');
  press('tender-take');
  expect(sale.order.payments).toHaveLength(3);
  expect(sale.order.payments[2]).toMatchObject({ amountMinor: figure, units: { [id]: 1 } });
  expect(sale.order.balanceDueMinor).toBe(before - figure);
});

it('PI13c: a live plan closed with the Split chip and reopened offers Pick items', () => {
  start();
  press('tender-split-chip');
  press('tender-split-even-2');
  enter(500);
  press('tender-take');
  expect(sale.order.payments).toHaveLength(1);
  expect(tender.state.plan).not.toBeNull();
  press('tender-split-chip');
  expect(tender.state.plan).toBeNull();
  expect(tender.state.splitView).toBe(false);
  press('tender-split-chip');
  expect(tender.state.splitView).toBe(true);
  expect(tender.picker).toBeDefined();
  expect(query('tender-pick-items')).not.toBeNull();
});

// Behaviour change (#2050): the last leg clears the plan, so a void after it no longer revives the plan; the entry pre-types the balance.
it('V1: even 2 on an odd total, both legs taken then the second voided in the ledger: no plan, and the entry is the voided share', () => {
  start();
  expect(sale.order.balanceDueMinor % 2).toBe(1);
  press('tender-split-chip');
  press('tender-split-even-2');
  press('tender-take');
  press('tender-take');
  expect(sale.order.payments).toHaveLength(2);
  const [first, second] = sale.order.payments;
  expect(first.amountMinor - second.amountMinor).toBe(1);
  expect(sale.order.balanceDueMinor).toBe(0);
  expect(tender.state.plan).toBeNull();
  press(`tender-leg-${second.id}-void`);
  expect(sale.order.balanceDueMinor).toBe(second.amountMinor);
  expect(tender.state.plan).toBeNull();
  expect(tender.state.entryMinor).toBe(second.amountMinor);
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(money(second.amountMinor));
});

it.each([true, 0])('PI14: a pickList of %s is no list: no toggle, and the keypad shows', (list) => {
  start({ list });
  press('tender-split-chip');
  expect(query('tender-pick-items')).toBeNull();
  expect(query('tender-keypad')).not.toBeNull();
});

// A pane on the host's own reducer (tender-pane-plan-picks.test.tsx's harness): no useTender effect clears its picks.
let direct: { state: TenderState; dispatch: (action: TenderAction) => void };
function DirectPane() {
  const [state, dispatch] = useReducer(tenderReducer, { methodId: 'cash', balanceMinor: sale.order.balanceDueMinor }, initTenderState);
  direct = { state, dispatch };
  return <TenderPane sale={sale} state={state} dispatch={dispatch} />;
}

it('C6: a host-supplied plan hides raw picks', () => {
  render(<SaleHarness>{(current) => {
    if (current.stage.kind !== 'tender') return null;
    const state = initTenderState({ methodId: 'cash', balanceMinor: current.order.balanceDueMinor });
    return <TenderPane sale={current} dispatch={vi.fn()} state={{ ...state, plan: { kind: 'even', ways: 2, from: 0 },
      pickedUnits: { [current.order.lineItems[0].id]: 1 } }} />;
  }}</SaleHarness>);
  act(() => { sale.add(blue, traits); });
  act(() => sale.startTender('cash'));
  expect(query('tender-quick')).not.toBeNull();
  expect(screen.queryAllByTestId(/^tender-picked-/)).toHaveLength(0);
});

it('C10: the chip caps a raw pick at the unpaid quantity', () => {
  render(<SaleHarness>{() => <DirectPane />}</SaleHarness>);
  act(() => { sale.add(blue, traits); });
  const lineId = sale.order.lineItems[0].id;
  act(() => sale.setQuantity(lineId, 2));
  act(() => sale.startTender('cash'));
  act(() => direct.dispatch({ type: 'open-split' }));
  act(() => direct.dispatch({ type: 'set-split-units', lineId, units: 3, unpaidUnits: 3 }));
  expect(direct.state.pickedUnits).toEqual({ [lineId]: 3 });
  expect(screen.getByTestId(`tender-picked-${lineId}`).textContent).toBe('2 Shirt');
});

it('PI15, C6: a pane on its own reducer never shows or charges picks on a return sale', { timeout: 20_000 }, () => {
  render(<SaleHarness>{() => <DirectPane />}</SaleHarness>);
  act(() => { sale.add(blue, traits); });
  const id = sale.order.lineItems[0].id;
  act(() => sale.setQuantity(id, 2));
  act(() => { sale.add(returned, traits); });
  act(() => sale.startTender('cash'));
  act(() => direct.dispatch({ type: 'open-split' }));
  act(() => direct.dispatch({ type: 'set-split-units', lineId: id, units: 1, unpaidUnits: 2 }));
  expect(direct.state.pickedUnits).toEqual({ [id]: 1 });
  expect(screen.queryAllByTestId(/^tender-picked-/)).toHaveLength(0);
  const balance = sale.order.balanceDueMinor;
  expect(pickFigure(sale.order, { [id]: 1 })!.minor).toBeLessThan(balance);
  expect(screen.getByTestId('tender-entry-amount').textContent).toBe(money(balance));
  press('tender-take');
  expect(sale.order.payments).toHaveLength(1);
  expect(sale.order.payments[0].amountMinor).toBe(balance);
  expect(sale.order.payments[0].units).toBeUndefined();
});
