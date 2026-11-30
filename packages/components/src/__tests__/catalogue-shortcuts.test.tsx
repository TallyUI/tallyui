import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { Catalogue } from '../sale/catalogue';
import { ShortcutProvider, useShortcut } from '../shell/shortcuts';

afterEach(cleanup);

function Checkout({ run }: { run: () => void }) {
  useShortcut('sale.checkout', run);
  return null;
}

function mount(withProvider: boolean, checkout = vi.fn()) {
  const catalogue = <Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />;
  render(withProvider ? <ShortcutProvider><Checkout run={checkout} />{catalogue}</ShortcutProvider> : catalogue);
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

// #1545 ruling (c): Alt+letter chords stay active in a field, so Alt+P still checks out from the search box.
it('K4 checks out with Alt+P from the typed-in search box without inserting a character', () => {
  const checkout = vi.fn();
  const searchbox = mount(true, checkout) as HTMLInputElement;
  fireEvent.change(searchbox, { target: { value: 'shirt' } });
  expect(searchbox.value).toBe('shirt');
  act(() => searchbox.focus());
  // macOS Option+P types 'π'; the prevented keydown is what keeps it out of the field.
  expect(fireEvent.keyDown(searchbox, { code: 'KeyP', key: 'π', altKey: true })).toBe(false);
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(searchbox.value).toBe('shirt');
});
