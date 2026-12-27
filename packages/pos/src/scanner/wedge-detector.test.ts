import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWedgeDetector, DEFAULT_WEDGE_SETTINGS, replayWedgeDetector, stripBoundary, WEDGE_END_OF_SCAN_MS, wedgeKeyTime } from './wedge-detector';

describe('wedgeKeyTime', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.advanceTimersByTime(60); });
  afterEach(() => { vi.useRealTimers(); });

  function keyTime(value: number | undefined) {
    const event = new KeyboardEvent('keydown', { key: '4' });
    Object.defineProperty(event, 'timeStamp', { value });
    return wedgeKeyTime(event);
  }

  it('T1 a key made 30 ms ago is timed 30 ms before handling', () => {
    expect(keyTime(performance.now() - 30)).toBe(Date.now() - 30);
  });

  it('T2 a future or Date.now() timestamp uses handling time', () => {
    expect(keyTime(performance.now() + 30)).toBe(Date.now());
    expect(keyTime(Date.now())).toBe(Date.now());
  });

  it('T3 NaN and undefined timestamps use handling time', () => {
    expect(keyTime(NaN)).toBe(Date.now());
    expect(keyTime(undefined)).toBe(Date.now());
  });

  it('T4 an age with a fraction gives a whole millisecond', () => {
    expect(keyTime(performance.now() - 30.4)).toBe(Date.now() - 30);
  });

  it('T5 a zero timestamp uses handling time', () => {
    expect(keyTime(0)).toBe(Date.now());
  });
});

function trace(code: string, gap = 5) {
  return [...code].map((key, index) => ({ key, timeMs: index * gap }));
}

function createClock() {
  let time = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => time,
    setTimeout: (fn: () => void, ms: number) => {
      const id = ++nextId;
      timers.set(id, { at: time + ms, fn });
      return id;
    },
    clearTimeout: (handle: unknown) => { timers.delete(handle as number); },
    advance: (ms: number) => {
      const until = time + ms;
      while (timers.size) {
        const [id, timer] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (timer.at > until) break;
        time = timer.at;
        timers.delete(id);
        timer.fn();
      }
      time = until;
    },
  };
}

describe('wedge detector', () => {
  const code = '036000291452';

  it('T6 a key made 160 ms later emits the finished burst and starts a new run', () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => DEFAULT_WEDGE_SETTINGS, onScan });
    clock.advance(175);
    detector.handleKey('1', 10);
    detector.handleKey('2', 15);
    expect(detector.handleKey('3', 175)).toBe(false);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('12', expect.anything());
    clock.advance(5);
    detector.handleKey('4', 180);
    clock.advance(WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenNthCalledWith(2, '34', expect.anything());
  });

  it.each(['Tab', 'Enter'])('T10 %s made 155 ms later emits the finished burst without terminating it', (key) => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => DEFAULT_WEDGE_SETTINGS, onScan });
    clock.advance(170);
    detector.handleKey('1', 10);
    detector.handleKey('2', 15);
    expect(detector.handleKey(key, 170)).toBe(false);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('12', { terminated: false, startedAtMs: 170 });
    clock.advance(WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenCalledTimes(1);
  });

  it.each(['Tab', 'Enter'])('T11 %s made 150 ms later marks the burst terminated until the timer emits it', (key) => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => DEFAULT_WEDGE_SETTINGS, onScan });
    clock.advance(165);
    detector.handleKey('1', 10);
    detector.handleKey('2', 15);
    expect(detector.handleKey(key, 165)).toBe(true);
    clock.advance(WEDGE_END_OF_SCAN_MS - 1);
    expect(onScan).not.toHaveBeenCalled();
    clock.advance(1);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('12', { terminated: true, startedAtMs: 165 });
  });

  it('T12 Tab made 160 ms later leaves the burst open under a 200 ms threshold', () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => ({ ...DEFAULT_WEDGE_SETTINGS, threshold: 200 }), onScan });
    clock.advance(175);
    detector.handleKey('1', 10);
    detector.handleKey('2', 15);
    expect(detector.handleKey('Tab', 175)).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
    clock.advance(5);
    detector.handleKey('3', 180);
    clock.advance(2 * WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('123', { terminated: false, startedAtMs: 175 });
  });

  it('T7 a 160 ms gap keeps the burst together under a 200 ms threshold', () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => ({ ...DEFAULT_WEDGE_SETTINGS, threshold: 200 }), onScan });
    clock.advance(175);
    detector.handleKey('1', 10);
    detector.handleKey('2', 15);
    detector.handleKey('3', 175);
    clock.advance(WEDGE_END_OF_SCAN_MS);
    expect(onScan).not.toHaveBeenCalled();
    clock.advance(WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('123', expect.anything());
  });

  it("T8 gapRule 'every' emits a finished burst before a key made 160 ms later", () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => ({ ...DEFAULT_WEDGE_SETTINGS, gapRule: 'every' }), onScan });
    clock.advance(175);
    detector.handleKey('1', 10);
    detector.handleKey('2', 15);
    expect(detector.handleKey('3', 175)).toBe(false);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('12', expect.anything());
  });

  it('T9 startedAtMs uses the detector clock when the first key was handled', () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => DEFAULT_WEDGE_SETTINGS, onScan });
    clock.advance(600);
    detector.handleKey('1', 10);
    clock.advance(30);
    detector.handleKey('2', 15);
    clock.advance(WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('12', { terminated: false, startedAtMs: 600 });
  });

  it('reads a fast burst as a scan', () => {
    expect(replayWedgeDetector(trace(code), DEFAULT_WEDGE_SETTINGS)).toMatchObject({
      detectedAsScan: true, code,
    });
  });

  it('does not read slow typing as a scan', () => {
    expect(replayWedgeDetector(trace(code, 120), DEFAULT_WEDGE_SETTINGS)).toMatchObject({
      detectedAsScan: false, code: '',
    });
  });

  it('strips a configured prefix and suffix only at the edges', () => {
    const settings = { threshold: 24, prefix: '[', suffix: ']' };
    expect(replayWedgeDetector(trace('[1234]'), settings)).toMatchObject({ detectedAsScan: true, code: '1234' });
    expect(replayWedgeDetector(trace('[12[34]'), settings).code).toBe('12[34');
    expect(replayWedgeDetector(trace('12]34'), settings).code).toBe('12]34');
    expect(replayWedgeDetector(trace('[1234]'), { ...settings, prefix: '[1' }).code).toBe('234');
    expect(replayWedgeDetector(trace('[1234]'), { ...settings, suffix: '4]' }).code).toBe('123');
  });

  it('strips a multi-character prefix and suffix', () => {
    expect(replayWedgeDetector(trace(']E04006381333931'), { threshold: 24, prefix: ']E0', suffix: '' })).toMatchObject({
      detectedAsScan: true, code: '4006381333931',
    });
    expect(replayWedgeDetector(trace(']E0123##'), { threshold: 24, prefix: ']E0', suffix: '##' })).toMatchObject({
      detectedAsScan: true, code: '123',
    });
    expect(replayWedgeDetector(trace('12]E034'), { threshold: 24, prefix: ']E0', suffix: '' })).toMatchObject({
      detectedAsScan: true, code: '12]E034',
    });
    expect(stripBoundary(']E'.split(''), { threshold: 24, prefix: ']E0', suffix: '' })).toBe(']E');
    expect(stripBoundary('AB'.split(''), { threshold: 24, prefix: 'AB', suffix: 'B' })).toBe('');
  });

  it('replay reports the lowest folded average gap', () => {
    // Gaps 20, 8, 30, 30 fold to 20, 14, 22, 26: the average dips to 14, then rises.
    const keys = [0, 20, 28, 58, 88].map((timeMs, index) => ({ key: String(index), timeMs }));
    expect(replayWedgeDetector(keys, DEFAULT_WEDGE_SETTINGS)).toEqual({ detectedAsScan: true, code: '01234', minAvgGapMs: 14 });
    expect(replayWedgeDetector([{ key: '9', timeMs: 0 }], DEFAULT_WEDGE_SETTINGS).minAvgGapMs).toBe(Infinity);
  });

  it('emits once after the burst settles', () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({ ...clock, getSettings: () => DEFAULT_WEDGE_SETTINGS, onScan });
    expect(detector.handleKey('Enter')).toBe(false);
    for (const [index, key] of [...code].entries()) {
      expect(detector.handleKey(key)).toBe(index > 0);
      clock.advance(5);
    }
    expect(detector.handleKey('Enter')).toBe(true);
    expect(detector.handleKey('Tab')).toBe(true);
    expect(detector.handleKey('Shift')).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
    clock.advance(144);
    expect(onScan).not.toHaveBeenCalled();
    clock.advance(1);
    expect(onScan).toHaveBeenCalledExactlyOnceWith(code, { terminated: true, startedAtMs: 0 });
    expect(detector.handleKey('Enter')).toBe(false);
    clock.advance(500);
    expect(onScan).toHaveBeenCalledTimes(1);
    for (const key of code) {
      detector.handleKey(key);
      clock.advance(5);
    }
    detector.dispose();
    clock.advance(200);
    expect(onScan).toHaveBeenCalledTimes(1);
  });
});

describe('gapRule', () => {
  const keys = [
    ...trace('1234'),
    ...trace('5678').map((entry) => ({ ...entry, timeMs: entry.timeMs + 55 })),
  ];

  it('folded (the default) keeps a burst through one slow gap', () => {
    const expected = { detectedAsScan: true, code: '12345678' };
    expect(replayWedgeDetector(keys, DEFAULT_WEDGE_SETTINGS)).toMatchObject(expected);
    expect(replayWedgeDetector(keys, { ...DEFAULT_WEDGE_SETTINGS, gapRule: 'folded' })).toMatchObject(expected);
  });

  it('every restarts the burst at a slow gap', () => {
    expect(replayWedgeDetector(keys, { ...DEFAULT_WEDGE_SETTINGS, gapRule: 'every' })).toMatchObject({
      detectedAsScan: true, code: '5678',
    });
  });

  it('every drops a burst ended by a slow key', () => {
    const ended = [...trace('123456789'), { key: 'X', timeMs: 80 }];
    expect(replayWedgeDetector(ended, { ...DEFAULT_WEDGE_SETTINGS, gapRule: 'every' })).toMatchObject({
      detectedAsScan: false, code: '',
    });
  });

  it('every ends a live burst without emitting', () => {
    const clock = createClock();
    const onScan = vi.fn();
    const detector = createWedgeDetector({
      ...clock,
      getSettings: () => ({ ...DEFAULT_WEDGE_SETTINGS, gapRule: 'every' }),
      onScan,
    });
    for (const key of '123456789') {
      detector.handleKey(key);
      clock.advance(5);
    }
    clock.advance(35);
    expect(detector.handleKey('X')).toBe(false);
    clock.advance(500);
    expect(onScan).not.toHaveBeenCalled();
    for (const key of '036000291452') {
      detector.handleKey(key);
      clock.advance(5);
    }
    clock.advance(200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith('036000291452', { terminated: false, startedAtMs: 580 });
  });
});

describe('createWedgeDetector meta', () => {
  const SETTINGS = DEFAULT_WEDGE_SETTINGS;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** v2's `trace(chars, gapMs, startMs = 1000)`, built on this file's `trace`. */
  function traceFrom(code: string, gapMs: number, startMs = 1000) {
    return trace(code, gapMs).map((entry) => ({ ...entry, timeMs: entry.timeMs + startMs }));
  }

  function streamWithMeta(entries: { key: string; timeMs: number }[]) {
    const results: { code: string; terminated: boolean }[] = [];
    const detector = createWedgeDetector({
      getSettings: () => ({ ...SETTINGS }),
      onScan: (code, meta) => results.push({ code, terminated: meta.terminated }),
    });
    for (const entry of entries) {
      vi.setSystemTime(entry.timeMs);
      detector.handleKey(entry.key, entry.timeMs);
    }
    vi.advanceTimersByTime(WEDGE_END_OF_SCAN_MS);
    return results;
  }

  it('reports the first key time for each slow 13-key burst', () => {
    const onScan = vi.fn();
    const detector = createWedgeDetector({
      getSettings: () => ({ ...SETTINGS, threshold: 40 }),
      onScan,
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
    });
    for (const startedAtMs of [1000, 10_000]) {
      for (const entry of traceFrom('1234567890123', 30, startedAtMs)) {
        vi.setSystemTime(entry.timeMs);
        detector.handleKey(entry.key);
      }
      vi.advanceTimersByTime(WEDGE_END_OF_SCAN_MS);
      expect(onScan).toHaveBeenLastCalledWith('1234567890123', { terminated: false, startedAtMs });
    }
    expect(onScan).toHaveBeenCalledTimes(2);
  });

  it('handleKey reports keys that belong to a latched burst', () => {
    const onScan = vi.fn();
    const detector = createWedgeDetector({
      getSettings: () => SETTINGS,
      onScan,
      now: () => Date.now(),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
    });
    for (const entry of traceFrom('12345678', 13)) {
      vi.setSystemTime(entry.timeMs);
      expect(detector.handleKey(entry.key)).toBe(entry.key !== '1');
    }
    expect(detector.handleKey('Enter')).toBe(true);
    expect(onScan).not.toHaveBeenCalled();
    vi.advanceTimersByTime(WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenCalledWith('12345678', expect.objectContaining({ terminated: true }));
    expect(detector.handleKey('Enter')).toBe(false);
  });

  it('a terminator long after the last key is not part of the burst', () => {
    const onScan = vi.fn();
    const detector = createWedgeDetector({ getSettings: () => SETTINGS, onScan });
    for (const entry of traceFrom('12345678', 13)) {
      vi.setSystemTime(entry.timeMs);
      detector.handleKey(entry.key);
    }
    vi.setSystemTime(Date.now() + WEDGE_END_OF_SCAN_MS + 1);
    expect(detector.handleKey('Enter')).toBe(false);
    vi.advanceTimersByTime(WEDGE_END_OF_SCAN_MS);
    expect(onScan).toHaveBeenCalledWith('12345678', expect.objectContaining({ terminated: false }));
  });

  it('flags a burst ending in Enter as terminated', () => {
    const keys = traceFrom('4006', 13);
    const last = keys[keys.length - 1].timeMs;
    const results = streamWithMeta([...keys, { key: 'Enter', timeMs: last + 13 }]);
    expect(results).toEqual([{ code: '4006', terminated: true }]);
  });

  it('flags a burst ending in Tab as terminated', () => {
    const keys = traceFrom('4006', 13);
    const last = keys[keys.length - 1].timeMs;
    const results = streamWithMeta([...keys, { key: 'Tab', timeMs: last + 13 }]);
    expect(results).toEqual([{ code: '4006', terminated: true }]);
  });

  it('reports an unterminated burst as terminated: false', () => {
    const results = streamWithMeta(traceFrom('sdafs', 13));
    expect(results).toEqual([{ code: 'sdafs', terminated: false }]);
  });

  it('an Enter outside any burst does not mark the next burst terminated', () => {
    const keys = traceFrom('sdafs', 13, 1000);
    const results = streamWithMeta([{ key: 'Enter', timeMs: 500 }, ...keys]);
    expect(results).toEqual([{ code: 'sdafs', terminated: false }]);
  });

  // Not in v2: the terminator flag resets between bursts on one detector.
  it('a terminated burst does not mark the next burst terminated', () => {
    const results: { code: string; terminated: boolean }[] = [];
    const detector = createWedgeDetector({
      getSettings: () => ({ ...SETTINGS }),
      onScan: (code, meta) => results.push({ code, terminated: meta.terminated }),
    });
    const first = traceFrom('4006', 13, 1000);
    const enter = { key: 'Enter', timeMs: first[first.length - 1].timeMs + 13 };
    for (const burst of [[...first, enter], traceFrom('sdafs', 13, 2000)]) {
      for (const entry of burst) {
        vi.setSystemTime(entry.timeMs);
        detector.handleKey(entry.key, entry.timeMs);
      }
      vi.advanceTimersByTime(WEDGE_END_OF_SCAN_MS);
    }
    expect(results).toEqual([
      { code: '4006', terminated: true },
      { code: 'sdafs', terminated: false },
    ]);
  });
});
