import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { forwardRef, type ElementType } from 'react';
import { OrderDetail } from '../order/order-detail';

const dimensions = vi.hoisted(() => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }));

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const Base = rn.View as ElementType;
  const View = forwardRef((props: { className?: string }, ref) =>
    <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View, useWindowDimensions: () => dimensions };
});

afterEach(() => { Object.assign(dimensions, { width: 1280, height: 800 }); });

describe('OrderDetail fee lines and optional tax', () => {
  const base = {
    orderNumber: '#1042',
    status: 'completed' as const,
    lineItems: [{ name: 'Cup', quantity: 2, unitPrice: '$7.00', total: '$14.00' }],
    subtotal: '$14.00',
    total: '$14.00',
  };
  const feeLines = [{ name: 'Service', amount: '$2.00' }, { name: 'Handling', amount: '$1.50' }];

  it('(F1) leaves the last product borderless without fee lines and shows the given tax', () => {
    render(<OrderDetail {...base} tax="$1.40" />);
    expect(screen.queryByTestId(/^order-detail-fee-line-/)).toBeNull();
    expect(screen.getByTestId('order-detail-line-0').dataset.class?.split(' ')).not.toContain('border-b');
    expect(screen.getByTestId('order-detail-tax').textContent).toBe('Tax$1.40');
  });

  it('(F2) lists fees after the last product in order, aligned with the wide columns, and keeps the fees total', () => {
    render(<OrderDetail {...base} feeLines={feeLines} fees="$3.50" />);
    const items = within(screen.getByTestId('order-detail-items'));
    const product = items.getByTestId('order-detail-line-0');
    const first = items.getByTestId('order-detail-fee-line-0');
    const last = items.getByTestId('order-detail-fee-line-1');
    expect(product.nextElementSibling).toBe(first);
    expect(first.nextElementSibling).toBe(last);
    expect(last.nextElementSibling).toBeNull();
    expect(product.dataset.class?.split(' ')).toContain('border-b');
    expect(first.dataset.class?.split(' ')).toContain('border-b');
    expect(last.dataset.class?.split(' ')).not.toContain('border-b');
    expect(items.getByText('Price')).toBeDefined();
    [first, last].forEach((row, i) => {
      expect(within(row).getByText(feeLines[i].name)).toBeDefined();
      expect(within(row).getByText('+').closest('[aria-hidden="true"]')).not.toBeNull();
      expect(row.children).toHaveLength(4);
      expect(row.children[0].textContent).toBe('');
      expect(row.children[2].textContent).toBe('');
      expect(row.children[3].textContent).toBe(feeLines[i].amount);
    });
    expect(screen.getByTestId('order-detail-fees').textContent).toBe('Fees$3.50');
  });

  it('(F3) omits the empty Price cell on a phone', () => {
    Object.assign(dimensions, { width: 360, height: 740 });
    render(<OrderDetail {...base} feeLines={feeLines} />);
    expect(screen.queryByText('Price')).toBeNull();
    feeLines.forEach((fee, i) => {
      const row = screen.getByTestId(`order-detail-fee-line-${i}`);
      expect(row.children).toHaveLength(3);
      expect(row.children[1].textContent).toContain(fee.name);
      expect(row.children[2].textContent).toBe(fee.amount);
    });
  });

  it('(N8) shows the column heads and a single fee without an empty message when there are no products', () => {
    render(<OrderDetail {...base} lineItems={[]} feeLines={[feeLines[0]]} />);
    expect(screen.getByTestId('order-detail-items-head')).toBeDefined();
    expect(screen.getByTestId('order-detail-fee-line-0')).toBeDefined();
    expect(screen.queryByTestId('order-detail-no-lines')).toBeNull();
  });

  it('(F4) draws fees directly after the column heads without products', () => {
    render(<OrderDetail {...base} lineItems={[]} feeLines={feeLines} />);
    const head = screen.getByTestId('order-detail-items-head');
    expect(head.textContent).toBe('QtyItemTotal');
    const first = screen.getByTestId('order-detail-fee-line-0');
    expect(head.nextElementSibling).toBe(first);
    expect(first.children).toHaveLength(3);
    expect(first.nextElementSibling).toBe(screen.getByTestId('order-detail-fee-line-1'));
  });

  it('(F5) uses Fees as the name as well as the sub-line for an unnamed fee', () => {
    render(<OrderDetail {...base} feeLines={[{ name: '', amount: '$2.00' }]} />);
    expect(within(screen.getByTestId('order-detail-fee-line-0')).getAllByText('Fees')).toHaveLength(2);
  });

  it('(F6) adds Taxable to the sub-line only for taxable fees', () => {
    render(<OrderDetail {...base} feeLines={[{ ...feeLines[0], taxable: true }, feeLines[1]]} />);
    expect(within(screen.getByTestId('order-detail-fee-line-0')).getByText('Fees · Taxable')).toBeDefined();
    expect(within(screen.getByTestId('order-detail-fee-line-1')).getByText('Fees')).toBeDefined();
  });

  it('(F7) omits the Tax row when tax is absent', () => {
    render(<OrderDetail {...base} />);
    expect(screen.queryByTestId('order-detail-tax')).toBeNull();
    expect(screen.queryByText('Tax')).toBeNull();
  });

  it('(F8) keeps the exemption reason without the Tax row', () => {
    render(<OrderDetail {...base} taxExemptReason={{ text: 'Resale' }} />);
    expect(screen.queryByTestId('order-detail-tax')).toBeNull();
    expect(screen.getByTestId('order-detail-tax-exempt-reason').textContent).toContain('Resale');
  });

  it('(F9) keeps the rate breakdown without the Tax row', () => {
    render(<OrderDetail {...base} taxLines={[{ label: 'US 10%', amount: '$1.40' }]} />);
    expect(screen.queryByTestId('order-detail-tax')).toBeNull();
    expect(screen.getByTestId('order-detail-tax-line-0').textContent).toBe('US 10%$1.40');
  });

  it('(F10) shows the Tax row for a formatted zero', () => {
    render(<OrderDetail {...base} tax="$0.00" />);
    expect(screen.getByTestId('order-detail-tax').textContent).toBe('Tax$0.00');
  });
});
