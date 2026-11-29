import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Tender } from '../sale/tender';
import { blue, pricing, SaleHarness, sale, traits } from './sale-harness';

const prefix = '[@tallyui/components] beforeVoid was passed without afterVoid';
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.mocked(console.warn).mockRestore(); vi.unstubAllEnvs(); });

it('W4: an unpaired hook warns only when the cancel-payment view opens', () => {
  const beforeVoid = vi.fn();
  render(<SaleHarness settings={{ ...pricing, taxRatesPpm: { default: 0 } }}>{(sale) => <Tender sale={sale} ledger={false} beforeVoid={beforeVoid} />}</SaleHarness>);
  act(() => sale.add(blue, traits));
  act(() => sale.setUnitPrice(sale.order.lineItems[0].id, 2000));
  act(() => sale.startTender('cash'));
  act(() => { sale.addTender({ method: 'cash', amountMinor: 500 }); });
  const warnings = () => vi.mocked(console.warn).mock.calls.filter(([message]) => typeof message === 'string' && message.startsWith(prefix));
  expect(warnings()).toHaveLength(0);
  fireEvent.click(screen.getByText('Back'));
  expect(screen.getByTestId('tender-cancel-view')).toBeTruthy();
  expect(warnings()).toHaveLength(1);
});
