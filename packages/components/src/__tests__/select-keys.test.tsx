import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Text } from '../ui/text';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderSelect({
  defaultOpen = true,
  defaultValue,
  disabled = false,
  disabledItem,
  labels = ['Apple', 'Banana', 'Cherry', 'Mango'],
  onKeyDown,
}: {
  defaultOpen?: boolean;
  defaultValue?: { value: string; label: string };
  disabled?: boolean;
  disabledItem?: string;
  labels?: string[];
  onKeyDown?: React.KeyboardEventHandler;
} = {}) {
  render(
    <>
      <Select defaultOpen={defaultOpen} defaultValue={defaultValue}>
        <SelectTrigger disabled={disabled}>
          <SelectValue testID="value" placeholder="Pick a fruit" />
        </SelectTrigger>
        <SelectContent testID="list" {...{ onKeyDown }}>
          {labels.map((label) => (
            <SelectItem key={label} value={label.toLowerCase()} label={label} disabled={label === disabledItem}>
              <Text>{label}</Text>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <View><PortalHost /></View>
    </>,
  );
}

describe('Select keyboard navigation on web', () => {
  it('SK1 opens with focus on the list when there is no value', () => {
    renderSelect();
    const list = screen.getByTestId('list');
    expect(list.getAttribute('role')).toBe('listbox');
    expect(document.activeElement).toBe(list);
  });

  it('SK2 opens with focus on the chosen option', () => {
    renderSelect({ defaultValue: { value: 'banana', label: 'Banana' } });
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Banana' }));
  });

  it('SK3 arrows, Home and End skip disabled options and do not wrap', () => {
    renderSelect({ disabledItem: 'Banana' });
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    for (const [key, name] of [
      ['ArrowDown', 'Apple'], ['ArrowDown', 'Cherry'], ['ArrowDown', 'Mango'], ['ArrowDown', 'Mango'],
      ['ArrowUp', 'Cherry'], ['ArrowUp', 'Apple'], ['ArrowUp', 'Apple'], ['End', 'Mango'], ['Home', 'Apple'],
    ]) {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(false);
      expect(document.activeElement).toBe(screen.getByRole('option', { name }));
    }
  });

  it('SK4 ArrowUp from the list focuses the last enabled option', () => {
    renderSelect({ disabledItem: 'Mango' });
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Cherry' }));
  });

  it('SK5 typeahead matches prefixes, resets after a second and cycles repeated letters', () => {
    vi.useFakeTimers();
    renderSelect({ labels: ['Apple', 'Avocado', 'Banana', 'Blueberry', 'Cherry'] });
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    const type = (key: string, name: string) => {
      expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(true);
      expect(document.activeElement).toBe(screen.getByRole('option', { name }));
    };
    type('b', 'Banana');
    type('l', 'Blueberry');
    vi.advanceTimersByTime(1000);
    type('a', 'Apple');
    type('a', 'Avocado');
    type('a', 'Apple');
    type('c', 'Apple');
  });

  it('SK6 both trigger arrows open, and Escape and Space return focus to the trigger', () => {
    renderSelect({ defaultOpen: false });
    const trigger = screen.getByRole('combobox');
    trigger.focus();
    expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })).toBe(false);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('list')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })).toBe(false);
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Apple' }));
    fireEvent.keyDown(document.activeElement!, { key: ' ' });
    expect(screen.getByTestId('value').textContent).toBe('Apple');
    expect(screen.queryByTestId('list')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('SK7 ArrowDown does not open a disabled trigger', () => {
    renderSelect({ defaultOpen: false, disabled: true });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  it('SK8 the content consumer can prevent ArrowDown before focus moves', () => {
    const onKeyDown = vi.fn((event: React.KeyboardEvent) => {
      if (event.key === 'ArrowDown') event.preventDefault();
    });
    renderSelect({ onKeyDown });
    const list = screen.getByTestId('list');
    expect(document.activeElement).toBe(list);
    expect(fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })).toBe(false);
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(list);
  });

  it('SK9 reopening within a second starts a new typeahead', () => {
    vi.useFakeTimers();
    renderSelect({ defaultOpen: false, labels: ['Apple', 'Avocado', 'Banana', 'Blueberry', 'Cherry'] });
    const trigger = screen.getByRole('combobox');
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    fireEvent.keyDown(document.activeElement!, { key: 'b' });
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Banana' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('list')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    act(() => { vi.advanceTimersByTime(500); });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByTestId('list'));
    fireEvent.keyDown(document.activeElement!, { key: 'c' });
    expect(document.activeElement).toBe(screen.getByRole('option', { name: 'Cherry' }));
  });

  it('SK10 Tab and Shift+Tab stay in the open list', () => {
    renderSelect();
    const list = screen.getByTestId('list');
    expect(document.activeElement).toBe(list);
    expect(fireEvent.keyDown(list, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(list);
    expect(screen.getAllByRole('option')).toHaveLength(4);

    fireEvent.keyDown(list, { key: 'ArrowDown' });
    const apple = screen.getByRole('option', { name: 'Apple' });
    expect(document.activeElement).toBe(apple);
    expect(fireEvent.keyDown(apple, { key: 'Tab' })).toBe(false);
    expect(document.activeElement).toBe(apple);
    expect(fireEvent.keyDown(apple, { key: 'Tab', shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(apple);
    expect(screen.getAllByRole('option')).toHaveLength(4);
  });

  it('SK11 a consumer that prevents Tab runs first', () => {
    const onKeyDown = vi.fn((event: React.KeyboardEvent) => {
      if (event.key === 'Tab') event.preventDefault();
    });
    renderSelect({ onKeyDown });
    const list = screen.getByTestId('list');
    expect(document.activeElement).toBe(list);
    expect(fireEvent.keyDown(list, { key: 'Tab' })).toBe(false);
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(list);
  });
});
