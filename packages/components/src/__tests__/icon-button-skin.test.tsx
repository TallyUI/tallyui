import * as React from 'react';
import { View } from 'react-native';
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

  it.each(['default', 'destructive', 'secondary'] as const)('(GW4) %s is rounded-lg without the hover wash', (variant) => {
    render(<IconButton variant={variant} accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-lg');
    expect(classes).not.toContain('web:hover:bg-accent');
  });

  it('(GW5) lets the caller override the ghost radius', () => {
    render(<IconButton variant="ghost" className="rounded-full" accessibilityLabel="Add"><View /></IconButton>);
    const classes = screen.getByRole('button').getAttribute('data-class')!.split(/\s+/);
    expect(classes).toContain('rounded-full');
    expect(classes).not.toContain('rounded-lg');
  });
});
