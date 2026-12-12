import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlertTriangleIcon, CheckIcon, EmptyState, InfoCircleIcon, SearchIcon } from '../ui';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);
const classes = (el: Element) => (el.getAttribute('data-class') ?? '').split(' ');

describe('EmptyState', () => {
  it('E1: defaults to a group with its title and one muted glyph', () => {
    render(<EmptyState testID="e" title="No products yet" />);
    const root = screen.getByTestId('e');
    expect(root.getAttribute('role')).toBe('group');
    expect(screen.getByTestId('e-title').textContent).toBe('No products yet');
    const glyphs = root.querySelectorAll('svg');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].classList).toContain('text-muted-foreground');
  });

  it.each([
    ['empty', 'group', 'text-muted-foreground', InfoCircleIcon],
    ['no-results', 'group', 'text-muted-foreground', SearchIcon],
    ['failed', 'alert', 'text-warning', AlertTriangleIcon],
  ] as const)('E2: %s has role %s and one %s glyph', (kind, role, glyphClass, Glyph) => {
    render(<EmptyState testID="e" kind={kind} title="Products" />);
    const root = screen.getByTestId('e');
    expect(root.getAttribute('role')).toBe(role);
    const glyphs = root.querySelectorAll('svg');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].classList).toContain(glyphClass);
    const { container } = render(<Glyph />);
    expect(glyphs[0].innerHTML).toBe(container.querySelector('svg')?.innerHTML);
  });

  it('E3: renders only a non-empty description', () => {
    const { rerender } = render(<EmptyState testID="e" title="Products" description="Try another search" />);
    expect(screen.getByTestId('e-description').textContent).toBe('Try another search');
    rerender(<EmptyState testID="e" title="Products" description="" />);
    expect(screen.queryByTestId('e-description')).toBeNull();
    rerender(<EmptyState testID="e" title="Products" />);
    expect(screen.queryByTestId('e-description')).toBeNull();
  });

  it('E4: the optional action shows its label, handles a press and accepts a custom ID', () => {
    const action = { label: 'Clear filters', onPress: vi.fn() };
    const { rerender } = render(<EmptyState testID="e" title="Products" action={action} />);
    const button = screen.getByTestId('e-action');
    expect(button.textContent).toBe('Clear filters');
    fireEvent.click(button);
    expect(action.onPress).toHaveBeenCalledTimes(1);
    rerender(<EmptyState testID="e" title="Products" action={{ ...action, testID: 'clear' }} />);
    expect(screen.getByTestId('clear').textContent).toBe('Clear filters');
    expect(screen.queryByTestId('e-action')).toBeNull();
    rerender(<EmptyState testID="e" title="Products" />);
    expect(screen.queryByTestId('e-action')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('E5: the glyph can be hidden or replaced', () => {
    const { container, rerender } = render(<EmptyState kind="no-results" title="Products" icon={null} />);
    expect(container.querySelectorAll('svg')).toHaveLength(0);
    rerender(<EmptyState kind="no-results" title="Products" icon={CheckIcon} />);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(container.querySelector('svg path')?.getAttribute('d')).toBe('m5 12 5 5L20 7');
    expect(container.querySelector('svg circle')).toBeNull();
  });

  it('E6: merges the root classes', () => {
    render(<EmptyState testID="e" title="Products" className="bg-card" />);
    expect(classes(screen.getByTestId('e'))).toEqual(expect.arrayContaining(['py-10', 'bg-card']));
  });
});
