import { captureStates } from './capture-state';
import type { PosOrder } from './types';

/** True when the store recorded this sale but one of its card payments was not captured, or may not have been
 * (`payment_capture_failed` / `payment_capture_uncertain`, #1741): the sale is not paid, and a host must not print a
 * paid receipt for it. Only an applied answer counts; a warning `knownWarnings` drops does not. */
export function captureNotPaid(order: PosOrder): boolean {
  return [...captureStates(order).values()].some(({ state }) => state !== 'captured');
}
