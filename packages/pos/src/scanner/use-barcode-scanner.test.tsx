import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { createScanHub } from './scan-events';
import { useBarcodeScanner, useWedgeRule, wedgeRule } from './use-barcode-scanner';
import { useState, type ReactNode } from 'react';
import type { ScannerProfileStore } from './device-scanner';
import { ScanHubProvider, useScanHub } from './scan-hub-context';
import type { UseBarcodeScannerOptions, UseWedgeRuleOptions } from './use-barcode-scanner';

vi.mock('./scan-hub-context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scan-hub-context')>();
  return { ...actual, useScanHub: vi.fn(actual.useScanHub) };
});

const profiles: ScannerProfileStore = { read: async () => [], save: async () => undefined };
const wrapper = ({ children }: { children: ReactNode }) => (
  <ScanHubProvider profiles={profiles} settings={{ prefix: '', suffix: '', minChars: 8 }}>{children}</ScanHubProvider>
);
/** Renders the scanner inside a provider and returns its hub. */
function renderInHub(options: UseBarcodeScannerOptions) {
  return renderHook(() => {
    useBarcodeScanner(options);
    return useScanHub();
  }, { wrapper }).result.current;
}

function typeBurst(target: HTMLElement, code: string) {
  for (const key of code) {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    vi.advanceTimersByTime(5);
  }
}

const LONG = '4006381333931';
function queuedKeys(target: HTMLElement, madeGap: number, handledGap: number) {
  vi.advanceTimersByTime(1);
  const start = performance.now();
  if (madeGap > handledGap) vi.advanceTimersByTime(LONG.length * madeGap);
  return [...LONG, 'Enter'].map((key, index) => {
    vi.advanceTimersByTime(handledGap);
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    Object.defineProperty(event, 'timeStamp', { value: start + index * madeGap });
    target.dispatchEvent(event);
    return event;
  });
}

describe('useBarcodeScanner', () => {
  const elements: HTMLElement[] = [];
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    cleanup();
    for (const element of elements) element.remove();
    elements.length = 0;
    vi.useRealTimers();
  });

  it('K1 reports a delayed scan in full once', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan }));
    queuedKeys(document.body, 4, 30);
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith(LONG);
  });

  it('K2 ignores typing handled together after a stall', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan }));
    queuedKeys(document.body, 120, 1);
    vi.advanceTimersByTime(200);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('K9 dates a delayed scan from when the first key was handled', () => {
    const onScanEvent = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan: vi.fn(), onScanEvent }));
    const timestamp = Date.now() + 1 + 30;
    queuedKeys(document.body, 4, 30);
    vi.advanceTimersByTime(200);
    expect(onScanEvent).toHaveBeenCalledExactlyOnceWith({ code: LONG, source: { kind: 'wedge' }, timestamp });
  });

  it('K12 reports a scan and its serial copy once after a 600 ms stall', () => {
    const onScan = vi.fn();
    const hub = renderInHub({ onScan });
    vi.advanceTimersByTime(1);
    const start = performance.now();
    vi.advanceTimersByTime(600);
    [...LONG].forEach((key, index) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'timeStamp', { value: start + index * 4 });
      document.body.dispatchEvent(event);
    });
    hub.emit({ code: LONG, source: { kind: 'serial' }, timestamp: Date.now() });
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith(LONG);
  });

  it('calls onScan for a fast burst typed outside any input', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan }));
    typeBurst(document.body, '036000291450');
    expect(onScan).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291450');
    typeBurst(document.body, '036000291450');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledTimes(2);
  });

  it('passes gapRule to the detector', () => {
    const onScan = vi.fn();
    const { rerender } = renderHook(({ gapRule }) => useBarcodeScanner({ onScan, gapRule, minChars: 6 }), {
      initialProps: { gapRule: undefined as UseBarcodeScannerOptions['gapRule'] },
    });
    typeBurst(document.body, '036000');
    vi.advanceTimersByTime(35);
    typeBurst(document.body, '291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452');
    rerender({ gapRule: 'every' });
    typeBurst(document.body, '036000');
    vi.advanceTimersByTime(35);
    typeBurst(document.body, '291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledTimes(2);
    expect(onScan).toHaveBeenNthCalledWith(2, '291452');
  });

  it('ignores keys typed into a focused input', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan }));
    for (const tag of ['input', 'textarea'] as const) {
      const input = document.createElement(tag);
      document.body.append(input);
      elements.push(input);
      input.focus();
      typeBurst(input, '036000291452');
      vi.advanceTimersByTime(200);
      expect(onScan).not.toHaveBeenCalled();
      input.blur();
      typeBurst(document.body, '036000291452');
      input.focus();
      typeBurst(input, '123');
      vi.advanceTimersByTime(200);
      expect(onScan).not.toHaveBeenCalled();
    }
  });

  it('scans a burst on a select or contentEditable element by default', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan }));
    const select = document.createElement('select');
    const div = document.createElement('div');
    Object.defineProperty(div, 'isContentEditable', { value: true });
    document.body.append(select, div);
    elements.push(select, div);
    typeBurst(select, '036000291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452');
    typeBurst(div, '036000291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledTimes(2);
    expect(onScan).toHaveBeenNthCalledWith(2, '036000291452');
  });

  it("ignores keys typed into a select or contentEditable element under 'ignore-editable'", () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'ignore-editable' }));
    const select = document.createElement('select');
    const div = document.createElement('div');
    const input = document.createElement('input');
    Object.defineProperty(div, 'isContentEditable', { value: true });
    document.body.append(select, div, input);
    elements.push(select, div, input);
    for (const element of [select, div, input]) {
      typeBurst(element, '036000291452');
      vi.advanceTimersByTime(200);
      expect(onScan).not.toHaveBeenCalled();
    }
    typeBurst(document.body, '036000291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452');
  });

  it('applies a changed fieldPolicy on the next burst', () => {
    const onScan = vi.fn();
    const { rerender } = renderHook(({ fieldPolicy }) => useBarcodeScanner({ onScan, fieldPolicy }), {
      initialProps: { fieldPolicy: undefined as UseBarcodeScannerOptions['fieldPolicy'] },
    });
    const select = document.createElement('select');
    document.body.append(select);
    elements.push(select);
    typeBurst(select, '036000291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452');
    rerender({ fieldPolicy: 'ignore-editable' });
    typeBurst(select, '036000291452');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452');
  });

  it('drops a burst shorter than minChars', () => {
    const onScan = vi.fn();
    const { rerender } = renderHook(({ minChars }) => useBarcodeScanner({ onScan, minChars }), {
      initialProps: { minChars: undefined as number | undefined },
    });
    typeBurst(document.body, '1234567');
    vi.advanceTimersByTime(200);
    expect(onScan).not.toHaveBeenCalled();
    rerender({ minChars: 10 });
    typeBurst(document.body, '123456789');
    vi.advanceTimersByTime(200);
    expect(onScan).not.toHaveBeenCalled();
    typeBurst(document.body, '1234567890');
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('1234567890');
  });

  it('passes a hub event to onScanEvent and then onScan', () => {
    const calls: string[] = [];
    const onScan = vi.fn(() => { calls.push('onScan'); });
    const onScanEvent = vi.fn(() => { calls.push('onScanEvent'); });
    const hub = renderInHub({ onScan, onScanEvent });
    const event = { code: '12345678', source: { kind: 'serial' as const }, timestamp: 0 };
    hub.emit(event);

    expect(onScan).toHaveBeenCalledExactlyOnceWith('12345678');
    expect(onScanEvent).toHaveBeenCalledExactlyOnceWith(event);
    expect(calls).toEqual(['onScanEvent', 'onScan']);
  });

  it('drops a wedge copy of a serial scan within the window', () => {
    const onScan = vi.fn();
    const hub = renderInHub({ onScan });
    hub.emit({ code: '036000291450', source: { kind: 'serial' }, timestamp: 0 });
    vi.advanceTimersByTime(100);
    typeBurst(document.body, '036000291450');
    vi.advanceTimersByTime(200);

    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291450');
  });

  it('ignores hub events while disabled', () => {
    const onScan = vi.fn();
    const hub = renderInHub({ onScan, enabled: false });
    hub.emit({ code: '12345678', source: { kind: 'serial' }, timestamp: 0 });

    expect(onScan).not.toHaveBeenCalled();
  });

  it('reports a wedge scan timed from its first key', () => {
    const onScanEvent = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan: vi.fn(), onScanEvent }));
    const firstKeyAt = Date.now();
    typeBurst(document.body, '036000291450');
    vi.advanceTimersByTime(200);

    expect(onScanEvent).toHaveBeenCalledExactlyOnceWith({ code: '036000291450', source: { kind: 'wedge' }, timestamp: firstKeyAt });
  });

  it('drops the wedge copy of a device scan that arrived just after the burst began, however long the burst', () => {
    const onScan = vi.fn();
    const hub = renderInHub({ onScan, threshold: 50 });
    const code = '01234567890123456789';
    // A key every 30 ms: the burst ends 570 ms after its first key, so only first-key timing keeps it in the window.
    [...code].forEach((key, index) => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      vi.advanceTimersByTime(10);
      if (index === 0) hub.emit({ code, source: { kind: 'serial' }, timestamp: 0 });
      vi.advanceTimersByTime(20);
    });
    vi.advanceTimersByTime(200);

    expect(onScan).toHaveBeenCalledExactlyOnceWith(code);
  });

  it('stops passing hub events once disabled', () => {
    const onScan = vi.fn();
    const { result, rerender } = renderHook(({ enabled }) => {
      useBarcodeScanner({ onScan, enabled });
      return useScanHub();
    }, { wrapper, initialProps: { enabled: true } });
    rerender({ enabled: false });
    result.current.emit({ code: '12345678', source: { kind: 'serial' }, timestamp: 0 });

    expect(onScan).not.toHaveBeenCalled();
  });

  // A real provider's hub is fixed for its lifetime, and a new provider (a new key) remounts the hook as well, so a
  // hub change can only be shown by swapping what useScanHub returns.
  it('resubscribes when useScanHub returns a new hub', async () => {
    const onScan = vi.fn();
    const actual = await vi.importActual<typeof import('./scan-hub-context')>('./scan-hub-context');
    let current = createScanHub();
    vi.mocked(useScanHub).mockImplementation(() => current);
    try {
      const { rerender } = renderHook(() => useBarcodeScanner({ onScan }));
      const first = current;
      current = createScanHub();
      rerender();
      first.emit({ code: '11111111', source: { kind: 'serial' }, timestamp: 0 });
      current.emit({ code: '12345678', source: { kind: 'serial' }, timestamp: 0 });

      expect(onScan).toHaveBeenCalledExactlyOnceWith('12345678');
    } finally {
      vi.mocked(useScanHub).mockImplementation(actual.useScanHub);
    }
  });
});

/** Dispatches a cancelable keydown, so a test can read defaultPrevented. */
function press(target: EventTarget, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** Presses each key of `code` 5 ms apart, as a scanner does, and returns the events. */
function pressBurst(target: EventTarget, code: string): KeyboardEvent[] {
  return [...code].map((key) => {
    const event = press(target, key);
    vi.advanceTimersByTime(5);
    return event;
  });
}

function MoneyField({ onScan }: { onScan: (code: string) => void }) {
  const [v, setV] = useState('');
  useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' });
  return <input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} data-testid="m" />;
}

describe('fieldPolicy hold-money', () => {
  let input: HTMLInputElement;
  beforeEach(() => {
    vi.useFakeTimers();
    input = document.createElement('input');
    input.setAttribute('inputmode', 'decimal');
    document.body.append(input);
    input.focus();
  });
  afterEach(() => {
    cleanup();
    input.remove();
    vi.useRealTimers();
  });

  it('K7 reports a delayed scan without changing the money field', async () => {
    // Advance both clocks while the queued keys run before the field's release timer.
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    input.value = '12.50';
    const events = queuedKeys(input, 4, 30);
    await vi.waitFor(() => expect(onScan).toHaveBeenCalledExactlyOnceWith(LONG));
    expect(input.value).toBe('12.50');
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
  });

  it('K10 only the digit made 160 ms after a delayed scan reaches the money field', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    const events = queuedKeys(input, 4, 20);
    const digit = new KeyboardEvent('keydown', { key: '7', bubbles: true, cancelable: true });
    Object.defineProperty(digit, 'timeStamp', { value: events[LONG.length - 1].timeStamp + 160 });
    input.dispatchEvent(digit);
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith(LONG);
    expect(input.value).toBe('7');
  });

  it('K13 a late Tab reports the delayed scan and leaves the next digit for the next field', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    input.value = '12.50';
    const other = document.createElement('input');
    other.setAttribute('inputmode', 'decimal');
    document.body.append(other);
    try {
      const events = queuedKeys(input, 4, 20);
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      Object.defineProperty(tab, 'timeStamp', { value: events[LONG.length - 1].timeStamp + 155 });
      input.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(false);
      other.focus();
      press(other, '7');
      vi.advanceTimersByTime(200);
      expect(onScan).toHaveBeenCalledExactlyOnceWith(LONG);
      expect(input.value).toBe('12.50');
      expect(other.value).toBe('7');
    } finally {
      other.remove();
    }
  });

  it('K11 reports two delayed scans 160 ms apart without changing the money field', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    input.value = '12.50';
    const events = queuedKeys(input, 4, 20);
    const start = events[LONG.length - 1].timeStamp + 160;
    const second = '036000291452';
    [...second].forEach((key, index) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'timeStamp', { value: start + index * 4 });
      input.dispatchEvent(event);
    });
    vi.advanceTimersByTime(200);
    expect(onScan).toHaveBeenCalledTimes(2);
    expect(onScan).toHaveBeenNthCalledWith(1, LONG);
    expect(onScan).toHaveBeenNthCalledWith(2, second);
    expect(input.value).toBe('12.50');
  });

  it('a scan into a money field is scanned and never reaches it', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    const events = pressBurst(input, '036000291452');
    events.push(press(input, 'Enter'));
    vi.advanceTimersByTime(200);

    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452');
    expect(input.value).toBe('');
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
  });

  it('typing at human speed goes in at the caret', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    const inputs = vi.fn();
    input.addEventListener('input', inputs);
    const events = ['1', '2', '.', '5'].map((key) => {
      const event = press(input, key);
      vi.advanceTimersByTime(100);
      return event;
    });

    expect(events.every((event) => event.defaultPrevented)).toBe(true);
    expect(input.value).toBe('12.5');
    expect(inputs).toHaveBeenCalledTimes(4);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('a short fast run goes in once the detector settles', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    pressBurst(input, '12');
    vi.advanceTimersByTime(200);

    expect(input.value).toBe('12');
    expect(onScan).not.toHaveBeenCalled();
  });

  it('held keys replace the selection', () => {
    renderHook(() => useBarcodeScanner({ onScan: vi.fn(), fieldPolicy: 'hold-money' }));
    input.value = '1000';
    input.setSelectionRange(1, 3);
    press(input, '5');
    vi.advanceTimersByTime(100);

    expect(input.value).toBe('150');
    expect(input.selectionStart).toBe(2);
  });

  it('a named key flushes the held keys first and is not prevented', () => {
    renderHook(() => useBarcodeScanner({ onScan: vi.fn(), fieldPolicy: 'hold-money' }));
    press(input, '7');
    vi.advanceTimersByTime(2);
    let seen: string | undefined;
    input.addEventListener('keydown', () => { seen = input.value; }, { capture: true });
    const backspace = press(input, 'Backspace');

    expect(seen).toBe('7');
    expect(backspace.defaultPrevented).toBe(false);
  });

  it('a key elsewhere flushes the held keys into their field', () => {
    renderHook(() => useBarcodeScanner({ onScan: vi.fn(), fieldPolicy: 'hold-money' }));
    press(input, '9');
    vi.advanceTimersByTime(2);
    press(document.body, 'a');

    expect(input.value).toBe('9');
  });

  it('unmount flushes held keys', () => {
    const { unmount } = renderHook(() => useBarcodeScanner({ onScan: vi.fn(), fieldPolicy: 'hold-money' }));
    press(input, '3');
    unmount();

    expect(input.value).toBe('3');
  });

  it('a scan into another input still resets under hold-money', () => {
    const onScan = vi.fn();
    renderHook(() => useBarcodeScanner({ onScan, fieldPolicy: 'hold-money' }));
    const other = document.createElement('input');
    document.body.append(other);
    try {
      other.focus();
      const events = pressBurst(other, '036000291452');
      vi.advanceTimersByTime(200);

      expect(onScan).not.toHaveBeenCalled();
      expect(events.some((event) => event.defaultPrevented)).toBe(false);
    } finally {
      other.remove();
    }
  });

  it('other policies do not hold a money field', () => {
    for (const fieldPolicy of [undefined, 'ignore-editable'] as const) {
      const onScan = vi.fn();
      const { unmount } = renderHook(() => useBarcodeScanner({ onScan, fieldPolicy }));
      const events = pressBurst(input, '036000291452');
      vi.advanceTimersByTime(200);

      expect(onScan).not.toHaveBeenCalled();
      expect(events.some((event) => event.defaultPrevented)).toBe(false);
      expect(input.value).toBe('');
      unmount();
    }
  });

  it('a React-controlled money field sees the flushed value', () => {
    const { getByTestId } = render(<MoneyField onScan={vi.fn()} />);
    const money = getByTestId('m') as HTMLInputElement;
    money.focus();
    press(money, '4');
    act(() => { vi.advanceTimersByTime(100); });
    press(money, '2');
    act(() => { vi.advanceTimersByTime(100); });

    expect(money.value).toBe('42');
  });
});

describe('wedgeRule', () => {
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
  const onScan = vi.fn();
  const defaults = { threshold: 24, gapRule: undefined, minChars: 8 };

  it('answers for the hook enabled last, whatever order they leave in', () => {
    expect(wedgeRule()).toEqual(defaults);
    const first = renderHook((options) => useBarcodeScanner({ onScan, ...options }), { initialProps: { minChars: 4 } as Partial<UseBarcodeScannerOptions> });
    expect(wedgeRule()).toEqual({ ...defaults, minChars: 4 });
    const second = renderHook(() => useBarcodeScanner({ onScan, minChars: 6, threshold: 40, gapRule: 'every' }));
    expect(wedgeRule()).toEqual({ threshold: 40, gapRule: 'every', minChars: 6 });
    first.rerender({ minChars: 5 });
    expect(wedgeRule().minChars).toBe(6);
    first.rerender({ minChars: 5, enabled: false });
    expect(wedgeRule().minChars).toBe(6);
    first.rerender({ minChars: 5, enabled: true });
    expect(wedgeRule().minChars).toBe(5);
    first.unmount();
    expect(wedgeRule().minChars).toBe(6);
    second.unmount();
    expect(wedgeRule()).toEqual(defaults);
  });

  it('reads changed options at once, and never takes one key for a scan', () => {
    const { rerender } = renderHook(({ minChars }) => useBarcodeScanner({ onScan, minChars }), { initialProps: { minChars: 12 } });
    expect(wedgeRule().minChars).toBe(12);
    rerender({ minChars: 1 });
    expect(wedgeRule().minChars).toBe(2);
  });

  const mountRule = (rule: UseWedgeRuleOptions) => renderHook((now) => useWedgeRule(now), { initialProps: rule });

  it('W1, W2 useWedgeRule states the rule while mounted, with defaults for the rest', () => {
    expect(wedgeRule()).toEqual(defaults);
    const { unmount } = mountRule({ minChars: 4 });
    expect(wedgeRule()).toEqual({ ...defaults, minChars: 4 });
    unmount();
    expect(wedgeRule()).toEqual(defaults);
    mountRule({ threshold: 40, gapRule: 'every' });
    expect(wedgeRule()).toEqual({ threshold: 40, gapRule: 'every', minChars: 8 });
  });

  it('W3 useWedgeRule mounted after useBarcodeScanner wins until it unmounts', () => {
    renderHook(() => useBarcodeScanner({ onScan, minChars: 6 }));
    const { unmount } = mountRule({ minChars: 4 });
    expect(wedgeRule().minChars).toBe(4);
    unmount();
    expect(wedgeRule().minChars).toBe(6);
  });

  it('W4 useBarcodeScanner mounted after useWedgeRule wins until it unmounts', () => {
    mountRule({ minChars: 4 });
    const { unmount } = renderHook(() => useBarcodeScanner({ onScan, minChars: 6 }));
    expect(wedgeRule().minChars).toBe(6);
    unmount();
    expect(wedgeRule().minChars).toBe(4);
  });

  it('W5 a disabled useWedgeRule states nothing', () => {
    const { rerender } = mountRule({ minChars: 4, enabled: false });
    expect(wedgeRule()).toEqual(defaults);
    rerender({ minChars: 4, enabled: true });
    expect(wedgeRule().minChars).toBe(4);
    rerender({ minChars: 4, enabled: false });
    expect(wedgeRule()).toEqual(defaults);
  });

  it('W6 a re-render changes the rule and keeps its place in the order', () => {
    const { rerender } = mountRule({ minChars: 4 });
    rerender({ minChars: 5 });
    expect(wedgeRule().minChars).toBe(5);
    const { unmount } = mountRule({ minChars: 6 });
    rerender({ minChars: 7 });
    expect(wedgeRule().minChars).toBe(6);
    unmount();
    expect(wedgeRule().minChars).toBe(7);
  });

  it('W7 useWedgeRule never takes one key for a scan', () => {
    mountRule({ minChars: 1 });
    expect(wedgeRule().minChars).toBe(2);
  });

  it('W8 useWedgeRule listens to no keys and leaves a scan at the page alone', () => {
    vi.useFakeTimers();
    const added = [window, document, document.body].map((target) => vi.spyOn(target, 'addEventListener'));
    const keydowns = () => added.flatMap((spy) => spy.mock.calls as unknown[][]).filter(([type]) => type === 'keydown').length;
    mountRule({ minChars: 4 });
    expect(keydowns()).toBe(0);
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    const events = [...pressBurst(document.body, LONG), press(document.body, 'Enter')];
    window.removeEventListener('keydown', heard);
    expect(events.some((event) => event.defaultPrevented)).toBe(false);
    expect(heard).toHaveBeenCalledTimes(events.length);
    // The control: the spies see the listener of useBarcodeScanner.
    const before = keydowns();
    renderHook(() => useBarcodeScanner({ onScan }));
    expect(keydowns()).toBe(before + 1);
  });
});
