import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditSnapshot } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useBarcodeScanner, useWedgeRule, type ProductEditController } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { EntryKeypad } from '../product/entry-keypad';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';
import { Cart } from '../sale/cart';
import { READ_AS_SCAN } from '../sale/entry-limits';
import { LinePopover } from '../sale/line-popover';
import { QuantityKeypad } from '../sale/quantity-keypad';
import { blue, sale, SaleHarness, traits } from './sale-harness';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const GAPS = [12, 123, 122, 123, 120, 123, 124];
const LONG = '4006381333931';
const MESSAGE = 'This was read as a barcode scan, so the typed number was not used. If you typed it, enter it again.';
const SCANNERS = ['none', 'hook', 'every hook', 'every rule'] as const;
type Scanner = typeof SCANNERS[number];
type Kind = 'price' | 'quantity' | 'count';
const id = (name: string) => screen.getByTestId(name);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const isOpen = (kind: Kind) => screen.queryByTestId(`${kind}-popover-panel`) !== null;
const typed = () => id('quantity-popover-qty-value').textContent;

function ScannerHook({ scanner }: { scanner: Scanner }) {
  useBarcodeScanner({ enabled: scanner === 'hook' || scanner === 'every hook', onScan: vi.fn(),
    gapRule: scanner === 'every hook' ? 'every' : undefined });
  useWedgeRule({ enabled: scanner === 'every rule', gapRule: 'every' });
  return null;
}

function open(trigger: string) {
  act(() => id(trigger).focus());
  fireEvent.click(id(trigger));
  wait(300);
}

function press(key: string) {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(event); });
  if (key === 'Enter' && !event.defaultPrevented && (target.tagName === 'BUTTON' || target.getAttribute('role') === 'button')) fireEvent.click(target);
}

// The first gap is before the second key. Repeat the pattern through Enter.
function send(text: string, gaps: number[], enter = true) {
  const keys = enter ? [...text, 'Enter'] : [...text];
  keys.forEach((key, index) => {
    if (index) wait(gaps[(index - 1) % gaps.length]);
    press(key);
  });
  wait(0);
}

function setup(kind: Kind, scanner: Scanner, commit: 'apply' | 'close' = 'close') {
  const write = vi.fn(() => null), refused = vi.fn();
  render(<>
    <ScannerHook scanner={scanner} />
    {kind === 'count' ? <QuantityKeypad name="Shirt" value={1} onCommit={write} onRefused={refused} />
      : <LinePopover kind={kind} lineName="Shirt" currency="EUR" value={kind === 'price' ? 800 : 1}
        commit={commit} onApply={write} onCloseRefused={refused} />}
    <PortalHost />
  </>);
  open(`${kind}-popover-trigger`);
  expect(isOpen(kind)).toBe(true);
  return { write, refused };
}

function shifted(code: string) {
  for (const key of code) {
    if (/[A-Z]/.test(key)) press('Shift');
    press(key);
    wait(10);
  }
  press('Enter');
}

it('NQ1: a scan with Shift before each capital closes the quantity keypad without writing', () => {
  const { write, refused } = setup('quantity', 'hook');
  shifted('SKU-BLUE-X42');
  wait(300);
  expect(write).not.toHaveBeenCalled();
  expect(isOpen('quantity')).toBe(false);
  expect(refused.mock.calls).toEqual([[READ_AS_SCAN]]);
});

it('NQ2: Backspace after key five still closes the quantity keypad without writing', () => {
  const { write, refused } = setup('quantity', 'hook');
  send('97802', [10], false);
  wait(10);
  press('Backspace');
  expect(typed()).toBe('9780');
  wait(10);
  send('01379624', [10]);
  wait(300);
  expect(write).not.toHaveBeenCalled();
  expect(isOpen('quantity')).toBe(false);
  expect(refused.mock.calls).toEqual([[READ_AS_SCAN]]);
});

describe.each(SCANNERS)('%s', (scanner) => {
  it.each(['close', 'apply'] as const)('F1 writes the whole price on Enter, commit %s', (commit) => {
    const { write, refused } = setup('price', scanner, commit);
    send('1234.56', GAPS);
    wait(300);
    expect(write.mock.calls).toEqual([[123456]]);
    expect(isOpen('price')).toBe(false);
    expect(refused).not.toHaveBeenCalled();
  });

  it.each([['F2', 'quantity'], ['F3', 'count']] as const)('%s writes the whole %s on Enter', (_row, kind) => {
    const { write } = setup(kind, scanner);
    send('0012345', GAPS);
    expect(write.mock.calls).toEqual([[12345]]);
  });

  it('F5 writes a price with three fast pairs', () => {
    const { write } = setup('price', scanner);
    send('1234.56', [12, 120, 10, 121, 11, 122, 120]);
    expect(write.mock.calls).toEqual([[123456]]);
  });
});

describe.each(['none', 'hook'] as const)('%s', (scanner) => {
  it('F4 closes the product keypad with the whole price', () => {
    const close = vi.fn(), onScan = vi.fn();
    function Host() {
      const [text, setText] = useState('8');
      return <EntryKeypad kind="price" testID="entry" label="Price" text={text} rest="8" places={2} busy={false}
        onOpen={vi.fn()} onText={(next) => { setText(next); return true; }}
        onClose={(discard) => close(discard, text)} onScan={onScan} />;
    }
    render(<><ScannerHook scanner={scanner} /><Host /><PortalHost /></>);
    open('entry');
    send('1234.56', GAPS);
    expect(close.mock.calls).toEqual([[false, '1234.56']]);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('F6 writes a fast pair followed by keys 60 ms apart', () => {
    const { write } = setup('price', scanner);
    send('1234.56', [10, 60, 60, 60, 60, 60, 60]);
    expect(write.mock.calls).toEqual([[123456]]);
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 7])('S1 a single late key at gap %i never writes a price', (late) => {
    const { write } = setup('price', scanner);
    send('00000123', Array.from({ length: 8 }, (_, i) => i === late ? 140 : 4));
    wait(300);
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['price', 'quantity'] as const)('S2 an uneven scan closes the %s keypad without writing', (kind) => {
    const { write } = setup(kind, scanner);
    send(LONG, [30, 15, 40, 20, 35, 22, 33]);
    wait(300);
    expect(isOpen(kind)).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('S3 a scan right after typing closes without writing', () => {
    const { write } = setup('price', scanner);
    send('123', [10, 120], false);
    wait(120);
    send(LONG, [4]);
    wait(300);
    expect(isOpen('price')).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });
});

it('F7 the second digit appears after the short run settles and Done writes both once', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(200);
  expect(typed()).toBe('12');
  fireEvent.click(id('quantity-popover-done'));
  expect(write.mock.calls).toEqual([[12]]);
});

it('F8 pressing Done before the short run settles writes both digits once', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(50);
  const done = id('quantity-popover-done');
  fireEvent.pointerDown(done);
  fireEvent.click(done);
  expect(write.mock.calls).toEqual([[12]]);
});

it('F9 Backspace edits the full number', () => {
  const { write } = setup('quantity', 'hook');
  send('123', [10, 120], false);
  wait(100);
  press('Backspace');
  expect(typed()).toBe('12');
  expect(write).not.toHaveBeenCalled();
});

it('F10 a short scan leaves its digits for the cashier to confirm', () => {
  const { write } = setup('quantity', 'hook');
  send('400638', [4]);
  wait(300);
  expect(isOpen('quantity')).toBe(true);
  expect(typed()).toBe('400638');
  expect(write).not.toHaveBeenCalled();
  press('Enter');
  expect(write.mock.calls).toEqual([[400638]]);
});

it('F11 Enter on a focused keypad key during typing does not write', () => {
  const { write } = setup('quantity', 'hook');
  send('123', [10, 120], false);
  wait(100);
  act(() => id('quantity-popover-keypad-key-4').focus());
  press('Enter');
  wait(300);
  expect(typed()).toBe('123');
  expect(write).not.toHaveBeenCalled();
});

it('F12 Enter right after a fast pair writes both digits', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10, 120]);
  expect(write.mock.calls).toEqual([[12]]);
});

it('F13 Backspace right after a fast pair takes off the second digit', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(50);
  press('Backspace');
  wait(300);
  expect(typed()).toBe('1');
  expect(write).not.toHaveBeenCalled();
});

it('Q1 the timer hands the late digit over in a change event', () => {
  const events: (string | undefined)[] = [];
  const onText = vi.fn(() => { events.push(window.event?.type); return true; });
  render(<><ScannerHook scanner="hook" />
    <EntryKeypad kind="count" testID="entry" label="Stock" text="8" rest="8" places={0} busy={false}
      onOpen={vi.fn()} onText={onText} onClose={vi.fn()} />
    <PortalHost /></>);
  open('entry');
  send('12', [10], false);
  expect(onText.mock.calls).toEqual([['1']]);
  wait(150);
  expect(onText.mock.calls).toEqual([['1'], ['12']]);
  expect(events).toEqual(['keydown', 'change']);
});

it('Q3 a digit before the typed Enter timer runs is left out of the write', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(120);
  press('Enter');
  expect(write).not.toHaveBeenCalled();
  press('7');
  expect(write.mock.calls).toEqual([[12]]);
  wait(300);
  expect(write.mock.calls).toEqual([[12]]);
});

it('Q4 a digit at the same moment as a typed Enter that was only just slow enough does not delay the write', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(65);
  press('Enter');
  expect(write).not.toHaveBeenCalled();
  press('7');
  expect(write.mock.calls).toEqual([[12]]);
  wait(300);
  expect(write.mock.calls).toEqual([[12]]);
});

it('E1 Enter after a late pair writes 12 immediately', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(150);
  press('Enter');
  expect(write.mock.calls).toEqual([[12]]);
});

it('E2 two Enters after a late pair write 12 once', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(150);
  press('Enter');
  expect(write.mock.calls).toEqual([[12]]);
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(write.mock.calls).toEqual([[12]]);
});

it('E3 Escape after Enter keeps the price written once', () => {
  const { write } = setup('price', 'hook');
  send('12', [10], false);
  wait(150);
  press('Enter');
  expect(write.mock.calls).toEqual([[1200]]);
  press('Escape');
  expect(write.mock.calls).toEqual([[1200]]);
});

it('E4 a slow digit after the late pair and Enter write 123 once', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(150);
  press('3');
  press('Enter');
  expect(write.mock.calls).toEqual([[123]]);
});

it('E5 Enter after slow typing writes 12 immediately', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [300], false);
  press('Enter');
  expect(write.mock.calls).toEqual([[12]]);
});

it('E6 an unmarked digit stopped at the window appears once', () => {
  const stop = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener('keydown', stop, true);
  try {
    setup('quantity', 'none');
    press('2');
    wait(150);
    expect(typed()).toBe('2');
  } finally {
    window.removeEventListener('keydown', stop, true);
  }
});

it('E7 a prevented unmarked digit that reaches the keypad appears once', () => {
  const prevent = (event: KeyboardEvent) => event.preventDefault();
  window.addEventListener('keydown', prevent, true);
  try {
    setup('quantity', 'none');
    press('2');
    wait(150);
    expect(typed()).toBe('2');
  } finally {
    window.removeEventListener('keydown', prevent, true);
  }
});

it('K1 ArrowUp after a late pair writes 13 once', () => {
  const { write } = setup('count', 'hook');
  send('12', [10], false);
  wait(150);
  press('ArrowUp');
  expect(write.mock.calls).toEqual([[13]]);
});

it('K2 ArrowDown after a late pair writes 11 once', () => {
  const { write } = setup('count', 'hook');
  send('12', [10], false);
  wait(150);
  press('ArrowDown');
  expect(write.mock.calls).toEqual([[11]]);
});

describe.each([['basePrice', 1200], ['stockOnHand', 12]] as const)('%s', (field, amount) => {
  const trigger = `product-edit-${field}`;
  const commit = vi.fn<ProductEditController['commit']>();
  beforeEach(() => {
    commit.mockClear();
    const doc = { id: 'beanie', title: 'Beanie', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
      prices: [{ amount: 18, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
    const snapshot: ProductEditSnapshot = { stockOnHand: { quantity: 52 }, basePrice: { amount: 1800, currency: 'EUR', taxInclusive: false } };
    const edit: ProductEditController = { targetOf: () => ({ productId: doc.id }), stateOf: () => ({ phase: 'open', snapshot, notice: null }),
      open: vi.fn(), commit, dismiss: vi.fn() };
    function Screen() {
      return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit })} />;
    }
    render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <ScannerHook scanner="hook" /><Screen /><PortalHost />
    </ConnectorProvider>);
    open(trigger);
  });

  it('K3 Tab after a late pair commits 12 once and closes the cell', () => {
    send('12', [10], false);
    wait(150);
    press('Tab');
    expect(commit.mock.calls).toEqual([[{ productId: 'beanie' }, field, amount]]);
    wait(1000);
    expect(commit.mock.calls).toEqual([[{ productId: 'beanie' }, field, amount]]);
    expect(screen.queryByTestId(`${trigger}-value`)).toBeNull();
  });

  it('K7 Tab after slow typing commits 12 immediately and allows focus to move', () => {
    send('12', [300], false);
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(true);
    expect(commit.mock.calls).toEqual([[{ productId: 'beanie' }, field, amount]]);
  });

  it('K8 Tab after a late pair allows the browser to move focus', () => {
    send('12', [10], false);
    wait(150);
    expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(true);
    expect(commit.mock.calls).toEqual([[{ productId: 'beanie' }, field, amount]]);
  });

  if (field === 'stockOnHand') it.each([1, 2])('Q2 Enter commits stock after a late pair and %i ArrowUp presses', (steps) => {
    send('12', [10], false);
    wait(150);
    press('ArrowUp');
    if (steps === 2) press('ArrowUp');
    press('Enter');
    expect(commit.mock.calls).toEqual([[{ productId: 'beanie' }, field, 12 + steps]]);
  });
});

it('K4 Q2 ArrowUp writes 13 before Enter closes the count keypad', () => {
  const { write } = setup('count', 'hook');
  send('12', [10], false);
  wait(150);
  press('ArrowUp');
  expect(write.mock.calls).toEqual([[13]]);
  expect(isOpen('count')).toBe(true);
  press('Enter');
  expect(write.mock.calls).toEqual([[13]]);
  wait(300);
  expect(isOpen('count')).toBe(false);
  expect(write.mock.calls).toEqual([[13]]);
});

it('K5 Enter before 7 writes only 12 after a late pair', () => {
  const { write } = setup('quantity', 'hook');
  send('12', [10], false);
  wait(150);
  press('Enter');
  expect(write.mock.calls).toEqual([[12]]);
  press('7');
  wait(300);
  expect(write.mock.calls).toEqual([[12]]);
});

it('K6 ArrowUp after slow typing writes 13 immediately', () => {
  const { write } = setup('count', 'hook');
  send('12', [300], false);
  press('ArrowUp');
  expect(write.mock.calls).toEqual([[13]]);
});

it('K9 Tab after a late pair in cart price stays unprevented and writes nothing', () => {
  const { write } = setup('price', 'hook');
  send('12', [10], false);
  wait(150);
  expect(fireEvent.keyDown(document.body, { key: 'Tab' })).toBe(true);
  wait(300);
  expect(write).not.toHaveBeenCalled();
});

it('K10 Escape after a late pair discards the cart price', () => {
  const { write } = setup('price', 'hook');
  send('12', [10], false);
  wait(150);
  press('Escape');
  wait(300);
  expect(write).not.toHaveBeenCalled();
  expect(isOpen('price')).toBe(false);
});

describe.each(['price', 'quantity'] as const)('%s', (kind) => {
  it.each(['close', 'apply'] as const)('S4 reports a scan once, commit %s', (commit) => {
    const { write, refused } = setup(kind, 'none', commit);
    send(LONG, [4]);
    wait(300);
    expect(isOpen(kind)).toBe(false);
    expect(write).not.toHaveBeenCalled();
    expect(refused.mock.calls).toEqual([[READ_AS_SCAN]]);
  });

  it('S6 shows the scan message in the cart until the next write', () => {
    render(<><SaleHarness>{(current) => <Cart sale={current} canEditPrice lineEditor="popover" lineCommit="close" />}</SaleHarness><PortalHost /></>);
    act(() => { sale.add(blue, traits); });
    const trigger = `${kind}-popover-trigger`;
    open(trigger);
    send(LONG, [4]);
    wait(300);
    expect(isOpen(kind)).toBe(false);
    expect(sale.order.lineItems[0]).toMatchObject({ quantity: 1, unitPriceMinor: 1250 });
    expect(id('cart-line-price-error').textContent).toBe(MESSAGE);
    open(trigger);
    send('23', [200]);
    expect(sale.order.lineItems[0]).toMatchObject(kind === 'price' ? { unitPriceMinor: 2300 } : { quantity: 23 });
    expect(screen.queryByTestId('cart-line-price-error')).toBeNull();
  });
});

it('S5 the refund keypad reports a scan once', () => {
  const { write, refused } = setup('count', 'none');
  send(LONG, [4]);
  wait(300);
  expect(isOpen('count')).toBe(false);
  expect(write).not.toHaveBeenCalled();
  expect(refused.mock.calls).toEqual([[MESSAGE]]);
});

it.each(['basePrice', 'stockOnHand'])('S7 the %s cell shows the scan message until the next typed key', (field) => {
  const doc = { id: 'beanie', title: 'Beanie', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
    prices: [{ amount: 18, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
  const snapshot: ProductEditSnapshot = { stockOnHand: { quantity: 52 }, basePrice: { amount: 1800, currency: 'EUR', taxInclusive: false } };
  const commit = vi.fn<ProductEditController['commit']>();
  const edit: ProductEditController = { targetOf: () => ({ productId: doc.id }), stateOf: () => ({ phase: 'open', snapshot, notice: null }),
    open: vi.fn(), commit, dismiss: vi.fn() };
  function Screen() {
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit })} />;
  }
  render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Screen /><PortalHost /></ConnectorProvider>);
  const trigger = `product-edit-${field}`;
  open(trigger);
  send(LONG, [4]);
  expect(id('product-edit-error').textContent).toBe(MESSAGE);
  wait(1000);
  expect(screen.queryByTestId(`${trigger}-value`)).toBeNull();
  expect(id('product-edit-error').textContent).toBe(MESSAGE);
  expect(commit).not.toHaveBeenCalled();
  open(trigger);
  expect(id('product-edit-error').textContent).toBe(MESSAGE);
  press('2');
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
});

it.each(['Escape', 'outside', 'typing'])('S8 closing by %s does not report a scan', (how) => {
  const { refused } = setup('price', 'none');
  if (how === 'Escape') press('Escape');
  else if (how === 'outside') fireEvent.click(id('price-popover-overlay'));
  else send('1234.56', [200]);
  wait(300);
  expect(isOpen('price')).toBe(false);
  expect(refused).not.toHaveBeenCalled();
});
