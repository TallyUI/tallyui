import { act, renderHook, waitFor } from '@testing-library/react';
import type { LayoutChangeEvent } from 'react-native';
import type { Customer } from '@tallyui/core';
import { describe, expect, it, vi } from 'vitest';
import { CUSTOMER_PAGE_SIZE, fillsView, useCustomerPages, useFillView } from '../customer/use-customer-pages';

// react-native-web's layout events need ResizeObserver, which jsdom lacks, so the handlers are called directly.
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } }) as LayoutChangeEvent;
const fill = (onEndReached: (() => void) | undefined, ready = true) =>
  renderHook(({ ask, now }) => useFillView(ask, now), { initialProps: { ask: onEndReached, now: ready } });

describe('fillsView (#1881)', () => {
  it('is true while the content is within a tenth of the view of filling it, false for no view or no content', () => {
    expect(fillsView(570, 600)).toBe(true);
    expect(fillsView(650, 600)).toBe(true);
    expect(fillsView(660, 600)).toBe(true);
    expect(fillsView(661, 600)).toBe(false);
    expect(fillsView(0, 600)).toBe(false);
    expect(fillsView(570, 0)).toBe(false);
  });
});

describe('useFillView (#1881)', () => {
  it('F1: content that fits asks once per content height', () => {
    const onEndReached = vi.fn();
    const { result } = fill(onEndReached);
    act(() => result.current.onLayout(layout(600)));
    act(() => result.current.onContentSizeChange(300, 570));
    expect(onEndReached).toHaveBeenCalledTimes(1);
    act(() => result.current.onContentSizeChange(300, 570));
    expect(onEndReached).toHaveBeenCalledTimes(1);
    act(() => result.current.onLayout(layout(600)));
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it('F2: content that overflows the view never asks', () => {
    const onEndReached = vi.fn();
    const { result } = fill(onEndReached);
    act(() => result.current.onLayout(layout(600)));
    act(() => result.current.onContentSizeChange(300, 1140));
    expect(onEndReached).not.toHaveBeenCalled();
  });

  it('F3: not ready asks nothing; turning ready with the same sizes asks once', () => {
    const onEndReached = vi.fn();
    const { result, rerender } = fill(onEndReached, false);
    act(() => result.current.onLayout(layout(600)));
    act(() => result.current.onContentSizeChange(300, 570));
    expect(onEndReached).not.toHaveBeenCalled();
    rerender({ ask: onEndReached, now: true });
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it('F4: a different content height that still fits asks again', () => {
    const onEndReached = vi.fn();
    const { result } = fill(onEndReached);
    act(() => result.current.onLayout(layout(600)));
    act(() => result.current.onContentSizeChange(300, 570));
    expect(onEndReached).toHaveBeenCalledTimes(1);
    act(() => result.current.onContentSizeChange(300, 560));
    expect(onEndReached).toHaveBeenCalledTimes(2);
  });

  it('F6: content that overflows re-arms, so the same fitting height asks again', () => {
    const onEndReached = vi.fn();
    const { result } = fill(onEndReached);
    act(() => result.current.onLayout(layout(600)));
    act(() => result.current.onContentSizeChange(300, 570));
    expect(onEndReached).toHaveBeenCalledTimes(1);
    act(() => result.current.onContentSizeChange(300, 1140));
    expect(onEndReached).toHaveBeenCalledTimes(1);
    act(() => result.current.onContentSizeChange(300, 570));
    expect(onEndReached).toHaveBeenCalledTimes(2);
  });

  it('F5: no onEndReached does not throw', () => {
    const { result } = fill(undefined);
    expect(() => act(() => {
      result.current.onLayout(layout(600));
      result.current.onContentSizeChange(300, 570);
    })).not.toThrow();
  });
});

describe('useCustomerPages (#1881)', () => {
  const customer = (id: number): Customer => ({ id: String(id), name: `Customer ${id}` });
  const first = Array.from({ length: CUSTOMER_PAGE_SIZE }, (_, i) => customer(i + 1));
  const pages = (next: Customer[]) => renderHook(() => useCustomerPages({
    search: async (_query, page) => (page && page > 1 ? next : first), query: 'e', online: true, debounceMs: 0, active: true,
    describe: () => 'error',
  }));

  it.each([['all already shown', first.slice(0, 5)], ['empty', []]])('P1: a next page whose rows are %s keeps the same array', async (_name, next) => {
    const { result } = pages(next);
    await waitFor(() => expect(result.current.customers).toHaveLength(CUSTOMER_PAGE_SIZE));
    const before = result.current.customers;
    await act(() => result.current.more());
    expect(result.current.customers).toBe(before);
  });
});
