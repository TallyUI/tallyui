import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Text } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ORDER_META_MAX } from '@tallyui/core';
import { PortalHost } from '@tallyui/primitives';
import { OrderNoteSheet, type OrderNoteSheetProps } from '../sale/order-note-sheet';
import { ownClassName, renderedClasses } from './fiber';

// Default to the wide sheet: RN Web reads the window as 0 x 0 under jsdom, which is a phone.
const size = vi.hoisted(() => ({ width: 1280, height: 800 }));
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(), useWindowDimensions: () => ({ ...size, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

describe('OrderNoteSheet', () => {
  it('shows Order details with the Customer note field', () => {
    render(<><OrderNoteSheet value="Gift wrap" onChangeText={vi.fn()} onOpenChange={vi.fn()} /><PortalHost /></>);
    expect(screen.getByText('Order details')).toBeTruthy();
    const field = screen.getByRole('textbox', { name: 'Customer note' }) as HTMLTextAreaElement;
    expect(field.placeholder).toBe('Add customer note');
    expect(field.value).toBe('Gift wrap');
  });

  it('calls onChangeText on every edit, untrimmed', () => {
    const onChangeText = vi.fn();
    render(<><OrderNoteSheet value="" onChangeText={onChangeText} onOpenChange={vi.fn()} /><PortalHost /></>);
    const field = screen.getByRole('textbox', { name: 'Customer note' });
    fireEvent.change(field, { target: { value: '  Gift' } });
    fireEvent.change(field, { target: { value: '  Gift wrap ' } });
    expect(onChangeText.mock.calls).toEqual([['  Gift'], ['  Gift wrap ']]);
  });

  it('Close closes', () => {
    const onOpenChange = vi.fn();
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={onOpenChange} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('order-note-close'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('X1 the header ✕ is named Close and closes', { timeout: 20_000 }, () => {
    const onOpenChange = vi.fn();
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={onOpenChange} /><PortalHost /></>);
    const close = screen.getByTestId('order-note-sheet-close');
    expect(close.getAttribute('aria-label')).toBe('Close');
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("takes the platform's label", () => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} label="Order note" /><PortalHost /></>);
    const field = screen.getByRole('textbox', { name: 'Order note' }) as HTMLTextAreaElement;
    expect(field.placeholder).toBe('Add order note');
  });

  it('S9 omits the exemption row by default and reports changes to a controlled switch', { timeout: 20_000 }, () => {
    const props = { value: '', onChangeText: vi.fn(), onOpenChange: vi.fn() };
    const { rerender } = render(<><OrderNoteSheet {...props} /><PortalHost /></>);
    expect(screen.queryByText('Tax exempt')).toBeNull();
    expect(screen.queryByTestId('order-tax-exempt-switch')).toBeNull();
    const onCheckedChange = vi.fn();
    rerender(<><OrderNoteSheet {...props} taxExempt={{ checked: true, onCheckedChange }} /><PortalHost /></>);
    fireEvent.click(screen.getByRole('switch', { name: 'Tax exempt', checked: true }));
    expect(onCheckedChange).toHaveBeenCalledWith(false);
  });

  const sheet = (customFields?: OrderNoteSheetProps['customFields']) => <><OrderNoteSheet value="" onChangeText={vi.fn()}
    onOpenChange={vi.fn()} customFields={customFields} /><PortalHost /></>;
  const press = (id: string) => fireEvent.click(screen.getByTestId(`order-custom-field-${id}`));
  const change = (name: string, value: string) => fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
  const gift = { key: 'Gift', value: 'Yes' };

  it('BC2 keeps the custom field Remove label at text-sm', () => {
    render(sheet({ entries: [gift], onSet: vi.fn() }));
    const classes = renderedClasses(within(screen.getByTestId('order-custom-field-remove-0')).getByText('Remove'));
    expect(classes).toContain('text-sm');
    expect(classes).not.toContain('text-base');
  });

  it('CF1 draws no custom fields without the prop', { timeout: 20_000 }, () => {
    render(sheet());
    expect(screen.queryByTestId('order-custom-fields')).toBeNull();
  });

  it('CF2 draws public fields and skips private ones; editing a value calls onSet', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    render(sheet({ entries: [gift, { key: '_till', value: 'x' }, { key: 'PO', value: '42' }], onSet }));
    expect(screen.getByTestId('order-custom-field-key-0').textContent).toBe('Gift');
    expect(screen.getByTestId('order-custom-field-key-2').textContent).toBe('PO');
    expect(screen.queryByTestId('order-custom-field-key-1')).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'PO' }).value).toBe('42');
    change('PO', '43');
    expect(onSet).toHaveBeenCalledWith('PO', '43');
  });

  it('CF3 Remove calls onSet with null', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    render(sheet({ entries: [gift], onSet }));
    expect(screen.getByRole('button', { name: 'Remove Gift' })).toBe(screen.getByTestId('order-custom-field-remove-0'));
    press('remove-0');
    expect(onSet).toHaveBeenCalledWith('Gift', null);
  });

  it('CF4 Add custom field enters a draft that adds through onSet', { timeout: 20_000 }, () => {
    const onSet = vi.fn(() => true);
    render(sheet({ entries: [], onSet }));
    press('add');
    const save = screen.getByTestId('order-custom-field-new-save');
    expect(save.hasAttribute('disabled') || save.getAttribute('aria-disabled') === 'true').toBe(true);
    change('New field key', 'Gift'); change('New field value', 'Yes'); press('new-save');
    expect(onSet).toHaveBeenCalledWith('Gift', 'Yes');
    expect(screen.queryByTestId('order-custom-field-new')).toBeNull();
    expect(screen.getByTestId('order-custom-field-add')).toBeTruthy();
  });

  it('CF5 a refused add keeps the draft', { timeout: 20_000 }, () => {
    const onSet = vi.fn(() => false);
    render(sheet({ entries: [], onSet }));
    press('add'); change('New field key', 'Gift'); press('new-save');
    expect(onSet).toHaveBeenCalledWith('Gift', '');
    expect(screen.getByTestId('order-custom-field-new')).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'New field key' }).value).toBe('Gift');
  });

  it('CF6 a key the sale already has is refused locally', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    render(sheet({ entries: [gift], onSet }));
    press('add'); change('New field key', ' Gift '); press('new-save');
    expect(onSet).not.toHaveBeenCalled();
    const alert = screen.getByTestId('order-custom-field-new-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe('This sale already has a custom field named "Gift".');
  });

  it('CF7 hides Add custom field at ORDER_META_MAX entries, private ones counted', { timeout: 20_000 }, () => {
    const entries = Array.from({ length: ORDER_META_MAX - 1 }, (_, index) => ({ key: `k${index}`, value: '' }));
    const onSet = vi.fn();
    const { rerender } = render(sheet({ entries: [...entries, { key: '_p', value: '' }], onSet }));
    expect(screen.queryByTestId('order-custom-field-add')).toBeNull();
    rerender(sheet({ entries, onSet }));
    expect(screen.getByTestId('order-custom-field-add')).toBeTruthy();
  });

  it("CF8 shows the caller's error as an alert", { timeout: 20_000 }, () => {
    render(sheet({ entries: [], onSet: vi.fn(), error: 'No.' }));
    const alert = screen.getByTestId('order-custom-fields-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe('No.');
  });

  it('CF9 Cancel discards the draft without calling onSet', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    render(sheet({ entries: [], onSet }));
    press('add'); change('New field key', 'Gift'); change('New field value', 'Yes'); press('new-cancel');
    expect(screen.queryByTestId('order-custom-field-new')).toBeNull();
    press('add');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'New field key' }).value).toBe('');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'New field value' }).value).toBe('');
    expect(onSet).not.toHaveBeenCalled();
  });

  it('CF10 a private key is left to onSet, not named as a duplicate', { timeout: 20_000 }, () => {
    const onSet = vi.fn(() => false);
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()}
      customFields={{ entries: [{ key: '_till', value: 'x' }], onSet }} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('order-custom-field-add'));
    fireEvent.change(screen.getByRole('textbox', { name: 'New field key' }), { target: { value: '_till' } });
    fireEvent.click(screen.getByTestId('order-custom-field-new-save'));
    expect(onSet).toHaveBeenCalledWith('_till', '');
    expect(screen.queryByTestId('order-custom-field-new-error')).toBeNull();
  });

  it('CF11 read-only fields disable values and hide editing controls', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    const { rerender } = render(sheet({ entries: [gift], onSet }));
    press('add');
    rerender(sheet({ entries: [gift], onSet, readOnly: true }));
    expect(screen.getByTestId<HTMLInputElement>('order-custom-field-value-0').disabled).toBe(true);
    expect(screen.getByTestId<HTMLInputElement>('order-custom-field-value-0').readOnly).toBe(true);
    expect(screen.queryByTestId('order-custom-field-remove-0')).toBeNull();
    expect(screen.queryByTestId('order-custom-field-new')).toBeNull();
    expect(screen.queryByTestId('order-custom-field-add')).toBeNull();
    expect(screen.getByTestId('order-custom-fields-read-only').textContent).toBe("Custom fields can't change once payment has started.");
  });

  it('CF12 a saved Key and the draft key have distinct names', { timeout: 20_000 }, () => {
    render(sheet({ entries: [{ key: 'Key', value: 'Yes' }], onSet: vi.fn() }));
    press('add');
    expect(screen.getByRole('textbox', { name: 'Key' })).toBe(screen.getByTestId('order-custom-field-value-0'));
    expect(screen.getByRole('textbox', { name: 'New field key' })).toBe(screen.getByTestId('order-custom-field-new-key'));
  });

  it('CF13 Cancel asks the caller to dismiss its error', { timeout: 20_000 }, () => {
    const onDismissError = vi.fn();
    render(sheet({ entries: [], onSet: vi.fn(), error: 'Refused', onDismissError }));
    press('add'); press('new-cancel');
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it('CF14 the add button reads Custom field with a plus icon and is named by its visible text', { timeout: 20_000 }, () => {
    render(sheet({ entries: [], onSet: vi.fn() }));
    const addButton = screen.getByRole('button', { name: 'Custom field' });
    expect(addButton).toBe(screen.getByTestId('order-custom-field-add'));
    expect(screen.queryByRole('button', { name: 'Add custom field' })).toBeNull();
    expect(addButton.textContent).toBe('Custom field');
    expect(within(addButton).getByTestId('order-custom-field-add-icon')).toBeTruthy();
    expect(ownClassName(addButton)).toContain('h-9');
    expect(ownClassName(addButton)).not.toContain('w-full');
  });

  it('CF15 the Custom fields heading shows only over a public field or a draft', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    const { rerender } = render(sheet({ entries: [], onSet }));
    expect(screen.queryByTestId('order-custom-fields-heading')).toBeNull();
    rerender(sheet({ entries: [{ key: '_private', value: '1' }], onSet }));
    expect(screen.queryByTestId('order-custom-fields-heading')).toBeNull();
    rerender(sheet({ entries: [gift], onSet }));
    expect(screen.getByTestId('order-custom-fields-heading').textContent).toBe('Custom fields');
    rerender(sheet({ entries: [], onSet }));
    press('add');
    expect(screen.getByTestId('order-custom-fields-heading').textContent).toBe('Custom fields');
  });

  const hidden = [{ key: 'gift', value: 'yes' }, { key: '_wcpos_till', value: 'T1' }, { key: '_pos_user', value: '7' }];
  const text = (id: string) => screen.getByTestId(id).textContent;
  const toggleHidden = () => fireEvent.click(screen.getByTestId('order-hidden-fields-toggle'));

  it('H1 draws no Hidden fields row without a private key', { timeout: 20_000 }, () => {
    render(sheet({ entries: [{ key: 'gift', value: 'yes' }], onSet: vi.fn() }));
    expect(screen.queryByTestId('order-hidden-fields')).toBeNull();
  });

  it('H2 the Hidden fields row counts the private keys only', { timeout: 20_000 }, () => {
    const { rerender } = render(sheet({ entries: hidden, onSet: vi.fn() }));
    expect(text('order-hidden-fields')).toContain('Hidden fields');
    expect(text('order-hidden-fields-count')).toBe('2 fields');
    rerender(sheet({ entries: hidden.slice(0, 2), onSet: vi.fn() }));
    expect(text('order-hidden-fields-count')).toBe('1 field');
  });

  it('H3 Show opens the private rows and Hide closes them', { timeout: 20_000 }, () => {
    render(sheet({ entries: hidden, onSet: vi.fn() }));
    const toggle = screen.getByTestId('order-hidden-fields-toggle');
    expect(screen.queryByTestId('order-hidden-field-key-1')).toBeNull();
    expect(toggle.textContent).toBe('Show');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: 'Show hidden fields' })).toBe(toggle);
    toggleHidden();
    expect([text('order-hidden-field-key-1'), text('order-hidden-field-value-1')]).toEqual(['_wcpos_till', 'T1']);
    expect([text('order-hidden-field-key-2'), text('order-hidden-field-value-2')]).toEqual(['_pos_user', '7']);
    expect(toggle.textContent).toBe('Hide');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Hide hidden fields' })).toBe(toggle);
    toggleHidden();
    expect(screen.queryByTestId('order-hidden-field-key-1')).toBeNull();
    expect(screen.queryByTestId('order-hidden-field-key-2')).toBeNull();
  });

  it('H4 opened private rows are read-only and Show never writes', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    render(sheet({ entries: hidden, onSet }));
    toggleHidden();
    expect(screen.getByTestId('order-hidden-field-value-1').tagName).not.toBe('INPUT');
    expect(screen.queryByRole('textbox', { name: '_wcpos_till' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '_pos_user' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove _wcpos_till' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove _pos_user' })).toBeNull();
    expect(onSet).not.toHaveBeenCalled();
  });

  it('H5 a read-only sale still shows the Hidden fields row and opens it', { timeout: 20_000 }, () => {
    render(sheet({ entries: hidden, onSet: vi.fn(), readOnly: true }));
    expect(text('order-hidden-fields-count')).toBe('2 fields');
    toggleHidden();
    expect(text('order-hidden-field-key-1')).toBe('_wcpos_till');
    expect(text('order-hidden-field-value-2')).toBe('7');
  });

  it('H6 the public row keeps its index and Remove beside the Hidden fields row', { timeout: 20_000 }, () => {
    const onSet = vi.fn();
    render(sheet({ entries: hidden, onSet }));
    toggleHidden();
    expect(text('order-custom-field-key-0')).toBe('gift');
    expect(screen.queryByTestId('order-custom-field-key-1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove gift' }));
    expect(onSet).toHaveBeenCalledWith('gift', null);
  });

  it('H7 the Hidden fields toggle is a primary link', { timeout: 20_000 }, () => {
    render(sheet({ entries: [{ key: '_private', value: '1' }], onSet: vi.fn() }));
    const toggle = screen.getByTestId('order-hidden-fields-toggle');
    expect(renderedClasses(within(toggle).getByText('Show'))).toContain('text-primary');
  });

  it('H8 the Hidden fields toggle is small', { timeout: 20_000 }, () => {
    render(sheet({ entries: hidden, onSet: vi.fn() }));
    const toggle = screen.getByTestId('order-hidden-fields-toggle');
    expect(ownClassName(toggle)).toContain('h-9');
    expect(ownClassName(toggle)).not.toContain('h-10');
  });

  it('J1 draws no tabs without json', { timeout: 20_000 }, () => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} /><PortalHost /></>);
    expect(screen.queryByTestId('order-note-tabs-tab-form')).toBeNull();
    expect(screen.getByTestId('order-note-input')).toBeTruthy();
  });

  it('J2 with json, the fields sit under Form and JSON shows the order; Close stays outside the tabs', { timeout: 20_000 }, () => {
    const onOpenChange = vi.fn();
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={onOpenChange} json={{ note: 'hello' }} /><PortalHost /></>);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Form', 'JSON']);
    const form = screen.getByTestId('order-note-tabs-panel-form');
    expect(within(form).getByTestId('order-note-input')).toBeTruthy();
    fireEvent.click(screen.getByTestId('order-note-tabs-tab-json'));
    const json = screen.getByTestId('order-note-tabs-panel-json');
    expect(json.getAttribute('aria-hidden')).not.toBe('true');
    expect(json.textContent).toContain('hello');
    expect(within(form).queryByTestId('order-note-close')).toBeNull();
    fireEvent.click(screen.getByTestId('order-note-close'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('J3 with json, the tab row runs the full width of the fields', { timeout: 20_000 }, () => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} json={{ note: 'hello' }} /><PortalHost /></>);
    const row = ownClassName(screen.getByRole('tablist')).split(' ');
    const FLUSH_ROW = [
      'inline-flex', 'items-center', 'justify-center', 'h-auto', 'flex-row', 'rounded-none', 'border-b', 'border-border', 'bg-transparent', 'p-0',
    ];
    expect([...row].sort()).toEqual([...FLUSH_ROW].sort());
  });

  it('P1 without onPrint the footer is Close only, as before', { timeout: 20_000 }, () => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} /><PortalHost /></>);
    expect(screen.queryByTestId('order-note-print')).toBeNull();
    expect(screen.queryByTestId('order-note-footer')).toBeNull();
    expect(screen.getByTestId('order-note-close')).toBeTruthy();
  });

  it.each([[], <></>, false, true, '', 0].map(actions => ({ actions })))('(ON1) shows only Close for $actions without Print', ({ actions }) => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} actions={actions} /><PortalHost /></>);
    expect(screen.queryByTestId('order-note-footer')).toBeNull();
    expect(screen.queryByTestId('order-note-actions')).toBeNull();
    expect(screen.getByTestId('order-note-close')).toBeTruthy();
  });

  it.each([[], <></>].map(actions => ({ actions })))('(ON2) keeps the Print footer without an actions box for $actions', ({ actions }) => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} onPrint={vi.fn()} actions={actions} /><PortalHost /></>);
    expect(screen.getByTestId('order-note-footer')).toBeTruthy();
    expect(screen.getByTestId('order-note-print')).toBeTruthy();
    expect(screen.queryByTestId('order-note-actions')).toBeNull();
  });

  it('(ON3) keeps Close and Print when actions disappear and return', () => {
    const props = { value: '', onChangeText: vi.fn(), onOpenChange: vi.fn(), onPrint: vi.fn() };
    const actions = <Text testID="void">Void</Text>;
    const { rerender } = render(<><OrderNoteSheet {...props} actions={actions} /><PortalHost /></>);
    const close = screen.getByTestId('order-note-close');
    const print = screen.getByTestId('order-note-print');
    expect(screen.getByTestId('order-note-actions')).toBeTruthy();
    rerender(<><OrderNoteSheet {...props} actions={[]} /><PortalHost /></>);
    expect(screen.queryByTestId('order-note-actions')).toBeNull();
    expect(screen.getByTestId('order-note-close')).toBe(close);
    expect(screen.getByTestId('order-note-print')).toBe(print);
    rerender(<><OrderNoteSheet {...props} actions={actions} /><PortalHost /></>);
    expect(screen.getByTestId('order-note-actions')).toBeTruthy();
    expect(screen.getByTestId('order-note-close')).toBe(close);
    expect(screen.getByTestId('order-note-print')).toBe(print);
  });

  describe('phone footer', () => {
    beforeEach(() => {
      size.width = 360;
      size.height = 640;
    });

    afterEach(() => {
      size.width = 1280;
      size.height = 800;
    });

    it.each([[], <></>, false, true, '', 0].map(actions => ({ actions })))('(ON4) phone: shows only Close for $actions without Print', ({ actions }) => {
      render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} actions={actions} /><PortalHost /></>);
      expect(screen.queryByTestId('order-note-footer')).toBeNull();
      expect(screen.queryByTestId('order-note-actions')).toBeNull();
      expect(screen.getByTestId('order-note-close')).toBeTruthy();
    });

    it.each([[], <></>].map(actions => ({ actions })))('(ON5) phone: keeps the Print footer without an actions box for $actions', ({ actions }) => {
      render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} onPrint={vi.fn()} actions={actions} /><PortalHost /></>);
      expect(screen.getByTestId('order-note-footer')).toBeTruthy();
      expect(screen.getByTestId('order-note-print')).toBeTruthy();
      expect(screen.queryByTestId('order-note-actions')).toBeNull();
    });

    it('(ON6) phone: keeps Close and Print when actions disappear and return', () => {
      const props = { value: '', onChangeText: vi.fn(), onOpenChange: vi.fn(), onPrint: vi.fn() };
      const actions = <Text testID="void">Void</Text>;
      const { rerender } = render(<><OrderNoteSheet {...props} actions={actions} /><PortalHost /></>);
      const close = screen.getByTestId('order-note-close');
      const print = screen.getByTestId('order-note-print');
      expect(screen.getByTestId('order-note-actions')).toBeTruthy();
      rerender(<><OrderNoteSheet {...props} actions={[]} /><PortalHost /></>);
      expect(screen.queryByTestId('order-note-actions')).toBeNull();
      expect(screen.getByTestId('order-note-close')).toBe(close);
      expect(screen.getByTestId('order-note-print')).toBe(print);
      rerender(<><OrderNoteSheet {...props} actions={actions} /><PortalHost /></>);
      expect(screen.getByTestId('order-note-actions')).toBeTruthy();
      expect(screen.getByTestId('order-note-close')).toBe(close);
      expect(screen.getByTestId('order-note-print')).toBe(print);
    });
  });

  it('P2 Print closes the sheet, then calls onPrint', { timeout: 20_000 }, () => {
    const onOpenChange = vi.fn();
    const onPrint = vi.fn();
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={onOpenChange} onPrint={onPrint} /><PortalHost /></>);
    const print = screen.getByTestId('order-note-print');
    expect(print.textContent).toBe('Print');
    fireEvent.click(print);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(onOpenChange.mock.invocationCallOrder[0]).toBeLessThan(onPrint.mock.invocationCallOrder[0]!);
  });

  it('P3 the footer holds Close, then Print', { timeout: 20_000 }, () => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} onPrint={vi.fn()} /><PortalHost /></>);
    const footer = screen.getByTestId('order-note-footer');
    const ids = Array.from(footer.querySelectorAll('[data-testid]')).map((node) => node.getAttribute('data-testid'))
      .filter((id) => id === 'order-note-close' || id === 'order-note-print');
    expect(ids).toEqual(['order-note-close', 'order-note-print']);
  });

  it('P4 Print keeps its name Print with the glyph', { timeout: 20_000 }, () => {
    render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} onPrint={vi.fn()} /><PortalHost /></>);
    expect(screen.getByRole('button', { name: 'Print' })).toBe(screen.getByTestId('order-note-print'));
  });
});
