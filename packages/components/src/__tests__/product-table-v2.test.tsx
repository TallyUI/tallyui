import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Text, View } from 'react-native';
import { ProductTable, type ProductTableColumn } from '../product/product-table';
import { ScaleProvider } from '../scale/scale-provider';
import { ChevronDownIcon, ChevronUpIcon } from '../ui';
import { renderedClassName } from './fiber';

// Preserve View class names before react-native-web turns them into hashed classes.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => (
      <Base ref={ref} {...props} dataSet={{ class: props.className }} />
    ));
  return { ...rn, View: withClass(rn.View) };
});

const items = [{ id: 1, name: 'Apple', price: 5 }];
const columns: ProductTableColumn<(typeof items)[number]>[] = [
  { id: 'image', header: 'Image', hideHeader: true, render: () => <View testID="image-cell" /> },
  { id: 'price', header: 'Regular Price', align: 'right', render: (doc) => <Text>{doc.price}</Text>, sortValue: (doc) => doc.price },
  { id: 'name', header: 'Name', render: (doc) => <Text>{doc.name}</Text> },
];
const classes = (el: Element) => (el.getAttribute('data-class') ?? '').split(/\s+/);

afterEach(() => cleanup());

describe('ProductTable v2 columns', () => {
  beforeEach(() => {
    render(<ProductTable items={items} columns={columns} />);
  });

  it('aligns the price head and cell right and leaves unspecified alignment alone', () => {
    const priceHead = screen.getByRole('columnheader', { name: 'Regular Price' });
    const priceCell = screen.getByText('5').closest('[role="cell"]')!;
    expect(classes(priceHead)).toContain('items-end');
    expect(classes(priceCell)).toContain('items-end');
    const nameHead = screen.getByRole('columnheader', { name: 'Name' });
    const nameCell = screen.getByText('Apple').closest('[role="cell"]')!;
    for (const el of [nameHead, nameCell]) {
      for (const alignment of ['items-start', 'items-center', 'items-end']) {
        expect(classes(el)).not.toContain(alignment);
      }
    }
  });

  it('keeps the head label on one line', () => {
    const label = screen.getByText('Regular Price');
    expect(getComputedStyle(label).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(label).whiteSpace).toBe('nowrap');
  });

  it('uses v2 head height (44 px, h-11) and padding and cell padding', () => {
    for (const head of screen.getAllByRole('columnheader')) {
      expect(classes(head)).toEqual(expect.arrayContaining(['h-11', 'px-3', 'py-0']));
      expect(classes(head)).not.toContain('h-9');
      expect(classes(head)).not.toContain('px-4');
      expect(classes(head)).not.toContain('py-3');
    }
    for (const cell of screen.getAllByRole('cell')) {
      expect(classes(cell)).toEqual(expect.arrayContaining(['px-3', 'py-1.5']));
      expect(classes(cell)).not.toContain('px-4');
      expect(classes(cell)).not.toContain('py-4');
    }
  });

  it('centres every body cell vertically, as v2', () => {
    for (const cell of screen.getAllByRole('cell')) {
      expect(classes(cell)).toContain('justify-center');
    }
    const priceCell = screen.getByText('5').closest('[role="cell"]')!;
    expect(classes(priceCell)).toContain('items-end');
  });

  it('hides the image label while preserving accessible head and sort names', () => {
    expect(screen.getByRole('columnheader', { name: 'Image' }).textContent).toBe('');
    expect(screen.getByRole('columnheader', { name: 'Name' }).hasAttribute('aria-label')).toBe(false);
    expect(screen.getByRole('button', { name: 'Sort by Regular Price' }).getAttribute('aria-label'))
      .toBe('Sort by Regular Price');
  });
});

describe('ProductTable sortable heads (v2 header.tsx:44-79)', () => {
  const sortColumns: ProductTableColumn<(typeof items)[number]>[] = [
    { id: 'name', header: 'Name', render: (doc) => <Text>{doc.name}</Text>, sortValue: (doc) => doc.name },
    { id: 'stock', header: 'Stock', align: 'center', render: () => <Text>3</Text>, sortValue: () => 3 },
    { id: 'price', header: 'Regular Price', align: 'right', render: (doc) => <Text>{doc.price}</Text>, sortValue: (doc) => doc.price },
  ];

  beforeEach(() => {
    render(<ProductTable items={items} columns={sortColumns} defaultSort={{ field: 'name', dir: 'asc' }} />);
  });

  it('PS1: hovering an inactive head draws a muted up chevron, and leaving removes it', () => {
    const price = screen.getByTestId('product-table-sort-price');
    act(() => { fireEvent.pointerEnter(price, { pointerType: 'mouse' }); });
    const chevron = screen.getByTestId('product-table-sort-price-hover');
    expect(classes(chevron)).toEqual(['text-muted-foreground']);
    expect(chevron.querySelector('svg')).not.toBeNull();
    const glyph = (Icon: typeof ChevronUpIcon) => {
      const { container, unmount } = render(<Icon size={14} />);
      const html = container.querySelector('svg')?.innerHTML;
      unmount();
      return html;
    };
    const hover = chevron.querySelector('svg')!.innerHTML;
    expect(hover).toBe(glyph(ChevronUpIcon));
    expect(hover).not.toBe(glyph(ChevronDownIcon));
    expect(screen.getByTestId('product-table-sort-name-asc')).toBeDefined();
    act(() => { fireEvent.pointerLeave(price, { pointerType: 'mouse' }); });
    expect(screen.queryByTestId('product-table-sort-price-hover')).toBeNull();
  });

  it('PS2: hovering the active head adds no hover chevron, and the active chevron is text-foreground', () => {
    act(() => { fireEvent.pointerEnter(screen.getByTestId('product-table-sort-name'), { pointerType: 'mouse' }); });
    expect(screen.queryAllByTestId(/-hover$/)).toHaveLength(0);
    expect(classes(screen.getByTestId('product-table-sort-name-asc'))).toEqual(['text-foreground']);
  });

  it("PS4: the sort chevrons are v2's xs, 3.5 spacing units", () => {
    for (const [scale, width] of [[undefined, '14'], ['spacious', '17.5'], ['compact', '12.25']] as const) {
      if (scale) {
        cleanup();
        render(<ScaleProvider scale={scale}>
          <ProductTable items={items} columns={sortColumns} defaultSort={{ field: 'name', dir: 'asc' }} />
        </ScaleProvider>);
      }
      act(() => { fireEvent.pointerEnter(screen.getByTestId('product-table-sort-price'), { pointerType: 'mouse' }); });
      expect(screen.getByTestId('product-table-sort-name-asc').querySelector('svg')?.getAttribute('width')).toBe(width);
      expect(screen.getByTestId('product-table-sort-price-hover').querySelector('svg')?.getAttribute('width')).toBe(width);
    }
  });

  it('PS3: each Sort by button fills its head and carries the column\'s alignment', () => {
    for (const id of ['name', 'stock', 'price']) {
      const buttonClasses = renderedClassName(screen.getByTestId(`product-table-sort-${id}`))!.split(/\s+/);
      expect(buttonClasses).toContain('flex-1');
      expect(buttonClasses).toContain('self-stretch');
      if (id === 'price') expect(buttonClasses).toContain('justify-end');
      if (id === 'stock') expect(buttonClasses).toContain('justify-center');
      if (id === 'name') {
        expect(buttonClasses).not.toContain('justify-end');
        expect(buttonClasses).not.toContain('justify-center');
      }
    }
  });

  it('PS4: a press still cycles the sort and the label stays one truncating line', () => {
    fireEvent.click(screen.getByTestId('product-table-sort-price'));
    expect(screen.getByTestId('product-table-sort-price-asc')).toBeDefined();
    expect(screen.queryByTestId('product-table-sort-name-asc')).toBeNull();
    const label = screen.getByText('Regular Price');
    expect(getComputedStyle(label).whiteSpace).toBe('nowrap');
    expect(getComputedStyle(label).textOverflow).toBe('ellipsis');
  });
});
