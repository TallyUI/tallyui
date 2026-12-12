import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { CategoryNav } from '../product/category-nav';
import { CategoryTile } from '../product/category-tile';
import { ViewToggle } from '../product/view-toggle';
import { Catalogue } from '../sale/catalogue';
import { DEFAULT_PRODUCT_FILTERS, ProductFilterBar } from '../sale/product-filter-bar';

// ADR-102 point 7, slice 4a: the catalogue and search copy is read through `t`, in the same English as before.
afterEach(() => cleanup());

const TABLE: Record<string, string> = {
  // Existing keys this slice reuses.
  'common.cancel': 'Cancel',
  'common.categories': 'Categories',
  'common.on_sale': 'On Sale',
  'common.remove': 'Remove',
  // v2's keys, in v2's English.
  'common.collapse': 'Collapse',
  'common.view': 'View',
  'common.grid': 'Grid',
  'common.table': 'Table',
  'common.in_stock': 'In Stock',
  'common.featured': 'Featured',
  'common.category': 'Category',
  'common.tag': 'Tag',
  'common.brand': 'Brand',
  'pos_products.browse_all_products': 'All products',
  'pos_products.products_crumb': 'Products',
  'pos_products.root_tally': '{terms} · {products}',
  'pos_products.n_categories_one': '{count} category',
  'pos_products.n_categories_other': '{count} categories',
  'pos_products.n_products_one': '{count} product',
  'pos_products.n_products_other': '{count} products',
  'pos_products.switch_to_grid_view': 'Switch to grid view',
  'pos_products.switch_to_table_view': 'Switch to table view',
  // New keys.
  'pos_products.add_to_cart': 'Add to cart',
  'pos_products.catalogue_empty': 'No products yet.',
  'pos_products.choose_options': 'Choose options',
  'pos_products.choose_variant': 'Choose variant',
  'pos_products.loading_products': 'Loading products\u2026',
  'pos_products.matching_count': '{matching} matching',
  'pos_products.no_products_in_category': 'No products in {category}.',
  'pos_products.no_products_in_stock': 'No products in stock.',
  'pos_products.no_products_match_filters': 'No products match the picked filters.',
  'pos_products.no_products_match_query': 'No products match "{query}".',
  'pos_products.no_variants_match': 'No variants match.',
  'pos_products.no_variants_to_show': 'No variants to show.',
  'pos_products.search_brands': 'Search brands',
  'pos_products.search_categories': 'Search categories',
  'pos_products.search_group': 'Search {group}',
  'pos_products.search_or_scan': 'Search or scan barcode / SKU',
  'pos_products.search_tags': 'Search tags',
  'pos_products.sku_value': 'SKU {sku}',
  'pos_products.variation_filter_all': 'All',
};

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'sale/catalogue.tsx',
  'sale/category-browse.tsx',
  'sale/product-filter-bar.tsx',
  'product/view-toggle.tsx',
  'product/category-nav.tsx',
  'product/category-tile.tsx',
  'filter/filter-pills.tsx',
];

const PHRASES = [
  'All products', 'No variants to show.', 'No variants match.', 'Add to cart', 'No products match', 'No products in',
  'Loading products', 'No products yet.', 'Search or scan barcode', ' matching', 'Choose options', 'Choose variant',
  'Switch to grid view', 'Switch to table view', 'Search categories', 'Search tags', 'Search brands', 'In Stock', 'Featured',
];

/** The source with `/* *\/` and `//` comments taken out (a `://` in a URL is not a comment). */
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
/** Each `${…}` emptied, so code inside a template's interpolation is not read as its text. */
function dropInterpolations(text: string) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '$' || text[i + 1] !== '{') { out += text[i]; continue; }
    let depth = 0;
    let j = i + 1;
    for (; j < text.length; j += 1) {
      if (text[j] === '{') depth += 1;
      else if (text[j] === '}' && (depth -= 1) === 0) break;
    }
    out += '${}';
    i = j;
  }
  return out;
}
/** Every '…', "…" and `…` string's text, read left to right so a closing quote never opens the next string. */
function strings(text: string) {
  const found: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const quote = text[i];
    if (quote !== "'" && quote !== '"' && quote !== '`') continue;
    let j = i + 1;
    while (j < text.length && text[j] !== quote && (quote === '`' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
    found.push(text.slice(i + 1, j));
    i = j;
  }
  return found;
}
const escape = (phrase: string) => phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The phrase inside a string, or in JSX text between > and < on one line (an arrow's => is not a tag). */
const literal = (phrase: string) => ({
  test: (text: string) => strings(text).some((string) => string.includes(phrase))
    || new RegExp(`(?<!=)>[^<>{}\\n]*${escape(phrase)}[^<>{}\\n]*<`).test(text),
});

const fr = {
  fr: {
    'common.categories': 'Catégories',
    'common.featured': 'En vedette',
    'common.grid': 'Grille',
    'common.table': 'Tableau',
    'pos_products.browse_all_products': 'Tous les produits',
    'pos_products.catalogue_empty': 'Aucun produit pour le moment.',
    'pos_products.loading_products': 'Chargement des produits…',
    'pos_products.matching_count': '{matching} correspondant(s)',
    'pos_products.status_matching': '{matching} – {status}',
    'pos_products.no_products_match_query': 'Aucun produit ne correspond à « {query} ».',
    'pos_products.search_or_scan': 'Rechercher ou scanner un code-barres / UGS',
    'pos_products.root_tally': '{products} dans {terms}',
    'pos_products.n_categories_one': '{count} catégorie',
    'pos_products.n_categories_other': '{count} catégories',
    'pos_products.n_products_one': '{count} produit',
    'pos_products.n_products_other': '{count} produits',
    'pos_products.search_tags': 'Rechercher des étiquettes',
    'pos_products.switch_to_table_view': 'Passer en vue tableau',
  },
};
const french = (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;
// Product tiles read the connector's traits, as catalogue.test.tsx's table view does.
const connected = (children: ReactNode) => <ConnectorProvider connector={medusaConnector}>{children}</ConnectorProvider>;

// catalogue-category-browse.test.tsx's products and categories.
const traits = medusaConnector.traits.product;
const categories = [{ id: 'pcat_hats', name: 'Hats' }, { id: 'pcat_shirts', name: 'Shirts' }];
const products = [
  { id: 'hat', title: 'Blue Hat', status: 'published', categories: [categories[0]], variants: [
    { id: 'hat-one', title: 'One size', sku: 'LARGE-CODE', barcode: '111',
      prices: [{ amount: 10, currency_code: 'eur' }], manage_inventory: false },
  ] },
  { id: 'shirt', title: 'Red Shirt', status: 'published', categories: [categories[1]], variants: [
    { id: 'small', title: 'Small', sku: 'SHIRT-S', barcode: '222',
      prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: false },
  ] },
  { id: 'both', title: 'Hat and Shirt', status: 'published', categories, variants: [
    { id: 'both-one', title: 'One size', prices: [{ amount: 30, currency_code: 'eur' }], manage_inventory: false },
  ] },
];
const props = { traits, currency: 'EUR', onSelect: vi.fn() };
const synced = new Date('2026-10-06T10:00:00Z');
const searchbox = () => screen.getAllByRole('searchbox')[0];

describe('catalogue copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('no in-scope file keeps a hard-coded literal, in any quoting', () => {
    const left = FILES.flatMap((file) => {
      const text = dropInterpolations(stripComments(readFileSync(join(src, file), 'utf8')));
      return PHRASES.filter((phrase) => literal(phrase).test(text)).map((phrase) => `${file}: ${JSON.stringify(phrase)}`);
    });
    expect(left).toEqual([]);
  });

  it('the scan sees each quoting', () => {
    expect(literal('All products').test(`name={'All products'}`)).toBe(true);
    expect(literal('All products').test('name="All products"')).toBe(true);
    expect(literal('All products').test('name={`All products`}')).toBe(true);
    expect(literal('All products').test('<Text>All products</Text>')).toBe(true);
    expect(literal(' matching').test(dropInterpolations('{`${n} matching`}'))).toBe(true);
    expect(literal(' matching').test(dropInterpolations("{` · ${t('key', { matching: n })}`}"))).toBe(false);
    expect(literal(' matching').test('const matching = list.filter(fits);')).toBe(false);
    expect(literal('Featured').test('(doc) => getFeatured(doc)) : <View />')).toBe(false);
    expect(literal('Featured').test('a(`x`);\nconst getFeatured = 1;\nb(`y`);')).toBe(false);
  });

  it('no in-scope file keeps a capitalised accessibilityLabel string literal', () => {
    const left = FILES.flatMap((file) => [...stripComments(readFileSync(join(src, file), 'utf8'))
      .matchAll(/accessibilityLabel=(?:"[A-Z]|\{\s*['"`][A-Z])/g)].map((match) => `${file}: ${match[0]}`));
    expect(left).toEqual([]);
  });
});

describe('a French catalogue reaches each catalogue component', () => {
  it('Catalogue with no products says catalogue_empty', () => {
    render(french(<Catalogue {...props} products={[]} lastSyncedAt={synced} />));
    expect(within(screen.getByTestId('catalogue-empty')).getByText('Aucun produit pour le moment.')).toBeTruthy();
    expect(screen.queryByText('No products yet.')).toBeNull();
  });

  it('Catalogue while loading draws the skeleton, labelled in French', () => {
    render(french(<Catalogue {...props} products={[]} lastSyncedAt={null} />));
    expect(screen.getByTestId('catalogue-loading').getAttribute('aria-label')).toBe('Chargement des produits…');
    expect(screen.queryByText('Chargement des produits…')).toBeNull();
  });

  it('Catalogue with a query that matches nothing names the query', () => {
    render(french(connected(<Catalogue {...props} products={products} lastSyncedAt={synced} />)));
    fireEvent.change(searchbox(), { target: { value: 'zzz ' } });
    expect(within(screen.getByTestId('catalogue-empty')).getByText('Aucun produit ne correspond à « zzz ».')).toBeTruthy();
  });

  it("Catalogue's search placeholder", () => {
    render(french(<Catalogue {...props} products={[]} lastSyncedAt={synced} />));
    expect(searchbox().getAttribute('placeholder')).toBe('Rechercher ou scanner un code-barres / UGS');
  });

  it('CategoryTile counts in the singular and the plural', () => {
    render(french(<><CategoryTile testID="one" name="Hats" count={1} /><CategoryTile testID="three" name="Shirts" count={3} /></>));
    expect(screen.getByText('1 produit')).toBeTruthy();
    expect(screen.getByText('3 produits')).toBeTruthy();
  });

  it('ProductFilterBar: a toggle chip label and a term chip search placeholder', () => {
    render(french(<><ProductFilterBar value={DEFAULT_PRODUCT_FILTERS} onChange={vi.fn()}
      terms={{ tag: { options: [{ value: 't1', label: 'Summer' }], onChange: vi.fn() } }} /><PortalHost /></>));
    expect(screen.getByTestId('filter-chip-featured').textContent).toBe('En vedette');
    fireEvent.click(screen.getByTestId('filter-chip-tag'));
    expect(screen.getByTestId('filter-chip-tag-search').getAttribute('placeholder')).toBe('Rechercher des étiquettes');
  });

  it('ViewToggle without labels, as segments and as the icon', () => {
    render(french(<ViewToggle value="grid" onChange={vi.fn()} />));
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['Grille', 'Tableau']);
    cleanup();
    render(french(<ViewToggle variant="icon" value="grid" onChange={vi.fn()} />));
    expect(screen.getByRole('button', { name: 'Passer en vue tableau' })).toBe(screen.getByTestId('view-toggle-table'));
  });

  it('ViewToggle labels still win over the catalogue', () => {
    render(french(<ViewToggle value="grid" onChange={vi.fn()} labels={{ grid: 'G' }} />));
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual(['G', 'Tableau']);
  });

  it('CategoryNav labels its group Catégories', () => {
    render(french(<CategoryNav categories={categories} selectedId="pcat_hats" onSelect={vi.fn()} />));
    expect(screen.getByRole('radiogroup', { name: 'Catégories' })).toBeTruthy();
  });

  it('the status row puts the French match count first', () => {
    render(french(connected(<Catalogue {...props} products={products} lastSyncedAt={synced} statusText="Synchronisé" />)));
    fireEvent.change(searchbox(), { target: { value: 'hat' } });
    expect(screen.getByText('2 correspondant(s) – Synchronisé')).toBeTruthy();
  });

  it("the category browse footer uses both French plurals", () => {
    render(french(<Catalogue {...props} products={products} lastSyncedAt={synced} showCategoryNav categoryBrowse="tiles"
      categories={[categories[0]]} />));
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('3 produits dans 1 catégorie');
    expect(screen.getByTestId('category-tile-all').getAttribute('aria-label')).toBe('Tous les produits');
  });
});

describe('the English is unchanged without a provider', () => {
  it('the category browse footer', () => {
    render(<Catalogue {...props} products={products} lastSyncedAt={synced} showCategoryNav categoryBrowse="tiles"
      categories={[categories[0]]} />);
    expect(screen.getByTestId('category-browse-footer').textContent).toBe('1 category · 3 products');
  });

  it('the status row counts the matches', () => {
    render(connected(<Catalogue {...props} products={products} lastSyncedAt={synced} statusText="Synced" />));
    fireEvent.change(searchbox(), { target: { value: 'hat' } });
    expect(screen.getByText('Synced · 2 matching')).toBeTruthy();
  });

  it('the loading skeleton is labelled Loading products…', () => {
    render(<Catalogue {...props} products={[]} lastSyncedAt={null} />);
    expect(screen.getByTestId('catalogue-loading').getAttribute('aria-label')).toBe('Loading products\u2026');
  });
});
