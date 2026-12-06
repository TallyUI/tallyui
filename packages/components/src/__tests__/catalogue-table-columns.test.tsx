import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { woocommerceConnector, wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import { posProductColumns } from '../product/pos-product-columns';
import { Catalogue } from '../sale/catalogue';
import { wooDoc } from './helpers';

afterEach(cleanup);
const wrapper = ({ children }: { children: ReactNode }) =>
  <ConnectorProvider connector={woocommerceConnector}>{children}<PortalHost /></ConnectorProvider>;
const products = [{ ...wooDoc, id: 1, name: 'Apron', type: 'variable' }, { ...wooDoc, id: 2, name: 'Bowl', type: 'simple' }];
const props = { products, traits: wooProductTraits, currency: 'EUR', onSelect: vi.fn(), lastSyncedAt: null };
const columns = posProductColumns(wooProductTraits, undefined, { show: { type: true } });
const headers = () => screen.getAllByRole('columnheader').map((header) => header.textContent);

it('keeps the default trait headers when columns are omitted', () => {
  render(<Catalogue {...props} defaultViewState={{ view: 'table' }} />, { wrapper });
  expect(headers()).toEqual(['Name', 'SKU', 'Barcode', 'Price', 'Stock', 'Category']);
});

it('passes the supplied columns to the table view', () => {
  render(<Catalogue {...props} columns={columns} defaultViewState={{ view: 'table' }} />, { wrapper });
  expect(headers()).toEqual(['Product Name', 'Type', 'Price']);
});

it('uses the supplied Type column to order Catalogue results', () => {
  render(<Catalogue {...props} columns={columns} defaultViewState={{ view: 'table', sort: { field: 'type', dir: 'asc' } }} />, { wrapper });
  expect(screen.getAllByTestId(/^product-row-\d+$/).map((element) => element.getAttribute('data-testid')))
    .toEqual(['product-row-2', 'product-row-1']);
});
