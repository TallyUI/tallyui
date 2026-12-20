import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMoney } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import type { OpenSale, ParkedOrderSummary } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { OpenSaleTabs } from '../sale/open-sale-tabs';
import { ParkedSales, type ParkedSalesProps } from '../sale/parked-sales';

const dimensions = { width: 1280, height: 800 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => ({ ...dimensions, scale: 1, fontScale: 1 }),
}));

// ADR-102 point 7, slice 5d: the parked-sales panel and the open-sale tabs read their copy through `t`, in the same English as before.
afterEach(() => { cleanup(); vi.useRealTimers(); });

const TABLE: Record<string, string> = {
  'common.cancel': 'Cancel', 'pos_cart.items_count_one': '{count} item', 'pos_cart.items_count_other': '{count} items',
  // v2's own keys and English.
  'common.guest': 'Guest', 'pos_cart.new_order': 'New order', 'pos_cart.new_cart_tab': 'New',
  'pos_checkout.chip_paid_receipt': 'Paid · receipt',
  // New keys.
  'parked_sales.title': 'Parked sales', 'parked_sales.close_panel': 'Close panel', 'parked_sales.park': 'Park this sale',
  'parked_sales.empty': 'No parked sales.', 'parked_sales.discard_confirm': 'Discard this parked sale?', 'parked_sales.discard': 'Discard',
  'parked_sales.resume_label': 'Resume parked sale', 'parked_sales.resume': 'Resume', 'parked_sales.discard_label': 'Discard parked sale',
  'pos_cart.stale_hours': '{hours} h', 'pos_cart.guest_with': 'Guest · {what}', 'pos_checkout.chip_partly_paid': 'Partly paid · {due} due',
  'pos_checkout.chip_paid_awaiting_store': 'Paid · awaiting store', 'pos_checkout.chip_awaiting_store_due': 'Awaiting store · {due} due',
};

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['sale/parked-sales.tsx', 'sale/open-sale-tabs.tsx'];

// Bare words, caught in any quoting: `>W<` as JSX text, `{'W'}`, `{"W"}` and `{`W`}`.
const WORDS = ['Parked sales', 'Park this sale', 'Discard', 'Cancel', 'Resume', 'Guest', 'New'];
const LITERALS = ['"Close panel"', '>No parked sales.<', '>Discard this parked sale?<', '"Resume parked sale"', '"Discard parked sale"',
  '`Awaiting store · ${', "'Paid · awaiting store'", "'Paid · receipt'",
  "'item' : 'items'", '`Guest · ${', '`Partly paid · ${', '"New order"', '} h`'];
const PATTERNS = [...WORDS.flatMap((word) => [`>${word}<`, `'${word}'`, `"${word}"`, `\`${word}\``]), ...LITERALS];

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. */
function literalsIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return PATTERNS.filter((pattern) => code.includes(pattern));
}

const fr = { fr: {
  'common.detail_separator': ' – ',
  'common.cancel': 'Annuler', 'common.guest': 'Invité', 'pos_cart.items_count_one': '{count} article', 'pos_cart.items_count_other': '{count} articles',
  'pos_cart.new_order': 'Nouvelle commande', 'pos_cart.new_cart_tab': 'Nouveau',
  'parked_sales.title': 'Ventes en attente', 'parked_sales.close_panel': 'Fermer le panneau', 'parked_sales.park': 'Mettre la vente en attente',
  'parked_sales.empty': 'Aucune vente en attente.', 'parked_sales.discard_confirm': 'Supprimer cette vente en attente ?', 'parked_sales.discard': 'Supprimer',
  'parked_sales.resume_label': 'Reprendre la vente en attente', 'parked_sales.resume': 'Reprendre', 'parked_sales.discard_label': 'Supprimer la vente en attente',
  'pos_cart.stale_hours': 'il y a {hours} h', 'pos_cart.guest_with': 'Client invité · {what}', 'pos_checkout.chip_partly_paid': 'Partiellement payé · {due} restant',
  'pos_checkout.chip_paid_awaiting_store': 'Payé · en attente du magasin', 'pos_checkout.chip_awaiting_store_due': 'En attente du magasin · {due} restant',
  'pos_checkout.chip_paid_receipt': 'Payé · reçu',
} };
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' });

const LOCALES = [{
  name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>,
  title: 'Ventes en attente', close: 'Fermer le panneau', park: 'Mettre la vente en attente', empty: 'Aucune vente en attente.',
  confirm: 'Supprimer cette vente en attente ?', discard: 'Supprimer', cancel: 'Annuler', one: '1 article', three: '3 articles',
  resume: 'Reprendre', resumeLabel: 'Reprendre la vente en attente', discardLabel: 'Supprimer la vente en attente',
  guest: 'Invité', guestOne: 'Client invité · Shirt', guestThree: 'Client invité · 3 articles', guestOneCount: 'Client invité · 1 article',
  due: (amount: number) => `Partiellement payé · ${eur(amount)} restant`, sep: ' – ', age: 'il y a 5 h', newOrder: 'Nouvelle commande', newTab: 'Nouveau',
  paidAwaiting: 'Payé · en attente du magasin', awaitingDue: (amount: number) => `En attente du magasin · ${eur(amount)} restant`,
}, {
  name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>,
  title: 'Parked sales', close: 'Close panel', park: 'Park this sale', empty: 'No parked sales.',
  confirm: 'Discard this parked sale?', discard: 'Discard', cancel: 'Cancel', one: '1 item', three: '3 items',
  resume: 'Resume', resumeLabel: 'Resume parked sale', discardLabel: 'Discard parked sale',
  guest: 'Guest', guestOne: 'Guest · Shirt', guestThree: 'Guest · 3 items', guestOneCount: 'Guest · 1 item',
  due: (amount: number) => `Partly paid · ${eur(amount)} due`, sep: ' · ', age: '5 h', newOrder: 'New order', newTab: 'New',
  paidAwaiting: 'Paid · awaiting store', awaitingDue: (amount: number) => `Awaiting store · ${eur(amount)} due`,
}];

const rows: ParkedOrderSummary[] = [
  { id: 'one', parkedAt: '2026-09-20T12:00:00.000Z', itemCount: 1, totalMinor: 1250, source: 'local', customerName: 'Alice' },
  { id: 'three', parkedAt: '2026-09-20T10:00:00.000Z', itemCount: 3, totalMinor: 3000, source: 'local' },
];
// The panel reads only the cart's line count before a press; the presses go to the handlers.
const stubSale = { order: { lineItems: [] }, park: vi.fn(), resume: vi.fn() } as unknown as ParkedSalesProps['sale'];
const sale = (id: string, extra: Partial<OpenSale> = {}): OpenSale => ({ id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: false, ...extra });

describe('parked-sales and open-sale-tabs copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('no in-scope file keeps a hard-coded literal', () => {
    const left = FILES.flatMap((file) => literalsIn(readFileSync(join(src, file), 'utf8')).map((literal) => `${file}: ${literal}`));
    expect(left).toEqual([]);
  });

  it('the guard catches a word in any quoting, and skips comments', () => {
    expect(literalsIn("/* a */ <Text>{'Discard'}</Text> /* b */")).toEqual(["'Discard'"]);
    expect(literalsIn("// {'Discard'}\n")).toEqual([]);
    expect(literalsIn("const s = 'a//b'; <Text>{'Discard'}</Text>\n")).toEqual(["'Discard'"]);
    expect(literalsIn('<Text>Guest</Text>')).toEqual(['>Guest<']);
  });
});

describe.each(LOCALES)('$name', (copy) => {
  const renderPanel = (parked: ParkedOrderSummary[]) => render(copy.wrap(<><ParkedSales sale={stubSale} parked={parked}
    onDiscard={vi.fn(async () => {})} currency="EUR" open onOpenChange={vi.fn()} hour12={false} /><PortalHost /></>));

  it('ParkedSales: the title, the close button, Park and the empty state', () => {
    renderPanel([]);
    expect(screen.getByText(copy.title)).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.close })).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.park })).toBeTruthy();
    expect(screen.getByTestId('parked-sales-park').textContent).toBe(copy.park);
    expect(screen.getByTestId('parked-sales-empty').textContent).toBe(copy.empty);
  });

  it('ParkedSales: the item counts, Resume, Discard and the discard prompt; the customer stays as given', () => {
    renderPanel(rows);
    const one = within(screen.getByTestId('parked-row-one'));
    expect(one.getByText(copy.one)).toBeTruthy();
    expect(one.getByText('Alice')).toBeTruthy();
    expect(within(screen.getByTestId('parked-row-three')).getByText(copy.three)).toBeTruthy();
    expect(one.getByRole('button', { name: copy.resumeLabel })).toBeTruthy();
    expect(screen.getByTestId('parked-resume-one').textContent).toBe(copy.resume);
    expect(one.getByRole('button', { name: copy.discardLabel })).toBeTruthy();
    expect(screen.getByTestId('parked-discard-one').textContent).toBe(copy.discard);
    fireEvent.click(screen.getByTestId('parked-discard-one'));
    expect(one.getByText(copy.confirm)).toBeTruthy();
    expect(screen.getByTestId('parked-discard-confirm-one').textContent).toBe(copy.discard);
    expect(screen.getByTestId('parked-discard-cancel-one').textContent).toBe(copy.cancel);
  });

  it('OpenSaleTabs: guest, guest with one named item, guest with 3 items, a customer, and Partly paid on the chip and the open tab', () => {
    render(copy.wrap(<OpenSaleTabs currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} sales={[
      sale('a', { itemCount: 0 }), sale('b', { firstItem: 'Shirt' }), sale('c', { itemCount: 3, firstItem: 'Shirt' }), sale('d', { customerName: 'Alice', itemCount: 2 }),
      sale('e', { paidMinor: 1000, balanceDueMinor: 1250 }), sale('f', { paidMinor: 500, balanceDueMinor: 750, current: true }), sale('g', { itemCount: 1 }),
    ]} />));
    expect(screen.getByTestId('open-sale-tab-a-who').textContent).toBe(copy.guest);
    expect(screen.getByTestId('open-sale-tab-b-who').textContent).toBe(copy.guestOne);
    expect(screen.getByTestId('open-sale-tab-c-who').textContent).toBe(copy.guestThree);
    expect(screen.getByTestId('open-sale-tab-g-who').textContent).toBe(copy.guestOneCount);
    expect(screen.getByTestId('open-sale-tab-d-who').textContent).toBe('Alice');
    expect(screen.getByTestId('open-sale-chip-e').textContent).toBe(copy.due(1250));
    expect(screen.getByTestId('open-sale-status-f').textContent).toBe(copy.due(750));
  });

  it('OpenSaleTabs: paid awaiting store on the chip and the open tab, and awaiting store with a balance', () => {
    render(copy.wrap(<OpenSaleTabs currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} sales={[
      sale('a', { awaitingStore: true, balanceDueMinor: 0 }), sale('b', { awaitingStore: true, balanceDueMinor: 0, current: true }),
      sale('c', { awaitingStore: true, paidMinor: 1000, balanceDueMinor: 1250 }),
    ]} />));
    expect(screen.getByTestId('open-sale-chip-a').textContent).toBe(copy.paidAwaiting);
    expect(screen.getByTestId('open-sale-status-b').textContent).toBe(copy.paidAwaiting);
    expect(screen.getByTestId('open-sale-chip-c').textContent).toBe(copy.awaitingDue(1250));
  });

  it('OpenSaleTabs: the stale age, and the new tab on a blank cart', () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('2026-11-17T12:00:00.000Z'));
    render(copy.wrap(<OpenSaleTabs currency="EUR" onSelect={vi.fn()} onNew={vi.fn()} sales={[sale('a', { openedAt: '2026-11-17T07:00:00Z' })]} />));
    expect(screen.getByTestId('open-sale-tab-a-age').textContent).toBe(copy.age);
    expect(screen.getByTestId('open-sale-tab-a-amount').textContent).toBe(`${eur(2250)}${copy.sep}${copy.age}`);
    expect(screen.getByRole('tab', { name: copy.newOrder })).toBe(screen.getByTestId('new-sale-tab'));
    expect(screen.getByTestId('new-sale-tab-label').textContent).toBe(copy.newTab);
  });
});
