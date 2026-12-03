import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import { wooDoc } from './helpers';

afterEach(cleanup);
const wrapper = ({ children }: { children: ReactNode }) =>
  <ConnectorProvider connector={woocommerceConnector}>{children}<PortalHost /></ConnectorProvider>;

it("the table view's Category column reads Catalogue's traits", () => {
  const product = { ...wooDoc, id: 1, categories: [{ id: 10, name: 'Public' }, { id: 20, name: 'Private' }] };
  const traits = { ...wooProductTraits, getCategoryNames: () => ['Public'] };
  render(<Catalogue products={[product]} traits={traits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null}
    defaultViewState={{ view: 'table' }} />, { wrapper });
  expect(within(screen.getByTestId('product-row-1')).getAllByRole('cell')[5].textContent).toBe('Public');
  expect(screen.queryAllByRole('cell', { name: /Private/ })).toHaveLength(0);
});
