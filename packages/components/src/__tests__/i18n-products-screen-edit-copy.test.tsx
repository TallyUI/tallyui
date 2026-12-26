import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { ConnectorProvider, formatMoney, type ProductEditSnapshot, type ProductEditTarget } from '@tallyui/core';
import { medusaConnector } from '@tallyui/connector-medusa';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { I18nProvider, useT } from '../i18n';
import { ProductTable } from '../product/product-table';
import { useProductsScreenColumns } from '../product/products-screen-columns';
import { productEditNoticeText } from '../product/products-screen-edit-cells';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

const fr = { fr: {
  'product_edit.notice_conflict_gone': "Le magasin ne propose plus ce champ. Rien n'a été enregistré.",
  'product_edit.notice_conflict': "Le magasin l'a changé en {value}. Rien n'a été enregistré.",
  'product_edit.notice_already': 'Le magasin a déjà {value}.',
  'product_edit.notice_already_unknown': 'Le magasin a déjà cette valeur.',
  'product_edit.notice_forbidden': 'Ce magasin ne vous permet pas de modifier les produits.',
  'product_edit.notice_not_found': "Ce produit n'est plus dans le magasin.",
  'product_edit.notice_refused': "Le magasin a refusé cette valeur. Rien n'a été enregistré.",
  'product_edit.notice_sale_not_below_regular': "Le prix soldé doit être inférieur au prix normal. Rien n'a été enregistré.",
  'product_edit.notice_read_failed': 'Impossible de lire ce produit depuis le magasin.',
  'product_edit.notice_unconfirmed': "Le magasin n'a pas confirmé la modification. Vérifiez-la dans le magasin avant de réessayer.",
  'product_edit.basis_currency_inclusive': 'Prix en {currency}, TTC',
  'product_edit.basis_currency_exclusive': 'Prix en {currency}, HT',
  'product_edit.basis_currency': 'Prix en {currency}',
  'product_edit.basis_inclusive': 'Prix TTC',
  'product_edit.basis_exclusive': 'Prix HT',
  'product_edit.no_sale_price': 'aucun prix soldé',
  'product_edit.whole_number': 'Saisissez un nombre entier.',
  'product_edit.no_count': 'aucun compte',
  'product_edit.parent_setting': 'le réglage du parent',
  'product_edit.stock_management_on': 'gestion du stock activée',
  'product_edit.stock_management_off': 'gestion du stock désactivée',
  'product_edit.at_location': 'À {location}',
  'products_screen.manage': 'Gérer',
  'products_screen.regular_price': 'Prix normal',
  'products_screen.sale_price': 'Prix soldé',
  'products_screen.stock_on_hand': 'Stock disponible',
  'product_edit.dismiss': 'Fermer',
  'product_edit.not_editable': 'Non modifiable depuis la caisse.',
  'pos_cart.enter_number': 'Saisissez un nombre.',
} };

const doc = { id: 'tracked', title: 'Tracked', status: 'published', variants: [{ id: 'grey', title: 'Grey', sku: 'GREY',
  prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const priced = { ...doc, variants: [{ id: 'grey', title: 'Grey', sku: 'GREY', calculated_price: {
  currency_code: 'eur', original_amount: 20, calculated_amount: 20, is_original_price_tax_inclusive: true,
  is_calculated_price_tax_inclusive: true, calculated_price: { price_list_type: null },
} }] };
const target = { productId: doc.id, variantId: 'grey' };
const basePrice = { amount: 1750, currency: 'EUR', taxInclusive: false };
const stockOnHand = { quantity: 52, location: { id: 'shop', name: 'Shop' } };
const idle: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };

function fakeController() {
  const states = new Map<string, ProductEditCell>();
  const edit = {
    targetOf: vi.fn((): ProductEditTarget | null => target),
    stateOf: vi.fn((key: ProductEditTarget) => states.get(key.productId) ?? idle),
    open: vi.fn<ProductEditController['open']>(), commit: vi.fn(), dismiss: vi.fn(),
  } satisfies ProductEditController;
  return { edit, states };
}
function Table({ edit, item }: { edit: ProductEditController; item: typeof doc | typeof priced }) {
  return <ProductTable items={[item]} columns={useProductsScreenColumns({ edit })} />;
}
const table = (edit: ProductEditController, item: typeof doc | typeof priced) => <I18nProvider locale="fr" resources={fr}>
  <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}><Table edit={edit} item={item} /></ConnectorProvider>
</I18nProvider>;
function renderEditable(snapshot?: ProductEditSnapshot, item: typeof doc | typeof priced = doc) {
  const { edit, states } = fakeController();
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(table(edit, item));
  return { setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(table(edit, item)); } };
}
const row = () => within(screen.getByTestId('product-row-tracked'));
const input = (name: string) => row().getByRole<HTMLInputElement>('textbox', { name });
const cellOf = (element: HTMLElement) => within(element.closest<HTMLElement>('[role="cell"]')!);

afterEach(cleanup);

it('T1 labels the editable fields and Manage switch in French', () => {
  renderEditable();
  for (const name of ['Prix normal', 'Prix soldé', 'Stock disponible']) expect(input(name)).toBeTruthy();
  expect(row().getByRole('switch', { name: 'Gérer' })).toBeTruthy();
  expect(row().getByText('Gérer')).toBeTruthy();
});

it('T2 translates the locked field and stock location', () => {
  renderEditable({ basePrice, stockOnHand });
  expect(row().getByTestId('product-edit-locked').textContent).toBe('Non modifiable depuis la caisse.');
  expect(row().getByTestId('product-edit-location').textContent).toBe('À Shop');
});

it('T3 shows the formatted conflict value and dismiss button in the price cell', () => {
  const { setCell } = renderEditable();
  const snapshot = { basePrice };
  setCell({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'basePrice', snapshot } });
  const regular = cellOf(input('Prix normal'));
  expect(regular.getByTestId('product-edit-notice').textContent).toContain(`Le magasin l'a changé en ${formatMoney(basePrice)}. Rien n'a été enregistré.`);
  expect(regular.getByRole('button', { name: 'Fermer' })).toBeTruthy();
});

it('T4 distinguishes all translated store outcomes', () => {
  const t = renderHook(() => useT(), { wrapper: ({ children }) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider> }).result.current;
  const field = 'basePrice';
  const snapshot = { basePrice };
  const describe = () => '€17.50';
  const absent = () => undefined;
  expect(productEditNoticeText(t, { kind: 'conflict', field, snapshot }, describe)).toBe("Le magasin l'a changé en €17.50. Rien n'a été enregistré.");
  expect(productEditNoticeText(t, { kind: 'conflict', field, snapshot }, absent)).toBe("Le magasin ne propose plus ce champ. Rien n'a été enregistré.");
  expect(productEditNoticeText(t, { kind: 'already', field, snapshot }, describe)).toBe('Le magasin a déjà €17.50.');
  expect(productEditNoticeText(t, { kind: 'already', field, snapshot }, absent)).toBe('Le magasin a déjà cette valeur.');
  expect(productEditNoticeText(t, { kind: 'refused', code: 'forbidden', field }, describe)).toBe('Ce magasin ne vous permet pas de modifier les produits.');
  expect(productEditNoticeText(t, { kind: 'refused', code: 'not_found', field }, describe)).toBe("Ce produit n'est plus dans le magasin.");
  expect(productEditNoticeText(t, { kind: 'refused', code: 'invalid', field }, describe)).toBe("Le magasin a refusé cette valeur. Rien n'a été enregistré.");
  expect(productEditNoticeText(t, { kind: 'refused', code: 'invalid', field, reason: 'sale_not_below_regular' }, describe))
    .toBe("Le prix soldé doit être inférieur au prix normal. Rien n'a été enregistré.");
  expect(productEditNoticeText(t, { kind: 'read_failed', field, error: new Error() }, describe)).toBe('Impossible de lire ce produit depuis le magasin.');
  expect(productEditNoticeText(t, { kind: 'unconfirmed', field, error: new Error() }, describe))
    .toBe("Le magasin n'a pas confirmé la modification. Vérifiez-la dans le magasin avant de réessayer.");
});

it('T5 translates the stock whole-number error on blur', () => {
  renderEditable({ basePrice, stockOnHand });
  const stock = input('Stock disponible');
  fireEvent.change(stock, { target: { value: '1.5' } });
  fireEvent.blur(stock);
  expect(cellOf(stock).getByTestId('product-edit-error').textContent).toBe('Saisissez un nombre entier.');
});

it('T6 translates the price parsing error on blur', () => {
  renderEditable({ basePrice });
  const regular = input('Prix normal');
  fireEvent.change(regular, { target: { value: 'abc' } });
  fireEvent.blur(regular);
  expect(cellOf(regular).getByTestId('product-edit-error').textContent).toBe('Saisissez un nombre.');
});

it('T7 includes the tax basis only when it differs', () => {
  const snapshot = { basePrice: { ...basePrice, currency: 'USD' } };
  renderEditable(snapshot, priced);
  expect(cellOf(input('Prix normal')).getByTestId('product-edit-basis').textContent).toBe('Prix en USD, HT');
  cleanup();
  renderEditable(snapshot, doc);
  expect(cellOf(input('Prix normal')).getByTestId('product-edit-basis').textContent).toBe('Prix en USD');
});

it('T8 describes inherited and disabled stock management in the toast', () => {
  const { setCell } = renderEditable();
  for (const [value, expected] of [['inherit', 'Le magasin a déjà le réglage du parent.'], ['off', 'Le magasin a déjà gestion du stock désactivée.']] as const) {
    const manageStock = { value };
    setCell({ phase: 'open', snapshot: { stockOnHand, manageStock }, notice: { kind: 'already', field: 'manageStock', snapshot: { manageStock } } });
    const notice = cellOf(input('Stock disponible')).getByTestId('product-edit-notice');
    expect(within(notice).getByText(expected).textContent).toBe(expected);
  }
});

it('T9 translates the locked stock cell when the snapshot has no stock field', () => {
  renderEditable({ basePrice, salePrice: { ...basePrice, amount: 900 } });
  const stock = cellOf(row().getByTestId('product-stock-quantity'));
  expect(stock.getByTestId('product-edit-locked').textContent).toBe('Non modifiable depuis la caisse.');
});

it('T10 translates a conflict with no sale price in the sale price cell', () => {
  const { setCell } = renderEditable();
  const salePrice = { amount: null, currency: 'EUR', taxInclusive: false };
  setCell({ phase: 'open', snapshot: { basePrice, salePrice }, notice: { kind: 'conflict', field: 'salePrice', snapshot: { salePrice } } });
  const notice = cellOf(input('Prix soldé')).getByTestId('product-edit-notice');
  expect(notice.textContent).toContain("Le magasin l'a changé en aucun prix soldé. Rien n'a été enregistré.");
});

it('T11 translates a conflict with no count in the stock cell', () => {
  const { setCell } = renderEditable();
  const snapshot = { stockOnHand: { ...stockOnHand, quantity: null } };
  setCell({ phase: 'open', snapshot, notice: { kind: 'conflict', field: 'stockOnHand', snapshot } });
  const notice = cellOf(input('Stock disponible')).getByTestId('product-edit-notice');
  expect(notice.textContent).toContain("Le magasin l'a changé en aucun compte. Rien n'a été enregistré.");
});
