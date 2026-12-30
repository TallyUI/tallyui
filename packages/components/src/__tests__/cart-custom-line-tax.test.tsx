import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerCapabilities } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { LineRecordEditor } from '../sale/line-record-editor';
import { renderedClasses } from './fiber';
import { blue, click, pricing, SaleHarness, sale, traits } from './sale-harness';

const dimensions = { width: 1024, height: 768, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-native')>()),
  useWindowDimensions: () => dimensions,
}));
afterEach(cleanup);

const settings = { ...pricing, taxRatesPpm: { default: 250000, reduced: 50000 } };
const full: ServerCapabilities = { orderCreate: 14, lineTax: { none: true, classes: true }, customLineFacts: { virtual: true, downloadable: true } };
const controls = ['line-record-tax', 'line-record-no-tax', 'line-record-virtual', 'line-record-downloadable'];
const shown = () => controls.filter((id) => screen.queryByTestId(id));

const cart = (capabilities: ServerCapabilities, canEditTax?: boolean) => <>
  <SaleHarness settings={settings} capabilities={capabilities}>{(current) =>
    <Cart sale={current} canEditTax={canEditTax} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} />}</SaleHarness><PortalHost /></>;
function openEditor(name: string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name} ?, .+, actions$`) }));
  click(`Edit ${name}`);
}
/** Opens Edit on a custom line of 10.00, and returns the view's rerender. */
function editItem(capabilities = full, line: { taxClass?: string } = {}, canEditTax?: boolean) {
  const { rerender } = render(cart(capabilities, canEditTax));
  act(() => { sale.addCustomLine({ name: 'Item', priceMinor: 1000, ...line }); });
  openEditor('Item');
  return rerender;
}
const rename = (name: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: name } });
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID));
function save() {
  click('Save');
  expect(screen.queryByTestId('line-record-editor')).toBeNull();
  return sale.order.lineItems[0];
}

// Every test here opens the record form, a multi-form jsdom render that can pass 5 s on a CI runner.
describe('Cart Edit on a custom line\'s tax and facts', { timeout: 20_000 }, () => {
  it('LT11: a class picked in the select changes the line and the total', () => {
    editItem();
    expect(sale.order.totalMinor).toBe(1250);
    press('line-record-tax');
    press('line-record-tax-class-reduced');
    expect(screen.getByTestId('line-record-tax').textContent).toContain('Reduced');
    expect(save().taxClass).toBe('reduced');
    expect(sale.order.totalMinor).toBe(1050);
  });

  it('LT11: No tax, then No class, in the select', () => {
    editItem(full, { taxClass: 'reduced' });
    press('line-record-tax');
    press('line-record-tax-not-taxable');
    expect(save()).toMatchObject({ taxStatus: 'none', taxClass: 'reduced' });
    expect(sale.order.totalMinor).toBe(1000);
    openEditor('Item');
    press('line-record-tax');
    press('line-record-tax-no-class');
    const line = save();
    expect(line).not.toHaveProperty('taxStatus');
    expect(line).not.toHaveProperty('taxClass');
    expect(sale.order.totalMinor).toBe(1250);
  });

  it('LT12: a store with No tax alone gets the switch', () => {
    editItem({ orderCreate: 14, lineTax: { none: true, classes: false } });
    expect(shown()).toEqual(['line-record-no-tax']);
    press('line-record-no-tax');
    expect(save().taxStatus).toBe('none');
    expect(sale.order.totalMinor).toBe(1000);
  });

  it('LT12: a store with neither gets no tax control', () => {
    editItem({ orderCreate: 14 });
    expect(shown()).toEqual([]);
  });

  it('LT13: canEditTax false disables the select, and a new name leaves the tax', () => {
    editItem(full, { taxClass: 'reduced' }, false);
    const select = screen.getByTestId('line-record-tax');
    expect(renderedClasses(select)).toContain('opacity-50');
    fireEvent.click(select);
    for (const key of ['Enter', ' ', 'ArrowDown']) fireEvent.keyDown(select, { key });
    expect(screen.queryByTestId('line-record-tax-not-taxable')).toBeNull();
    rename('Tote');
    expect(save()).toMatchObject({ name: 'Tote', taxClass: 'reduced' });
    expect(sale.order.totalMinor).toBe(1050);
  });

  it('LT13: canEditTax false disables the switch', () => {
    editItem({ orderCreate: 14, lineTax: { none: true, classes: false } }, {}, false);
    // A press that got through would not be saved either, so the disabled state is checked by itself.
    expect(screen.getByTestId('line-record-no-tax').getAttribute('aria-disabled')).toBe('true');
    press('line-record-no-tax');
    fireEvent.keyDown(screen.getByTestId('line-record-no-tax'), { key: ' ' });
    expect(screen.getByTestId('line-record-no-tax').getAttribute('aria-checked')).toBe('false');
    expect(save()).not.toHaveProperty('taxStatus');
  });

  it('LT13: a class picked before the permission went is not saved', () => {
    const rerender = editItem();
    press('line-record-tax');
    press('line-record-tax-class-reduced');
    rerender(cart(full, false));
    rename('Tote');
    const line = save();
    expect(line.name).toBe('Tote');
    expect(line).not.toHaveProperty('taxClass');
    expect(sale.order.totalMinor).toBe(1250);
  });

  it('LT14: a product line has none of the controls', () => {
    render(cart(full));
    act(() => sale.add(blue, traits));
    openEditor('Shirt');
    expect(screen.getByTestId('line-record-editor')).toBeTruthy();
    expect(shown()).toEqual([]);
  });

  it('LT15: a class the list does not name shows its id and stays', () => {
    editItem(full, { taxClass: 'luxury' });
    expect(screen.getByTestId('line-record-tax').textContent).toContain('luxury');
    rename('Tote');
    expect(save()).toMatchObject({ name: 'Tote', taxClass: 'luxury' });
  });

  it('LT16: Virtual and Downloadable are set, then removed', () => {
    editItem();
    press('line-record-virtual');
    press('line-record-downloadable');
    expect(save()).toMatchObject({ virtual: true, downloadable: true });
    openEditor('Item');
    expect(screen.getByTestId('line-record-virtual').getAttribute('aria-checked')).toBe('true');
    press('line-record-virtual');
    const line = save();
    expect(line).not.toHaveProperty('virtual');
    expect(line.downloadable).toBe(true);
  });

  it('LT16: only the fact the store records has a switch', () => {
    editItem({ orderCreate: 14, customLineFacts: { downloadable: true } });
    expect(shown()).toEqual(['line-record-downloadable']);
  });

  /** The form alone on a custom line, then the same open form with other props. */
  function openForm() {
    const onApply = vi.fn((_patch: object) => null);
    const form = (props: Partial<Parameters<typeof LineRecordEditor>[0]> = {}) => <><LineRecordEditor line={{ name: 'Item', custom: true }}
      currency="EUR" canEditPrice lineTax={full.lineTax} taxClasses={[{ id: 'reduced', label: 'Reduced' }]} virtual downloadable
      onApply={onApply} onClose={() => {}} {...props} /><PortalHost /></>;
    const { rerender } = render(form());
    return { onApply, change: (props: Parameters<typeof form>[0]) => rerender(form(props)) };
  }

  it.each([{ taxClass: 'reduced' }, { taxStatus: 'none' as const }])('LT20: the line\'s tax changes to %j while the form is open, and a new name leaves it', (tax) => {
    const { onApply, change } = openForm();
    change({ line: { name: 'Item', custom: true, ...tax } });
    expect(screen.getByTestId('line-record-tax').textContent).toContain(tax.taxClass ? 'Reduced' : 'No tax');
    rename('Tote');
    click('Save');
    expect(onApply.mock.calls).toStrictEqual([[{ name: 'Tote' }]]);
  });

  it.each([['the tax support', { lineTax: undefined }], ['the classes', { taxClasses: [] }]])('LT21: a class picked before %s went is not saved', (_name, props) => {
    const { onApply, change } = openForm();
    press('line-record-tax');
    press('line-record-tax-class-reduced');
    change(props);
    expect(screen.queryByTestId('line-record-tax')).toBeNull();
    rename('Tote');
    click('Save');
    expect(onApply.mock.calls).toStrictEqual([[{ name: 'Tote' }]]);
  });

  it.each(['virtual', 'downloadable'] as const)('LT22: %s switched on before its support went is not saved', (fact) => {
    const { onApply, change } = openForm();
    press(`line-record-${fact}`);
    change({ [fact]: false });
    expect(screen.queryByTestId(`line-record-${fact}`)).toBeNull();
    rename('Tote');
    click('Save');
    expect(onApply.mock.calls).toStrictEqual([[{ name: 'Tote' }]]);
  });
});
