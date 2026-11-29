import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const prefix = '[@tallyui/components] beforeVoid was passed without afterVoid';
const settings = { ...pricing, taxRatesPpm: { default: 0 } };
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.mocked(console.warn).mockRestore(); vi.unstubAllEnvs(); });

function start(afterVoid?: Parameters<typeof Tender>[0]['afterVoid']) {
  const ledger = (beforeVoid: () => void) => <SaleHarness settings={settings}>{(sale) => <Tender sale={sale} beforeVoid={beforeVoid} afterVoid={afterVoid} />}</SaleHarness>;
  const { rerender } = render(ledger(vi.fn()));
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 5000));
  act(() => sale.startTender('cash'));
  act(() => { sale.addTender({ method: 'cash', amountMinor: 1000 }); });
  return () => rerender(ledger(vi.fn()));
}

it('W1: an unpaired beforeVoid never warns in production', () => {
  vi.stubEnv('NODE_ENV', 'production');
  start();
  expect(console.warn).not.toHaveBeenCalled();
});

it('W2: paired hooks do not warn', () => {
  start(vi.fn());
  expect(console.warn).not.toHaveBeenCalled();
});

it('W3: the ledger warns only once for unpaired hooks, including across rerenders', () => {
  const rerender = start();
  rerender();
  rerender();
  expect(console.warn).toHaveBeenCalledTimes(1);
  expect(vi.mocked(console.warn).mock.calls[0][0].startsWith(prefix)).toBe(true);
});
