import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SvgProps } from 'react-native-svg';
import { afterEach, expect, it } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover } from '../sale/line-popover';
import {
  hugeiconsIconSet, ICON_NAMES, IconSetProvider, MinusIcon, phosphorIconSet, PlusIcon, tablerIconSet, type IconSet,
} from '../ui';

const stub = Object.fromEntries(ICON_NAMES.map((name) => [name, ({ testID, ...props }: SvgProps) => (
  <svg data-testid={testID} data-glyph={name} {...(props as object)} />
)])) as IconSet;

afterEach(cleanup);

it('draws decorative minus and plus glyphs inside the named quantity buttons', () => {
  render(
    <IconSetProvider set={stub}>
      <LinePopover kind="quantity" commit="close" lineName="Shirt" currency="EUR" value={3} onApply={() => null} />
      <PortalHost />
    </IconSetProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  for (const [step, name, glyph] of [['down', 'One fewer', 'minus'], ['up', 'One more', 'plus']] as const) {
    const cell = screen.getByTestId(`quantity-popover-step-${step}`);
    expect(screen.getByRole('button', { name })).toBe(cell);
    expect(cell.textContent).not.toMatch(/[−+]/);
    const svgs = cell.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(svgs[0].getAttribute('data-glyph')).toBe(glyph);
    expect(svgs[0].getAttribute('aria-hidden')).toBe('true');
    expect(svgs[0].getAttribute('aria-label')).toBeNull();
  }
});

it('replaces step-down with Remove at quantity one when removal is available', () => {
  render(
    <IconSetProvider set={stub}>
      <LinePopover kind="quantity" commit="close" lineName="Shirt" currency="EUR" value={1} onApply={() => null} onRemove={() => {}} />
      <PortalHost />
    </IconSetProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit quantity of Shirt' }));
  const row = screen.getByTestId('quantity-popover-steppers');
  expect(row.contains(screen.getByTestId('quantity-popover-remove'))).toBe(true);
  expect(screen.queryByTestId('quantity-popover-step-down')).toBeNull();
  expect(row.querySelector('[data-glyph="minus"]')).toBeNull();
});

it('draws distinct default minus and plus icons on the 24 grid', () => {
  const drawings = [MinusIcon, PlusIcon].map((Icon) => {
    const { container } = render(<Icon />);
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
    expect(svgs[0].getAttribute('viewBox')).toBe('0 0 24 24');
    return svgs[0].innerHTML;
  });
  expect(drawings[0]).not.toBe(drawings[1]);
});

it('provides minus in each icon set', () => {
  for (const set of [tablerIconSet, hugeiconsIconSet, phosphorIconSet]) {
    expect(set.minus).toBeTypeOf('function');
  }
});
