import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AGE_TICK_MS, useNowMs } from '../sale/open-sale-text';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('ticks once per interval while mounted', () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useNowMs(AGE_TICK_MS));
  const start = result.current;
  expect(vi.getTimerCount()).toBe(1);
  act(() => { vi.advanceTimersByTime(AGE_TICK_MS); });
  expect(result.current).toBe(start + AGE_TICK_MS);
});

it('USE-NOW-MS-UNMOUNT-PIN: unmount clears the interval', () => {
  vi.useFakeTimers();
  const { unmount } = renderHook(() => useNowMs(AGE_TICK_MS));
  unmount();
  expect(vi.getTimerCount()).toBe(0);
  const now = vi.spyOn(Date, 'now');
  vi.advanceTimersByTime(AGE_TICK_MS * 3);
  expect(now).not.toHaveBeenCalled();
});
