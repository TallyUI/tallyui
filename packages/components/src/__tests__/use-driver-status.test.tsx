import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import type { DriverStatus, PaymentDriver } from '@tallyui/pos';
import { useDriverStatus } from '../sale/use-driver-status';

afterEach(() => cleanup());

/** A hand-made driver: `status` is mutable, `push` notifies, `fresh` makes get() build a new equal object each call. */
function fakeDriver(initial: DriverStatus = { connection: 'disconnected', reader: null }, fresh = false) {
  const listeners = new Set<(status: DriverStatus) => void>();
  const subscribe = vi.fn((listener: (status: DriverStatus) => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  const driver = {
    provider: 'fake',
    capabilities: { discovery: 'harness', cancel: 'app', refund: false },
    availability: () => ({ available: true }),
    collect: vi.fn(),
    discoverReaders: vi.fn(),
    connect: vi.fn(),
    cancel: vi.fn(),
    status: initial,
    status$: {
      get: () => (fresh ? { ...driver.status, reader: driver.status.reader && { ...driver.status.reader } } : driver.status),
      subscribe,
    },
    listeners,
    push(next: DriverStatus) {
      driver.status = next;
      listeners.forEach((listener) => listener(next));
    },
  };
  return driver as typeof driver & PaymentDriver;
}

const connected: DriverStatus = { connection: 'connected', reader: { id: 'r1', label: 'WisePad 3', battery: 80, transport: 'bluetooth' } };

describe('useDriverStatus', () => {
  it('(u1) is disconnected with no driver', () => {
    const { result } = renderHook(() => useDriverStatus(undefined));
    expect(result.current.connection).toBe('disconnected');
    expect(result.current.reader).toBeNull();
  });

  it('(u2) returns a status pushed through subscribe', () => {
    const driver = fakeDriver();
    const { result } = renderHook(() => useDriverStatus(driver));
    expect(result.current.connection).toBe('disconnected');
    act(() => driver.push(connected));
    expect(result.current).toEqual(connected);
  });

  it('(u3) a get() building a fresh equal object each call does not re-render', () => {
    const driver = fakeDriver(connected, true);
    let renders = 0;
    function Probe() {
      renders += 1;
      const status = useDriverStatus(driver);
      return <span>{status.connection}</span>;
    }
    render(<Probe />);
    act(() => {
      driver.push(connected);
      driver.push(connected);
      driver.push(connected);
    });
    expect(renders).toBeLessThanOrEqual(2);
  });

  it('(u4) swapping the driver unsubscribes from the first', () => {
    const first = fakeDriver();
    const second = fakeDriver(connected);
    const { result, rerender } = renderHook(({ driver }) => useDriverStatus(driver), { initialProps: { driver: first as PaymentDriver } });
    expect(first.listeners.size).toBe(1);
    rerender({ driver: second });
    expect(first.listeners.size).toBe(0);
    expect(second.listeners.size).toBe(1);
    expect(result.current.connection).toBe('connected');
  });
});
