import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { Catalogue } from '../sale/catalogue';
import { ShortcutProvider } from '../shell/shortcuts';

afterEach(cleanup);

function mount(withProvider: boolean) {
  const catalogue = <Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />;
  render(withProvider ? <ShortcutProvider>{catalogue}</ShortcutProvider> : catalogue);
  const searchbox = screen.getAllByRole('searchbox')[0];
  act(() => searchbox.blur());
  expect(document.activeElement).not.toBe(searchbox);
  return searchbox;
}

it('KC1 focuses catalogue search with Alt+F inside a provider', () => {
  const searchbox = mount(true);
  expect(fireEvent.keyDown(document.body, { code: 'KeyF', key: 'f', altKey: true })).toBe(false);
  expect(document.activeElement).toBe(searchbox);
});

it('KC2 leaves catalogue search unfocused without a provider', () => {
  const searchbox = mount(false);
  expect(fireEvent.keyDown(document.body, { code: 'KeyF', key: 'f', altKey: true })).toBe(true);
  expect(document.activeElement).not.toBe(searchbox);
});
