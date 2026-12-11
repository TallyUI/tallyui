import { forwardRef } from 'react';
import type { LayoutChangeEvent, ScrollView, ScrollViewProps } from 'react-native';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OpenSale } from '@tallyui/pos';
import { OpenSaleTabs } from '../sale/open-sale-tabs';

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
