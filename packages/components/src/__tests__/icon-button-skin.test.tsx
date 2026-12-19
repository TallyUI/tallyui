import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { TextClassContext } from '@tallyui/primitives';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IconButton } from '../ui/icon-button';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const Pressable: React.ElementType = rn.Pressable;
  return { ...rn, Pressable: React.forwardRef((props: { className?: string }, ref) => (
    <Pressable ref={ref} {...props} dataSet={{ class: props.className }} />
  )) };
});

function TintProbe() {
  const tint = React.useContext(TextClassContext);
  return <Text testID="probe">{tint}</Text>;
}

describe('IconButton', () => {
  it('(GW1) uses the ghost radius and wash when variant is omitted', () => {
    render(<IconButton accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-lg');
    expect(classes).not.toContain('rounded-md');
    expect(classes).toContain('web:hover:bg-accent');
    expect(classes).toContain('active:bg-accent');
  });

  it('(GW2) ghost is rounded-lg and washes on web hover and press', () => {
    render(<IconButton variant="ghost" accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-lg');
    expect(classes).not.toContain('rounded-md');
    expect(classes).toContain('web:hover:bg-accent');
    expect(classes).toContain('active:bg-accent');
  });

  it('(GW3) outline keeps its border and card surface with the hover and press wash', () => {
    render(<IconButton variant="outline" accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-lg');
    expect(classes).toContain('border-input');
    expect(classes).toContain('bg-card');
    expect(classes).toContain('web:hover:bg-accent');
    expect(classes).toContain('active:bg-accent');
  });

  const tints = [
    ['default', 'primary', 'text-primary'],
    ['destructive', 'destructive', 'text-bad'],
    ['secondary', 'muted-foreground', 'text-muted-foreground'],
  ] as const;

  it.each(tints)('(GW4) %s is rounded-lg with a 15% hover and press wash and no fill', (variant, wash) => {
    render(<IconButton variant={variant} accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-lg');
    expect(classes).toContain(`web:hover:bg-${wash}/15`);
    expect(classes).toContain(`active:bg-${wash}/15`);
    expect(classes).not.toContain('bg-primary');
    expect(classes).not.toContain('bg-destructive');
    expect(classes).not.toContain('bg-secondary');
    expect(classes).not.toContain('web:hover:bg-accent');
  });

  it('(GW5) lets the caller override the ghost radius', () => {
    render(<IconButton variant="ghost" className="rounded-full" accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-full');
    expect(classes).not.toContain('rounded-lg');
  });

  it.each(tints)('(GW6) %s provides its glyph tint', (variant, _wash, tint) => {
    render(<IconButton variant={variant} accessibilityLabel="Add"><TintProbe /></IconButton>);
    expect(screen.getByTestId('probe').textContent).toBe(tint);
  });

  it.each(['ghost', 'outline'] as const)('(GW7) %s preserves the outer text class', (variant) => {
    render(
      <TextClassContext.Provider value="text-foo">
        <IconButton variant={variant} accessibilityLabel="Add"><TintProbe /></IconButton>
      </TextClassContext.Provider>
    );
    expect(screen.getByTestId('probe').textContent).toBe('text-foo');
  });

  it('(GW7) an omitted variant preserves the outer text class', () => {
    render(
      <TextClassContext.Provider value="text-foo">
        <IconButton accessibilityLabel="Add"><TintProbe /></IconButton>
      </TextClassContext.Provider>
    );
    expect(screen.getByTestId('probe').textContent).toBe('text-foo');
  });

  it('(GW8) asChild merges the destructive classes onto the child and tints its descendant', () => {
    render(
      <IconButton asChild variant="destructive" accessibilityLabel="Delete">
        <Pressable testID="child" className="p-1"><TintProbe /></Pressable>
      </IconButton>
    );
    const classes = screen.getByTestId('child').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('p-1');
    expect(classes).toContain('rounded-lg');
    expect(classes).toContain('web:hover:bg-destructive/15');
    expect(classes).toContain('active:bg-destructive/15');
    expect(screen.getByTestId('probe').textContent).toBe('text-bad');
  });
});
