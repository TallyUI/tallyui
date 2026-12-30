import type { RxCollection } from 'rxdb';
import type { PosOrder } from '../pos-order/types';
import { RegisterSessionClosedError, RegisterSessionRequiredError } from '../register/session-store';
import { readFresh } from '../rxdb';
import { EARLIER_CASH_NO_SESSION, EARLIER_CASH_OTHER_REGISTER, EARLIER_CASH_STILL_OPEN, EARLIER_CASH_UNPROVEN, type EarlierCash } from '../sale/earlier-cash';
import { cashToReturnMinor } from '../tender/cash-to-return';
import { outsideSessionLegs, parkedCurrency, parkedTakenLegs, savedDraft, type ParkedCashAnswer } from './order-drafts';
import { heldByStoredOrder } from './own-payments';
import type { Order, Payment } from './types';

export const PARKED_SALE_GONE = "This parked sale was resumed or removed while it was being discarded, so it was not discarded. If its cash was given back, cancel that payment on the resumed sale, or refund the order if the sale was finished.";
export const PARKED_CASH_PARTLY = "Part of this sale's cash is now recorded as given back, but the rest could not be recorded, so the parked sale was not discarded. Don't hand out the rest. Answer again for it.";
export const PARKED_CASH_ALREADY_RECORDED = "Giving back this sale's cash is already recorded, but the sale was not discarded. Don't hand out the cash again. If the sale is still in this list in a minute, discard it again. If it was finished as an order, don't refund that cash: ask a manager to check the order first.";
export const PARKED_CASH_ANSWER_NEEDED = "Say first whether the cash on this parked sale was given back. It was not discarded.";
export const PARKED_CASH_CHANGED = "The cash on this parked sale changed since the question was asked, so it was not discarded. Check it and answer again.";
export const PARKED_CASH_UNKNOWN_SESSION = "This till doesn't know the session that took this cash, so giving it back can't be recorded, and the parked sale was not discarded. Don't hand out the cash. Keep it and say so here, or resume the sale, finish it and refund it.";
export const PARKED_CASH_CLOSING = "This till doesn't have the close of the session that took this cash yet, so giving it back can't be recorded, and the parked sale was not discarded. Don't hand out the cash. Try again in a moment.";
export const PARKED_CASH_NOT_RECORDED = "Giving the cash back could not be recorded, so the parked sale was not discarded. Don't hand out the cash. Try again.";

export type ParkedCashOptions = { earlierCash: EarlierCash & { holdClose: <T>(run: () => Promise<T>) => Promise<T> }; orders: RxCollection<PosOrder>; currency: string };
export type ParkedCashQuestion = { amountMinor: number; alreadyGivenBackMinor: number };

export async function classifyCash(id: string, data: string, options?: ParkedCashOptions) {
  if (!options || options.earlierCash.sessionsOff() || parkedCurrency(data)?.toUpperCase() !== options.currency.toUpperCase()) return;
  // Cash taken with no session is asked about too, where the app can tell whether a closing report named it (#3517).
  const outside = options.earlierCash.noSessionCash ? parkedTakenLegs(data, outsideSessionLegs).filter(leg => typeof leg.sessionId !== 'string') : [];
  const asked = [...parkedTakenLegs(data), ...outside].filter(leg => leg.method === 'cash' && !leg.locked);
  if (!asked.length) return;
  const saved = savedDraft(data) as Order;
  const stored = await readFresh(options.orders, { selector: { saleId: id } }).catch(() => { throw new Error(EARLIER_CASH_UNPROVEN); });
  const due: { leg: Payment; amountMinor: number }[] = [];
  const returned = new Set<string>();
  let amountMinor = 0, alreadyGivenBackMinor = 0;
  for (const leg of asked) {
    if (stored.some(order => heldByStoredOrder(leg, order.payments))) continue;
    const amount = cashToReturnMinor(saved, leg);
    let givenBack: boolean;
    try { givenBack = await options.earlierCash.earlierCashReturned(leg.id); }
    catch (error) { throw new Error(error instanceof RegisterSessionRequiredError ? EARLIER_CASH_NO_SESSION : EARLIER_CASH_UNPROVEN); }
    if (givenBack) {
      returned.add(leg.id);
      alreadyGivenBackMinor += amount;
    } else {
      due.push({ leg, amountMinor: amount });
      amountMinor += amount;
    }
  }
  const question = amountMinor > 0 || alreadyGivenBackMinor > 0 ? { amountMinor, alreadyGivenBackMinor } : null;
  return { question, due, returned, alreadyGivenBackMinor };
}

const refusals = {
  sale_finished: PARKED_CASH_CHANGED, still_open: EARLIER_CASH_STILL_OPEN, unknown_session: PARKED_CASH_UNKNOWN_SESSION,
  closing: PARKED_CASH_CLOSING, unproven: EARLIER_CASH_UNPROVEN, other_register: EARLIER_CASH_OTHER_REGISTER,
};

export async function approveCash(id: string, data: string, options?: ParkedCashOptions, cash?: ParkedCashAnswer) {
  const classified = await classifyCash(id, data, options);
  if (!classified?.question?.amountMinor) {
    if (cash !== undefined && !options) throw new TypeError('Discard cash needs cash options');
    if (cash !== undefined) throw new Error(PARKED_CASH_CHANGED);
    if (!classified) return;
    return { recorded: classified.alreadyGivenBackMinor > 0, voided: classified.returned, cash: classified.returned.size ? { givenBackMinor: classified.alreadyGivenBackMinor, keptMinor: 0 } : undefined };
  }
  if (cash === undefined) throw new Error(PARKED_CASH_ANSWER_NEEDED);
  const { answer } = cash;
  if (answer !== 'given_back' && answer !== 'kept') throw new TypeError('Invalid discard cash answer');
  const { question: { amountMinor, alreadyGivenBackMinor }, returned, due } = classified;
  if (cash.amountMinor !== amountMinor) throw new Error(PARKED_CASH_CHANGED);
  let recorded = false;
  if (answer === 'given_back') {
    for (const { leg, amountMinor } of due) {
      returned.add(leg.id);
      if (amountMinor <= 0) continue;
      let outcome: Awaited<ReturnType<EarlierCash['returnEarlierCash']>>;
      try {
        outcome = await options!.earlierCash.returnEarlierCash({
          saleId: id, paymentId: leg.id, takenIn: leg.sessionId, noSessionRegisterId: leg.noSessionRegisterId, takenAt: leg.takenAt, amountMinor,
          reason: `Cash given back, parked sale discarded, sale ${id}`.slice(0, 500),
        });
      } catch (error) {
        if (recorded) throw new Error(PARKED_CASH_PARTLY);
        throw new Error(error instanceof RegisterSessionRequiredError || error instanceof RegisterSessionClosedError
          ? EARLIER_CASH_NO_SESSION : PARKED_CASH_NOT_RECORDED);
      }
      if (outcome === 'recorded') recorded = true;
      else if (outcome !== 'same_session' && outcome !== 'nothing_to_record') throw new Error(recorded ? PARKED_CASH_PARTLY : refusals[outcome]);
    }
  }
  const keptMinor = answer === 'kept' ? amountMinor : 0;
  return { recorded: recorded || alreadyGivenBackMinor > 0, voided: returned, cash: { givenBackMinor: alreadyGivenBackMinor + amountMinor - keptMinor, keptMinor } };
}

const discards = new Map<string, Promise<void>>();

export async function inDiscardOrder(id: string, discard: () => Promise<void>) {
  const previous = discards.get(id) ?? Promise.resolve();
  const next = previous.then(discard, discard);
  discards.set(id, next);
  try { await next; }
  finally { if (discards.get(id) === next) discards.delete(id); }
}
