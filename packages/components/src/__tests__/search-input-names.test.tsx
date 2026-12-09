import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { Catalogue } from '../sale/catalogue';

afterEach(cleanup);

// catalogue.test.tsx mocks SearchInput, so the real field's name is checked here (#2040).
it('names the Catalogue search field after its placeholder', () => {
  render(<Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />);
  expect(screen.getByRole('searchbox', { name: 'Search or scan barcode / SKU' })).toBeDefined();
});
