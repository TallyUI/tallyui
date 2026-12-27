import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditSnapshot } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { useBarcodeScanner, type ProductEditCell, type ProductEditController } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';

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
      if (!read) answerRead();
      wait(1000);
      expect(commit).not.toHaveBeenCalled();
      expect(screen.getByTestId(name).textContent).toBe(stored);
      expect(screen.queryByTestId('product-edit-error')).toBeNull();
      expect(onScan.mock.calls).toEqual(hook ? [[code]] : []);
    });
  });
});
