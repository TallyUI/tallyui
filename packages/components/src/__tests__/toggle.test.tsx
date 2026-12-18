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

it.each(['default', 'outline'] as const)('uses a muted fill for a pressed %s toggle', (variant) => {
  render(<Toggle testID="toggle" variant={variant} pressed onPressedChange={vi.fn()}><Text>Bold</Text></Toggle>);
  const classes = screen.getByTestId('toggle').getAttribute('data-class')?.split(' ');
  expect(classes).toEqual(expect.arrayContaining(['bg-muted', 'text-accent-foreground']));
  expect(classes).not.toContain('bg-accent');
});
