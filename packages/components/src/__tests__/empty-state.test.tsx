import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccessibilityInfo, Platform } from 'react-native';
import { AlertTriangleIcon, CheckIcon, EmptyState, InfoCircleIcon, SearchIcon, Text } from '../ui';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, View: withClass(rn.View), Text: withClass(rn.Text), Pressable: withClass(rn.Pressable) };
});

const os = Platform.OS;
afterEach(() => { cleanup(); vi.restoreAllMocks(); Object.assign(Platform, { OS: os }); });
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
    ['failed', 'alert', 'text-warning-text', AlertTriangleIcon],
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

  it('E2b: a failed state with an action is a group', () => {
    render(<EmptyState testID="e" kind="failed" title="Products" action={{ label: 'Retry', onPress: vi.fn() }} />);
    expect(screen.getByTestId('e').getAttribute('role')).toBe('group');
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
    expect(classes(button)).toContain('border-input');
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
    rerender(<EmptyState kind="failed" title="Products" icon={CheckIcon} />);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(container.querySelector('svg')?.classList).toContain('text-warning-text');
    expect(container.querySelector('svg path')?.getAttribute('d')).toBe('m5 12 5 5L20 7');
    expect(container.querySelector('svg circle')).toBeNull();
  });

  it('E6: merges the root classes', () => {
    render(<EmptyState testID="e" title="Products" className="bg-card py-4" />);
    const rootClasses = classes(screen.getByTestId('e'));
    expect(rootClasses).toEqual(expect.arrayContaining(['py-4', 'bg-card']));
    expect(rootClasses).not.toContain('py-10');
  });

  it('E7: on iOS only a failed state without an action announces its title once on mount', () => {
    Object.assign(Platform, { OS: 'ios' });
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const { rerender } = render(<EmptyState kind="failed" title="Load failed" />);
    rerender(<EmptyState kind="failed" title="Still unavailable" />);
    expect(announce.mock.calls).toEqual([['Load failed']]);
    announce.mockClear();
    render(<EmptyState kind="failed" title="Load failed" action={{ label: 'Retry', onPress: vi.fn() }} />);
    render(<EmptyState kind="empty" title="No products" />);
    expect(announce).not.toHaveBeenCalled();
  });

  it('E7b: on Android a failed state without an action does not announce', () => {
    Object.assign(Platform, { OS: 'android' });
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    render(<EmptyState kind="failed" title="Load failed" />);
    expect(announce).not.toHaveBeenCalled();
  });

  it.each(['empty', 'no-results', 'failed'] as const)('E8: the %s glyph is 32 by 32 and hidden from screen readers', (kind) => {
    const { container } = render(<EmptyState kind={kind} title="Products" />);
    const glyphs = container.querySelectorAll('svg');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0].getAttribute('width')).toBe('32');
    expect(glyphs[0].getAttribute('height')).toBe('32');
    expect(glyphs[0].parentElement?.getAttribute('aria-hidden')).toBe('true');

    const { container: customContainer } = render(<EmptyState kind={kind} title="x" icon={CheckIcon} />);
    const icons = customContainer.querySelectorAll('svg');
    expect(icons).toHaveLength(1);
    expect(icons[0].getAttribute('width')).toBe('32');
    expect(icons[0].getAttribute('height')).toBe('32');
    expect(icons[0].parentElement?.getAttribute('aria-hidden')).toBe('true');
  });

  it('E9: draws children in a row under the action', () => {
    const action = { label: 'Clear filters', onPress: vi.fn() };
    const { rerender } = render(
      <EmptyState testID="e" title="Products" action={action}>
        <Text>Retry</Text>
        <Text>Guide</Text>
      </EmptyState>,
    );
    const button = screen.getByTestId('e-action');
    const row = button.nextElementSibling;
    expect(row?.getAttribute('data-class')?.split(' ')).toContain('flex-row');
    expect(screen.getByText('Retry').parentElement).toBe(row);
    expect(screen.getByText('Guide').parentElement).toBe(row);
    rerender(<EmptyState testID="e" title="Products" action={action} />);
    expect(screen.getByTestId('e').lastElementChild).toBe(screen.getByTestId('e-action'));
  });

  it.each(['empty', 'no-results', 'failed'] as const)('E9: the %s title is a heading', (kind) => {
    render(<EmptyState testID="e" kind={kind} title="No products yet" />);
    expect(screen.getByRole('heading', { name: 'No products yet' })).toBe(screen.getByTestId('e-title'));
    expect(screen.getByTestId('e-title').tagName).toBe('H3');
  });

  it('E10: the action has a 44 px minimum height and top margin', () => {
    render(<EmptyState testID="e" title="Products" action={{ label: 'Clear filters', onPress: vi.fn() }} />);
    expect(classes(screen.getByTestId('e-action'))).toEqual(expect.arrayContaining(['min-h-11', 'mt-2']));
  });

  it('E11: uses muted body text for the description and a 12 px gap between extra controls', () => {
    render(
      <EmptyState testID="e" title="t" description="d">
        <Text testID="x1">a</Text>
        <Text testID="x2">b</Text>
      </EmptyState>,
    );
    const description = classes(screen.getByTestId('e-description'));
    expect(description).toEqual(expect.arrayContaining(['text-base', 'text-muted-foreground']));
    expect(description).not.toContain('text-sm');
    const row = classes(screen.getByTestId('x1').parentElement!);
    expect(row).toContain('gap-3');
    expect(row).not.toContain('gap-4');
  });
});
