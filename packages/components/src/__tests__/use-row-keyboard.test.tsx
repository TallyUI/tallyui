import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
// From the package root, so the public export is what is tested.
import { useRowKeyboard } from '../index';

const ids = ['a', 'b', 'c'] as const;
const key = (name: string, target: unknown = document.body) => ({ nativeEvent: { key: name }, target, preventDefault: vi.fn() });

const setup = () => {
  const open = vi.fn();
  const scroll = vi.fn();
  const hook = renderHook(() => useRowKeyboard(ids, open, scroll));
  const press = (name: string, target?: unknown) => act(() => hook.result.current.onKeyDown!(key(name, target)));
  return { hook, open, scroll, press };
};

describe('useRowKeyboard', () => {
  it('K1: ArrowDown and ArrowUp move the focus, clamped at the ends', () => {
    const { hook, scroll, press } = setup();
    expect(hook.result.current.onKeyDown).toBeTypeOf('function');
    press('ArrowDown');
    expect(hook.result.current.focusId).toBe('a');
    expect(hook.result.current.ring).toBe(true);
    expect(scroll).toHaveBeenCalledWith('a');
    press('ArrowDown');
    expect(hook.result.current.focusId).toBe('b');
    press('ArrowUp');
    expect(hook.result.current.focusId).toBe('a');
    const scrolls = scroll.mock.calls.length;
    press('ArrowUp');
    expect(hook.result.current.focusId).toBe('a');
    expect(scroll).toHaveBeenCalledTimes(scrolls);
  });

  it('K2: Enter opens the focused row, and nothing without a focus', () => {
    const { hook, open, press } = setup();
    press('Enter');
    expect(open).not.toHaveBeenCalled();
    press('ArrowDown');
    press('ArrowDown');
    expect(hook.result.current.focusId).toBe('b');
    press('Enter');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('b');
  });

  it('K3: keys from a control are ignored unless the control is a row (data-order-row)', () => {
    const { hook, scroll, press } = setup();
    const button = document.createElement('button');
    press('ArrowDown', button);
    expect(hook.result.current.focusId).toBeNull();
    expect(scroll).not.toHaveBeenCalled();
    button.setAttribute('data-order-row', 'a');
    press('ArrowDown', button);
    expect(hook.result.current.focusId).toBe('a');
    expect(scroll).toHaveBeenCalledWith('a');
  });
});
