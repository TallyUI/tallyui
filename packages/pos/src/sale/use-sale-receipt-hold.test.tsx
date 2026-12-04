import type { ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { StoreSettings } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { receiptHold } from '../pos-order';
import { taxProviderProps } from '../store-settings';
import { TaxProvider } from '../tax';
import { catalogueEntries } from './catalogue';
import { useSale } from './use-sale';

afterEach(cleanup);

it('a completed sale with a server-captured leg holds its receipt', async () => {
  const pricing: StoreSettings = { currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 0 } };
  const traits = medusaConnector.traits.product;
  const entries = catalogueEntries([{
    id: 'shirt', title: 'Shirt', status: 'published', variants: [
      { id: 'blue', title: 'Blue', sku: 'BLUE', prices: [{ amount: 12.5, currency_code: 'eur' }] },
    ],
  }], traits);
  function Wrapper({ children }: { children: ReactNode }) {
    return <TaxProvider {...taxProviderProps(pricing)}>{children}</TaxProvider>;
  }
  const { result } = renderHook(() => useSale(pricing, {
    registerId: 'register-1', cashierRef: 'cashier@store.test', capabilities: { orderCreate: 5 },
  }), { wrapper: Wrapper });
  act(() => { result.current.add(entries[0], traits); });
  act(() => { result.current.addTender({ method: 'external', methodId: 'card', captureMode: 'server', amountMinor: 1250, status: 'captured' }); });
  await act(async () => { await result.current.complete(); });
  const { stage } = result.current;
  if (stage.kind !== 'receipt') throw new Error('Expected receipt');
  expect(receiptHold(stage.order, stage.posOrder)).toBe('wait');
});
