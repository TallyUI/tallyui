import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { minorUnitDigits } from '@tallyui/core';
import { SALE_SAVING } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { LinePopover } from '../sale/line-popover';
import { LineRecordEditor } from '../sale/line-record-editor';
import { PriceForm } from '../sale/price-form';
import { QuantityKeypad } from '../sale/quantity-keypad';
import { blue, click, pricing, SaleHarness, sale, traits } from './sale-harness';

// jsdom has no window size; the Cart sees a tablet, so its Price column shows.
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ width: 1024, height: 768, scale: 1, fontScale: 1 }),
}));

// A barcode scanner in keyboard mode types its digits and then Enter, which is Done in an open keypad.
afterEach(cleanup);
afterEach(() => { vi.useRealTimers(); });

const ISBN = '9780201379624';
const UPC = '036000291452';
const EAN8 = '96385074';
const TOO_LARGE = 'That number is too large. Nothing was changed.';
const DECIMALS = 'Use at most 2 decimal places.';

type Kind = 'count' | 'quantity' | 'price';
type Commit = 'apply' | 'close';
interface Setup { kind: Kind; commit?: Commit; value?: number; currency?: string; onRemove?: () => void; quickDiscounts?: number[] }

const byId = (id: string) => screen.getByTestId(id);
const focus = (element: HTMLElement) => act(() => element.focus());
/** A key goes to what has the focus, as the browser sends it, 40 ms after the last: faster is a scan, which closes the keypad. */
const press = (key: string) => { vi.setSystemTime(Date.now() + 40); fireEvent.keyDown(document.activeElement!, { key }); };
const type = (keys: string) => [...keys].forEach(press);
/** A pointer press focuses the button first. */
const point = (id: string) => { focus(byId(id)); fireEvent.click(byId(id)); };
const isOpen = (kind: Kind) => screen.queryByTestId(`${kind}-popover-overlay`) !== null;
const panel = (kind: Kind) => byId(`${kind}-popover-panel`).firstElementChild;

function openFrom(id: string) {
  focus(byId(id));
  press('Enter');
  fireEvent.click(byId(id));
}

/** Opens the real keypad; `write` is its onApply or onCommit, `told` its onCloseRefused or onRefused. */
function setup({ kind, commit = 'close', value = kind === 'price' ? 800 : 5, currency = 'USD', onRemove, quickDiscounts }: Setup,
  write = vi.fn((_to: number): string | null | Promise<string | null> => null)) {
  const told = vi.fn();
  render(<><button data-testid="outside" />
    {kind === 'count' ? <QuantityKeypad name="Shirt" value={value} onCommit={write} onRefused={told} />
      : <LinePopover kind={kind} lineName="Shirt" currency={currency} value={value} commit={commit} onRemove={onRemove}
        quickDiscounts={quickDiscounts} onApply={write as (to: number) => string | null} onCloseRefused={told} />}
    <PortalHost /></>);
  openFrom(`${kind}-popover-trigger`);
  return { write, told };
}

/** The number the open panel shows. */
const line = (kind: Kind, commit: Commit = 'close') =>
  byId(kind !== 'price' && commit === 'close' ? `${kind}-popover-qty-value` : `${kind}-popover-value`).textContent;

/** Refused: the message is shown once, the keypad is open with the focus on its panel, and its line is back to the stored value. */
function expectRefused({ kind, commit }: Setup, shown = byId(`${kind}-popover-trigger-value`).textContent, message = TOO_LARGE) {
  expect(isOpen(kind)).toBe(true);
  expect(within(byId(`${kind}-popover`)).getAllByRole('alert').map((alert) => alert.textContent)).toEqual([message]);
  expect(line(kind, commit)).toBe(shown);
  expect(document.activeElement).toBe(panel(kind));
}

const KINDS: Setup[] = [{ kind: 'quantity' }, { kind: 'quantity', commit: 'apply' }, { kind: 'count' },
  { kind: 'price' }, { kind: 'price', commit: 'apply' }];
const label = ({ kind, commit = 'close' }: Setup) => (kind === 'count' ? kind : `${kind} ${commit}`);

it.each<[string, Setup, string, string]>([
  ['D1', { kind: 'quantity', value: 1 }, ISBN, 'Enter'],
  ['D2', { kind: 'quantity', commit: 'apply', value: 1 }, ISBN, 'quantity-popover-apply'],
  ['D3', { kind: 'count', value: 3 }, ISBN, 'Enter'],
  ['D4', { kind: 'count', value: 3 }, ISBN, 'count-popover-done'],
  ['D5', { kind: 'price' }, ISBN, 'Enter'],
  ['D6', { kind: 'price', commit: 'apply' }, ISBN, 'Enter'],
  ...KINDS.map((props): [string, Setup, string, string] => [`D7 (${label(props)})`, props, UPC, 'Enter']),
  ...KINDS.map((props): [string, Setup, string, string] => [`D8 (${label(props)})`, props, EAN8, 'Enter']),
])('%s: a scanned barcode is refused whole', (_row, props, code, done) => {
  const { write, told } = setup(props);
  type(code);
  if (done === 'Enter') press('Enter'); else point(done);
  expectRefused(props);
  expect(write).not.toHaveBeenCalled();
  expect(told).not.toHaveBeenCalled();
});

// 12,000,000.00 stored. IDR and COP have no decimals in Node's Intl, so D14 uses the naira, which has two.
const NGN: Setup = { kind: 'price', currency: 'NGN', value: 1_200_000_000 };
it('D14: the naira has two decimals', () => expect(minorUnitDigits('NGN')).toBe(2));

it.each<[string, Setup, string, number | null]>([
  ['D9', { kind: 'quantity' }, '999999', 999_999],
  ['D9', { kind: 'quantity' }, '1000000', null],
  ['D9 (apply)', { kind: 'quantity', commit: 'apply' }, '999999', 999_999],
  ['D9 (apply)', { kind: 'quantity', commit: 'apply' }, '1000000', null],
  ['D10', { kind: 'count' }, '9999999', 9_999_999],
  ['D10', { kind: 'count' }, '10000000', null],
  ['D11', { kind: 'price' }, '9999999.99', 999_999_999],
  ['D11', { kind: 'price' }, '10000000', null],
  // The named limit: an 8-digit code is a possible price in a currency without decimals.
  ['D12', { kind: 'price', currency: 'JPY' }, EAN8, 96_385_074],
  ['D12', { kind: 'price', currency: 'JPY' }, ISBN, null],
  ['D13', { kind: 'price', currency: 'KWD', value: 8000 }, '999999.999', 999_999_999],
  ['D13', { kind: 'price', currency: 'KWD', value: 8000 }, '1000000', null],
  // Its minor units are past the largest safe integer, which parsePrice alone calls "Enter a number."
  ['D13 (past a safe integer)', { kind: 'price', currency: 'KWD', value: 8000 }, ISBN, null],
  ['D14', NGN, '11500000', 1_150_000_000],
  ['D14', NGN, '120000000', 12_000_000_000],
  ['D14', NGN, '120000001', null],
  ['D14', NGN, ISBN, null],
])('%s: %j, %s typed and Enter writes %s', (_row, props, typed, written) => {
  const { write } = setup(props);
  type(typed);
  press('Enter');
  expect(write.mock.calls).toEqual(written === null ? [] : [[written]]);
  if (written === null) expectRefused(props); else expect(isOpen(props.kind)).toBe(false);
});

describe.each(KINDS.map((props) => [label(props), props] as const))('%s', (_label, props) => {
  const { kind, commit = 'close' } = props;

  it('400 digits are over the limit, not infinite or no number', { timeout: 20_000 }, () => {
    const { write } = setup(props);
    type('9'.repeat(400));
    press('Enter');
    expectRefused(props);
    expect(write).not.toHaveBeenCalled();
  });

  it('D15: after a refusal the next number is typed from the start', () => {
    const { write } = setup(props);
    type(ISBN);
    press('Enter');
    press('7');
    expect(line(kind, commit)).toBe('7');
    expect(within(byId(`${kind}-popover`)).queryByRole('alert')).toBeNull();
    press('Enter');
    expect(write.mock.calls).toEqual([[kind === 'price' ? 700 : 7]]);
    expect(isOpen(kind)).toBe(false);
  });

  it('D16: after a refusal Enter closes and writes nothing', () => {
    const { write, told } = setup(props);
    type(ISBN);
    press('Enter');
    press('Enter');
    expect(isOpen(kind)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
  });

  it.each([
    ['a press outside', () => fireEvent.click(byId(`${kind}-popover-overlay`))],
    ['the focus leaving', () => focus(byId('outside'))],
  ])(`${kind === 'count' ? 'D17' : commit === 'close' ? 'D18' : 'D19'}: %s closes and writes nothing${commit === 'close' ? ', and the host is told once' : ''}`, (_how, leave) => {
    const { write, told } = setup(props);
    type(ISBN);
    leave();
    expect(isOpen(kind)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(told.mock.calls).toEqual(commit === 'close' ? [[TOO_LARGE]] : []);
  });

  it('D20: Escape closes, writes nothing and tells nobody', () => {
    const { write, told } = setup(props);
    type(ISBN);
    press('Escape');
    expect(isOpen(kind)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
  });
});

it('D15: a count of 5 after a refusal is written once', () => {
  const { write } = setup({ kind: 'count', value: 3 });
  type(ISBN);
  press('Enter');
  press('5');
  press('Enter');
  expect(write.mock.calls).toEqual([[5]]);
});

it.each<[string, Kind, () => void, number]>([
  ['D21: + on a quantity', 'quantity', () => point('quantity-popover-step-up'), 6],
  ['D21: − on a quantity', 'quantity', () => point('quantity-popover-step-down'), 4],
  ['D21: + on a count', 'count', () => point('count-popover-step-up'), 6],
  ['D21: − on a count', 'count', () => point('count-popover-step-down'), 4],
  ['D22: ArrowUp on a count', 'count', () => press('ArrowUp'), 6],
  ['D22: ArrowDown on a count', 'count', () => press('ArrowDown'), 4],
])('%s with a barcode typed is refused, and the next one steps from the stored value', async (_row, kind, step, next) => {
  const { write, told } = setup({ kind });
  type(ISBN);
  step();
  expectRefused({ kind });
  expect(write).not.toHaveBeenCalled();
  expect(told).not.toHaveBeenCalled();
  await act(async () => step());
  expect(write.mock.calls).toEqual([[next]]);
});

it('the step row is the stored value\'s while a barcode is typed: Remove still removes', () => {
  const onRemove = vi.fn();
  const { write, told } = setup({ kind: 'quantity', value: 1, onRemove });
  type(ISBN);
  expect(screen.queryByTestId('quantity-popover-step-down')).toBeNull();
  point('quantity-popover-remove');
  expect(onRemove).toHaveBeenCalledTimes(1);
  expect(isOpen('quantity')).toBe(false);
  expect(write).not.toHaveBeenCalled();
  expect(told).not.toHaveBeenCalled();
});

it.each<[Kind, number]>([['quantity', 1], ['count', 0]])('the step row is the stored value\'s: − stays disabled on a %s of %i', (kind, value) => {
  const { write } = setup({ kind, value });
  const disabled = () => byId(`${kind}-popover-step-down`).getAttribute('aria-disabled');
  expect(disabled()).toBe('true');
  type(ISBN);
  expect(disabled()).toBe('true');
  point(`${kind}-popover-step-down`);
  expect(write).not.toHaveBeenCalled();
});

it.each<[Kind, number]>([['quantity', 2_000_000], ['count', 20_000_000]])('D23: a step has no limit (%s)', async (kind, value) => {
  const { write } = setup({ kind, value });
  await act(async () => point(`${kind}-popover-step-up`));
  expect(write.mock.calls).toEqual([[value + 1]]);
});

it.each<Commit>(['close', 'apply'])('D24: a quick discount has no limit (%s)', (commit) => {
  const { write } = setup({ kind: 'price', commit, value: 2_000_000_000, quickDiscounts: [10] });
  point('price-discount-10');
  point(commit === 'close' ? 'price-popover-done' : 'price-popover-apply');
  expect(write.mock.calls).toEqual([[1_800_000_000]]);
  expect(isOpen('price')).toBe(false);
});

it('D29: a refused count leaves the step that was sent alone, and its answer leaves the refusal', async () => {
  let settle!: (message: null) => void;
  const answer = new Promise<null>((resolve) => { settle = resolve; });
  const { write, told } = setup({ kind: 'count', value: 3 }, vi.fn(() => answer));
  point('count-popover-step-up');
  type(ISBN);
  press('Enter');
  expectRefused({ kind: 'count' }, '4');
  await act(async () => { settle(null); await answer; });
  expectRefused({ kind: 'count' }, '4');
  expect(write.mock.calls).toEqual([[4]]);
  expect(told).not.toHaveBeenCalled();
});

// Decimals that do not fit refuse the whole price: dropping only the digits past them would write 12.59 for a scan after 12.5.
describe('a price with too many decimals', () => {
  const PRICE: Setup = { kind: 'price', value: 1000 };
  const stored = () => byId('price-popover-trigger-value').textContent!;

  it.each<[string, Commit, string, string]>([
    ['P1', 'close', `12.5${ISBN}`, 'Enter'],
    ['P1 (apply)', 'apply', `12.5${ISBN}`, 'Enter'],
    ['P2', 'close', `12.5${ISBN}`, 'price-popover-done'],
    ['P2 (apply)', 'apply', `12.5${ISBN}`, 'price-popover-apply'],
    ['P5', 'close', '12.599', 'Enter'],
    ['P5 (apply)', 'apply', '12.599', 'Enter'],
  ])('%s: with commit="%s", %s is refused whole on %s and the next digits start a new number', (_row, commit, typed, done) => {
    const { write, told } = setup({ ...PRICE, commit });
    const confirm = () => (done === 'Enter' ? press('Enter') : point(done));
    type(typed);
    confirm();
    expectRefused({ kind: 'price', commit }, stored(), DECIMALS);
    expect(write).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
    type('7');
    confirm();
    expect(write.mock.calls).toEqual([[700]]);
    expect(isOpen('price')).toBe(false);
  });

  it.each([
    ['a press outside', () => fireEvent.click(byId('price-popover-overlay'))],
    ['the focus leaving', () => focus(byId('outside'))],
  ])('P3: %s closes, writes nothing and tells the host once', (_how, leave) => {
    const { write, told } = setup(PRICE);
    type(`12.5${ISBN}`);
    leave();
    expect(isOpen('price')).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(told.mock.calls).toEqual([[DECIMALS]]);
  });

  it('P4: Escape closes, writes nothing and tells nobody', () => {
    const { write, told } = setup(PRICE);
    type(`12.5${ISBN}`);
    // The digits are held, not dropped: they are what Escape throws away.
    expect(line('price')).toBe(`12.5${ISBN}`);
    press('Escape');
    expect(isOpen('price')).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(told).not.toHaveBeenCalled();
  });

  it.each<[string, Setup, string, string[], number]>([
    ['P6', PRICE, '12.599', ['Backspace'], 1259],
    ['P7', PRICE, '12.50', [], 1250],
    ['P8', PRICE, '12.', [], 1200],
    ['P9', { kind: 'price', value: 1000, currency: 'JPY' }, '125', [], 125],
    ['P9 (a point types nothing)', { kind: 'price', value: 1000, currency: 'JPY' }, '12.5', [], 125],
    ['P10', { kind: 'price', value: 8000, currency: 'KWD' }, '1.234', [], 1234],
  ])('%s: %j, %s and %j writes %i', (_row, props, typed, keys, written) => {
    const { write, told } = setup(props);
    type(typed);
    keys.forEach(press);
    press('Enter');
    expect(write.mock.calls).toEqual([[written]]);
    expect(told).not.toHaveBeenCalled();
    expect(isOpen('price')).toBe(false);
  });

  it('P10: a currency with three decimals names its own limit', () => {
    const { write } = setup({ kind: 'price', value: 8000, currency: 'KWD' });
    type('1.2345');
    press('Enter');
    expectRefused({ kind: 'price' }, stored(), 'Use at most 3 decimal places.');
    expect(write).not.toHaveBeenCalled();
  });

  it('P11: after the refusal the message goes with the first new key, and 9.5 is written', () => {
    const { write } = setup(PRICE);
    type(`12.5${ISBN}`);
    press('Enter');
    expectRefused({ kind: 'price' }, stored(), DECIMALS);
    press('9');
    expect(within(byId('price-popover')).queryByRole('alert')).toBeNull();
    type('.5');
    press('Enter');
    expect(write.mock.calls).toEqual([[950]]);
  });

  it('P12: a quick discount key after the scan is of the stored price', () => {
    const { write } = setup({ ...PRICE, commit: 'apply', quickDiscounts: [10] });
    type(`12.5${ISBN}`);
    point('price-discount-10');
    point('price-popover-apply');
    expect(write.mock.calls).toEqual([[900]]);
    expect(isOpen('price')).toBe(false);
  });

  it('P14: over the limit and too many decimals is one message', () => {
    const { write } = setup(PRICE);
    type('99999999999.999');
    press('Enter');
    expectRefused({ kind: 'price' }, stored(), TOO_LARGE);
    expect(write).not.toHaveBeenCalled();
  });
});

describe('in the cart', () => {
  const alerts = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);

  it('D25: a quantity refused on a press outside shows once, under its own line, until that quantity is written', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => { sale.add(blue, traits); });
    act(() => { sale.addCustomLine({ name: 'Misc', priceMinor: 100 }); });
    const quantities = () => sale.order.lineItems.map(({ name, quantity }) => [name, quantity]);
    click('Edit quantity of Misc');
    type(ISBN);
    fireEvent.click(byId('quantity-popover-overlay'));
    expect(isOpen('quantity')).toBe(false);
    expect(quantities()).toEqual([['Shirt', 1], ['Misc', 1]]);
    expect(alerts()).toEqual([TOO_LARGE]);
    const block = screen.getAllByTestId('cart-line-block').find((item) => within(item).queryByText('Misc'))!;
    expect(within(block).getByTestId('cart-line-price-error').textContent).toBe(TOO_LARGE);
    click('Edit quantity of Shirt');
    type('2');
    press('Enter');
    expect(alerts()).toEqual([TOO_LARGE]);
    click('Edit quantity of Misc');
    type('3');
    press('Enter');
    expect(quantities()).toEqual([['Shirt', 2], ['Misc', 3]]);
    expect(alerts()).toEqual([]);
  });

  it('D25: a price refused on a press outside shows once under the line', () => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => { sale.add(blue, traits); });
    click('Edit price of Shirt');
    type(ISBN);
    fireEvent.click(byId('price-popover-overlay'));
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1250);
    expect(alerts()).toEqual([TOO_LARGE]);
  });

  it('D25: a written quantity leaves a price refusal of another kind on its line', () => {
    // The harness's real sale refuses only while saving, so Cart gets the sale with setUnitPrice wrapped to refuse.
    render(<><SaleHarness>{(sale) => <Cart sale={{ ...sale, setUnitPrice: () => SALE_SAVING }} canEditPrice lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => { sale.add(blue, traits); });
    click('Edit price of Shirt');
    type('9');
    fireEvent.click(byId('price-popover-overlay'));
    expect(alerts()).toEqual([SALE_SAVING]);
    click('Edit quantity of Shirt');
    type('2');
    press('Enter');
    expect(sale.order.lineItems[0].quantity).toBe(2);
    expect(alerts()).toEqual([SALE_SAVING]);
  });

  it.each([
    ['price', 'Edit price of Shirt', '7'],
    ['quantity', 'Edit quantity of Shirt', '2'],
  ])('P13: a price with too many decimals refused on a press outside shows under its line until its %s is written', (_what, edit, typed) => {
    render(<><SaleHarness>{(sale) => <Cart sale={sale} canEditPrice lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => { sale.add(blue, traits); });
    act(() => { sale.addCustomLine({ name: 'Misc', priceMinor: 100 }); });
    click('Edit price of Shirt');
    type(`12.5${ISBN}`);
    fireEvent.click(byId('price-popover-overlay'));
    expect(isOpen('price')).toBe(false);
    expect(sale.order.lineItems[0].unitPriceMinor).toBe(1250);
    expect(alerts()).toEqual([DECIMALS]);
    const block = screen.getAllByTestId('cart-line-block').find((item) => within(item).queryByText('Shirt'))!;
    expect(within(block).getByTestId('cart-line-price-error').textContent).toBe(DECIMALS);
    click(edit.replace('Shirt', 'Misc'));
    type(typed);
    press('Enter');
    expect(alerts()).toEqual([DECIMALS]);
    click(edit);
    type(typed);
    press('Enter');
    expect(sale.order.lineItems[0]).toMatchObject(typed === '7' ? { unitPriceMinor: 700, quantity: 1 } : { unitPriceMinor: 1250, quantity: 2 });
    expect(alerts()).toEqual([]);
  });

  it('D26: a stock refusal on a press outside still shows once', () => {
    render(<><SaleHarness settings={{ ...pricing, preventOverselling: true }} stockFor={() => ({ quantity: 1, status: 'in_stock' })}>
      {(sale) => <Cart sale={sale} lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => { sale.add(blue, traits); });
    click('Edit quantity of Shirt');
    type('3');
    fireEvent.click(byId('quantity-popover-overlay'));
    expect(sale.order.lineItems[0].quantity).toBe(1);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toContain('Only 1 available for Shirt');
  });
});

const NINES = '9'.repeat(400);
describe('PriceForm', () => {
  const setText = (value: string) => fireEvent.change(byId('price-input'), { target: { value } });
  function form(currency = 'USD', currentMinor = 800, quickDiscounts?: number[]) {
    const onApply = vi.fn(() => null);
    const onClose = vi.fn();
    render(<PriceForm lineName="Shirt" currency={currency} currentMinor={currentMinor} quickDiscounts={quickDiscounts} onApply={onApply} onClose={onClose} />);
    return { onApply, onClose };
  }

  it.each([
    ['Apply', ISBN, () => fireEvent.click(byId('price-apply'))],
    ['Enter', ISBN, () => fireEvent.keyDown(byId('price-input'), { key: 'Enter' })],
    ['Apply, 400 digits', NINES, () => fireEvent.click(byId('price-apply'))],
  ])('D27: a barcode and %s is refused and the form stays open', (_how, text, submit) => {
    const { onApply, onClose } = form();
    setText(text);
    submit();
    expect(byId('price-error').textContent).toBe(TOO_LARGE);
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    setText('7');
    submit();
    expect(onApply).toHaveBeenCalledExactlyOnceWith(700, undefined);
  });

  it('D27: the limit follows the current price, and a quick discount has none', () => {
    const { onApply } = form('NGN', 1_200_000_000, [10]);
    setText('120000001');
    fireEvent.click(byId('price-apply'));
    expect(onApply).not.toHaveBeenCalled();
    setText('120000000');
    fireEvent.click(byId('price-apply'));
    fireEvent.click(byId('price-discount-10'));
    fireEvent.click(byId('price-apply'));
    expect(onApply.mock.calls).toEqual([[12_000_000_000, undefined], [1_080_000_000, undefined]]);
  });
});

describe('LineRecordEditor', () => {
  const setPrice = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Regular Price' }), { target: { value } });
  function editor(currency = 'USD', regularUnitPriceMinor = 800) {
    const onApply = vi.fn(() => null);
    const onClose = vi.fn();
    render(<LineRecordEditor line={{ name: 'Shirt', sku: 'BLUE', regularUnitPriceMinor }} currency={currency} canEditPrice onApply={onApply} onClose={onClose} />);
    return { onApply, onClose };
  }

  it.each([['a barcode', ISBN], ['400 digits', NINES]])('D28: %s as the price is refused and nothing is written', (_what, text) => {
    const { onApply, onClose } = editor();
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Gift shirt' } });
    setPrice(text);
    click('Save');
    expect(screen.getByRole('alert').textContent).toBe(TOO_LARGE);
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('D28: the limit follows the stored price', () => {
    const { onApply } = editor('NGN', 1_200_000_000);
    setPrice('120000001');
    click('Save');
    expect(onApply).not.toHaveBeenCalled();
    setPrice('120000000');
    click('Save');
    expect(onApply.mock.calls).toEqual([[{ regularUnitPriceMinor: 12_000_000_000 }]]);
  });
});
