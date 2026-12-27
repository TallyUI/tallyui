// Ported from WCPOS v2 packages/scanner/src/wedge-detector.ts (monorepo 85ecbd43f) (meta only).
/** The wedge detector distinguishes scanner bursts from typing using a folded
 * running average of inter-key gaps. Live and replay paths share the reducer. */
export interface WedgeSettings {
  /** Folded-average gap (ms) below which input latches as a scan. */
  threshold: number;
  /** 'folded' (default): v2's folded average, latched for the rest of the burst. 'every': each gap must be under
   * the threshold; a slower key drops the burst and starts a new one. */
  gapRule?: 'folded' | 'every';
  /** Stripped only when it equals the first key. */
  prefix: string;
  /** Stripped only when it equals the last key. */
  suffix: string;
}

/** v2 store defaults: threshold 24 ms (stores.ts barcode_scanning_avg_time_input_threshold), no prefix/suffix. */
export const DEFAULT_WEDGE_SETTINGS: WedgeSettings = { threshold: 24, prefix: '', suffix: '' };
/** v2 store default barcode_scanning_min_chars. */
export const DEFAULT_MIN_SCAN_CHARS = 8;
/** End-of-scan settle: a burst is complete this long after its last key. */
export const WEDGE_END_OF_SCAN_MS = 150;

/** A busy page handles keys late, so measure gaps between the times the keys were made. */
export function wedgeKeyTime(event: { timeStamp: number }): number {
  if (event.timeStamp === 0) return Date.now();
  const age = performance.now() - event.timeStamp;
  return Math.round(Date.now() - (age > 0 ? age : 0));
}

export interface WedgeState {
  avg: number;
  detecting: boolean;
  stack: string[];
  lastTimeMs: number | null;
  /** Time of the first key of the current burst's stack. */
  startedAtMs: number | null;
  /** Lowest finite folded average seen (v2); `createWedgeState` starts it at +Infinity. */
  minAvgGapMs?: number;
  /** An Enter/Tab arrived during the burst — the signature of a scanner terminator. */
  sawTerminator: boolean;
}

/** @deprecated Internal helper, not supported API; leaves the public entry at the next major. */
export function createWedgeState(): WedgeState {
  return { avg: 0, detecting: false, stack: [], lastTimeMs: null, startedAtMs: null, minAvgGapMs: Number.POSITIVE_INFINITY, sawTerminator: false };
}

/** Fold one key, mutating and returning state. Kept bug-for-bug with v2:
 * only length-1 keys advance timing; the first gap is +Infinity; the average
 * folds as (avg + gap) / 2. Scanning latches below threshold for the burst;
 * a slow key outside a burst resets the average and restarts the stack;
 * 'every' ends the burst on a slow gap.
 * @deprecated Internal helper, not supported API; leaves the public entry at the next major. */
export function foldWedgeKey(state: WedgeState, key: string, timeMs: number, threshold: number, gapRule: 'folded' | 'every' = 'folded'): WedgeState {
  if (key.length !== 1) return state;
  let gap = Number.POSITIVE_INFINITY;
  if (state.lastTimeMs !== null) gap = timeMs - state.lastTimeMs;
  state.avg = state.avg === 0 ? gap : (state.avg + gap) / 2;
  if (Number.isFinite(state.avg)) state.minAvgGapMs = Math.min(state.minAvgGapMs ?? Number.POSITIVE_INFINITY, state.avg);
  if (gapRule === 'every' ? gap < threshold : state.detecting || state.avg < threshold) {
    state.detecting = true;
    state.stack.push(key);
  } else {
    state.avg = 0;
    state.stack = [key];
    if (gapRule === 'every') {
      state.detecting = false;
      state.sawTerminator = false;
    }
  }
  if (state.stack.length === 1) state.startedAtMs = timeMs;
  state.lastTimeMs = timeMs;
  return state;
}

/** Match whole strings at the edges: prefix first, then suffix on the remainder.
 * A one-character setting behaves as before.
 * @deprecated Internal helper, not supported API; leaves the public entry at the next major. */
export function stripBoundary(stack: string[], settings: WedgeSettings): string {
  let code = stack.join('');
  if (settings.prefix && code.startsWith(settings.prefix)) code = code.slice(settings.prefix.length);
  if (settings.suffix && code.endsWith(settings.suffix)) code = code.slice(0, -settings.suffix.length);
  return code;
}

export interface TraceKey { key: string; timeMs: number; }
export interface WedgeReplayResult {
  /** Whether the detector would latch onto this trace as a scan. */
  detectedAsScan: boolean;
  /** The barcode the detector would emit, with prefix/suffix stripped. */
  code: string;
  /** Lowest folded average gap in ms (+Infinity when no gap was measured). */
  minAvgGapMs: number;
}

/** Replay the detector over a completed keystroke trace.
 * @deprecated Internal helper, not supported API; leaves the public entry at the next major. */
export function replayWedgeDetector(keys: TraceKey[], settings: WedgeSettings): WedgeReplayResult {
  const state = createWedgeState();
  for (const entry of keys) foldWedgeKey(state, entry.key, entry.timeMs, settings.threshold, settings.gapRule);
  const minAvgGapMs = state.minAvgGapMs ?? Number.POSITIVE_INFINITY;
  if (!state.detecting) return { detectedAsScan: false, code: '', minAvgGapMs };
  return { detectedAsScan: true, code: stripBoundary(state.stack, settings), minAvgGapMs };
}

export interface WedgeScanMeta {
  /** The burst ended with an Enter/Tab terminator — scanners send one, typists rarely do. */
  terminated: boolean;
  /** When the burst's first key was handled (the detector's clock).
   * The emit itself is WEDGE_END_OF_SCAN_MS after the LAST key, or at the next key when that one was made later than that. */
  startedAtMs: number;
}

export interface WedgeDetectorOptions {
  /** Read current settings per keystroke so live changes apply. */
  getSettings: () => WedgeSettings;
  /** A completed burst, prefix/suffix already stripped. */
  onScan: (code: string, meta: WedgeScanMeta) => void;
  /** Injectable clock/timers so hosts and tests control time. */
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}
export interface WedgeDetector {
  /** True for a latched burst key: the host must prevent its default action. */
  handleKey: (key: string, timeMs?: number) => boolean;
  /** Cancel any pending end-of-scan timer on host teardown. */
  dispose: () => void;
}

/** Stream keys through the reducer, emitting after the settle window and
 * once the quiet period exceeds the threshold, or when a later key shows
 * that the burst was over. */
export function createWedgeDetector(options: WedgeDetectorOptions): WedgeDetector {
  const now = options.now ?? Date.now;
  const schedule = options.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = options.clearTimeout ?? ((handle: unknown) => clearTimeout(handle as never));
  let state = createWedgeState();
  let timer: unknown = null;
  const clearTimer = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  };
  const emit = (settings: WedgeSettings) => {
    const code = stripBoundary(state.stack, settings);
    const terminated = state.sawTerminator;
    const startedAtMs = state.startedAtMs;
    // Reset for the next burst, deliberately keeping lastTimeMs.
    const lastTimeMs = state.lastTimeMs;
    state = createWedgeState();
    state.lastTimeMs = lastTimeMs;
    options.onScan(code, { terminated, startedAtMs: startedAtMs ?? now() });
  };
  const handleKey = (key: string, timeMs?: number) => {
    const time = timeMs ?? now();
    const sinceLastMs = state.lastTimeMs === null ? Number.POSITIVE_INFINITY : time - state.lastTimeMs;
    const settings = options.getSettings();
    if (state.detecting && sinceLastMs > WEDGE_END_OF_SCAN_MS && sinceLastMs > settings.threshold) {
      clearTimer();
      emit(settings);
    }
    if (key.length !== 1) {
      const inBurst = state.detecting && sinceLastMs <= WEDGE_END_OF_SCAN_MS;
      // Non-printable keys never advance the burst, but an Enter/Tab landing
      // inside one is the scanner-terminator signature — remember it so the
      // emit can tell a real (mis-configured) scan from fast typing.
      if ((key === 'Enter' || key === 'Tab') && inBurst) {
        state.sawTerminator = true;
        return true;
      }
      return false;
    }
    foldWedgeKey(state, key, time, settings.threshold, settings.gapRule);
    if (state.stack.length === 1) state.startedAtMs = now();
    if (!state.detecting) return false;
    clearTimer();
    function settle() {
      timer = null;
      const current = options.getSettings();
      if (state.detecting && now() - (state.lastTimeMs || 0) > current.threshold) {
        emit(current);
      } else if (state.detecting) {
        // A threshold at or above the settle window must not latch forever.
        timer = schedule(settle, WEDGE_END_OF_SCAN_MS);
      }
    }
    timer = schedule(settle, WEDGE_END_OF_SCAN_MS);
    return state.detecting && sinceLastMs <= WEDGE_END_OF_SCAN_MS;
  };
  return { handleKey, dispose: clearTimer };
}
