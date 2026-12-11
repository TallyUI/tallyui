import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DEFAULT_CATALOGUE_TABLE_COLUMNS, DEFAULT_TILE_FIELDS, type CatalogueGridColumns, type TileFields } from '@tallyui/pos';
import { CatalogueSettingsForm, type CatalogueSettingsFormProps } from '../sale/catalogue-settings-form';
import { I18nProvider } from '../i18n';

afterEach(cleanup);

interface Options { gridColumns?: CatalogueGridColumns; tileFields?: Partial<TileFields>; showReset?: boolean }

const show = (options: Options = {}, wrap: (children: ReactElement) => ReactElement = (children) => children) => {
  const onGridColumnsChange = vi.fn();
  const onTileFieldsChange = vi.fn();
  render(wrap(
    <CatalogueSettingsForm {...options} onGridColumnsChange={onGridColumnsChange} onTileFieldsChange={onTileFieldsChange} />,
  ));
  return { onGridColumnsChange, onTileFieldsChange };
};
const showColumns = (options: Options & Pick<CatalogueSettingsFormProps, 'tableColumns'> = {}) => {
  const onTableColumnsChange = vi.fn();
  render(<CatalogueSettingsForm {...options} onGridColumnsChange={vi.fn()} onTileFieldsChange={vi.fn()}
    onTableColumnsChange={onTableColumnsChange} />);
  return onTableColumnsChange;
};
const attrs = (elements: HTMLElement[], name: string) => elements.map((element) => element.getAttribute(name));
const fieldSwitches = () => screen.getAllByTestId(/^catalogue-settings-field-/);
const checked = (id: string) => screen.getByTestId(id).getAttribute('aria-checked');

describe('CatalogueSettingsForm', () => {
  it('CS1: Auto is on, no slider, and seven field switches in v2 order with today\'s tile checked', () => {
    show();
    expect(checked('catalogue-settings-auto')).toBe('true');
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByTestId('catalogue-settings-tile-size')).toBeNull();
    expect(fieldSwitches().map((s) => s.getAttribute('data-testid'))).toEqual(
      ['name', 'price', 'onSale', 'categories', 'sku', 'barcode', 'stock'].map((f) => `catalogue-settings-field-${f}`));
    expect(fieldSwitches().map((s) => s.getAttribute('aria-label'))).toEqual(
      ['Product Name', 'Price', 'On Sale', 'Categories', 'SKU', 'Barcode', 'Stock']);
    expect(fieldSwitches().map((s) => s.getAttribute('aria-checked'))).toEqual(
      ['true', 'true', 'true', 'false', 'false', 'false', 'true']);
  });

  it('CS2: a field switch emits a fresh, full TileFields once and leaves the prop unchanged', () => {
    const tileFields: Partial<TileFields> = { name: false };
    const before = structuredClone(tileFields);
    const { onTileFieldsChange } = show({ tileFields });
    fireEvent.click(screen.getByTestId('catalogue-settings-field-sku'));
    expect(onTileFieldsChange).toHaveBeenCalledTimes(1);
    expect(onTileFieldsChange).toHaveBeenCalledWith({ ...DEFAULT_TILE_FIELDS, name: false, sku: true });
    expect(onTileFieldsChange.mock.calls[0][0]).not.toBe(tileFields);
    expect(tileFields).toEqual(before);
  });

  it('CS3: turning Auto off emits 4; the slider runs 2 to 8 and ArrowRight emits the next size', () => {
    const auto = show({ gridColumns: 'auto' });
    fireEvent.click(screen.getByTestId('catalogue-settings-auto'));
    expect(auto.onGridColumnsChange).toHaveBeenLastCalledWith(4);
    cleanup();
    const four = show({ gridColumns: 4 });
    const slider = screen.getByRole('slider', { name: 'Tile Size' });
    expect(slider.getAttribute('aria-valuenow')).toBe('4');
    expect(slider.getAttribute('aria-valuemin')).toBe('2');
    expect(slider.getAttribute('aria-valuemax')).toBe('8');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(four.onGridColumnsChange).toHaveBeenLastCalledWith(5);
  });

  it('CS4: turning Auto on emits auto', () => {
    const { onGridColumnsChange } = show({ gridColumns: 6 });
    expect(checked('catalogue-settings-auto')).toBe('false');
    fireEvent.click(screen.getByTestId('catalogue-settings-auto'));
    expect(onGridColumnsChange).toHaveBeenLastCalledWith('auto');
  });

  it('CS5: Restore Default Settings is drawn only with showReset, and emits auto and DEFAULT_TILE_FIELDS', () => {
    show({ gridColumns: 3, tileFields: { sku: true } });
    expect(screen.queryByTestId('catalogue-settings-reset')).toBeNull();
    cleanup();
    const { onGridColumnsChange, onTileFieldsChange } = show({ gridColumns: 3, tileFields: { sku: true }, showReset: true });
    fireEvent.click(screen.getByTestId('catalogue-settings-reset'));
    expect(onGridColumnsChange).toHaveBeenLastCalledWith('auto');
    expect(onTileFieldsChange).toHaveBeenLastCalledWith(DEFAULT_TILE_FIELDS);
    expect(onTileFieldsChange.mock.calls[0][0]).toEqual(DEFAULT_TILE_FIELDS);
  });

  it('CS6: the Tile Fields heading goes through the catalogue', () => {
    show({}, (children) => (
      <I18nProvider locale="fr" resources={{ fr: { 'common.tile_fields': 'Champs' } }}>{children}</I18nProvider>
    ));
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual(['Tile Size', 'Champs']);
    expect(screen.queryByText('Tile Fields')).toBeNull();
  });

  it('CS7: both headings carry level 4, below a host card title', () => {
    show();
    const headings = screen.getAllByRole('heading');
    expect(headings.map((h) => h.textContent)).toEqual(['Tile Size', 'Tile Fields']);
    expect(headings.map((h) => h.getAttribute('aria-level'))).toEqual(['4', '4']);
  });

  it('CS8: draws no Columns section without onTableColumnsChange', () => {
    const { onGridColumnsChange, onTileFieldsChange } = show({ showReset: true });
    expect(screen.queryByTestId('catalogue-settings-columns')).toBeNull();
    expect(screen.queryAllByTestId(/^catalogue-settings-(column|under-name)-/)).toHaveLength(0);
    fireEvent.click(screen.getByTestId('catalogue-settings-reset'));
    expect(onGridColumnsChange).toHaveBeenCalledTimes(1);
    expect(onTileFieldsChange).toHaveBeenCalledTimes(1);
  });

  it('CS9: Columns: under-name lines then column switches, in v2 order and defaults', () => {
    showColumns();
    const section = within(screen.getByTestId('catalogue-settings-columns'));
    const heading = section.getByRole('heading');
    expect(heading.textContent).toBe('Columns');
    expect(heading.getAttribute('aria-level')).toBe('4');
    const lines = section.getAllByTestId(/^catalogue-settings-under-name-/);
    expect(attrs(lines, 'data-testid')).toEqual(
      ['stock', 'sku', 'barcode', 'categories'].map((line) => `catalogue-settings-under-name-${line}`));
    expect(attrs(lines, 'aria-label')).toEqual(
      ['Stock under the name', 'SKU under the name', 'Barcode under the name', 'Categories under the name']);
    expect(attrs(lines, 'aria-checked')).toEqual(['true', 'false', 'false', 'true']);
    const columns = section.getAllByTestId(/^catalogue-settings-column-/);
    expect(attrs(columns, 'data-testid')).toEqual(
      ['sku', 'barcode', 'type', 'stock', 'category'].map((id) => `catalogue-settings-column-${id}`));
    expect(attrs(columns, 'aria-label')).toEqual(['SKU', 'Barcode', 'Type', 'Stock', 'Categories']);
    expect(attrs(columns, 'aria-checked')).toEqual(['false', 'false', 'false', 'false', 'false']);
  });

  it('CS10: a column or line switch emits a fresh, full value once and leaves the prop unchanged', () => {
    const tableColumns = { show: { type: true } };
    const before = structuredClone(tableColumns);
    const onTableColumnsChange = showColumns({ tableColumns });
    fireEvent.click(screen.getByTestId('catalogue-settings-column-sku'));
    expect(onTableColumnsChange).toHaveBeenCalledTimes(1);
    expect(onTableColumnsChange).toHaveBeenCalledWith({
      show: { sku: true, barcode: false, type: true, stock: false, category: false },
      underName: { stock: true, sku: false, barcode: false, categories: true },
    });
    fireEvent.click(screen.getByTestId('catalogue-settings-under-name-categories'));
    expect(onTableColumnsChange).toHaveBeenCalledTimes(2);
    expect(onTableColumnsChange).toHaveBeenLastCalledWith({
      show: { sku: false, barcode: false, type: true, stock: false, category: false },
      underName: { stock: true, sku: false, barcode: false, categories: false },
    });
    fireEvent.click(screen.getByTestId('catalogue-settings-column-category'));
    expect(onTableColumnsChange).toHaveBeenLastCalledWith({
      show: { sku: false, barcode: false, type: true, stock: false, category: true },
      underName: { stock: true, sku: false, barcode: false, categories: true },
    });
    expect(tableColumns).toEqual(before);
  });

  it('CS11: Restore Default Settings also restores the columns', () => {
    const onTableColumnsChange = showColumns({ showReset: true, tableColumns: { show: { sku: true }, underName: { stock: false } } });
    fireEvent.click(screen.getByTestId('catalogue-settings-reset'));
    expect(onTableColumnsChange).toHaveBeenCalledTimes(1);
    const value = onTableColumnsChange.mock.calls[0][0];
    expect(value).toEqual(DEFAULT_CATALOGUE_TABLE_COLUMNS);
    expect(value).not.toBe(DEFAULT_CATALOGUE_TABLE_COLUMNS);
  });
});
