import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { forwardRef, type ElementType } from 'react';
import { Label } from '../ui/label';
import { renderedClasses } from './fiber';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: ElementType) => forwardRef((props: { className?: string; dataSet?: object }, ref) =>
    <Base ref={ref} {...props} dataSet={{ ...props.dataSet, class: props.className }} />);
  return { ...rn, Text: withClass(rn.Text) };
});

afterEach(cleanup);

it('L1: Label defaults to small, medium-weight muted text', () => {
  render(<Label testID="l">Name</Label>);
  const classes = renderedClasses(screen.getByTestId('l'));
  expect(classes).toEqual(expect.arrayContaining(['text-muted-foreground', 'text-sm', 'font-medium']));
  expect(classes).not.toContain('text-foreground');
});

it('L2: a foreground class overrides the muted default', () => {
  render(<Label testID="l" className="text-foreground">Name</Label>);
  const classes = renderedClasses(screen.getByTestId('l'));
  expect(classes).toContain('text-foreground');
  expect(classes).not.toContain('text-muted-foreground');
});

it('L3: a destructive text class overrides the muted default', () => {
  render(<Label testID="l" className="text-destructive-text">Name</Label>);
  const classes = renderedClasses(screen.getByTestId('l'));
  expect(classes).toContain('text-destructive-text');
  expect(classes).not.toContain('text-muted-foreground');
});
