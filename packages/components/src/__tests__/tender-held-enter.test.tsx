// #3151: holding Enter on Take or Complete sale records one payment and completes once (rows T1-T10, C1-C4).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { paidUnitsByLine, splitUnitLines } from '@tallyui/pos';
import { TenderPane, type TenderPaneProps } from '../sale/tender-pane';
import { useTender } from '../sale/use-tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

type Props = Omit<TenderPaneProps, 'sale' | 'state' | 'dispatch'>;
type Completed = NonNullable<Parameters<typeof SaleHarness>[0]['onSaleCompleted']>;
const click = (id: string) => fireEvent.click(screen.getByTestId(id));
const enter = (minor: number) => { for (const digit of String(minor)) click(`tender-keypad-key-${digit}`); };
/** The sale's payments: the receipt's order once completed, else the builder's. */
const legs = () => sale.stage.kind === 'receipt' ? sale.stage.order.payments : sale.order.payments;
const amounts = () => legs().map((leg) => leg.amountMinor);
const due = () => sale.order.balanceDueMinor;
const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);

let tender: ReturnType<typeof useTender>;
let complete: ReturnType<typeof vi.fn<() => Promise<void>>>;
let addTender: ReturnType<typeof vi.fn<(input: Parameters<typeof sale.addTender>[0]) => string | null>>;
let onSaleCompleted: ReturnType<typeof vi.fn<Completed>>;
beforeEach(() => {
  complete = vi.fn(() => sale.complete());
  addTender = vi.fn((input) => sale.addTender(input));
  onSaleCompleted = vi.fn<Completed>().mockResolvedValue(undefined);
});
afterEach(cleanup);

function Pane(props: Props) {
  tender = useTender(sale, props.methods);
  return <TenderPane sale={{ ...sale, complete, addTender }} state={tender.state} dispatch={tender.dispatch} {...props} />;
}

/** A 10.00 sale in tender: `quantity` units of one product that add up to it. */
function start(props: Props = {}, quantity = 1) {
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }} onSaleCompleted={onSaleCompleted}>{() => <Pane {...props} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 1000 / quantity));
  if (quantity > 1) {
    act(() => sale.setQuantity(sale.order.lineItems[0].id, quantity));
    act(() => { expect(sale.splitLine(sale.order.lineItems[0].id)).toBeNull(); });
  }
  act(() => sale.startTender('cash'));
  expect(due()).toBe(1000);
}

function startSplit(ways: number, method: 'cash' | 'external', props: Props = {}) {
  start(props);
  click(`tender-method-${method}`);
  click('tender-split-chip');
  click(`tender-split-even-${ways}`);
}

async function startPaid() {
  start();
  await act(async () => { click('tender-take'); });
  expect(amounts()).toEqual([1000]);
  expect(complete).not.toHaveBeenCalled();
}

// jsdom omits the browser's default click on Enter keydown. A disabled native button gets no click from either.
function press(el: HTMLElement, key: string, repeat = false) {
  const go = fireEvent.keyDown(el, { key, repeat });
  if (go && key === 'Enter') fireEvent.click(el);
  return go;
}
const settle = () => new Promise((done) => { setTimeout(done, 0); });

/** One fresh Enter on the focused button. */
async function down(id: string) {
  const el = screen.getByTestId(id);
  expect(el.tagName).toBe('BUTTON');
  act(() => { el.focus(); });
  expect(document.activeElement).toBe(el);
  await act(async () => { press(el, 'Enter'); await settle(); });
}
/** Repeats go to whatever holds the focus: the page body once the button has left the screen. */
async function repeat(times: number) {
  for (let i = 0; i < times; i++) {
    await act(async () => { press(document.activeElement as HTMLElement, 'Enter', true); await settle(); });
  }
}
async function hold(id: string) { await down(id); await repeat(4); }
const release = () => { act(() => { fireEvent.keyUp(document.activeElement as HTMLElement, { key: 'Enter' }); }); };

it('T1: cash for the full amount records one payment of 10.00', async () => {
  start();
  await hold('tender-take');
  expect(amounts()).toEqual([1000]);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(due()).toBe(0);
});

it('T2: 20.00 typed in cash records one payment with 10.00 change', async () => {
  start();
  enter(2000);
  await hold('tender-take');
  expect(legs()).toMatchObject([{ method: 'cash', amountMinor: 1000, tenderedMinor: 2000, changeMinor: 1000 }]);
  expect(legs()).toHaveLength(1);
  expect(addTender).toHaveBeenCalledTimes(1);
});

it('T3: a 2-way split by card records one 5.00 and leaves 5.00 due', async () => {
  startSplit(2, 'external');
  await hold('tender-take');
  expect(legs()).toMatchObject([{ method: 'external', amountMinor: 500 }]);
  expect(amounts()).toEqual([500]);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(due()).toBe(500);
});

it('T4: a 3-way split in cash records one share and leaves the rest due', async () => {
  startSplit(3, 'cash');
  await hold('tender-take');
  expect(amounts()).toEqual([333]);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(due()).toBe(667);
});

it('T5: 4.00 typed in cash records one 4.00 and leaves 6.00 due', async () => {
  start();
  enter(400);
  await hold('tender-take');
  expect(amounts()).toEqual([400]);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(due()).toBe(600);
});

it('T6: one of two picked lines is paid once and the other line is still due', async () => {
  start({}, 2);
  const lines = splitUnitLines(sale.order);
  expect(lines.map((line) => line.totalMinor)).toEqual([500, 500]);
  const first = sale.order.lineItems[0].id;
  click('tender-split-chip');
  act(() => { tender.picker!.onPick(first, 1); });
  await hold('tender-take');
  expect(legs()).toMatchObject([{ amountMinor: 500, units: { [first]: 1 } }]);
  expect(legs()).toHaveLength(1);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(due()).toBe(500);
  expect(paidUnitsByLine(tender.state.unitAllocations, legs().map((leg) => leg.id))).toEqual({ [first]: 1 });
});

it('T7: beforeTake is asked once and one 5.00 is recorded', async () => {
  let answer!: (value: boolean) => void;
  const beforeTake = vi.fn(() => new Promise<boolean>((done) => { answer = done; }));
  startSplit(2, 'external', { beforeTake });
  await down('tender-take');
  expect((screen.getByTestId('tender-take') as HTMLButtonElement).disabled).toBe(true);
  await repeat(1);
  await act(async () => { answer(true); await settle(); });
  expect(amounts()).toEqual([500]);
  await repeat(3);
  expect(beforeTake).toHaveBeenCalledTimes(1);
  expect(amounts()).toEqual([500]);
  expect(due()).toBe(500);
});

it('T8: with completeOnPaid one 5.00 is recorded and the sale is not completed', async () => {
  startSplit(2, 'external', { completeOnPaid: true });
  await hold('tender-take');
  expect(amounts()).toEqual([500]);
  expect(complete).not.toHaveBeenCalled();
  expect(onSaleCompleted).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
  expect(due()).toBe(500);
});

it('T9: a new Enter after the held one records the second 5.00 once', async () => {
  startSplit(2, 'external');
  await hold('tender-take');
  expect(amounts()).toEqual([500]);
  release();
  await hold('tender-take');
  expect(amounts()).toEqual([500, 500]);
  expect(addTender).toHaveBeenCalledTimes(2);
  expect(due()).toBe(0);
});

// Escape on the pane is the keypad's Clear (its document listener prevents the default), so the button is checked without it.
it.each([[false, [' ', 'Escape']], [true, [' ']]] as const)('T10: repeats of other keys on Take are left alone and record nothing (physicalKeys %s)', async (physicalKeys, keys) => {
  startSplit(2, 'external', { physicalKeys });
  const el = screen.getByTestId('tender-take');
  act(() => { el.focus(); });
  for (const key of keys) {
    for (let i = 0; i < 3; i++) act(() => { expect(press(el, key, true), `"${key}" default`).toBe(true); });
  }
  if (physicalKeys) act(() => { press(el, 'Escape', true); });
  expect(addTender).not.toHaveBeenCalled();
  expect(amounts()).toEqual([]);
  expect(due()).toBe(1000);
});

it('C1: Complete sale completes once', async () => {
  await startPaid();
  await hold('tender-complete');
  expect(complete).toHaveBeenCalledTimes(1);
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(amounts()).toEqual([1000]);
});

it('C1 (slow save): Complete sale is called once while the save is still running', async () => {
  let saved!: () => void;
  onSaleCompleted.mockImplementation(() => new Promise<void>((done) => { saved = done; }));
  await startPaid();
  await hold('tender-complete');
  expect(sale.stage.kind).toBe('tender');
  await act(async () => { saved(); await settle(); });
  await repeat(1);
  expect(sale.stage.kind).toBe('receipt');
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(complete).toHaveBeenCalledTimes(1);
});

it('C2 and C3: a failed save is not retried by the held key; a new Enter completes once', async () => {
  onSaleCompleted.mockImplementationOnce(() => { throw new Error('disk full'); });
  await startPaid();
  await hold('tender-complete');
  // C2
  expect(complete).toHaveBeenCalledTimes(1);
  expect(onSaleCompleted).toHaveBeenCalledTimes(1);
  expect(sale.stage.kind).toBe('tender');
  expect(alerts()).toContain('The sale could not be saved: disk full');
  // C3
  release();
  await hold('tender-complete');
  expect(complete).toHaveBeenCalledTimes(2);
  expect(onSaleCompleted).toHaveBeenCalledTimes(2);
  expect(onSaleCompleted.mock.calls[1][0].id).toBe(onSaleCompleted.mock.calls[0][0].id);
  expect(sale.stage.kind).toBe('receipt');
  expect(amounts()).toEqual([1000]);
});

it.each([false, true])('C4: the key held on Take does not complete the paid sale (pinnedAction %s)', async (pinnedAction) => {
  start({ pinnedAction });
  await hold('tender-take');
  expect(amounts()).toEqual([1000]);
  expect(addTender).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('tender-complete')).toBeTruthy();
  expect(complete).not.toHaveBeenCalled();
  expect(sale.stage.kind).toBe('tender');
});
