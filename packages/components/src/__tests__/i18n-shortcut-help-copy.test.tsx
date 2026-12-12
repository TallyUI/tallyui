import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { ShortcutHelpSheet, ShortcutProvider, type ShortcutId, type ShortcutProviderProps } from '../shell/shortcuts';

const fr = { fr: {
  'shortcut_help.title': 'Raccourcis clavier',
  'shortcut_help.label_sale_search': 'Rechercher des produits',
  'shortcut_help.label_sale_checkout': 'Encaisser',
  'shortcut_help.label_cart_new': 'Nouveau panier',
  'shortcut_help.label_cart_prev': 'Panier précédent',
  'shortcut_help.label_cart_next': 'Panier suivant',
  'shortcut_help.label_cart_discount': 'Ajouter une remise',
  'shortcut_help.label_cart_void': 'Annuler la commande',
  'shortcut_help.label_shortcuts_help': 'Raccourcis clavier',
} };

const de = { de: {
  'shortcut_help.key_alt': 'Alt', 'shortcut_help.key_ctrl': 'Strg',
  'shortcut_help.key_shift': 'Umschalt', 'shortcut_help.key_meta': 'Win',
} };

afterEach(cleanup);

function Harness({ children, ...props }: ShortcutProviderProps) {
  return <ShortcutProvider {...props}>{children}<PortalHost /></ShortcutProvider>;
}

function altSlash() {
  const event = new KeyboardEvent('keydown', { code: 'Slash', key: '/', altKey: true, cancelable: true });
  act(() => { window.dispatchEvent(event); });
}

const row = (id: ShortcutId) => screen.getByTestId(`shortcut-help-sheet-${id}`).textContent;

it('S1 translates the heading and all eight built-in rows', () => {
  render(<I18nProvider locale="fr" resources={fr}><Harness><ShortcutHelpSheet /></Harness></I18nProvider>);
  altSlash();
  expect(screen.getByRole('heading', { name: 'Raccourcis clavier' })).toBeTruthy();
  expect(row('sale.search')).toContain('Rechercher des produits');
  expect(row('sale.checkout')).toContain('Encaisser');
  expect(row('cart.new')).toContain('Nouveau panier');
  expect(row('cart.prev')).toContain('Panier précédent');
  expect(row('cart.next')).toContain('Panier suivant');
  expect(row('cart.discount')).toContain('Ajouter une remise');
  expect(row('cart.void')).toContain('Annuler la commande');
  expect(row('shortcuts.help')).toContain('Raccourcis clavier');
});

it('S2 preserves a consumer action label verbatim', () => {
  render(<I18nProvider locale="fr" resources={fr}>
    <Harness actions={[{ id: 'vendure:hold-order', label: 'Hold order', chord: 'Alt+H' }]}><ShortcutHelpSheet /></Harness>
  </I18nProvider>);
  altSlash();
  expect(row('vendure:hold-order')).toContain('Hold order');
});

it('S3 prefers an explicit title over the catalogue', () => {
  render(<I18nProvider locale="fr" resources={fr}><Harness><ShortcutHelpSheet title="Mes raccourcis" /></Harness></I18nProvider>);
  altSlash();
  expect(screen.getByRole('heading', { name: 'Mes raccourcis' })).toBeTruthy();
});

it('S4 keeps the English heading and labels without an i18n provider', () => {
  render(<Harness><ShortcutHelpSheet /></Harness>);
  altSlash();
  expect(screen.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeTruthy();
  expect(row('sale.search')).toContain('Search products');
  expect(row('sale.checkout')).toContain('Checkout');
  expect(row('cart.new')).toContain('New cart');
  expect(row('cart.prev')).toContain('Previous cart');
  expect(row('cart.next')).toContain('Next cart');
  expect(row('cart.discount')).toContain('Add discount');
  expect(row('cart.void')).toContain('Void order');
  expect(row('shortcuts.help')).toContain('Keyboard shortcuts');
});

it('S5 translates the non-Mac modifier keycaps', () => {
  render(<I18nProvider locale="de" resources={de}>
    <Harness bindings={{ 'sale.search': 'Ctrl+Shift+Meta+F' }}><ShortcutHelpSheet mac={false} /></Harness>
  </I18nProvider>);
  altSlash();
  for (const key of ['Strg', 'Umschalt', 'Win']) expect(row('sale.search')).toContain(key);
  for (const key of ['Ctrl', 'Shift', 'Meta']) expect(row('sale.search')).not.toContain(key);
});

it('S6 keeps the Mac glyphs whatever the locale', () => {
  render(<I18nProvider locale="de" resources={de}>
    <Harness bindings={{ 'sale.search': 'Ctrl+Shift+Meta+F' }}><ShortcutHelpSheet mac={true} /></Harness>
  </I18nProvider>);
  altSlash();
  for (const key of ['⌃', '⇧', '⌘']) expect(row('sale.search')).toContain(key);
  expect(row('sale.search')).not.toContain('Strg');
});
