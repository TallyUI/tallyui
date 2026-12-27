import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider, type ProductEditSnapshot, type ProductEditTarget, type StoreSettings } from '@tallyui/core';
import { medusaConnector, medusaProductTraits, medusaTaxClassLabels } from '@tallyui/connector-medusa';
import { PortalHost } from '@tallyui/primitives';
import type { ProductEditCell, ProductEditController } from '@tallyui/pos';
import { ProductEditSheet } from '../product/product-edit-sheet';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { findFiber, ownClassName, renderedClasses, renderedProp } from './fiber';

vi.mock('../product/keypad-cells', () => ({ KEYPAD_CELLS: false }));

const dimensions = vi.hoisted(() => ({ width: 0, height: 0, scale: 1, fontScale: 1 }));
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => dimensions,
}));

const ID = 'product-edit-sheet';
const doc = { id: 'mug', title: 'Mug', status: 'published', categories: [{ id: 'c1', name: 'Cups' }], variants: [{ id: 'grey', title: 'Grey',
  sku: 'GREY', prices: [{ amount: 20, currency_code: 'eur' }], manage_inventory: true, inventory_quantity: 52 }] };
const threeVariants = { ...doc, variants: ['grey', 'blue', 'red'].map((id) => ({ ...doc.variants[0], id })) };
const product: ProductEditTarget = { productId: 'mug' };
const variant: ProductEditTarget = { productId: 'mug', variantId: 'grey' };
const idle: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };
const statusOptions = [
  { value: 'publish', label: 'Published', leavesTill: false },
  { value: 'draft', label: 'Draft', leavesTill: true },
  { value: 'pending', label: 'Pending review', leavesTill: false },
];
const meta = { values: { size: 'Large', origin: 'Kenya' }, locked: ['tags', '_stock_note'], lockedPrefixes: ['_'] };

function fakeController(target: ProductEditTarget | null = product) {
  const states = new Map<string, ProductEditCell>();
  const edit = {
    targetOf: vi.fn((): ProductEditTarget | null => target),
    stateOf: vi.fn((key: ProductEditTarget) => states.get(key.productId) ?? idle),
    open: vi.fn<ProductEditController['open']>(), commit: vi.fn<ProductEditController['commit']>(), dismiss: vi.fn(),
  } satisfies ProductEditController;
  return { edit, states };
}
type SheetOptions = {
  footer?: ReactNode;
  onOpenChange?: (open: boolean) => void;
  readOnlyVariant?: boolean;
  readOnlyStatus?: string;
  doc?: unknown;
  json?: unknown;
  copyText?: (text: string) => void;
};
const sheet = (edit: ProductEditController, open = true, options?: SheetOptions) => <ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
  <ProductEditSheet doc={doc} edit={edit} traits={medusaProductTraits} open={open} onOpenChange={vi.fn()} {...options} />
  <PortalHost />
</ConnectorProvider>;
function renderSheet(snapshot?: ProductEditSnapshot, target: ProductEditTarget = product, options?: SheetOptions) {
  const { edit, states } = fakeController(target);
  if (snapshot) states.set(target.productId, { phase: 'open', snapshot, notice: null });
  const { rerender } = render(sheet(edit, true, options));
  return { edit, setCell(cell: ProductEditCell) { states.set(target.productId, cell); rerender(sheet(edit, true, options)); } };
}
const byId = (part: string) => screen.getByTestId(`${ID}-${part}`);
const queryId = (part: string) => screen.queryByTestId(`${ID}-${part}`);
const disabled = (part: string) => byId(part).getAttribute('aria-disabled') === 'true';
const press = (part: string) => act(() => { fireEvent.click(byId(part)); });
const type = (part: string, value: string) => fireEvent.change(byId(part), { target: { value } });
const valueOf = (part: string) => (byId(part) as HTMLInputElement).value;
const pick = (value: string) => { fireEvent.click(byId('status-select')); fireEvent.click(byId(`status-select-${value}`)); };
const expectNoFooter = () => {
  expect(queryId('footer')).toBeNull();
  expect(queryId('footer-slot')).toBeNull();
  expect(queryId('footer-close')).toBeNull();
  expect(within(screen.getByTestId(ID)).getByRole('button', { name: 'Close' })).toBe(byId('close'));
  expect(byId('tabs').nextElementSibling?.contains(byId('close'))).toBe(true);
};

afterEach(cleanup);
afterEach(() => {
  Object.assign(dimensions, { width: 0, height: 0 });
  vi.unstubAllGlobals();
});

describe('ProductEditSheet', () => {
  it('L1/L4 puts Name beside its input at 1280x800 and keeps the error and Save below the input', async () => {
    Object.assign(dimensions, { width: 1280, height: 800 });
    vi.stubGlobal('innerHeight', dimensions.height);
    renderSheet({ name: { value: 'Mug' } });
    const row = byId('row-name');
    const label = within(row).getByText('Name').parentElement!;
    const input = byId('input-name');
    const value = input.parentElement!;
    expect(renderedClasses(row)).toEqual(expect.arrayContaining(['flex-row', 'items-start', 'gap-3']));
    expect(row.firstElementChild).toBe(label);
    expect(renderedClasses(label)).toEqual(expect.arrayContaining(['w-32', 'shrink-0']));
    expect(label.nextElementSibling).toBe(value);
    expect(renderedClasses(value)).toEqual(expect.arrayContaining(['flex-1', 'min-w-0']));
    expect(value.firstElementChild).toBe(input);
    type('input-name', '   ');
    await press('save-name');
    expect(input.nextElementSibling).toBe(byId('name-error'));
    expect(byId('name-error').nextElementSibling).toBe(byId('save-name'));
  });

  it.each([[375, 667], [1280, 400]])('L2/L3 stacks Name directly above its input at %ix%i', (width, height) => {
    Object.assign(dimensions, { width, height });
    vi.stubGlobal('innerHeight', height);
    renderSheet({ name: { value: 'Mug' } });
    const row = byId('row-name');
    const label = within(row).getByText('Name').parentElement!;
    const input = byId('input-name');
    const value = input.parentElement!;
    expect(renderedClasses(row)).toEqual(['gap-2', 'border-b', 'border-border', 'py-3']);
    expect(row.firstElementChild).toBe(label);
    expect(label.nextElementSibling).toBe(value);
    expect(renderedClasses(value)).toEqual(['gap-2']);
    expect(value.firstElementChild).toBe(input);
  });

  it('L5 keeps the same price input and typed text when resizing to a phone and back', () => {
    Object.assign(dimensions, { width: 1280, height: 800 });
    vi.stubGlobal('innerHeight', dimensions.height);
    const { edit, states } = fakeController();
    const snapshot = { basePrice: { amount: 2000, currency: 'EUR', taxInclusive: false } };
    states.set(product.productId, { phase: 'open', snapshot, notice: null });
    const { rerender } = render(sheet(edit));
    const input = within(byId('row-basePrice')).getByTestId<HTMLInputElement>('product-edit-basePrice');
    fireEvent.change(input, { target: { value: '23.45' } });
    for (const [width, height] of [[375, 667], [1280, 800]] as const) {
      Object.assign(dimensions, { width, height });
      vi.stubGlobal('innerHeight', height);
      rerender(sheet(edit));
      expect(within(byId('row-basePrice')).getByTestId('product-edit-basePrice')).toBe(input);
      expect(input.value).toBe('23.45');
    }
  });

  it('ES1 opens once per opening and target, never on a re-render', () => {
    const { edit } = fakeController();
    const { rerender } = render(sheet(edit));
    expect(edit.open).toHaveBeenCalledTimes(1);
    expect(edit.open).toHaveBeenCalledWith(product, 'name');
    rerender(sheet({ ...edit }));
    rerender(sheet({ ...edit }));
    expect(edit.open).toHaveBeenCalledTimes(1);
    rerender(sheet(edit, false));
    rerender(sheet(edit, true));
    expect(edit.open).toHaveBeenCalledTimes(2);
    cleanup();
    const none = fakeController(null);
    render(sheet(none.edit));
    expect(none.edit.open).not.toHaveBeenCalled();
  });

  it('ES2 makes a row writable only for a snapshot key', () => {
    const { setCell } = renderSheet({ name: { value: 'Mug' } });
    expect(valueOf('input-name')).toBe('Mug');
    expect(queryId('input-sku')).toBeNull();
    expect(byId('readonly-sku').textContent).toContain('GREY');
    expect(byId('readonly-sku').textContent).toContain('Not editable from the till.');
    expect(byId('readonly-categories').textContent).toContain('Cups');
    expect(queryId('category-c1')).toBeNull();
    expect(queryId('row-status')).toBeNull();
    setCell({ phase: 'open', snapshot: { name: { value: 'Mug' }, readOnly: { sku: { reason: 'SKU lives on each variant.' } } }, notice: null });
    expect(byId('readonly-sku').textContent).toContain('SKU lives on each variant.');
    expect(byId('readonly-sku').textContent).not.toContain('Not editable from the till.');
  });

  it('ES3 draws no Name or Categories for a variant target, and SKU from its snapshot', () => {
    renderSheet({ name: { value: 'Mug' }, sku: { value: 'GREY' }, categories: { ids: [], options: [], label: 'Categories' } }, variant);
    expect(queryId('row-name')).toBeNull();
    expect(queryId('row-categories')).toBeNull();
    expect(valueOf('input-sku')).toBe('GREY');
  });

  it('A1 starts with Regular Price and omits Name, Categories and Variations for a read-only variant', () => {
    const { edit } = fakeController(null);
    render(sheet(edit, true, { readOnlyVariant: true, doc: threeVariants }));
    expect(queryId('row-name')).toBeNull();
    expect(queryId('row-categories')).toBeNull();
    expect(queryId('row-variations')).toBeNull();
    const price = byId('row-basePrice');
    expect(price.parentElement!.querySelector(`:scope > [data-testid^="${ID}-row-"]`)).toBe(price);
  });

  it('A2 keeps Name and Categories by default without a target', () => {
    const { edit } = fakeController(null);
    render(sheet(edit));
    expect(byId('row-name')).toBeTruthy();
    expect(byId('row-categories')).toBeTruthy();
  });

  it('A3 keeps Name and Categories for a product target despite readOnlyVariant', () => {
    renderSheet({}, product, { readOnlyVariant: true });
    expect(byId('row-name')).toBeTruthy();
    expect(byId('row-categories')).toBeTruthy();
  });

  it('A4 omits Name and Categories for a variant target even when readOnlyVariant is false', () => {
    renderSheet({}, variant, { readOnlyVariant: false });
    expect(queryId('row-name')).toBeNull();
    expect(queryId('row-categories')).toBeNull();
  });

  it('B1 shows the read-only status and reason straight after Categories without a target', () => {
    const { edit } = fakeController(null);
    render(sheet(edit, true, { readOnlyStatus: 'Published' }));
    const row = byId('row-status');
    expect(row.previousElementSibling).toBe(byId('row-categories'));
    expect(within(row).getByText('Published')).toBeTruthy();
    expect(within(row).getByText('Not editable from the till.')).toBeTruthy();
    expect(queryId('status-select')).toBeNull();
    expect(queryId('save-status')).toBeNull();
  });

  it('B2 omits Status without a target when readOnlyStatus is absent or empty', () => {
    const { edit } = fakeController(null);
    const { rerender } = render(sheet(edit));
    expect(queryId('row-status')).toBeNull();
    rerender(sheet(edit, true, { readOnlyStatus: '' }));
    expect(queryId('row-status')).toBeNull();
  });

  it('B3 shows Status straight after Tax for a read-only variant', () => {
    const { edit } = fakeController(null);
    render(sheet(edit, true, { readOnlyVariant: true, readOnlyStatus: 'Published' }));
    expect(byId('row-status').previousElementSibling).toBe(byId('row-tax'));
    expect(byId('readonly-status').textContent).toContain('Published');
  });

  it('B4 shows the writable snapshot status instead of readOnlyStatus', () => {
    renderSheet({ status: { value: 'draft', options: statusOptions } }, product, { readOnlyStatus: 'Published' });
    expect(byId('status-select').textContent).toContain('Draft');
    expect(queryId('readonly-status')).toBeNull();
    expect(byId('row-status').textContent).not.toContain('Published');
  });

  it('B5 shows the connector reason after the read-only status', () => {
    const reason = 'Status is managed in the store.';
    renderSheet({ readOnly: { status: { reason } } }, product, { readOnlyStatus: 'Published' });
    const status = byId('readonly-status');
    expect(Array.from(status.children, (line) => line.textContent)).toEqual(['Published', reason]);
    expect(byId('row-status').textContent).not.toContain('Not editable from the till.');
  });

  it('B6 shows only the read-only status value while reading', () => {
    const { setCell } = renderSheet(undefined, product, { readOnlyStatus: 'Published' });
    setCell({ phase: 'reading', snapshot: null, notice: null });
    expect(within(byId('row-status')).getByTestId(`${ID}-readonly-status`).textContent).toBe('Published');
  });

  it('C1 shows the variation count and its hint separately', () => {
    renderSheet({}, product, { doc: threeVariants });
    expect(byId('readonly-variations').textContent).toBe('3 variations');
    expect(byId('variations-where').textContent).toBe('Managed in the product list');
  });

  it('text inputs are card-coloured on the white sheet', () => {
    renderSheet({ name: { value: 'Mug' }, sku: { value: 'GREY' }, meta });
    for (const part of ['input-name', 'input-sku', 'meta-origin-value', 'meta-size-value', 'meta-add-key', 'meta-add-value']) {
      expect(renderedClasses(byId(part)).filter((c) => c.startsWith('bg-'))).toEqual(['bg-card']);
    }
  });

  it('ES4 saves a trimmed name and refuses a blank one', async () => {
    const { edit } = renderSheet({ name: { value: 'Cup' } });
    expect(disabled('save-name')).toBe(true);
    type('input-name', '  Mug ');
    expect(disabled('save-name')).toBe(false);
    await press('save-name');
    expect(edit.commit).toHaveBeenCalledTimes(1);
    expect(edit.commit).toHaveBeenCalledWith(product, 'name', 'Mug');
    type('input-name', '   ');
    await press('save-name');
    expect(byId('name-error').textContent).toBe('Enter a name.');
    expect(edit.commit).toHaveBeenCalledTimes(1);
  });

  it('ES5 clears the sku with null', async () => {
    const { edit } = renderSheet({ sku: { value: 'GREY' } });
    type('input-sku', '');
    await press('save-sku');
    expect(edit.commit).toHaveBeenCalledWith(product, 'sku', null);
  });

  it("ES6 sends the checked categories in the options' order under the connector's label", async () => {
    const options = [{ id: 'c1', name: 'Cups' }, { id: 'c2', name: 'Plates' }, { id: 'c3', name: 'Bowls' }];
    const { edit } = renderSheet({ categories: { ids: ['c2', 'c1'], options, label: 'Collections' } });
    expect(byId('row-categories').textContent).toContain('Collections');
    expect(screen.getAllByTestId(new RegExp(`^${ID}-category-`)).map((box) => box.getAttribute('data-testid')))
      .toEqual([`${ID}-category-c1`, `${ID}-category-c2`, `${ID}-category-c3`]);
    expect(disabled('save-categories')).toBe(true);
    // c1 off and on again, so the click order (c3, c1) differs from the options' order.
    for (const box of ['category-c2', 'category-c1', 'category-c3', 'category-c1']) fireEvent.click(byId(box));
    expect(byId('category-c2').getAttribute('aria-checked')).toBe('false');
    await press('save-categories');
    expect(edit.commit).toHaveBeenCalledWith(product, 'categories', ['c1', 'c3']);
  });

  it('ES7 confirms in plain words before a status that takes the product off the till', async () => {
    const { edit } = renderSheet({ status: { value: 'publish', options: statusOptions } });
    pick('draft');
    await press('save-status');
    const dialog = byId('status-confirm');
    expect(dialog.textContent).toContain('Take this product off the till?');
    expect(dialog.textContent).toContain('Saving “Draft” removes Mug from the till\'s product list at the next sync. '
      + 'Cashiers cannot sell it until its status changes back in the store.');
    expect(byId('status-confirm-confirm').textContent).toBe('Save and remove from till');
    expect(edit.commit).not.toHaveBeenCalled();
    await press('status-confirm-cancel');
    expect(queryId('status-confirm')).toBeNull();
    expect(edit.commit).not.toHaveBeenCalled();
    expect(byId('status-select').textContent).toContain('Draft');
    await press('save-status');
    await press('status-confirm-confirm');
    expect(edit.commit).toHaveBeenCalledTimes(1);
    expect(edit.commit).toHaveBeenCalledWith(product, 'status', 'draft');
    pick('pending');
    await press('save-status');
    expect(queryId('status-confirm')).toBeNull();
    expect(edit.commit).toHaveBeenLastCalledWith(product, 'status', 'pending');
  }, 20_000);

  it('ES8 saves, removes and adds custom fields, refusing a key it cannot write', async () => {
    const { edit, setCell } = renderSheet({ meta });
    // Keys are listed sorted; the add line's own value input comes last.
    expect(screen.getAllByTestId(/^product-edit-sheet-meta-[a-z]+-value$/).map((input) => input.getAttribute('data-testid')))
      .toEqual([`${ID}-meta-origin-value`, `${ID}-meta-size-value`, `${ID}-meta-add-value`]);
    type('meta-origin-value', ' Peru ');
    await press('meta-origin-save');
    expect(edit.commit).toHaveBeenLastCalledWith(product, 'meta', { key: 'origin', value: ' Peru ' });
    await press('meta-size-remove');
    expect(edit.commit).toHaveBeenLastCalledWith(product, 'meta', { key: 'size', value: null });
    edit.commit.mockClear();
    for (const [key, message] of [['  ', 'Enter a key.'], ['origin', 'That field is already above.'],
      ['tags', 'This key is managed by the store.'], ['_private', 'This key is managed by the store.']]) {
      type('meta-add-key', key);
      await press('meta-add');
      expect(byId('meta-add-error').textContent).toBe(message);
    }
    expect(edit.commit).not.toHaveBeenCalled();
    type('meta-add-key', '  colour ');
    type('meta-add-value', 'Blue');
    await press('meta-add');
    expect(edit.commit).toHaveBeenCalledWith(product, 'meta', { key: 'colour', value: 'Blue' });
    setCell({ phase: 'open', snapshot: { meta: { ...meta, values: { ...meta.values, colour: 'Blue' } } }, notice: null });
    expect(valueOf('meta-add-key')).toBe('');
    expect(valueOf('meta-add-value')).toBe('');
    expect(byId('hidden-toggle').textContent).toBe('Hidden fields · 2');
    expect(queryId('hidden-tags')).toBeNull();
    expect(byId('hidden-toggle').getAttribute('aria-expanded')).toBe('false');
    await press('hidden-toggle');
    expect(byId('hidden-toggle').getAttribute('aria-expanded')).toBe('true');
    expect(byId('hidden-tags').textContent).toBe('tags');
    expect(byId('hidden-_stock_note').textContent).toBe('_stock_note');
  }, 20_000);

  it("ES9 shows a conflict's fresh value in the clean draft", async () => {
    const { edit, setCell } = renderSheet({ name: { value: 'Mug' } });
    const fresh = { name: { value: 'Cup' } };
    setCell({ phase: 'open', snapshot: fresh, notice: { kind: 'conflict', field: 'name', snapshot: fresh } });
    expect(byId('notice-name').textContent).toContain('The store has changed this to “Cup”. Nothing was saved.');
    expect(valueOf('input-name')).toBe('Cup');
    await press('notice-name-dismiss');
    expect(edit.dismiss).toHaveBeenCalledWith(product);
  });

  it('T16 a variant stock typed back during the read sends nothing and shows the store count', () => {
    const { edit, setCell } = renderSheet(undefined, variant);
    const input = screen.getByTestId<HTMLInputElement>('product-edit-stockOnHand');
    fireEvent.focus(input);
    setCell({ ...idle, phase: 'reading' });
    for (const value of ['520', '52']) fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    setCell({ phase: 'open', snapshot: { stockOnHand: { quantity: 51 } }, notice: null });
    expect(edit.commit).not.toHaveBeenCalled();
    expect(input.value).toBe('51');
  });

  it('ES10 keeps a dirty draft through a re-read', () => {
    const { setCell } = renderSheet({ name: { value: 'Mug' }, sku: { value: 'GREY' } });
    type('input-name', 'Mug, large');
    setCell({ phase: 'open', snapshot: { name: { value: 'Mug' }, sku: { value: 'GREY-2' } }, notice: null });
    expect(valueOf('input-name')).toBe('Mug, large');
    expect(valueOf('input-sku')).toBe('GREY-2');
    setCell({ phase: 'open', snapshot: { name: { value: 'Mug (store)' }, sku: { value: 'GREY-2' } }, notice: null });
    expect(valueOf('input-name')).toBe('Mug, large');
    expect([disabled('save-name'), byId('name-conflict').textContent]).toEqual([true, expect.stringContaining('Mug (store)')]);
  });

  it('ES11 shows a meta notice on its own line only', () => {
    const { setCell } = renderSheet({ meta });
    const snapshot = { meta };
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'meta', key: 'origin', code: 'invalid' } });
    expect(screen.getAllByTestId(`${ID}-notice-meta`)).toHaveLength(1);
    expect(within(byId('meta-origin')).getByTestId(`${ID}-notice-meta`).textContent).toContain('The store refused this value.');
    expect(within(byId('meta-size')).queryByTestId(`${ID}-notice-meta`)).toBeNull();
    expect(within(byId('meta-new')).queryByTestId(`${ID}-notice-meta`)).toBeNull();
    setCell({ phase: 'open', snapshot, notice: { kind: 'refused', field: 'meta', key: 'colour', code: 'invalid' } });
    expect(screen.getAllByTestId(`${ID}-notice-meta`)).toHaveLength(1);
    expect(within(byId('meta-new')).getByTestId(`${ID}-notice-meta`)).toBeTruthy();
  });

  it('ES12 shows a read failure at the top with Read again', async () => {
    const { edit, setCell } = renderSheet();
    setCell({ phase: 'idle', snapshot: null, notice: { kind: 'read_failed', field: 'name', error: new Error('offline') } });
    expect(byId('read-notice').textContent).toContain('Could not read this product from the store.');
    expect(queryId('notice-name')).toBeNull();
    expect(edit.open).toHaveBeenCalledTimes(1);
    await press('read-again');
    expect(edit.open).toHaveBeenCalledTimes(2);
    expect(edit.open).toHaveBeenLastCalledWith(product, 'name');
  });

  it('ES15 shows an unconfirmed status or meta save at the top with Read again', async () => {
    const { edit, setCell } = renderSheet({ status: { value: 'publish', options: statusOptions }, meta });
    const unconfirmed = 'The store did not confirm the change. Check it in the store before trying again.';
    for (const notice of [{ kind: 'unconfirmed', field: 'status', error: new Error('timeout') },
      { kind: 'unconfirmed', field: 'meta', key: 'origin', error: new Error('timeout') }] as const) {
      edit.open.mockClear();
      setCell({ phase: 'idle', snapshot: null, notice });
      expect(byId('read-notice').textContent).toContain(unconfirmed);
      expect(queryId(`notice-${notice.field}`)).toBeNull();
      await press('read-again');
      expect(edit.open).toHaveBeenCalledTimes(1);
      expect(edit.open).toHaveBeenCalledWith(product, 'name');
    }
  });

  it('ES13 shows the doc in the JSON tab', async () => {
    renderSheet({ name: { value: 'Mug' } });
    expect(byId('tabs-tab-edit').textContent).toBe('Edit');
    await press('tabs-tab-json');
    expect(byId('tabs-panel-json').textContent).toContain('categories');
  });

  it('ES13b keeps RecordTabs\' default 16 px inset on the tab row and the JSON tab', () => {
    renderSheet({ name: { value: 'Mug' } });
    const row = ownClassName(screen.getByRole('tablist')).split(' ');
    const INSET_ROW = [
      'inline-flex', 'items-center', 'justify-center', 'h-auto', 'flex-row', 'rounded-none', 'border-b', 'border-border', 'bg-transparent', 'p-0', 'mx-4',
    ];
    expect([...row].sort()).toEqual([...INSET_ROW].sort());
    expect(renderedProp(byId('tabs-json'), 'contentContainerClassName')).toBe('p-4');
  });

  it('J1 shows only the supplied record in the JSON tab and keeps the name from doc', async () => {
    renderSheet({}, product, { json: { color: 'Grey' } });
    expect(within(byId('readonly-name')).getByText(doc.title)).toBeTruthy();
    await press('tabs-tab-json');
    const text = byId('tabs-panel-json').textContent;
    expect(text).toContain('color');
    for (const key of Object.keys(doc)) expect(text).not.toContain(key);
  });

  it('J2 shows doc in the JSON tab when json is undefined', async () => {
    renderSheet({}, product, { json: undefined });
    await press('tabs-tab-json');
    expect(byId('tabs-panel-json').textContent).toContain('categories');
  });

  it('J3 copies doc from the root when json is omitted', async () => {
    const copyText = vi.fn();
    renderSheet({}, product, { copyText });
    await press('tabs-tab-json');
    await press('tabs-json-copy-root');
    expect(copyText).toHaveBeenCalledTimes(1);
    expect(copyText).toHaveBeenCalledWith(JSON.stringify(doc, null, 2));
  });

  it('J4 copies the supplied JSON record from the root', async () => {
    const copyText = vi.fn();
    const json = { color: 'Grey' };
    renderSheet({}, product, { json, copyText });
    await press('tabs-tab-json');
    await press('tabs-json-copy-root');
    expect(copyText).toHaveBeenCalledTimes(1);
    expect(copyText).toHaveBeenCalledWith(JSON.stringify(json, null, 2));
  });

  it('J5 shows doc without copy buttons by default', async () => {
    renderSheet({});
    await press('tabs-tab-json');
    const panel = byId('tabs-panel-json');
    expect(panel.textContent).toContain('categories');
    expect(within(panel).queryAllByTestId(/tabs-json-copy-/)).toHaveLength(0);
  });

  it('ES14 disables every Save while the cell is saving', () => {
    const snapshot: ProductEditSnapshot = { name: { value: 'Mug' }, sku: { value: 'GREY' }, status: { value: 'publish', options: statusOptions },
      categories: { ids: ['c1'], options: [{ id: 'c1', name: 'Cups' }, { id: 'c2', name: 'Plates' }], label: 'Categories' }, meta };
    const { setCell } = renderSheet(snapshot);
    type('input-name', 'Mugs');
    type('input-sku', 'GREY-2');
    fireEvent.click(byId('category-c2'));
    type('meta-origin-value', 'Peru');
    expect(disabled('save-name')).toBe(false);
    setCell({ phase: 'saving', snapshot, notice: null });
    expect(byId('busy')).toBeTruthy();
    const saves = ['save-name', 'save-sku', 'save-status', 'save-categories', 'meta-origin-save', 'meta-size-save', 'meta-origin-remove', 'meta-add'];
    for (const save of saves) expect(disabled(save), save).toBe(true);
  }, 20_000);

  const classes = [{ id: '2', label: 'Reduced rate' }, { id: '5', label: 'Zero rate' }];
  function renderTax(cls: string | undefined | (() => string | undefined), status: 'taxable' | 'none', taxClasses?: typeof classes) {
    const { edit } = fakeController();
    render(<ConnectorProvider connector={medusaConnector} traitContext={{ currency: 'EUR' }}>
      <ProductEditSheet doc={doc} edit={edit} open onOpenChange={vi.fn()} taxClasses={taxClasses}
        traits={{ ...medusaProductTraits, getTaxClass: typeof cls === 'function' ? cls : () => cls, getTaxStatus: () => status }} />
      <PortalHost />
    </ConnectorProvider>);
  }

  it.each([['2', classes, 'Reduced rate'], ['5', classes, 'Zero rate'], ['9', classes, '9'], ['2', undefined, '2']] as const)(
    'ES16 shows tax class %s as the mapped label or key', (cls, mapper, expected) => {
      renderTax(cls, 'taxable', mapper);
      expect(byId('readonly-tax').textContent).toBe(expected);
    });

  it.each([['2', 'none', 'Not taxable'], [undefined, 'taxable', 'Standard']] as const)(
    'ES17 preserves the tax fallback for class %s and status %s', (cls, status, expected) => {
      renderTax(cls, status, classes);
      expect(byId('readonly-tax').textContent).toBe(expected);
    });

  it('ES18 shows Unknown when getTaxClass throws and keeps the sheet', () => {
    renderTax(() => { throw new Error('incomplete tax override index'); }, 'taxable');
    expect(byId('readonly-tax').textContent).toBe('Unknown');
    expect(byId('readonly-barcode')).toBeTruthy();
  });

  it('ES19: a Medusa override class shows its rate name, not the raw key', () => {
    const s: StoreSettings = {
      currency: 'EUR', pricesIncludeTax: false, taxRatesPpm: { default: 190000, 'override:txr_b': 70000 },
      allTaxRates: [{ id: 'txr_b', name: 'Books', rate: '7', location: { country: 'de' }, rules: [{ reference: 'product', referenceId: 'prod_book' }] }],
    };
    renderTax('override:txr_b', 'taxable', medusaTaxClassLabels(s));
    expect(byId('readonly-tax').textContent).toBe('Books');
  }, 20_000);

  it("ES-F1 absent footer pins today's sheet", () => {
    const { edit } = fakeController();
    const { rerender } = render(sheet(edit));
    expectNoFooter();
    rerender(sheet(edit, true, { footer: null }));
    expectNoFooter();
    rerender(sheet(edit, true, { footer: 0 }));
    expectNoFooter();
    rerender(sheet(edit, true, { footer: '' }));
    expectNoFooter();
    rerender(sheet(edit, true, { footer: true }));
    expectNoFooter();
  });

  it('ES-F4 a footer array or fragment with nothing renderable draws no foot', () => {
    const { edit } = fakeController();
    const { rerender } = render(sheet(edit));
    for (const footer of [[], <></>, <>{null}{false}</>, [null, false, undefined], <><></>{[]}</>, <>{0}{''}</>, NaN, [NaN]]) {
      rerender(sheet(edit, true, { footer }));
      expectNoFooter();
    }
  });

  it('ES-F5 a fragment or array holding a real node still draws the foot', () => {
    for (const footer of [
      <><Button testID="app-sync"><Text>Sync</Text></Button></>,
      [null, <Button key="s" testID="app-sync"><Text>Sync</Text></Button>],
      <>{false}<><Button testID="app-sync"><Text>Sync</Text></Button></></>,
    ]) {
      renderSheet(undefined, product, { footer });
      expect(byId('footer')).toBeDefined();
      expect(byId('footer-slot').contains(screen.getByTestId('app-sync'))).toBe(true);
      expect(byId('footer-close')).toBeDefined();
      cleanup();
    }
  });

  it('ES-F2 draws the slot before its own Close in a ruled foot, for product and variant', () => {
    for (const target of [product, variant]) {
      renderSheet(undefined, target, { footer: <Button testID="app-sync"><Text>Sync</Text></Button> });
      const foot = byId('footer');
      const slot = byId('footer-slot');
      const close = byId('footer-close');
      expect(foot.contains(slot)).toBe(true);
      expect(slot.contains(screen.getByTestId('app-sync'))).toBe(true);
      expect(slot.compareDocumentPosition(close)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(close.textContent).toBe('Close');
      const fiber = findFiber(byId('footer-close'), (f) => f.type === Button);
      expect(fiber).toBeDefined();
      expect(String(fiber?.memoizedProps?.className ?? '').split(' ')).toContain('h-11');
      expect(byId('tabs').compareDocumentPosition(foot)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(ownClassName(foot).split(' ')).toEqual(expect.arrayContaining(['border-t', 'sm:justify-between', 'px-4']));
      expect(ownClassName(slot).split(' ')).toEqual(expect.arrayContaining(['sm:flex-row', 'sm:flex-wrap']));
      expect(ownClassName(slot).split(' ')).not.toContain('flex-row');
      cleanup();
    }
  });

  it('ES-F3 the foot Close closes the sheet', async () => {
    const onOpenChange = vi.fn();
    const onPress = vi.fn();
    renderSheet(undefined, product, {
      footer: <Button testID="app-sync" onPress={onPress}><Text>Sync</Text></Button>, onOpenChange,
    });
    fireEvent.click(screen.getByTestId('app-sync'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    await press('footer-close');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
