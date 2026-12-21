import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { Cart } from '../sale/cart';
import { OrderNoteSheet, type OrderNoteSheetProps } from '../sale/order-note-sheet';
import { renderedClasses } from './fiber';
import { SaleHarness, sale } from './sale-harness';

const dimensions = { width: 1280, height: 800, scale: 1, fontScale: 1 };
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) => React.forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), useWindowDimensions: () => dimensions };
});

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return { ...react, useId: vi.fn(react.useId) };
});

beforeEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });
afterEach(cleanup);
afterEach(() => { vi.mocked(React.useId).mockReset(); });

function renderSheet(props: Partial<OrderNoteSheetProps> = {}) {
  render(<><OrderNoteSheet value="" onChangeText={vi.fn()} onOpenChange={vi.fn()} {...props} /><PortalHost /></>);
}

const handOver = { status: 'POS - Open', cashier: 'Brenda Walsh', store: 'US Store', register: 'Front Counter' };

it("HO1 a host that passes nothing sees today's sheet", { timeout: 20_000 }, () => {
  // DialogTitle includes the dialog's generated ID, which otherwise changes on every mount.
  vi.mocked(React.useId).mockReturnValue('order-note-dialog');
  renderSheet();
  const absent = screen.getByTestId('order-note-sheet').innerHTML;
  expect(screen.queryByTestId('order-hand-over')).toBeNull();
  cleanup();
  renderSheet({ handOver: {} });
  const empty = screen.getByTestId('order-note-sheet').innerHTML;
  expect(screen.queryByTestId('order-hand-over')).toBeNull();
  cleanup();
  renderSheet({ handOver: { status: '', cashier: '', store: '', register: '' } });
  const blank = screen.getByTestId('order-note-sheet').innerHTML;
  expect(screen.queryByTestId('order-hand-over')).toBeNull();
  expect(empty).toBe(absent);
  expect(blank).toBe(absent);
  cleanup();
  renderSheet({ handOver: { status: '  ', cashier: '  ', store: '  ', register: '  ' } });
  expect(screen.getByTestId('order-note-sheet').innerHTML).toBe(absent);
});

it("HO2 the band sits under the note, before Tax exempt, with v2's rows in order", { timeout: 20_000 }, () => {
  renderSheet({ handOver, taxExempt: { checked: false, onCheckedChange: vi.fn() } });
  const block = screen.getByTestId('order-hand-over');
  expect(block.getAttribute('role')).toBe('group');
  expect(screen.getByTestId('order-note-row').compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(block.compareDocumentPosition(screen.getByTestId('order-tax-exempt-row')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(block).getByTestId('order-hand-over-title').textContent).toBe('Hand over');
  expect(within(block).getByTestId('order-hand-over-hint').textContent).toBe('These decide where the order waits.');
  const rows = within(block).getAllByTestId(/^order-hand-over-(status|cashier|store|register)$/);
  expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
    'order-hand-over-status', 'order-hand-over-cashier', 'order-hand-over-store', 'order-hand-over-register',
  ]);
  for (const [field, label] of [['status', 'Status'], ['cashier', 'Cashier'], ['store', 'Store'], ['register', 'Register']] as const) {
    const row = within(block).getByTestId(`order-hand-over-${field}`);
    expect(within(row).getByTestId(`order-hand-over-${field}-label`).textContent).toBe(label);
    expect(within(row).getByTestId(`order-hand-over-${field}-value`).textContent).toBe(handOver[field]);
  }
  expect(within(block).queryAllByRole('button')).toHaveLength(0);
});

it('HO3 only the values passed draw rows', { timeout: 20_000 }, () => {
  renderSheet({ handOver: { status: 'Pending', register: 'Till 2' } });
  const block = within(screen.getByTestId('order-hand-over'));
  expect(within(block.getByTestId('order-hand-over-status')).getByTestId('order-hand-over-status-value').textContent).toBe('Pending');
  expect(within(block.getByTestId('order-hand-over-register')).getByTestId('order-hand-over-register-value').textContent).toBe('Till 2');
  expect(block.queryByTestId('order-hand-over-cashier')).toBeNull();
  expect(block.queryByTestId('order-hand-over-store')).toBeNull();
  cleanup();
  renderSheet({ handOver: { status: ' Pending ', cashier: '   ', register: 'Till 2' } });
  expect(screen.queryByTestId('order-hand-over-cashier')).toBeNull();
  expect(screen.getByTestId('order-hand-over-status-value').textContent).toBe(' Pending ');
});

it('HO4 text ranks follow v2', { timeout: 20_000 }, () => {
  renderSheet({ handOver });
  expect(renderedClasses(screen.getByTestId('order-hand-over-title'))).toEqual(expect.arrayContaining(['font-medium', 'text-foreground']));
  expect(renderedClasses(screen.getByTestId('order-hand-over-hint'))).toContain('text-muted-foreground');
  expect(renderedClasses(screen.getByTestId('order-hand-over-status-label'))).toEqual(
    expect.arrayContaining(['text-sm', 'font-normal', 'text-muted-foreground', 'w-32']));
  expect(renderedClasses(screen.getByTestId('order-hand-over-status-value'))).toEqual(expect.arrayContaining(['text-base', 'text-foreground']));
  expect(renderedClasses(screen.getByTestId('order-hand-over-status-value'))).toEqual(expect.arrayContaining(['flex-1', 'min-w-0']));
  expect(renderedClasses(screen.getByTestId('order-hand-over-status'))).toContain('flex-row');
});

it('HO5 on a phone the label stacks over its value', { timeout: 20_000 }, () => {
  Object.assign(dimensions, { width: 360, height: 640 });
  renderSheet({ handOver });
  const row = renderedClasses(screen.getByTestId('order-hand-over-status'));
  expect(row).toContain('gap-1');
  expect(row).not.toContain('flex-row');
  expect(renderedClasses(screen.getByTestId('order-hand-over-status-label'))).not.toContain('w-32');
  expect(renderedClasses(screen.getByTestId('order-hand-over-status-value'))).not.toContain('flex-1');
});

it('HO6 Cart passes handOver through', { timeout: 20_000 }, () => {
  function openDetails(noteSheet: { handOver?: OrderNoteSheetProps['handOver'] }) {
    render(<><SaleHarness capabilities={{ orderCreate: 12 }}>
      {(sale) => <Cart sale={sale} checkout={{ onCheckout: vi.fn() }} noteSheet={noteSheet} />}
    </SaleHarness><PortalHost /></>);
    act(() => { sale.addCustomLine({ name: 'Item', priceMinor: 1000 }); });
    fireEvent.click(screen.getByTestId('cart-foot-more'));
    return within(screen.getByTestId('order-note-sheet'));
  }
  const sheet = openDetails({ handOver: { store: 'US Store' } });
  expect(sheet.getByTestId('order-hand-over-store-value').textContent).toBe('US Store');
  cleanup();
  expect(openDetails({}).queryByTestId('order-hand-over')).toBeNull();
});
