import { forwardRef } from 'react';
import type { LayoutChangeEvent, ScrollView, ScrollViewProps } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OpenSale } from '@tallyui/pos';
import { OpenSaleTabs } from '../sale/open-sale-tabs';
import { renderedClassName } from './fiber';

let scrollProps: ScrollViewProps;
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, ScrollView: forwardRef<ScrollView, ScrollViewProps>((props, ref) => {
    scrollProps = props;
    return <rn.ScrollView {...props} ref={ref} />;
  }) };
});

afterEach(cleanup);

const sale = (id: string): OpenSale => ({
  id, itemCount: 1, totalMinor: 2250, paidMinor: 0, balanceDueMinor: 2250, current: true,
});
const props = { sales: [sale('a')], currency: 'EUR', onSelect: vi.fn(), onNew: vi.fn() };
const layout = (width: number) => act(() => scrollProps.onLayout!({
  nativeEvent: { layout: { width, height: 56, x: 0, y: 0 } },
} as LayoutChangeEvent));
const content = (width: number) => act(() => scrollProps.onContentSizeChange!(width, 56));

it('(OV1) reports true once both widths are known and the content is wider', () => {
  const changed = vi.fn();
  render(<OpenSaleTabs {...props} onOverflowChange={changed} />);
  layout(300);
  expect(changed).not.toHaveBeenCalled();
  content(500);
  expect(changed.mock.calls).toEqual([[true]]);
});

it('(OV2) reports false when the content fits, and only on change', () => {
  const changed = vi.fn();
  render(<OpenSaleTabs {...props} onOverflowChange={changed} />);
  layout(300);
  content(200);
  expect(changed.mock.calls).toEqual([[false]]);
  content(250);
  expect(changed.mock.calls).toEqual([[false]]);
  content(400);
  expect(changed.mock.calls).toEqual([[false], [true]]);
  content(450);
  expect(changed.mock.calls).toEqual([[false], [true]]);
  layout(500);
  expect(changed.mock.calls).toEqual([[false], [true], [false]]);
});

it('(OV3) the 1 px tolerance', () => {
  const changed = vi.fn();
  render(<OpenSaleTabs {...props} onOverflowChange={changed} />);
  layout(300);
  content(301);
  expect(changed.mock.calls).toEqual([[false]]);
  content(302);
  expect(changed.mock.calls).toEqual([[false], [true]]);
});

it('(OV4) a new callback identity does not re-fire', () => {
  const first = vi.fn();
  const next = vi.fn();
  const view = render(<OpenSaleTabs {...props} onOverflowChange={first} />);
  layout(300);
  content(500);
  expect(first.mock.calls).toEqual([[true]]);
  view.rerender(<OpenSaleTabs {...props} onOverflowChange={next} />);
  expect(first.mock.calls).toEqual([[true]]);
  expect(next).not.toHaveBeenCalled();
  content(200);
  expect(next.mock.calls).toEqual([[false]]);
  expect(first.mock.calls).toEqual([[true]]);
});

it('(OV5) no callback, no crash', () => {
  render(<OpenSaleTabs {...props} />);
  layout(300);
  content(500);
  expect(screen.getByTestId('open-sale-tab-a').getAttribute('role')).toBe('tab');
});

it('(OV6) content measured before the layout waits for the layout', () => {
  const changed = vi.fn();
  render(<OpenSaleTabs {...props} onOverflowChange={changed} />);
  content(500);
  expect(changed).not.toHaveBeenCalled();
  layout(300);
  expect(changed.mock.calls).toEqual([[true]]);
});

const sales = [{ ...sale('a'), current: false }, sale('b'), { ...sale('c'), current: false }];

it('(OV-fill) the count cell takes v2\'s hover and press fill and keeps bg-muted while showing all', () => {
  render(<OpenSaleTabs {...props} onShowAll={vi.fn()} showingAll />);
  layout(300);
  content(500);
  const classes = renderedClassName(screen.getByTestId('open-sales-count'));
  expect(classes).toContain('web:hover:bg-accent');
  expect(classes).toContain('active:bg-accent');
  expect(classes).toContain('bg-muted');
});

it('(CC1) hides the count before measurement and while the tabs fit', () => {
  render(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} />);
  expect(screen.queryByTestId('open-sales-count')).toBeNull();
  layout(300);
  content(200);
  expect(screen.queryByTestId('open-sales-count')).toBeNull();
});

it('(CC2) starts the overflowing strip with the count and calls only onShowAll when pressed', () => {
  const onShowAll = vi.fn();
  const onSelect = vi.fn();
  const onNew = vi.fn();
  render(<OpenSaleTabs sales={sales} currency="EUR" onSelect={onSelect} onNew={onNew}
    onShowAll={onShowAll} onOverflowChange={vi.fn()} />);
  layout(300);
  content(500);
  const cell = screen.getByTestId('open-sales-count');
  expect(screen.getByTestId('open-sale-tabs').firstElementChild).toBe(cell);
  expect(screen.getByTestId('open-sales-count-pill').textContent).toBe('3');
  expect(cell.getAttribute('aria-label')).toBe('3 open');
  expect(cell.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(cell);
  expect(onShowAll).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onNew).not.toHaveBeenCalled();
});

it('(CC3) hides the count on overflow without onShowAll', () => {
  render(<OpenSaleTabs {...props} sales={sales} onOverflowChange={vi.fn()} />);
  layout(300);
  content(500);
  expect(screen.queryByTestId('open-sales-count')).toBeNull();
});

it('(CC4) removes the count when the tabs fit again', () => {
  render(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} />);
  layout(300);
  content(500);
  expect(screen.getByTestId('open-sales-count')).not.toBeNull();
  content(200);
  expect(screen.queryByTestId('open-sales-count')).toBeNull();
});

it('(CC5) shows and announces the warning only when another sale is awaiting the store', () => {
  const view = render(<OpenSaleTabs {...props} onShowAll={vi.fn()}
    sales={sales.map((s) => ({ ...s, awaitingStore: s.id === 'a' }))} />);
  layout(300);
  content(500);
  expect(screen.getByTestId('open-sales-awaiting')).not.toBeNull();
  expect(screen.getByTestId('open-sales-count').getAttribute('aria-label')).toBe('3 open, Awaiting store');
  view.rerender(<OpenSaleTabs {...props} onShowAll={vi.fn()}
    sales={sales.map((s) => ({ ...s, awaitingStore: s.current }))} />);
  expect(screen.queryByTestId('open-sales-awaiting')).toBeNull();
  expect(screen.getByTestId('open-sales-count').getAttribute('aria-label')).toBe('3 open');
});

it('(CC6) reads expanded and takes the muted fill while showing all sales', () => {
  render(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} showingAll />);
  layout(300);
  content(500);
  const cell = screen.getByTestId('open-sales-count');
  expect(cell.getAttribute('aria-expanded')).toBe('true');
  expect(renderedClassName(cell)).toContain('bg-muted');
});

it('(CC7) shows the count on overflow without onOverflowChange', () => {
  render(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} />);
  layout(300);
  content(500);
  expect(screen.getByTestId('open-sales-count')).not.toBeNull();
});

it('(CC8) points the chevron up while the list is closed and down while it is open', () => {
  const expectChevron = (points: string) => {
    const cell = screen.getByTestId('open-sales-count');
    expect(cell.querySelectorAll('svg')).toHaveLength(1);
    expect(cell.querySelector('svg polyline')?.getAttribute('points')).toBe(points);
  };
  const view = render(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} />);
  layout(300);
  content(500);
  expectChevron('6 15 12 9 18 15');
  view.rerender(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} showingAll />);
  expectChevron('6 9 12 15 18 9');
  view.rerender(<OpenSaleTabs {...props} sales={sales} onShowAll={vi.fn()} showingAll={false} />);
  expectChevron('6 15 12 9 18 15');
});
