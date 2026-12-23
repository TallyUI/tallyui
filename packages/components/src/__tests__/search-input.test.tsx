import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SearchInput } from '../input/search-input';
import { FontTextInput } from '../ui/input/font-text-input';
import { findFiber } from './fiber';

describe('SearchInput', () => {
  it('renders an SVG icon inside the search field instead of the text glyph', () => {
    render(<SearchInput value="" onChangeText={() => {}} />);
    expect(screen.getByRole('searchbox').parentElement?.querySelector('svg')).not.toBeNull();
    expect(screen.queryByText('\u2315')).toBeNull();
  });

  it('renders a searchbox without the old magnifier glyph, not labelled by its hidden icon (#2040)', () => {
    render(<SearchInput value="" onChangeText={() => {}} />);
    const input = screen.getByRole('searchbox');
    expect(input.hasAttribute('aria-labelledby')).toBe(false);
    expect(screen.queryByText('⌕')).toBeNull();
    expect(input.parentElement?.querySelector('svg')?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('is named by its placeholder default with no props (#2040)', () => {
    render(<SearchInput value="" onChangeText={() => {}} />);
    expect(screen.getByRole('searchbox', { name: 'Search...' })).toBeDefined();
  });

  it('is named by accessibilityLabel (#2040)', () => {
    render(<SearchInput value="" onChangeText={() => {}} accessibilityLabel="Search products" />);
    expect(screen.getByRole('searchbox', { name: 'Search products' })).toBeDefined();
  });

  it('aria-label wins over accessibilityLabel and the placeholder (#2040)', () => {
    render(<SearchInput value="" onChangeText={() => {}} aria-label="Find" accessibilityLabel="Search products" placeholder="Type here" />);
    expect(screen.getByRole('searchbox', { name: 'Find' })).toBeDefined();
  });

  it('removes the inner outline while preserving caller styles', () => {
    render(<SearchInput value="" onChangeText={() => {}} style={{ opacity: 0.5 }} />);
    const style = getComputedStyle(screen.getByRole('searchbox'));
    expect(style.outlineStyle).toBe('none');
    expect(style.opacity).toBe('0.5');
  });

  it('forwards focus and blur events to caller handlers', () => {
    const onFocus = vi.fn();
    const onBlur = vi.fn();
    render(<SearchInput value="" onChangeText={() => {}} onFocus={onFocus} onBlur={onBlur} />);
    const input = screen.getByRole('searchbox');
    fireEvent.focus(input);
    expect(onFocus).toHaveBeenCalledOnce();
    expect(onFocus.mock.calls[0][0].type).toBe('focus');
    fireEvent.blur(input);
    expect(onBlur).toHaveBeenCalledOnce();
    expect(onBlur.mock.calls[0][0].type).toBe('blur');
  });

  it('renders with placeholder text', () => {
    render(<SearchInput value="" onChangeText={() => {}} placeholder="Search products..." />);
    expect(screen.getByPlaceholderText('Search products...')).toBeDefined();
  });

  it('displays the current value', () => {
    render(<SearchInput value="espresso" onChangeText={() => {}} />);
    expect(screen.getByDisplayValue('espresso')).toBeDefined();
  });

  it('calls onChangeText when text changes', () => {
    const onChangeText = vi.fn();
    render(<SearchInput value="" onChangeText={onChangeText} />);
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'latte' } });
    expect(onChangeText).toHaveBeenCalledWith('latte');
  });

  it('I1: pressing the magnifier focuses the searchbox', () => {
    render(<SearchInput testID="find" value="" onChangeText={() => {}} />);
    fireEvent.click(screen.getByTestId('find-icon'));
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  });

  it('I2: the magnifier stays out of the tab order and accessibility tree', () => {
    render(<SearchInput testID="find" value="" onChangeText={() => {}} />);
    const icon = screen.getByTestId('find-icon');
    expect(icon.getAttribute('tabindex')).toBe('-1');
    expect(icon.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(icon.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('I3: pressing the magnifier leaves a read-only field unfocused', () => {
    render(<SearchInput testID="find" value="" editable={false} onChangeText={() => {}} />);
    fireEvent.click(screen.getByTestId('find-icon'));
    expect(document.activeElement).not.toBe(screen.getByRole('searchbox'));
  });

  it('I4: pressing the magnifier does not change the search text', () => {
    const onChangeText = vi.fn();
    render(<SearchInput testID="find" value="mug" onChangeText={onChangeText} />);
    fireEvent.click(screen.getByTestId('find-icon'));
    expect(onChangeText).not.toHaveBeenCalled();
  });

  it('I5: the magnifier has no testID when the field has none', () => {
    render(<SearchInput value="" onChangeText={() => {}} />);
    expect(screen.queryByTestId(/-icon$/)).toBeNull();
  });

  it('SC1: no clear button while the field is empty', () => {
    render(<SearchInput value="" onChangeText={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it('SC2: the clear button empties the field and keeps focus', () => {
    const onChangeText = vi.fn();
    render(<SearchInput value="latte" onChangeText={onChangeText} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChangeText).toHaveBeenCalledOnce();
    expect(onChangeText).toHaveBeenCalledWith('');
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  });

  it('SC3: the clear button sits inside the field container', () => {
    render(<SearchInput value="latte" onChangeText={() => {}} />);
    const searchbox = screen.getByRole('searchbox');
    const button = screen.getByRole('button', { name: 'Clear search' });
    expect(searchbox.parentElement!.contains(button)).toBe(true);
  });

  it("SC4: the clear button takes the field's testID with -clear", () => {
    render(<SearchInput value="latte" testID="cat-search" onChangeText={() => {}} />);
    expect(screen.getByTestId('cat-search-clear')).toBe(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByTestId('cat-search')).toBe(screen.getByRole('searchbox'));
  });

  it('SC5: a read-only field is readonly and has no clear button', () => {
    render(<SearchInput value="latte" editable={false} onChangeText={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    expect((screen.getByRole('searchbox') as HTMLInputElement).readOnly).toBe(true);
  });

  it('SC6: an editable field is not readonly', () => {
    render(<SearchInput value="latte" onChangeText={() => {}} />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).readOnly).toBe(false);
  });

  it('FILTER-TEXT-BASE: the field text is text-base (14 px), as v2', () => {
    render(<SearchInput value="" onChangeText={() => {}} />);
    const classes = String(findFiber(screen.getByRole('searchbox'), (fiber) => fiber.type === FontTextInput)?.memoizedProps?.className).split(' ');
    expect(classes).toContain('text-base');
    expect(classes).not.toContain('text-sm');
  });
});
