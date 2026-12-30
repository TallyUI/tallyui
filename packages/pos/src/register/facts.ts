/**
 * Register facts (ADR-032): a closed vocabulary of human register actions, logged through
 * TallyUI's own logger. Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c`
 * `audit.ts`, `RegisterFact` and `recordRegisterFact` only — `useRegisterActor` is React and
 * belongs to job c, and so do the outbox/bridge-diagnostic facts (`outbox-approval-refused`,
 * `outbox-request-failed`, `movement-retry-requested`, `movement-accepted`, `session-adopted`,
 * `session-pruned`, `binding-changed`, `binding-removed`, `directory-unavailable`,
 * `bridge-cycle-failed`): a2 has no outbox or hardware-bridge concept yet to attach them to.
 *
 * Neutral changes from the WCPOS source: WCPOS's `mintUuid` (`register-document.ts`) becomes
 * a2's own; a person id (`approvedBy`) is a2's string id, not WCPOS's numeric one; money fields
 * are a2's integer minor units, matching `CashMovement.amountMinor` and `Closure.counted`/
 * `variance`.
 *
 * TallyUI's own addition (registers c1a): `late-sale`, a sale whose money was taken but whose
 * session refused the stamp (ADR-032 amendment "Late sale"). Its `sessionId` is the session it
 * tried, and its durable subject is the order.
 * TallyUI addition (U3 (b)): `sale-autosave-failed` warns when a live sale draft could not be updated.
 * TallyUI addition (U3 (b)): `sale-restored` records the outcome for a live draft found after restart.
 * 'payment-released' records a manager releasing a card payment without a provider answer, before the leg is voided.
 * TallyUI addition (U3 (c)): 'restart-leg-released' records a cashier releasing a restored card payment the till could not check, written before the leg is voided.
 * 'restart-leg-reversed-after-close' records a declined re-check before voiding a card payment counted on a closed session.
 * 'restart-leg-amount-changed' records the till and store amounts before changing a restored payment.
 * TallyUI addition (ADR-039, #3250): `refund-released` records a manager releasing a refund the store gave no usable answer for,
 * written before the refund's record changes. `sessionId` is the open session, `refundSessionId` the refund's own.
 * TallyUI addition (#3570): `opening-clock-accepted` records a session opened past a question about the device's clock, with the times the cashier was shown.
 */
import { createLogger } from '../logging';
import { mintUuid } from './register-document';
import type { OpeningClockQuestion } from './opening-clock';
import type { CashMovement, Closure, RegisterSession } from './schemas';

/** The register-session logging scope; the app attaches its own sinks (console, remote, toast). */
export const registerFactsLogger = createLogger('register-session');

const attempt = () => ({ operationId: mintUuid().replace(/-/g, '') });

export type Actor = { id: string; name: string };
type Pair = { sessionId: string | undefined; registerId: string | null | undefined };
type Human = Pair & { actor: Actor };
type Movement = Pair & { movementId: string; movementType: CashMovement['type']; amount: number };

type SimpleKind = 'counting-started' | 'counting-abandoned' | 'approval-refused' | 'x-report-dispatched' | 'drawer-dispatched';
export type RegisterFact =
  | (Human & { kind: 'session-opened'; amount: number; variance: RegisterSession['opening_variance_minor'] })
  | (Human & OpeningClockQuestion & { kind: 'opening-clock-accepted' })
  | (Human & { kind: SimpleKind })
  | (Human & { kind: 'session-closed'; closureId: string } & Pick<Closure, 'number' | 'counted' | 'variance'>)
  | (Human & Movement & { kind: 'movement-recorded' })
  | (Human & Movement & { kind: 'movement-voided'; voids: string })
  | (Human & { kind: 'approval-granted'; approvedBy: string | null })
  | (Human & { kind: 'variance-over-threshold'; variance: number; threshold: number | undefined })
  | (Pair & { kind: 'sale-autosave-failed'; orderId: string; error: string })
  | (Pair & { kind: 'sale-restored'; orderId: string; outcome: 'restored' | 'unfinished' | 'stored' })
  | (Pair & { kind: 'restart-leg-amount-changed'; orderId: string; legId: string; oldAmountMinor: number; serverAmountMinor: number; currency: string; legSessionId: string | undefined; actor: Actor })
  | (Pair & { kind: 'payment-released'; orderId: string; legId: string; amountMinor: number; currency: string; legStatus: 'pending' | 'authorized';
    check: 'not_possible' | 'not_settled'; reason: string; paymentIntentId?: string; legSessionId: string | undefined; actor: Actor; cashierRef?: string })
  | (Pair & { kind: 'restart-leg-released'; orderId: string; legId: string; amountMinor: number; currency: string; legSessionId: string | undefined; actor: Actor; legStatus?: 'captured'; tillAmountMinor?: number; serverAmountMinor?: number; paymentIntentId?: string })
  | (Pair & { kind: 'restart-leg-reversed-after-close'; orderId: string; legId: string; amountMinor: number; currency: string; legSessionId: string; actor: Actor })
  | (Pair & { kind: 'refund-released'; refundId: string; commandId: string; orderId: string; amountMinor: number; currency?: string; reason: string; storeReason?: string; refundSessionId?: string; actor: Actor })
  | (Pair & { kind: 'late-sale'; orderId: string; actor?: Actor });

/** A human action without its own durable record gets a fresh attempt id; a durable action (a
 * session, a movement or a late sale's order) uses the stable id of its subject. */
function identity(fact: RegisterFact): { operationId: string } {
  switch (fact.kind) {
    case 'session-opened':
      return { operationId: fact.sessionId?.replace(/-/g, '') ?? '' };
    case 'session-closed':
      return { operationId: fact.closureId.replace(/-/g, '') };
    case 'movement-recorded':
    case 'movement-voided':
      return { operationId: fact.movementId.replace(/-/g, '') };
    case 'late-sale':
      return { operationId: fact.orderId.replace(/-/g, '') };
    case 'refund-released':
      return { operationId: fact.refundId.replace(/-/g, '') };
    case 'payment-released':
    case 'restart-leg-released':
    case 'restart-leg-reversed-after-close':
      return { operationId: fact.legId.replace(/-/g, '') };
    default:
      return attempt();
  }
}

export function recordRegisterFact(fact: RegisterFact): void {
  const terminal = identity(fact);
  const pair = { sessionId: fact.sessionId, registerId: fact.registerId };
  const cashier = 'actor' in fact ? { actor: fact.actor } : undefined;
  const emit = (
    message: string,
    type: string,
    context: Record<string, unknown> = {},
    level: 'info' | 'warn' = 'info',
  ) => registerFactsLogger[level](message, { ...cashier, terminal, context: { type, ...pair, ...context } },
    // The cashier also rides on the entry itself, so a Logs screen's Actions preset finds it (#656).
    cashier);
  switch (fact.kind) {
    case 'restart-leg-reversed-after-close': {
      const { orderId, legId, amountMinor, currency, legSessionId } = fact;
      return emit('Card payment counted on a closed session was declined on re-check', 'register.restart-leg-reversed-after-close', { orderId, legId, amountMinor, currency, legSessionId }, 'warn');
    }
    case 'restart-leg-amount-changed': {
      const { orderId, legId, oldAmountMinor, serverAmountMinor, currency, legSessionId } = fact;
      return emit('Card payment amount changed to the store amount after restart', 'register.restart-leg-amount-changed', { orderId, legId, oldAmountMinor, serverAmountMinor, currency, legSessionId }, 'warn');
    }
    case 'payment-released': {
      const { orderId, legId, amountMinor, currency, legStatus, check, reason, paymentIntentId, legSessionId, cashierRef } = fact;
      const message = 'Card payment released by a manager without an answer from the provider';
      return emit(paymentIntentId?.trim() ? message : message + '. It had no payment reference: check the money with the provider by hand',
        'register.payment-released', { orderId, legId, amountMinor, currency, legStatus, check, reason, legSessionId,
          ...(paymentIntentId?.trim() && { paymentIntentId }), ...(cashierRef && { cashierRef }) }, 'warn');
    }
    case 'restart-leg-released': {
      const { orderId, legId, amountMinor, currency, legSessionId, legStatus, tillAmountMinor, serverAmountMinor, paymentIntentId } = fact;
      return emit('Unchecked card payment released after restart', 'register.restart-leg-released', { orderId, legId, amountMinor, currency, legSessionId,
        ...(legStatus !== undefined && { legStatus }), ...(tillAmountMinor !== undefined && { tillAmountMinor }),
        ...(serverAmountMinor !== undefined && { serverAmountMinor }), ...(paymentIntentId !== undefined && { paymentIntentId }) }, 'warn');
    }
    case 'refund-released': {
      const { refundId, commandId, orderId, amountMinor, currency, reason, storeReason, refundSessionId } = fact;
      return emit('Refund released by a manager without an answer from the store', 'register.refund-released', { refundId, commandId, orderId, amountMinor,
        ...(currency !== undefined && { currency }), reason, ...(storeReason !== undefined && { storeReason }),
        ...(refundSessionId !== undefined && { refundSessionId }) }, 'warn');
    }
    case 'sale-restored':
      return emit('Sale restored after restart', 'register.sale-restored', { orderId: fact.orderId, outcome: fact.outcome });
    case 'sale-autosave-failed':
      return emit('Sale autosave failed', 'register.sale-autosave-failed', { orderId: fact.orderId, error: fact.error }, 'warn');
    case 'session-opened':
      return emit('Register session opened', 'register.session-opened', { amount: fact.amount, variance: fact.variance });
    case 'opening-clock-accepted':
      return emit('Register opened although its clock looked wrong', 'register.opening-clock-accepted',
        { shown: fact.shown, compared: fact.compared, comparedWith: fact.comparedWith }, 'warn');
    case 'counting-started':
      return emit('Register session counting started', 'register.counting-started');
    case 'counting-abandoned':
      return emit('Register session counting abandoned', 'register.counting-abandoned');
    case 'session-closed':
      return emit('Register session closed', 'register.session-closed', {
        closureId: fact.closureId, number: fact.number, counted: fact.counted, variance: fact.variance,
      });
    case 'movement-recorded':
      // No-sale is the cashier action, independent of drawer dispatch, and makes no cash claim.
      if (fact.movementType === 'no_sale')
        return emit('Register no-sale recorded', 'register.no-sale-recorded', { movementId: fact.movementId });
      return emit('Register cash movement recorded', 'register.movement-recorded', {
        movementId: fact.movementId, movementType: fact.movementType, amount: fact.amount,
      });
    case 'movement-voided':
      return emit('Register cash movement voided', 'register.movement-voided', {
        movementId: fact.movementId, movementType: fact.movementType, amount: fact.amount, voids: fact.voids,
      });
    case 'approval-granted':
      return emit('Register session approval granted', 'register.approval-granted', { approvedBy: fact.approvedBy });
    case 'approval-refused':
      return emit('Register session approval refused', 'register.approval-refused', {}, 'warn');
    case 'variance-over-threshold':
      return emit('Register count exceeds variance threshold', 'register.variance-over-threshold',
        { variance: fact.variance, threshold: fact.threshold }, 'warn');
    // These prove dispatch success, not that paper printed or a physical drawer opened.
    case 'x-report-dispatched':
      return emit('Register X-report print dispatched', 'register.x-report-printed');
    case 'drawer-dispatched':
      return emit('Register drawer kick dispatched', 'register.drawer-opened');
    // The money was taken, so the sale is kept and queued, outside every closure.
    case 'late-sale':
      return emit('Register late sale kept outside its session', 'register.late-sale', { orderId: fact.orderId }, 'warn');
  }
}
