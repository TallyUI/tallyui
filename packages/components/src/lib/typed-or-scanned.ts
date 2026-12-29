import { createWedgeDetector, wedgeKeyTime, wedgeRule, WEDGE_END_OF_SCAN_MS } from '@tallyui/pos';

// Scanner keys average under the threshold. Half as much again allows one late key and uneven Bluetooth scanners.
// Eight keys in 252 ms is out of reach for fingers.
const SCAN_PACE = 1.5;

// Listen on window so we also see the keys useBarcodeScanner stops there.
export function typedOrScanned({ takesKey, runKey, onScan, queueEnter, onPendingPress, onStart, onEnd }: {
  takesKey: (event: KeyboardEvent) => boolean;
  runKey: (key: string) => void;
  onScan: (event: KeyboardEvent) => void;
  queueEnter: boolean;
  onPendingPress?: (event: KeyboardEvent) => void;
  onStart?: (at?: number, midScan?: boolean) => void;
  onEnd?: (at?: number, open?: boolean) => void;
}) {
  let held = false, scanned = false;
  // A scan can start with a digit the caller took and have only letters or signs left.
  let typedDigit = false;
  const queued = new Set<KeyboardEvent>();
  const pending = () => [...queued].some(event => event.defaultPrevented);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const handOver = () => {
    clearTimeout(timer);
    for (const event of queued) {
      queued.delete(event);
      if (event.defaultPrevented) { held = true; runKey(event.key); }
    }
  };
  // React renders discrete event updates before the next task and timer updates after it.
  const timerTarget = document.createElement('i');
  timerTarget.addEventListener('change', handOver);
  // Look up Date.now on each key in case a test replaced it after the keypad opened.
  const detector = createWedgeDetector({ getSettings: () => ({ ...wedgeRule(), prefix: '', suffix: '' }), onScan: () => {}, now: () => Date.now() });
  let marked = 0;
  const run: number[] = [];
  const startedAt = Date.now();
  let last: KeyboardEvent | undefined;
  let typedAt = 0; // 0 after a key that types nothing
  const stop = () => {
    clearTimeout(timer);
    queued.clear();
    timerTarget.removeEventListener('change', handOver);
    window.removeEventListener('keydown', onScanKey, true);
    window.removeEventListener('pointerdown', handOver, true);
    detector.dispose();
    // The next scan can start while nothing listens here, so hand on the time of the last key and whether a scan may
    // still be running. Not soon after a run of keys: without a time the next pane keeps the amount from before them.
    const at = run.at(-1);
    if (at === undefined) {
      // No key for this long: drop the mark that a scan may still be running. The time of the last key stays, as a busy
      // page can still hold keys back.
      if (Date.now() - startedAt >= WEDGE_END_OF_SCAN_MS) onEnd?.();
    } else if (run.length === 1 || Date.now() - at >= WEDGE_END_OF_SCAN_MS) onEnd?.(at, Date.now() - at < WEDGE_END_OF_SCAN_MS);
  };
  const onScanKey = (event: KeyboardEvent) => {
    if (!queueEnter && event.key === undefined) return;
    if (event.key.length > 1 && event.key !== 'Enter' && event.key !== 'Tab') {
      if (/^(Shift|Control|Alt|AltGraph|Meta|CapsLock|NumLock)$/.test(event.key)) return;
      const wasHeld = held;
      handOver();
      held = wasHeld;
      typedAt = 0;
      return;
    }
    if ([...queued].some(pending => pending.key === 'Enter')) handOver();
    typedAt = event.key.length === 1 ? Date.now() : 0;
    const time = wedgeKeyTime(event);
    const gap = time - (run.at(-1) ?? startedAt);
    const { minChars, threshold } = wedgeRule();
    const n = minChars - 1, pace = SCAN_PACE * threshold;
    const afterEnter = last?.key === 'Enter';
    // Only a character: the caller can prevent an Enter itself, and that is no sign of a scanner.
    const prevented = last?.key.length === 1 && last.defaultPrevented;
    // Mounted during a scan: the scanner hook already stops the first key seen here, so the start went by unseen.
    const midScan = !queueEnter && !run.length && event.key.length === 1 && event.defaultPrevented;
    const first = !run.length;
    last = event;
    marked = detector.handleKey(event.key, time) ? marked + 1 : 0;
    if (gap >= WEDGE_END_OF_SCAN_MS || (scanned && gap >= pace && (afterEnter || event.key === 'Enter'))) marked = 0;
    if (!marked) run.length = 0;
    run.push(time);
    // Only the last n gaps count, so a scan can follow typing in the same run.
    const gaps = Math.min(marked, n);
    const elapsed = time - run[marked - gaps];
    if (!marked) {
      handOver();
      held = scanned = false;
    }
    if (gap >= WEDGE_END_OF_SCAN_MS) {
      // Not at a shorter gap: a scan can be slow at its start, and its first digit still belongs to it.
      typedDigit = false;
      onStart?.();
    } else if (first) onStart?.(time, midScan);
    if (scanned) return;
    if (midScan || (marked >= n && elapsed < n * pace && (queueEnter || held || pending() || (prevented && (typedDigit || takesKey(event)))))) {
      typedAt = 0;
      scanned = true;
      typedDigit = false; // This scan is dealt with, so its digit says nothing about the next one.
      clearTimeout(timer);
      queued.clear();
      onScan(event);
      return;
    }
    const typed = marked > 0 && elapsed >= gaps * pace;
    if (typed) handOver();
    if (onPendingPress && (event.key === 'Enter' || event.key === ' ') && pending()) onPendingPress(event);
    if ((!marked && !event.defaultPrevented) || !takesKey(event)) return;
    if ((queueEnter && event.key === 'Enter' && typed) || [...event.key].length === 1) {
      queued.add(event);
      clearTimeout(timer);
      timer = setTimeout(() => timerTarget.dispatchEvent(new Event('change')), typed ? 0 : WEDGE_END_OF_SCAN_MS);
    }
  };
  window.addEventListener('keydown', onScanKey, true);
  window.addEventListener('pointerdown', handOver, true);
  return {
    handled: (event: KeyboardEvent) => {
      if (last === event) {
        if (takesKey(event)) typedDigit = true;
        last = undefined;
      }
      return queued.delete(event);
    },
    scanned: () => scanned,
    handOver, stop, detector,
    get typedAt() { return typedAt; },
  };
}
