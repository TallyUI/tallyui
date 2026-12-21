import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type StockLevel, type VariantOptionGroup, type VariantSummary } from '@tallyui/core';
import { medusaConnector, medusaProductTraits } from '@tallyui/connector-medusa';
import { createVendureConnector } from '@tallyui/connector-vendure';
import { PortalHost } from '@tallyui/primitives';
import { variantPriceLabel } from '@tallyui/pos';
import { I18nProvider, useT } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { CameraScanButton } from '../product/camera-scan-button';
import { CameraScannerPanel } from '../product/camera-scanner-panel';
import { InCartBadge } from '../product/in-cart-badge';
import { posProductColumns, usePosProductColumns } from '../product/pos-product-columns';
import { ProductPrice } from '../product/product-price';
import { ProductStockBadge } from '../product/product-stock-badge';
import { defaultProductColumns, ProductTable, useDefaultProductColumns, type ProductTableProps } from '../product/product-table';
import type { ViewfinderProps } from '../product/scanner-viewfinder';
import { VariantParentTile, VariantTile } from '../product/variant-tile';
import { VariationPicker } from '../product/variation-picker';
import { Catalogue, formatStockSyncTime } from '../sale/catalogue';
import { createTestConnector, medusaDoc, wooDoc } from './helpers';

// ADR-102 point 7, slice 4b: stock labels, variants, camera, the product table and its columns read through `t`,
// in the same English as before.
afterEach(() => cleanup());

const TABLE: Record<string, string> = {
  // Existing keys this slice reuses.
  'common.in_stock': 'In Stock',
  'common.name': 'Name',
  'common.sku': 'SKU',
  'common.barcode': 'Barcode',
  'common.price': 'Price',
  'common.stock': 'Stock',
  'common.category': 'Category',
  'common.image': 'Image',
  'common.product_name': 'Product Name',
  'common.type': 'Type',
  'common.categories': 'Categories',
  'common.back': 'Back',
  'common.add_to_cart': 'Add to Cart',
  'pos_products.add_to_cart': 'Add to cart',
  'pos_products.sku_value': 'SKU {sku}',
  // v2's keys, in v2's English.
  'common.actions': 'Actions',
  'common.on_backorder': 'On Backorder',
  'common.out_of_stock': 'Out of Stock',
  'common.unknown': 'Unknown',
  'common.variations': 'Variations',
  'pos_products.camera_decoder_error': 'Barcode decoding is failing — close the scanner and try again.',
  'pos_products.camera_permission_grant': 'Allow camera',
  'pos_products.camera_resize_handle': 'Drag to resize the camera view',
  'pos_products.camera_scan_close': 'Close barcode scanner',
  'pos_products.camera_scan_open': 'Scan barcode with camera',
  'pos_products.camera_starting': 'Starting camera…',
  'pos_products.camera_unavailable': 'Camera unavailable — check that no other app is using it.',
  'pos_products.combination_unavailable': 'Variant not available',
  'pos_products.in_cart_count': 'In cart: {count}',
  'pos_products.select_an_option': 'Select an option',
  'products.n_variations_one': '{count} variation',
  'products.n_variations_other': '{count} variations',
  // New keys.
  'pos_products.add_to_cart_price': 'Add to Cart: {price}',
  'pos_products.camera_denied': 'Camera access was denied — allow it in the browser settings and reopen the scanner.',
  'pos_products.camera_permission_needed': 'Camera access is needed to scan barcodes.',
  'pos_products.from_price': 'from {price}',
  'pos_products.in_stock_with_quantity': 'In Stock ({quantity})',
  'pos_products.n_in_cart_one': '{count} in cart',
  'pos_products.n_in_cart_other': '{count} in cart',
  'pos_products.show_variations': 'Show variations',
  'pos_products.sort_by_column': 'Sort by {column}',
  'pos_products.stock_as_of': 'as of {time}',
  'pos_products.stock_not_yet_synced': 'not yet synced',
  'pos_products.table_loading': 'Loading',
  'pos_products.was_price': '(was {price})',
};

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'product/product-stock-badge.tsx',
  'sale/catalogue.tsx',
  'product/variant-tile.tsx',
  'product/variation-picker.tsx',
  'product/in-cart-badge.tsx',
  'product/product-price.tsx',
  'product/camera-scan-button.tsx',
  'product/camera-scanner-panel.tsx',
  'product/product-table.tsx',
  'product/pos-product-columns.tsx',
];

/** Phrases no string or JSX text may contain. */
const PHRASES = [
  'Out of Stock', 'On Backorder', 'as of ', 'not yet synced', 'SKU $',
  'Select an option', 'Variant not available', 'Add to Cart', ' in cart',
  '(was ', 'from $',
  'Close barcode scanner', 'Scan barcode with camera', 'Starting camera', 'Camera access', 'Camera unavailable',
  'Barcode decoding', 'Allow camera', 'Drag to resize',
  'Sort by ', 'Show variations', '} variations', 'In cart:', 'Add to cart',
];
/** Words no string or JSX text may be exactly, in any quoting (so `Unknown` in a type name does not match). The
 * column functions' English fallback reads the bundled catalogue, so the header words need no exception here. */
const WORDS = ['Unknown', 'Loading', 'Name', 'Product Name', 'Barcode', 'Price', 'Stock', 'Type'];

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
/** JSX text on one line: after a tag's > (an arrow's => is not a tag) or an expression's }, up to < or {. */
const jsxText = (inner: string) => new RegExp(`(?:(?<!=)>|\\})[^<>{}\\n]*${inner}[^<>{}\\n]*(?:<|\\{)`);
/** The phrase inside a string, or in JSX text, even with an expression after it (`(was {price})`). */
const literal = (phrase: string) => ({
  test: (text: string) => strings(text).some((string) => string.includes(phrase)) || jsxText(escape(phrase)).test(text),
});
/** A string that is exactly the word, or JSX text that is exactly the word. */
const word = (value: string) => ({
  test: (text: string) => strings(text).some((string) => string === value)
    || new RegExp(`(?<!=)>\\s*${escape(value)}\\s*<`).test(text),
});
const scan = (text: string) => [...PHRASES.filter((phrase) => literal(phrase).test(text)),
  ...WORDS.filter((value) => word(value).test(text))];

const fr = {
  fr: {
    'common.detail_separator': ' – ',
    'common.in_stock': 'En stock',
    'common.out_of_stock': 'Rupture de stock',
    'common.back': 'Retour',
    'common.add_to_cart': 'Ajouter au panier',
    'common.name': 'Nom',
    'common.sku': 'UGS',
    'common.barcode': 'Code-barres',
    'common.price': 'Prix',
    'common.stock': 'Inventaire',
    'common.category': 'Catégorie',
    'common.categories': 'Catégories',
    'common.product_name': 'Nom du produit',
    'common.type': 'Type de produit',
    'common.image': 'Vignette',
    'common.actions': 'Opérations',
    'common.variations': 'Déclinaisons',
    'pos_products.add_to_cart': 'Ajouter',
    'pos_products.add_to_cart_price': 'Ajouter au panier : {price}',
    'pos_products.camera_starting': 'Démarrage de la caméra…',
    'pos_products.camera_permission_needed': 'L’accès à la caméra est nécessaire pour scanner.',
    'pos_products.camera_permission_grant': 'Autoriser la caméra',
    'pos_products.camera_scan_close': 'Fermer le scanner',
    'pos_products.camera_scan_open': 'Scanner avec la caméra',
    'pos_products.camera_resize_handle': 'Glisser pour redimensionner',
    'pos_products.combination_unavailable': 'Déclinaison indisponible',
    'pos_products.from_price': 'à partir de {price}',
    'pos_products.in_cart_count': 'Au panier : {count}',
    'pos_products.in_stock_with_quantity': '{quantity} en stock',
    'pos_products.n_in_cart_one': '{count} article au panier',
    'pos_products.n_in_cart_other': '{count} articles au panier',
    'pos_products.select_an_option': 'Choisir une option',
    'pos_products.show_variations': 'Afficher les déclinaisons',
    'pos_products.sku_value': 'UGS {sku}',
    'pos_products.sort_by_column': 'Trier par {column}',
    'pos_products.stock_as_of': 'à {time}',
    'pos_products.stock_not_yet_synced': 'pas encore synchronisé',
    'pos_products.variant_stock_line': '{stock}, {synced}',
    'pos_products.table_loading': 'Chargement',
    'pos_products.was_price': '(au lieu de {price})',
    'products.n_variations_one': '{count} déclinaison',
    'products.n_variations_other': '{count} déclinaisons',
  },
};
const french = (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>;
const medusa = (children: ReactNode) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>{children}</ConnectorProvider>;

// product-price.test.tsx's sale and multi-variant Medusa products.
const saleDoc = { ...medusaDoc, variants: [{ ...medusaDoc.variants[0], prices: [{ amount: 20, currency_code: 'eur' }],
  calculated_price: { currency_code: 'eur', calculated_amount: 16, original_amount: 20, calculated_price: { price_list_type: 'sale' } } }] };
const rangeDoc = { ...medusaDoc, variants: [
  { ...medusaDoc.variants[0], id: 'var-1', prices: [{ amount: 10, currency_code: 'eur' }] },
  { ...medusaDoc.variants[0], id: 'var-2', prices: [{ amount: 11, currency_code: 'eur' }] },
] };

// variation-picker.test.tsx's tee.
const variant = (id: string, options: Record<string, string>, amount: number, stock: StockLevel = { status: 'in_stock', quantity: 4 }): VariantSummary =>
  ({ id, options, prices: [{ kind: 'base', amount, currency: 'EUR' }], stock });
const groups: VariantOptionGroup[] = [{ name: 'Size', values: ['S', 'M', 'L'] }, { name: 'Colour', values: ['Red', 'Blue'] }];
const sRed = variant('s-red', { Size: 'S', Colour: 'Red' }, 1000);
const sBlue = variant('s-blue', { Size: 'S', Colour: 'Blue' }, 1000);
const mRed = variant('m-red', { Size: 'M', Colour: 'Red' }, 1200, { status: 'out_of_stock', quantity: 0 });
const lAny = variant('l-any', { Size: 'L' }, 1500);
const tee = [sRed, sBlue, mRed, lAny];
const press = (value: string) => fireEvent.click(screen.getByTestId(`variation-option-${value}`));
const addButton = () => screen.getByTestId('variation-popover-add-to-cart');

// product/product-table.test.tsx's WooCommerce rows and Medusa hoodie.
const woo = createTestConnector('woo');
const items = [{ ...wooDoc, id: 1, name: 'Item 10' }, { ...wooDoc, id: 2, name: 'Item 2' }];
const hoodie = { id: 'hoodie', title: 'Hoodie', status: 'published', variants: ['S', 'M', 'L'].map((size) => (
  { id: 'hoodie-' + size, title: size, sku: 'HOODIE-' + size, prices: [{ amount: 30, currency_code: 'eur' }], manage_inventory: false })) };
const wooTable = (props: Partial<ProductTableProps> = {}) => (
  <ConnectorProvider connector={woo} traitContext={{ currency: 'USD' }}><ProductTable items={items} {...props} /></ConnectorProvider>
);
const heads = () => screen.getAllByRole('columnheader');
const all = { name: true, sku: true, barcode: true, type: true, category: true, stock: true, price: true };

// catalogue.test.tsx's two-variant shirt, for the variant chooser's stock line.
const shirt = { id: 'shirt', title: 'Red Shirt', status: 'published', variants: [
  { id: 'small', title: 'Small', sku: 'SHIRT-S', prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: false },
  { id: 'large', title: 'Large', sku: 'SHIRT-L', prices: [{ amount: 25, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 0 },
] };

const whole = (text: string) => (_: string, node: Element | null) =>
  node?.textContent === text && !Array.from(node.children).some((child) => child.textContent === text);

describe('product parts copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('no in-scope file keeps a hard-coded literal, in any quoting', () => {
    const left = FILES.flatMap((file) => scan(dropInterpolations(stripComments(readFileSync(join(src, file), 'utf8'))))
      .map((phrase) => `${file}: ${JSON.stringify(phrase)}`));
    expect(left).toEqual([]);
  });

  it('the scan sees each quoting', () => {
    expect(literal('Out of Stock').test(`label={'Out of Stock'}`)).toBe(true);
    expect(literal('Out of Stock').test('label="Out of Stock"')).toBe(true);
    expect(literal('Out of Stock').test('label={`Out of Stock`}')).toBe(true);
    expect(literal('Out of Stock').test('<Text>Out of Stock</Text>')).toBe(true);
    expect(literal('(was ').test('<Text className="x">(was {format(resolved.was)})</Text>')).toBe(true);
    expect(literal(' in cart').test('<Text>{count} in cart</Text>')).toBe(true);
    expect(literal('SKU $').test(dropInterpolations('`SKU ${sku}`'))).toBe(true);
    expect(literal('} variations').test(dropInterpolations('{`${variantCount} variations`}'))).toBe(true);
    // Text between interpolations is still seen. A phrase inside one is not: dropInterpolations empties it (#2312).
    expect(literal('as of ').test(dropInterpolations("{`${t('common.detail_separator')}as of ${time}`}"))).toBe(true);
    expect(literal('Add to Cart').test('(doc) => addToCart(doc)) : <View />')).toBe(false);
    expect(word('Unknown').test("unknown: 'common.unknown'")).toBe(false);
    expect(word('Unknown').test("label = 'Unknown';")).toBe(true);
    expect(word('Loading').test('accessibilityLabel="Loading" aria-busy')).toBe(true);
    expect(word('Name').test('<Text>Name</Text>')).toBe(true);
    expect(word('Name').test("header: t('common.name')")).toBe(false);
    expect(word('Stock').test('type StockStatus = string;')).toBe(false);
  });
});

describe('a French catalogue reaches each product part', () => {
  it('ProductStockBadge out of stock, and in stock with when it was confirmed', () => {
    render(french(<ConnectorProvider connector={woo}><ProductStockBadge doc={{ ...wooDoc, stock_status: 'outofstock', stock_quantity: 0 }} /></ConnectorProvider>));
    expect(screen.getByText('Rupture de stock')).toBeTruthy();
    cleanup();
    const level = (stockOnHand: number) => ({ stockLocationId: '1', stockOnHand, stockAllocated: 0 });
    const vendureDoc = { id: 'p1', name: 'Mug', variants: [{ id: 'v1', stockLevels: [level(5)] }, { id: 'v2', stockLevels: [level(2)] }] };
    const today = new Date().toISOString();
    const time = new Date(today).toLocaleTimeString('fr', { hour: 'numeric', minute: '2-digit' });
    const { container } = render(french(<ConnectorProvider connector={createVendureConnector()} stockOverlay={new Map([['v1', [level(10)]]])}
      stockOverlayAsOf={today}><ProductStockBadge doc={vendureDoc} showQuantity /></ConnectorProvider>));
    expect(container.textContent).toBe(`En stock (12) – à ${time}`);
  });

  it("VariantTile's SKU and stock, and VariantParentTile's Back", () => {
    render(french(<VariantTile testID="vt" name="Tee" chips={['Red']} price="€20.00" stockStatus="in_stock" onPress={vi.fn()}
      fields={{ sku: true }} sku="T-RED" />));
    expect(screen.getByText('UGS T-RED')).toBeTruthy();
    expect(screen.getByText('En stock')).toBeTruthy();
    cleanup();
    render(french(medusa(<VariantParentTile doc={hoodie} onPress={vi.fn()}><Text>Hoodie</Text></VariantParentTile>)));
    expect(screen.getByTestId('variations-parent-tile').getAttribute('aria-label')).toBe('Retour');
  });

  it('VariationPicker: Add with a price, out of stock, and in stock with a quantity', () => {
    render(french(<VariationPicker title="Tee" groups={groups} variants={tee} currency="EUR" onAdd={vi.fn()} />));
    press('M');
    press('Red');
    expect(addButton().textContent).toBe(`Ajouter au panier : ${variantPriceLabel(mRed, 'EUR')}`);
    expect(screen.getByTestId('variation-popover-stock-badge').textContent).toBe('Rupture de stock');
    press('S');
    expect(screen.getByTestId('variation-popover-stock-badge').textContent).toBe('4 en stock');
  });

  it('VariationPicker: Add without a price, the unavailable text and the Select placeholder', () => {
    const free: VariantSummary = { id: 'free', options: { Size: 'S', Colour: 'Red' }, prices: [], stock: { status: 'unknown' } as StockLevel };
    const view = render(french(<VariationPicker title="Tee" groups={groups} variants={[free, sBlue]} currency="EUR" onAdd={vi.fn()} />));
    press('S');
    press('Red');
    expect(addButton().textContent).toBe('Ajouter au panier');
    view.rerender(french(<VariationPicker title="Tee" groups={groups} variants={[sBlue]} currency="EUR" onAdd={vi.fn()} />));
    expect(screen.getByTestId('variation-popover-unavailable').textContent).toBe('Déclinaison indisponible');
    cleanup();
    const material = { name: 'Material', values: ['Organic cotton', 'Recycled polyester'] };
    render(french(<><VariationPicker title="Tee" groups={[material]}
      variants={[variant('cotton', { Material: 'Organic cotton' }, 2000), variant('poly', { Material: 'Recycled polyester' }, 1800)]}
      currency="EUR" onAdd={vi.fn()} /><PortalHost /></>));
    expect(screen.getByTestId('variation-select-Material').textContent).toBe('Choisir une option');
  });

  it("InCartBadge's label in the French singular and plural", () => {
    render(french(<><InCartBadge count={1} testID="one" /><InCartBadge count={3} testID="three" /></>));
    expect(screen.getByTestId('one').getAttribute('aria-label')).toBe('1 article au panier');
    expect(screen.getByTestId('three').getAttribute('aria-label')).toBe('3 articles au panier');
  });

  it('ProductPrice: the was price, the from price, and fromLabel still wins', () => {
    render(french(medusa(<ProductPrice doc={saleDoc} locale="en-US" />)));
    expect(screen.getByText(/€16\.00/).textContent).toBe('€16.00 (au lieu de €20.00)');
    expect(screen.getByText('(au lieu de €20.00)')).toBeTruthy();
    cleanup();
    render(french(medusa(<ProductPrice doc={rangeDoc} locale="en-US" />)));
    expect(screen.getByText(whole('à partir de €10.00'))).toBeTruthy();
    cleanup();
    render(french(medusa(<ProductPrice doc={rangeDoc} locale="en-US" fromLabel="ab" />)));
    expect(screen.getByText(whole('ab €10.00'))).toBeTruthy();
  });

  it('CameraScanButton open and closed', () => {
    render(french(<CameraScanButton open={false} onPress={vi.fn()} />));
    expect(screen.getByTestId('camera-scan-button').getAttribute('aria-label')).toBe('Scanner avec la caméra');
    cleanup();
    render(french(<CameraScanButton open onPress={vi.fn()} />));
    expect(screen.getByTestId('camera-scan-button').getAttribute('aria-label')).toBe('Fermer le scanner');
  });

  it("CameraScannerPanel's status, close and resize labels, and its permission prompt", () => {
    const FakeViewfinder = (_props: ViewfinderProps) => null;
    render(french(<CameraScannerPanel onClose={vi.fn()} onDetected={vi.fn()} viewfinder={FakeViewfinder} />));
    expect(screen.getByTestId('camera-scanner-status').textContent).toBe('Démarrage de la caméra…');
    expect(screen.getByTestId('camera-scanner-close').getAttribute('aria-label')).toBe('Fermer le scanner');
    expect(screen.getByTestId('camera-scanner-resize-handle').getAttribute('aria-label')).toBe('Glisser pour redimensionner');
    cleanup();
    render(french(<CameraScannerPanel onClose={vi.fn()} onDetected={vi.fn()} viewfinder={FakeViewfinder}
      permission={{ granted: false, request: vi.fn() }} />));
    expect(screen.getByText('L’accès à la caméra est nécessaire pour scanner.')).toBeTruthy();
    expect(screen.getByText('Autoriser la caméra')).toBeTruthy();
  });

  it("ProductTable's own default columns: headers, sort label, Image and Actions, and the add button's three states", () => {
    render(french(wooTable({ onSelect: vi.fn(), showAddButton: true, showThumbnail: true, cartQuantity: (doc) => (doc.id === 2 ? 3 : 0) })));
    expect(heads().slice(1, -1).map((head) => head.textContent)).toEqual(['Nom', 'UGS', 'Code-barres', 'Prix', 'Inventaire', 'Catégorie']);
    expect(heads()[0].getAttribute('aria-label')).toBe('Vignette');
    expect(heads().at(-1)!.getAttribute('aria-label')).toBe('Opérations');
    expect(screen.getByTestId('product-table-sort-name').getAttribute('aria-label')).toBe('Trier par Nom');
    expect(screen.getByTestId('product-row-add-1').getAttribute('aria-label')).toBe('Ajouter');
    expect(screen.getByTestId('product-row-add-2').getAttribute('aria-label')).toBe('Au panier : 3');
    cleanup();
    render(french(medusa(<ProductTable items={[hoodie]} onSelect={vi.fn()} showAddButton />)));
    expect(screen.getByTestId('product-row-add-hoodie').getAttribute('aria-label')).toBe('Déclinaisons');
  }, 20_000);

  it("ProductTable's variations button, expand thumbnail and loading skeleton", () => {
    render(french(medusa(<ProductTable items={[hoodie]} variationsButton showThumbnail onToggleExpand={vi.fn()} isExpanded={() => false}
      renderExpanded={() => <Text>Variants</Text>} />)));
    expect(screen.getByTestId('product-row-variations-hoodie').textContent).toBe('3 déclinaisons');
    expect(screen.getByTestId('product-row-expand-hoodie').getAttribute('aria-label')).toBe('Afficher les déclinaisons');
    cleanup();
    render(french(wooTable({ items: [], loading: true })));
    expect(screen.getByLabelText('Chargement').getAttribute('aria-busy')).toBe('true');
  }, 20_000);

  it('ProductTable through useDefaultProductColumns has French headers', () => {
    function Table() {
      return <ProductTable items={items} columns={useDefaultProductColumns()} />;
    }
    render(french(<ConnectorProvider connector={woo} traitContext={{ currency: 'USD' }}><Table /></ConnectorProvider>));
    expect(heads().map((head) => head.textContent)).toEqual(['Nom', 'UGS', 'Code-barres', 'Prix', 'Inventaire', 'Catégorie']);
  }, 20_000);

  it('usePosProductColumns inside the provider has French headers', () => {
    const { result } = renderHook(() => usePosProductColumns({ show: all }),
      { wrapper: ({ children }: { children: ReactNode }) => french(medusa(children)) });
    expect(result.current.map((column) => column.header))
      .toEqual(['Nom du produit', 'UGS', 'Code-barres', 'Type de produit', 'Catégories', 'Inventaire', 'Prix']);
  });

  it("posProductColumns with the provider's French t has French headers", () => {
    let frT: TFunction | undefined;
    function Grab() {
      frT = useT();
      return null;
    }
    render(french(<Grab />));
    expect(posProductColumns(medusaProductTraits, undefined, { show: all, t: frT }).map((column) => column.header))
      .toEqual(['Nom du produit', 'UGS', 'Code-barres', 'Type de produit', 'Catégories', 'Inventaire', 'Prix']);
  });

  it("the Catalogue's variant chooser stock line, not yet synced and as of", () => {
    const props = { traits: medusaProductTraits, currency: 'EUR', onSelect: vi.fn(), products: [shirt] };
    render(french(medusa(<Catalogue {...props} lastSyncedAt={null} />)));
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    const chooser = within(screen.getByLabelText('Choose variant'));
    expect(chooser.getByText('Rupture de stock, pas encore synchronisé')).toBeTruthy();
    expect(chooser.getByText('En stock, pas encore synchronisé')).toBeTruthy();
    cleanup();
    const synced = new Date('2026-10-06T10:00:00Z');
    render(french(medusa(<Catalogue {...props} lastSyncedAt={synced} />)));
    fireEvent.click(screen.getByTestId('product-tile-Red Shirt'));
    expect(within(screen.getByLabelText('Choose variant')).getByText(`En stock, à ${formatStockSyncTime(synced, 'fr')}`)).toBeTruthy();
  }, 20_000);
});

describe('the English is unchanged without a provider', () => {
  it('posProductColumns headers', () => {
    expect(posProductColumns(medusaProductTraits).map((column) => column.header)).toEqual(['Product Name', 'Price']);
  });

  it('defaultProductColumns headers', () => {
    expect(defaultProductColumns(medusaProductTraits).map((column) => column.header))
      .toEqual(['Name', 'SKU', 'Barcode', 'Price', 'Stock', 'Category']);
  });

  it('the was price', () => {
    render(medusa(<ProductPrice doc={saleDoc} locale="en-US" />));
    expect(screen.getByText(/€16\.00/).textContent).toBe('€16.00 (was €20.00)');
    expect(screen.getByText('(was €20.00)')).toBeTruthy();
  });

  it('the in-cart badge label', () => {
    render(<InCartBadge count={1} testID="one" />);
    expect(screen.getByTestId('one').getAttribute('aria-label')).toBe('1 in cart');
  });
});
