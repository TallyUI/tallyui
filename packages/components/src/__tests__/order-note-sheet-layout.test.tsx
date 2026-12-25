import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { OrderNoteSheet, type OrderNoteSheetProps } from '../sale/order-note-sheet';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';

const innerHeight = window.innerHeight;
function setInnerHeight(value: number) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value });
}

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

beforeEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });
afterEach(cleanup);
afterEach(() => setInnerHeight(innerHeight));

function renderSheet(props: Partial<OrderNoteSheetProps> = {}) {
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} {...props} /><PortalHost /></>);
}

function classes(element: Element) {
  return element.getAttribute('data-class')?.split(/\s+/) ?? [];
}

const rowIds = ['order-note-row', 'order-tax-exempt-reason-row', 'order-tax-exempt-certificate-row'];
const exempt = {
  taxExempt: { checked: true, onCheckedChange: vi.fn() },
  taxExemptReason: { required: false, text: '', certificateId: '', onChange: vi.fn() },
};
const phone = { width: 390, height: 844 };

it('NL1 puts each label in a 128 px column left of its field on a wide window', () => {
  renderSheet(exempt);
  for (const id of rowIds) {
    const row = screen.getByTestId(id);
    expect(classes(row)).toContain('flex-row');
    expect(classes(row.firstElementChild!)).toContain('w-32');
  }
});

it('NL2 stacks each label above its field on a phone', () => {
  Object.assign(dimensions, phone);
  renderSheet(exempt);
  for (const id of rowIds) {
    const row = screen.getByTestId(id);
    expect(classes(row)).not.toContain('flex-row');
    expect(classes(row.firstElementChild!)).not.toContain('w-32');
  }
  const label = document.getElementById('order-note-label')!;
  expect(label.compareDocumentPosition(screen.getByTestId('order-note-input')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('NL3 treats a phone on its side as a phone', () => {
  Object.assign(dimensions, { width: 844, height: 390 });
  setInnerHeight(390);
  renderSheet();
  expect(classes(screen.getByTestId('order-note-row'))).not.toContain('flex-row');
});

it('NL-KB1 an on-screen keyboard (only the visual height shrinks) keeps the wide note row', () => {
  Object.assign(dimensions, { width: 1024, height: 300 });
  setInnerHeight(768);
  renderSheet();
  const row = screen.getByTestId('order-note-row');
  expect(classes(row)).toContain('flex-row');
  expect(classes(row.firstElementChild!)).toContain('w-32');
});

it('NL-KB2 a phone-tall layout viewport stacks the note row', () => {
  Object.assign(dimensions, { width: 1024, height: 800 });
  setInnerHeight(400);
  renderSheet();
  expect(classes(screen.getByTestId('order-note-row'))).not.toContain('flex-row');
});

it('NL4 puts the Tax exempt hint under its label with the switch to the right', () => {
  renderSheet(exempt);
  const row = within(screen.getByTestId('order-tax-exempt-row'));
  const label = row.getByText('Tax exempt');
  const hint = row.getByText('Removes all tax from this order, including fees and shipping.');
  const toggle = row.getByTestId('order-tax-exempt-switch');
  expect(label.parentElement).toBe(hint.parentElement);
  expect(label.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(hint.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('NL5 puts custom field keys and Hidden fields in the label column on a wide window, flex on a phone', () => {
  const customFields = { entries: [{ key: 'Table', value: '12' }, { key: '_secret', value: 'x' }], onSet: vi.fn(() => true) };
  renderSheet({ customFields });
  expect(classes(screen.getByTestId('order-custom-field-key-0'))).toContain('w-32');
  expect(classes(screen.getByTestId('order-hidden-fields-label'))).toContain('w-32');
  expect(screen.getByTestId('order-hidden-fields-count').textContent).toBe('1 field');
  expect(classes(screen.getByTestId('order-custom-field-key-0').parentElement!)).toContain('gap-3');
  expect(classes(screen.getByTestId('order-hidden-fields'))).toContain('gap-3');
  cleanup();
  Object.assign(dimensions, phone);
  renderSheet({ customFields });
  expect(classes(screen.getByTestId('order-custom-field-key-0'))).toContain('flex-1');
  expect(classes(screen.getByTestId('order-custom-field-key-0'))).not.toContain('w-32');
  expect(classes(screen.getByTestId('order-hidden-fields-label'))).not.toContain('w-32');
});

it("NK1: Order details uses v2's muted 13 px regular property keys on wide windows and phones", () => {
  const customFields = { entries: [{ key: 'Table', value: '12' }, { key: '_secret', value: 'x' }], onSet: vi.fn(() => true) };
  for (const isPhone of [false, true]) {
    if (isPhone) Object.assign(dimensions, phone);
    renderSheet({ ...exempt, customFields });
    fireEvent.click(screen.getByTestId('order-hidden-fields-toggle'));
    const labels = ['Customer note', 'Tax exempt', 'Exemption reason', 'Certificate number (optional)'].map(text => screen.getByText(text));
    const fields = ['order-custom-field-key-0', 'order-hidden-fields-label', 'order-hidden-field-key-1'].map(id => screen.getByTestId(id));
    for (const label of labels) expect(classes(label)).toContain('font-normal');
    for (const key of [...labels, ...fields]) {
      const ink = classes(key);
      expect(ink).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']));
      expect(ink).not.toContain('font-medium');
      expect(ink).not.toContain('text-foreground');
      expect(ink).not.toContain('text-base');
    }
    cleanup();
  }
});

it('NK2: Tax exempt has small help text and Custom fields is a level-two section heading', () => {
  const customFields = { entries: [{ key: 'Table', value: '12' }], onSet: vi.fn(() => true) };
  renderSheet({ ...exempt, customFields });
  const hint = classes(screen.getByTestId('order-tax-exempt-hint'));
  expect(hint).toEqual(expect.arrayContaining(['text-xs', 'text-muted-foreground']));
  expect(hint).not.toContain('text-sm');
  const heading = screen.getByTestId('order-custom-fields-heading');
  expect(heading.getAttribute('role')).toBe('heading');
  expect(heading.getAttribute('aria-level')).toBe('2');
  expect(classes(heading)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-foreground']));
  expect(classes(heading)).not.toContain('text-sm');
  expect(classes(heading)).not.toContain('font-medium');
  expect(classes(heading.parentElement!)).toContain('pt-2');
});

it("NK3: the Hidden fields count and the opened hidden values are v2's foreground value ink, not the muted key ink", () => {
  const customFields = { entries: [{ key: 'Table', value: '12' }, { key: '_secret', value: 'x' }], onSet: vi.fn(() => true) };
  for (const isPhone of [false, true]) {
    if (isPhone) Object.assign(dimensions, phone);
    renderSheet({ customFields });
    fireEvent.click(screen.getByTestId('order-hidden-fields-toggle'));
    for (const id of ['order-hidden-fields-count', 'order-hidden-field-value-1']) {
      const ink = classes(screen.getByTestId(id));
      expect(ink).not.toContain('text-muted-foreground');
      expect(ink).not.toContain('text-sm');
    }
    cleanup();
  }
});

const actions = <Button testID="host-void"><Text>Void</Text></Button>;
function footerButtons(footer: HTMLElement) {
  return within(footer).getAllByRole('button').map((button) => button.getAttribute('data-testid'));
}

it('PF1 stacks the phone footer as Print, Close, then the host actions under a rule', () => {
  Object.assign(dimensions, phone);
  const onOpenChange = vi.fn();
  const onPrint = vi.fn();
  renderSheet({ onOpenChange, onPrint, actions });
  const footer = screen.getByTestId('order-note-footer');
  expect(footerButtons(footer)).toEqual(['order-note-print', 'order-note-close', 'host-void']);
  expect(classes(footer)).not.toContain('flex-row');
  expect(classes(within(footer).getByTestId('order-note-actions'))).toContain('border-t');
  expect(classes(within(footer).getByTestId('order-note-actions'))).not.toContain('mr-auto');
  fireEvent.click(within(footer).getByTestId('order-note-print'));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onPrint).toHaveBeenCalledOnce();
  expect(onOpenChange.mock.invocationCallOrder[0]).toBeLessThan(onPrint.mock.invocationCallOrder[0]);
});

it('PF2 keeps the wide footer row as Void, Close, Print', () => {
  renderSheet({ actions, onPrint: vi.fn() });
  const footer = screen.getByTestId('order-note-footer');
  expect(footerButtons(footer)).toEqual(['host-void', 'order-note-close', 'order-note-print']);
  expect(classes(footer)).toContain('flex-row');
  expect(classes(within(footer).getByTestId('order-note-actions'))).toContain('mr-auto');
});

it('PF3 puts Print above Close on a phone without actions', () => {
  Object.assign(dimensions, phone);
  const onOpenChange = vi.fn();
  const onPrint = vi.fn();
  renderSheet({ onPrint, onOpenChange });
  const footer = screen.getByTestId('order-note-footer');
  expect(footerButtons(footer)).toEqual(['order-note-print', 'order-note-close']);
  expect(screen.queryByTestId('order-note-actions')).toBeNull();
  fireEvent.click(within(footer).getByTestId('order-note-close'));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(onPrint).not.toHaveBeenCalled();
});

it('PF4 shows Close then the host actions on a phone with actions but no Print', () => {
  Object.assign(dimensions, phone);
  const onOpenChange = vi.fn();
  renderSheet({ actions, onOpenChange });
  const footer = screen.getByTestId('order-note-footer');
  expect(footerButtons(footer)).toEqual(['order-note-close', 'host-void']);
  expect(screen.queryByTestId('order-note-print')).toBeNull();
  fireEvent.click(within(footer).getByTestId('order-note-close'));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('PF5 the wide Print draws the printer glyph before its word', () => {
  renderSheet({ onPrint: vi.fn(), actions });
  const footer = screen.getByTestId('order-note-footer');
  const print = within(footer).getByTestId('order-note-print');
  const icon = within(print).getByTestId('order-note-print-icon');
  expect(icon).toBeTruthy();
  expect(icon.getAttribute('aria-hidden')).toBe('true');
  expect(icon.compareDocumentPosition(within(print).getByText('Print')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const close = within(footer).getByTestId('order-note-close');
  expect(within(close).queryByTestId('order-note-print-icon')).toBeNull();
  expect(close.querySelector('svg')).toBeNull();
  expect(print.querySelector('svg')).not.toBeNull();
});

it('PF6 the phone Print draws the printer glyph before its word', () => {
  Object.assign(dimensions, phone);
  renderSheet({ onPrint: vi.fn() });
  const footer = screen.getByTestId('order-note-footer');
  const print = within(footer).getByTestId('order-note-print');
  const icon = within(print).getByTestId('order-note-print-icon');
  expect(icon).toBeTruthy();
  expect(icon.getAttribute('aria-hidden')).toBe('true');
  expect(icon.compareDocumentPosition(within(print).getByText('Print')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const close = within(footer).getByTestId('order-note-close');
  expect(within(close).queryByTestId('order-note-print-icon')).toBeNull();
  expect(close.querySelector('svg')).toBeNull();
  expect(print.querySelector('svg')).not.toBeNull();
});

it('F1: the wide footer sits under a full-width rule with 44 px Close and Print', () => {
  renderSheet({ onPrint: vi.fn() });
  expect(classes(screen.getByTestId('order-note-footer'))).toEqual(expect.arrayContaining(['-mx-4', 'px-4', 'pt-4', 'border-t']));
  expect(renderedClasses(screen.getByTestId('order-note-close'))).toContain('h-11');
  expect(renderedClasses(screen.getByTestId('order-note-print'))).toContain('h-11');
  const sheet = renderedClasses(screen.getByTestId('order-note-sheet'));
  expect(sheet).toContain('p-4');
  expect(sheet).not.toContain('p-6');
});

it('F2: the phone footer keeps its classes', () => {
  Object.assign(dimensions, { width: 360, height: 740 });
  renderSheet({ onPrint: vi.fn() });
  const footer = classes(screen.getByTestId('order-note-footer'));
  expect(footer).not.toContain('border-t');
  expect(footer).not.toContain('-mx-4');
  expect(renderedClasses(screen.getByTestId('order-note-close'))).toEqual(expect.arrayContaining(['h-11', 'w-full']));
});
