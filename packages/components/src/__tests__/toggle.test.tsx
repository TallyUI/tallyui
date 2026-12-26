import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { Text } from 'react-native';
import { Toggle } from '../ui/toggle';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View) };
});
afterEach(cleanup);

it('(T2) uses h-11 px-3 by default', () => {
  render(<Toggle testID="toggle" pressed onPressedChange={vi.fn()}><Text>Bold</Text></Toggle>);
  const classes = screen.getByTestId('toggle').getAttribute('data-class')?.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['h-11', 'px-3']));
});

it('(T3) uses h-14 px-6 for a large toggle', () => {
  render(<Toggle testID="toggle" size="lg" pressed onPressedChange={vi.fn()}><Text>Bold</Text></Toggle>);
  const classes = screen.getByTestId('toggle').getAttribute('data-class')?.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['h-14', 'px-6']));
});

it('(T4) keeps h-9 px-2.5 for a small toggle', () => {
  render(<Toggle testID="toggle" size="sm" pressed onPressedChange={vi.fn()}><Text>Bold</Text></Toggle>);
  const classes = screen.getByTestId('toggle').getAttribute('data-class')?.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['h-9', 'px-2.5']));
});

it.each(['default', 'outline'] as const)('uses a muted fill for a pressed %s toggle', (variant) => {
  render(<Toggle testID="toggle" variant={variant} pressed onPressedChange={vi.fn()}><Text>Bold</Text></Toggle>);
  const classes = screen.getByTestId('toggle').getAttribute('data-class')?.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['bg-muted', 'text-accent-foreground']));
  expect(classes).not.toContain('bg-accent');
});
