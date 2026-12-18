import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FilterChip, FilterChipGroup } from '../input/filter-chip';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute.
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View) };
});

describe('FilterChip', () => {
  it('renders the label', () => {
    render(<FilterChip label="Equipment" active={false} onPress={() => {}} />);
    expect(screen.getByText('Equipment')).toBeDefined();
    const classes = screen.getByText('Equipment').closest('[data-class]')?.getAttribute('data-class')?.split(' ');
    expect(classes).toContain('rounded-full');
    expect(classes).toContain('bg-muted');
    expect(classes).not.toContain('bg-accent');
  });

  it('calls onPress when tapped', () => {
    const onPress = vi.fn();
    render(<FilterChip label="Equipment" active={false} onPress={onPress} />);
    fireEvent.click(screen.getByText('Equipment'));
    expect(onPress).toHaveBeenCalled();
  });
});

describe('FilterChipGroup', () => {
  it('renders multiple chips', () => {
    const chips = [
      { label: 'Equipment', active: true },
      { label: 'Accessories', active: false },
    ];
    render(<FilterChipGroup chips={chips} onChipPress={() => {}} />);
    expect(screen.getByText('Equipment')).toBeDefined();
    expect(screen.getByText('Accessories')).toBeDefined();
    const inactive = screen.getByText('Accessories').closest('[data-class]')?.getAttribute('data-class')?.split(' ');
    expect(inactive).toContain('rounded-full');
    expect(inactive).toContain('bg-muted');
    expect(inactive).not.toContain('bg-accent');
    const active = screen.getByText('Equipment').closest('[data-class]')?.getAttribute('data-class')?.split(' ');
    expect(active).toContain('rounded-full');
    expect(active).toContain('bg-primary');
  });

  it('calls onChipPress with the chip index', () => {
    const onChipPress = vi.fn();
    const chips = [
      { label: 'Equipment', active: false },
      { label: 'Accessories', active: false },
    ];
    render(<FilterChipGroup chips={chips} onChipPress={onChipPress} />);
    fireEvent.click(screen.getByText('Accessories'));
    expect(onChipPress).toHaveBeenCalledWith(1);
  });
});
