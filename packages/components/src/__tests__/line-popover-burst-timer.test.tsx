import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WEDGE_END_OF_SCAN_MS } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { LinePopover } from '../sale/line-popover';

vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
function press(key: string, target: EventTarget = document.activeElement!) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => { target.dispatchEvent(event); });
  return event;
}
/** Scans a barcode into the open keypad, a key every 4 ms. The keypad has closed and the timer runs from the last key. */
function scanIntoKeypad() {
  render(<><LinePopover kind="quantity" lineName="Shirt" currency="EUR" value={1} commit="close" onApply={() => null} /><PortalHost /></>);
  const trigger = screen.getByTestId('quantity-popover-trigger');
  act(() => trigger.focus());
  fireEvent.click(trigger); // also ends a burst an earlier test left
  wait(300);
  expect(screen.queryByTestId('quantity-popover-panel')).not.toBeNull();
  for (const key of '4006381333931') { wait(4); press(key); }
  expect(screen.queryByTestId('quantity-popover-panel')).toBeNull();
}

it('B1: the timer does nothing when the page is gone before it fires', () => {
  scanIntoKeypad();
  // As vitest's jsdom teardown does: window is globalThis there, so both are its own keys.
  const gone = ['window', 'removeEventListener'] as const;
  const kept = gone.map((name) => Object.getOwnPropertyDescriptor(globalThis, name)!);
  expect(kept.every((descriptor) => descriptor?.configurable)).toBe(true);
  try {
    for (const name of gone) Reflect.deleteProperty(globalThis, name);
    expect([typeof window, typeof globalThis.removeEventListener]).toEqual(['undefined', 'undefined']);
    // No act: React has nothing to do here, and the page is gone for it too.
    expect(() => vi.advanceTimersByTime(WEDGE_END_OF_SCAN_MS + 1)).not.toThrow();
  } finally {
    gone.forEach((name, index) => Object.defineProperty(globalThis, name, kept[index]));
  }
});

it('B2: a key inside the time is stopped, and one after it is not', () => {
  scanIntoKeypad();
  wait(WEDGE_END_OF_SCAN_MS - 1);
  expect(press('7', document).defaultPrevented).toBe(true);
  wait(WEDGE_END_OF_SCAN_MS + 1);
  expect(press('7', document).defaultPrevented).toBe(false);
});
