import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { Button, buttonTextVariants, buttonVariants } from '../ui/button';
import { Text } from '../ui/text';
import { renderedClasses } from './fiber';

afterEach(cleanup);

it('BT1 uses text-base for implicit and explicit default sizes', () => {
  for (const variant of [buttonTextVariants(), buttonTextVariants({ size: 'default' })]) {
    const classes = variant.split(/\s+/);
    expect(classes).toContain('text-base');
    expect(classes).not.toContain('text-sm');
    expect(classes).not.toContain('text-lg');
  }
});

it('BT2 uses text-sm for small buttons', () => {
  const classes = buttonTextVariants({ size: 'sm' }).split(/\s+/);
  expect(classes).toContain('text-sm');
  expect(classes).not.toContain('text-base');
});

it('BT3 uses text-lg for large buttons', () => {
  const classes = buttonTextVariants({ size: 'lg' }).split(/\s+/);
  expect(classes).toContain('text-lg');
  expect(classes).not.toContain('text-base');
  expect(classes).not.toContain('text-sm');
});

it('BT4 keeps text-sm for icon buttons', () => {
  const classes = buttonTextVariants({ size: 'icon' }).split(/\s+/);
  expect(classes).toContain('text-sm');
  expect(classes).not.toContain('text-base');
});

it('BT5 renders the button size unless the label overrides it', () => {
  const { rerender } = render(<Button><Text>Go</Text></Button>);
  const standard = renderedClasses(screen.getByText('Go'));
  expect(standard).toContain('text-base');
  expect(standard).not.toContain('text-sm');

  rerender(<Button size="sm"><Text>Go</Text></Button>);
  const small = renderedClasses(screen.getByText('Go'));
  expect(small).toContain('text-sm');
  expect(small).not.toContain('text-base');

  rerender(<Button><Text className="text-xs">Go</Text></Button>);
  const override = renderedClasses(screen.getByText('Go'));
  expect(override).toContain('text-xs');
  expect(override).not.toContain('text-sm');
  expect(override).not.toContain('text-base');
});

it('BT6 uses h-14 and px-6 for large buttons', () => {
  const classes = buttonVariants({ size: 'lg' }).split(/\s+/);
  expect(classes).toContain('h-14');
  expect(classes).toContain('px-6');
  expect(classes).not.toContain('h-11');
  expect(classes).not.toContain('px-8');
});
