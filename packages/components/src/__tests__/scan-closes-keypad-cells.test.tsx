import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditSnapshot } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useBarcodeScanner, type ProductEditCell, type ProductEditController } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';
import { READ_AS_SCAN } from '../sale/entry-limits';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const doc = { id: 'beanie', title: 'Beanie', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 18, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const money = (amount: number) => ({ amount, currency: 'EUR', taxInclusive: false });
const snapshot: ProductEditSnapshot = { stockOnHand: { quantity: 52 }, basePrice: money(1800), salePrice: money(1500) };
function setup(hook: boolean) {
  let cell: ProductEditCell = { phase: 'reading', snapshot: null, notice: null };
  const commit = vi.fn<ProductEditController['commit']>(), onScan = vi.fn();
  function Screen() {
    useBarcodeScanner({ enabled: hook, onScan });
    const edit: ProductEditController = { targetOf: () => ({ productId: doc.id }), stateOf: () => cell, open: vi.fn(), commit, dismiss: vi.fn() };
    return <ProductTable items={[doc]} columns={useProductsScreenColumns({ edit })} />;
  }
  const tree = () => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Screen /><PortalHost /></ConnectorProvider>;
  const { rerender } = render(tree());
  return { commit, onScan, answerRead() { cell = { phase: 'open', snapshot, notice: null }; rerender(tree()); } };
}
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
function press(key: string, gap: number) {
  const target = document.activeElement ?? document.body;
  if (fireEvent.keyDown(target, { key }) && key === 'Enter' && target.getAttribute('role') === 'button') fireEvent.click(target);
  wait(gap);
}

function stockKeys(keys: string[], madeGap: number, handledGap: number) {
  const { commit, onScan, answerRead } = setup(true);
  answerRead();
  const trigger = screen.getByTestId('product-edit-stockOnHand');
  act(() => trigger.focus());
  fireEvent.click(trigger);
  wait(300);
  expect(screen.getByTestId('product-edit-stockOnHand-value').textContent).toBe('52');
  wait(1);
  const start = performance.now();
  if (madeGap > handledGap) wait(keys.length * madeGap);
  keys.forEach((key, index) => {
    wait(handledGap);
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'timeStamp', { value: start + index * madeGap });
    fireEvent(document.activeElement ?? document.body, event);
  });
  wait(1000);
  return { commit, onScan };
}

it('K5 a delayed scan closes the stock keypad without writing and reports the whole code', () => {
  const code = '4006381333931';
  const { commit, onScan } = stockKeys([...code, 'Enter'], 4, 30);
  expect(screen.queryByTestId('product-edit-stockOnHand-value')).toBeNull();
  expect(commit).not.toHaveBeenCalled();
  expect(screen.getByTestId('product-edit-stockOnHand').textContent).toBe('52');
  expect(screen.getByTestId('product-edit-error').textContent).toBe(READ_AS_SCAN);
  expect(onScan).toHaveBeenCalledExactlyOnceWith(code);
});

it('K6 queued typing stays visible in the open stock keypad', () => {
  const { commit, onScan } = stockKeys([...'12345678'], 120, 1);
  expect(screen.getByTestId('product-edit-stockOnHand-value').textContent).toBe('12345678');
  expect(commit).not.toHaveBeenCalled();
  expect(onScan).not.toHaveBeenCalled();
});

it.each(['basePrice', 'stockOnHand'])('%s clears the scan message when typing after the store answers', (field) => {
  const { answerRead } = setup(true);
  const name = `product-edit-${field}`;
  act(() => screen.getByTestId(name).focus());
  fireEvent.click(screen.getByTestId(name));
  wait(300);
  for (const key of [...'4006381333931', 'Enter']) press(key, 4);
  wait(1000);
  answerRead();
  act(() => screen.getByTestId(name).focus());
  fireEvent.click(screen.getByTestId(name));
  wait(300);
  expect(screen.getByTestId('product-edit-error').textContent).toBe(READ_AS_SCAN);
  press('7', 300);
  expect(screen.queryByTestId('product-edit-error')).toBeNull();
});

describe.each([['stockOnHand', '52'], ['basePrice', '€18.00'], ['salePrice', '€15.00']])('%s cell', (field, stored) => {
  const name = `product-edit-${field}`;
  it.each([false, true])('L11 00000123 with a slow first gap and Enter closes without writing, hook %s', (hook) => {
    const { commit, answerRead } = setup(hook);
    answerRead();
    act(() => screen.getByTestId(name).focus());
    fireEvent.click(screen.getByTestId(name));
    wait(300);
    expect(screen.queryByTestId(`${name}-value`)).not.toBeNull();
    press('0', 40);
    for (const key of [...'0000123', 'Enter']) press(key, 4);
    wait(1000);
    expect(screen.queryByTestId(`${name}-value`)).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByTestId(name).textContent).toBe(stored);
    expect(screen.getByTestId('product-edit-error').textContent).toBe(READ_AS_SCAN);
  });
  describe.each(['4006381333931', '00000123'])('%s', (code) => {
    const rows = [false, true].flatMap((hook) => [false, true].flatMap((read) => ['', '2'].map((before) => [hook, read, before] as const)));
    it.each(rows)('hook %s, store read %s, "%s" typed before: closed, nothing sent, the stored number', (hook, read, before) => {
      const { commit, onScan, answerRead } = setup(hook);
      if (read) answerRead();
      act(() => screen.getByTestId(name).focus());
      fireEvent.click(screen.getByTestId(name));
      wait(300);
      expect(screen.queryByTestId(`${name}-value`)).not.toBeNull();
      if (before) press(before, 300);
      for (const key of [...code, 'Enter']) press(key, 4);
      wait(1000);
      expect(screen.queryByTestId(`${name}-value`)).toBeNull();
      expect(screen.getByTestId('product-edit-error').textContent).toBe(READ_AS_SCAN);
      if (!read) answerRead();
      wait(1000);
      expect(commit).not.toHaveBeenCalled();
      expect(screen.getByTestId(name).textContent).toBe(stored);
      expect(screen.getByTestId('product-edit-error').textContent).toBe(READ_AS_SCAN);
      expect(onScan.mock.calls).toEqual(hook ? [[code]] : []);
    });
  });
});
