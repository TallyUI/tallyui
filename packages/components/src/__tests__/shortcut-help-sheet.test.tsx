import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Platform } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { wooProductTraits } from '@tallyui/connector-woocommerce';
import { PortalHost } from '@tallyui/primitives';
import { Catalogue } from '../sale/catalogue';
import { ShortcutHelpSheet, ShortcutProvider, useShortcut, useShortcutBlock, type ShortcutId, type ShortcutProviderProps } from '../shell/shortcuts';
import { chordKeycaps } from '../shell/shortcuts/format-chord';

afterEach(cleanup);

function Harness({ children, ...props }: ShortcutProviderProps) {
  return <ShortcutProvider {...props}>{children}<PortalHost /></ShortcutProvider>;
}

function Checkout({ run }: { run: () => void }) {
  useShortcut('sale.checkout', run);
  return null;
}

function Blocker() {
  useShortcutBlock();
  return null;
}

function altSlash() {
  const event = new KeyboardEvent('keydown', { code: 'Slash', key: '/', altKey: true, cancelable: true });
  act(() => { window.dispatchEvent(event); });
  return event;
}

const title = () => screen.queryByRole('heading', { name: 'Keyboard shortcuts' });
const row = (id: ShortcutId) => screen.getByTestId(`shortcut-help-sheet-${id}`);

it('H1 opens the sheet with Alt+/ and prevents the event', () => {
  render(<ShortcutHelpSheet />, { wrapper: Harness });
  expect(title()).toBeNull();
  expect(altSlash().defaultPrevented).toBe(true);
  expect(title()).not.toBeNull();
});

it('H2 captures availability before the sheet blocks shortcuts', () => {
  render(<Harness><Checkout run={vi.fn()} /><ShortcutHelpSheet /></Harness>);
  altSlash();
  expect(row('sale.checkout').getAttribute('aria-disabled')).not.toBe('true');
  expect(row('cart.void').getAttribute('aria-disabled')).toBe('true');
  expect(row('shortcuts.help').getAttribute('aria-disabled')).toBe('true');
});

it.each([[true, '⌥'], [false, 'Alt']] as const)('H3 formats the Previous cart keycaps for mac=%s', (mac, alt) => {
  render(<ShortcutHelpSheet mac={mac} />, { wrapper: Harness });
  altSlash();
  const previous = within(row('cart.prev'));
  expect(previous.getByText(alt)).toBeTruthy();
  expect(previous.getByText('←')).toBeTruthy();
});

it('H3 formats Ctrl+Shift+Slash both ways', () => {
  expect(chordKeycaps('Ctrl+Shift+Slash', true)).toEqual(['⌃', '⇧', '/']);
  expect(chordKeycaps('Ctrl+Shift+Slash', false)).toEqual(['Ctrl', 'Shift', '/']);
});

it('H3b uses given non-Mac names', () => {
  expect(chordKeycaps('Ctrl+Alt+Shift+Meta+Slash', false, { Alt: 'Wahl', Ctrl: 'Strg', Shift: 'Umschalt', Meta: 'Win' }))
    .toEqual(['Strg', 'Wahl', 'Umschalt', 'Win', '/']);
});

it('H4 runs Checkout exactly once after the title leaves the document', () => {
  const checkout = vi.fn(() => expect(title()).toBeNull());
  render(<Harness><Checkout run={checkout} /><ShortcutHelpSheet /></Harness>);
  altSlash();
  fireEvent.click(row('sale.checkout'));
  expect(title()).toBeNull();
  expect(checkout).toHaveBeenCalledTimes(1);
});

it('H5 ignores a press on the disabled Void order row', () => {
  const checkout = vi.fn();
  const onOpenChange = vi.fn();
  render(<Harness><Checkout run={checkout} /><ShortcutHelpSheet onOpenChange={onOpenChange} /></Harness>);
  altSlash();
  onOpenChange.mockClear();
  fireEvent.click(row('cart.void'));
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(checkout).not.toHaveBeenCalled();
  expect(title()).not.toBeNull();
});

it('H6 focuses the catalogue searchbox from the Search products row', () => {
  render(<Harness>
    <Catalogue products={[]} traits={wooProductTraits} currency="EUR" onSelect={vi.fn()} lastSyncedAt={null} />
    <ShortcutHelpSheet />
  </Harness>);
  const searchbox = screen.getAllByRole('searchbox')[0];
  act(() => searchbox.blur());
  expect(document.activeElement).not.toBe(searchbox);
  altSlash();
  fireEvent.click(row('sale.search'));
  expect(document.activeElement).toBe(searchbox);
});

it('H7 closes without checking out while another overlay blocks', () => {
  const checkout = vi.fn();
  const view = (blocked: boolean) => <Harness><Checkout run={checkout} /><ShortcutHelpSheet />{blocked && <Blocker />}</Harness>;
  const { rerender } = render(view(false));
  altSlash();
  rerender(view(true));
  fireEvent.click(row('sale.checkout'));
  expect(title()).toBeNull();
  expect(checkout).not.toHaveBeenCalled();
});

it('H8 omits a row with a null binding', () => {
  render(<Harness bindings={{ 'cart.void': null }}><ShortcutHelpSheet /></Harness>);
  altSlash();
  expect(title()).not.toBeNull();
  expect(screen.queryByTestId('shortcut-help-sheet-cart.void')).toBeNull();
});

it('H9 renders nothing on native and does not prevent Alt+/', () => {
  Object.assign(Platform, { OS: 'ios' });
  try {
    const { container } = render(<ShortcutHelpSheet open />, { wrapper: Harness });
    expect(container.firstChild).toBeNull();
    expect(altSlash().defaultPrevented).toBe(false);
  } finally {
    Object.assign(Platform, { OS: 'web' });
  }
});

it('H10 requests a controlled open without showing the sheet', () => {
  const onOpenChange = vi.fn();
  render(<ShortcutHelpSheet open={false} onOpenChange={onOpenChange} />, { wrapper: Harness });
  altSlash();
  expect(onOpenChange).toHaveBeenCalledWith(true);
  expect(screen.queryByTestId('shortcut-help-sheet')).toBeNull();
});

it('H11 drops a row press whose close the controlled parent refuses', () => {
  const checkout = vi.fn();
  const view = (open: boolean) => <Harness><Checkout run={checkout} /><ShortcutHelpSheet open={open} onOpenChange={() => {}} /></Harness>;
  const { rerender } = render(view(false));
  act(() => { rerender(view(true)); });
  fireEvent.click(row('sale.checkout'));
  expect(checkout).not.toHaveBeenCalled();
  expect(title()).not.toBeNull();
  act(() => { rerender(view(false)); });
  expect(title()).toBeNull();
  expect(checkout).not.toHaveBeenCalled();
});

it('H12 closes without checking out once the provider is disabled', () => {
  const checkout = vi.fn();
  const view = (enabled: boolean) => <Harness enabled={enabled}><Checkout run={checkout} /><ShortcutHelpSheet /></Harness>;
  const { rerender } = render(view(true));
  altSlash();
  act(() => { rerender(view(false)); });
  fireEvent.click(row('sale.checkout'));
  expect(title()).toBeNull();
  expect(checkout).not.toHaveBeenCalled();
});
