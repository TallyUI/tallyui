/** The check of the device's clock when a register opens (#3570 (i)): a clock that can't be right is refused, one that looks wrong is asked about. */
import type { StoreClock } from '@tallyui/core';
import type { Closure, RegisterSession } from './schemas';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** No till ran before this, so a clock that says so was never set. */
const EARLIEST = Date.UTC(2020, 0, 1);
/** How far the clock may be from the store's. */
const STORE_TOLERANCE = 10 * MINUTE;
/** How long "Open anyway" answers the question it was asked. */
const ANSWER_LASTS = 10 * MINUTE;
/** How long an opening waits for the store's time. */
const STORE_CLOCK_WAIT_MS = 3000;

/** What a clock question showed, as ISO UTC. Pass it back as `openSession`'s `acceptClock` to open anyway. */
export interface OpeningClockQuestion {
  /** The device's time when it was asked. */
  shown: string;
  /** The time it was compared with. */
  compared: string;
  comparedWith: 'store' | 'last_use';
}

/** The device's clock can't be right, so the register doesn't open; nothing was written. */
export class RegisterClockRefusedError extends Error {
  constructor(readonly shown: string) {
    super("This device's clock can't be right. Set the date and time on this device, then open the register.");
    this.name = 'RegisterClockRefusedError';
  }
}

/** The device's clock looks wrong; nothing was written. The cashier can put it right, or open anyway (`acceptClock`). */
export class RegisterClockQuestionError extends Error implements OpeningClockQuestion {
  constructor(readonly shown: string, readonly compared: string, readonly comparedWith: OpeningClockQuestion['comparedWith']) {
    super("This device's clock looks wrong. Set the date and time on this device first, or open the register anyway.");
    this.name = 'RegisterClockQuestionError';
  }
}

/** The store's time, or `undefined` without a reader, when the read fails, or when it takes longer than 3 seconds. */
export async function readStoreClockInTime(read: (() => Promise<StoreClock | undefined>) | undefined): Promise<StoreClock | undefined> {
  if (!read) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read(), new Promise<undefined>((resolve) => { timer = setTimeout(resolve, STORE_CLOCK_WAIT_MS, undefined); })]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The latest time in a register's own sessions and closures; `-Infinity` when none can be read.
 *
 * Times the cashier has already answered for with "Open anyway" are left out, or one record dated in the future would
 * ask at every opening until that date: those after the answered session opened, up to the time it was asked about.
 * Dates can't tell a record that was already there from one made later, because the clock was wrong. The closing
 * report's number can, as it rises with every report: a session with a higher number than the answered one was made later and
 * counts. The answered session itself counts too.
 * An answered session without a report takes the highest number of the reports that carry the time it was asked about.
 * If no report carries that time, every session with a report counts. Any other session without a report is left out.
 * An answer about the store's time leaves nothing out.
 */
export function lastUseOf(sessions: readonly RegisterSession[], closures: readonly Closure[]): number {
  const numbers = new Map(closures.map((row) => [row.session_id, row.number]));
  const numberOf = (sessionId: string) => numbers.get(sessionId) ?? NaN;
  const answered = sessions.flatMap(({ id, opened_at_gmt, opening_clock }) => (opening_clock?.compared_with === 'last_use'
    ? [{ id, from: Date.parse(opened_at_gmt), to: Date.parse(opening_clock.compared_at) }] : []))
    .map((answer) => ({ ...answer, number: numbers.get(answer.id) ?? Math.max(...closures // -Infinity without a report
      .filter((row) => [row.opened_at, row.closed_at].some((at) => Date.parse(at ?? '') === answer.to)).map((row) => row.number)) }));
  // An unreadable time or a missing number is NaN, and every comparison with NaN is false.
  const leftOut = (sessionId: string, time: number) => answered.some(({ id, from, to, number }) =>
    time > from && time <= to && sessionId !== id && !(numberOf(sessionId) > number));
  return [
    ...sessions.flatMap((row) => [row.opened_at_gmt, row.closed_at_gmt].map((at) => ({ sessionId: row.id, time: Date.parse(at ?? '') }))),
    ...closures.flatMap((row) => [row.opened_at, row.closed_at].map((at) => ({ sessionId: row.session_id, time: Date.parse(at ?? '') }))),
  ].reduce((last, { sessionId, time }) => (time > last && !leftOut(sessionId, time) ? time : last), -Infinity);
}

/**
 * Judges the clock at `now`. Returns the question whose answer opens the register, or `null` when nothing is odd; throws
 * `RegisterClockRefusedError` or `RegisterClockQuestionError` otherwise.
 */
export function judgeOpeningClock({ now, storeClock, lastUse, accepted }: {
  now: number; storeClock: StoreClock | undefined; lastUse: number; accepted: OpeningClockQuestion | undefined;
}): OpeningClockQuestion | null {
  const shown = new Date(now).toISOString();
  const store = Date.parse(storeClock?.at ?? '');
  if (now < EARLIEST || (storeClock?.refusesAhead && now - store > DAY)) throw new RegisterClockRefusedError(shown);
  const age = accepted ? now - Date.parse(accepted.shown) : NaN;
  const answer = accepted && age >= 0 && age <= ANSWER_LASTS ? accepted : undefined;
  if (!Number.isNaN(store)) {
    if (Math.abs(now - store) < STORE_TOLERANCE) return null;
    if (answer?.comparedWith === 'store') return answer;
    throw new RegisterClockQuestionError(shown, new Date(store).toISOString(), 'store');
  }
  // The store said the clock was off and can't be asked again: that answer stands.
  if (answer?.comparedWith === 'store') return answer;
  if (lastUse - now <= DAY) return null;
  if (answer) return answer;
  throw new RegisterClockQuestionError(shown, new Date(lastUse).toISOString(), 'last_use');
}
