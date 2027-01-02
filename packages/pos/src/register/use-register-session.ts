/**
 * `useRegisterSession`: the till's register session as React state, and its actions (ADR-032).
 * Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `use-register-session.ts`.
 *
 * Neutral changes: the app supplies every input, as with the order outbox (no context, no
 * WooCommerce store document, no engine query). A session's sales are the `pos_orders` whose
 * `sessionId` is its id, and its expected figures and sales count are derived locally from them
 * and its movements. Nothing is sent to any server. Money is integer minor units.
 *
 * Not ported (registers job c2 owns the server side; TallyUI has no refund model yet):
 * - `retryMovement` and `refusedMovements`: there's no outbox to refuse a movement (c2).
 * - Refund parents and the close-time wait: a refund's record is the app's optional `refunds` collection, and one still pending at close is listed on the Z instead (ADR-080 amendment 1).
 * - Anchor invalidation, `server_expected` and `server_sales_count`: no server figures (c2).
 * - `unsyncedCount` and the `sync_status` filters: nothing is sent (c2).
 * - The binding (`useRegisterBinding`): an app input. `blind` is an app input too: `useCashier(...).blind`.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { combineLatest, map, of, switchMap } from 'rxjs';
import type { MangoQuery, RxCollection } from 'rxdb';
import { neutralFailureClass, type RegisterHeldPayment, type RegisterInfo, type RegisterSessionAlreadyOpenData, type ServerCapabilities, type StoreClock } from '@tallyui/core';
import { CLOSURE_HOLDING_REJECTIONS, closureSending } from '../outbox/register-outbox';
import { safeErrorString } from '../outbox/safe-error';
import type { CashRounding, Payment } from '../order/types';
import { bookHeldOrderPay, heldOrderPayCashMinor, isHeldOrderPay } from '../order-pay/apply-record';
import type { PosOrder } from '../pos-order/types';
import { adminRejectedOrderIds } from '../pos-order/admin-rejected';
import { replacedOrderIds } from '../pos-order/reopened';
import { drawerCountedPayments, saleFigures, zCountedPayments } from '../pos-order/till-payments';
import type { PosRefund, PosRefundCollection } from '../refund/pos-refund';
import { readFresh, watchFresh } from '../rxdb';
import { completionHoldsSession } from '../sale/mounted-sales';
import { carryUncheckedCards } from './carry-to-check';
import { isCashReturnId } from './cash-return-id';
import { closingByRegister, entryOf, holdClose, isRegisterClosing, notifyClosing, setEntry, subscribeClosing, waitForHolds, type ByRegister } from './closing';
import { closureFigures } from './closure-figures';
import { closureRefunds, paymentMethodTotals } from './closure-payment-methods';
import { countEachSaleOnce, deriveDrawerTerms, deriveExpected, heldPaymentsOf, ledgerPaymentIds, liveLedgerRows, pagePaymentRows, parkedLedgerRows, paymentLedgerRows, refundOwedRows, refundsOfStandingSales, soldWithoutSession, terminalRefundsOwedRows, toCheckLedgerRows } from './expected';
import { recordRegisterFact, registerFactsLogger, type Actor } from './facts';
import { judgeOpeningClock, lastUseOf, readStoreClockInTime, type OpeningClockQuestion } from './opening-clock';
import { refundedOrderSelector, splitPageRefunds } from './page-refunds';
import { closeNeedsApproval, closureVariance } from './register-count.helpers';
import {
  abandonSession, adoptRegisterResults, adoptStoreTotals, closureApprovalStatus, isLiveAtStore, reapproveClosure, takeOverSession, type ClosureApprovalStatus,
} from './register-adoption';
import { reconcileRegisterCommands, registerCommandsLogger, sendableHeldPayments, sendableRefundIds, type RegisterCommand, type RegisterCommandCollection } from './register-commands';
import { mintUuid, observeRegister$, readRegister, RegisterOtherCurrencyError, type RegisterBucket, type RegisterDocument, type RegisterHost } from './register-document';
import type { CashMovement, Closure, RegisterSession } from './schemas';
import { sessionMoney, visitingOrders } from './visiting-orders';
import * as store from './session-store';
import { unlistedRefunds, type UnlistedRefund } from './unlisted-refunds';
import { RegisterSessionRequiredError, type CashMovementCollection, type ClosureCollection, type RegisterSessionCollection } from './session-store';

/** A sale is at tender, so the till can't count or close under it. Its message can be shown to a cashier as it is. */
export class RegisterTenderInProgressError extends Error {
  constructor() {
    super('Finish or cancel the sale in progress first.');
    this.name = 'RegisterTenderInProgressError';
  }
}

/** The live sale is still saving (or its save failed and was not retried), or a till that left the screen is still saving a sale of this session, so the till can't count or close under it. Its message can be shown to a cashier as it is. */
export class RegisterSaleSavingError extends Error {
  constructor() {
    super('A sale has not been saved yet. It may no longer be on the screen. Wait a minute, then try again. If it is still on the screen, press Continue or retry it first.');
    this.name = 'RegisterSaleSavingError';
  }
}

/** The register already has an `open` or `counting` session, or an open is in flight. Its message can be shown to a cashier as it is. */
export class RegisterSessionAlreadyOpenError extends Error {
  constructor() {
    super('This register already has an open session.');
    this.name = 'RegisterSessionAlreadyOpenError';
  }
}

export class RegisterLateRefundsChangedError extends Error {
  constructor() {
    super('Some refunds of an earlier session changed. Answer for them again.');
    this.name = 'RegisterLateRefundsChangedError';
  }
}

export class RegisterHeldCashChangedError extends Error {
  constructor() {
    super('The cash taken before this session opened has changed. Count the drawer again.');
    this.name = 'RegisterHeldCashChangedError';
  }
}

/** An earlier session's close didn't finish (its closure is unwritten or unapplied); close it first. Its message can be shown to a cashier as it is. */
export class RegisterCloseIncompleteError extends Error {
  constructor() {
    super('Finish closing the previous session first.');
    this.name = 'RegisterCloseIncompleteError';
  }
}

/** The count is over `varianceThreshold` and the close carries no `approvedBy`. Its message is `RegisterCount`'s refusal copy, so it can be shown to a cashier as it is. */
export class RegisterApprovalRequiredError extends Error {
  constructor() {
    super('Manager approval needed. Ask a manager to approve, or count again.');
    this.name = 'RegisterApprovalRequiredError';
  }
}

// Module-wide, so two hook instances for one register can't both open in one database.
const openingByRegister: ByRegister<Promise<unknown>> = new Map();
// Closures whose `session-closed` fact is logged, so a double-tapped close logs it once.
const closedFacts = new Set<string>();

export interface UseRegisterSessionOptions {
  /** The session's currency. A parked sale in another currency stays off the tender sums (16 Dec ruling), and such a page sale stays held. */
  currency?: string;
  /** `register_sessions`, created with `addRegisterSessionCollection`; `null` while it opens. */
  sessions: RegisterSessionCollection | null;
  /** `cash_movements`; `null` while it opens. */
  movements: CashMovementCollection | null;
  /** `pos_refunds` (`await addPosRefundCollection(db)`); `null` while it opens. Leave it out when the app takes no refunds (ADR-080 amendment 1). */
  refunds?: PosRefundCollection | null;
  /** `closures`; `null` while it opens. */
  closures: ClosureCollection | null;
  /** `register_commands`, created with `registerCommandCollection()`; `null` while it opens. */
  commands?: RegisterCommandCollection | null;
  capabilities?: ServerCapabilities;
  /** The till's name from the app's settings, sent on a register v2 open; the app supplies its platform fallback. */
  deviceName?: string | null;
  /** `pos_orders`: a session's sales are those whose `sessionId` is its id. */
  orders: RxCollection<PosOrder> | null;
  /**
   * Required (S3): `order_drafts`, the sale's own, so a parked sale's taken legs count in the session that took them;
   * `null` when the app never parks a sale. Left out, that cash would be missing from the session's Z.
   */
  drafts: RxCollection | null;
  /**
   * Required (S3): the live sale's taken legs, read when the figures are derived, so a leg still in the cart (after
   * `cancelTender`, say) counts on its session's Z; `null` when the app has no live sale. A getter, because the app
   * creates the register before the sale (the sale takes `register.saleSession`). The usual wiring is a ref:
   * ```ts
   * const saleRef = useRef<ReturnType<typeof useSale> | null>(null)
   * const register = useRegisterSession({ …, liveSale: () => saleRef.current?.registerView() ?? { takenLegs: [], saving: false } })
   * const sale = useSale(…)
   * saleRef.current = sale
   * ```
   * `saleId` (the live sale's id) lets the figures count a sale once when its draft or stored order is also present.
   * `outsideSessionLegs` (its payments taken with no session known) are only named on the closing report; they are in no figure.
   */
  liveSale: (() => { takenLegs: readonly Payment[]; outsideSessionLegs?: readonly Payment[]; saving: boolean; cashRoundings?: readonly CashRounding[]; saleId?: string }) | null;
  /** The register document's host, for the closure number and perpetual totals (`writeClosure`); `null` while it opens. */
  register: RegisterHost | null;
  /** The app's neutral store key (see `bindRegister`). */
  storeKey: string;
  /** The register (drawer) this till is bound to, or `null` when it isn't bound. */
  registerId: string | null;
  /**
   * The bound register's row from the app's last `listRegisters`; leave it out when the app does not know it (offline).
   * A row for another register is ignored. Its `currencyMismatch` refuses an opening (`registerRefused`) or is told
   * (`storeTotalsUnused`).
   */
  storeRegister?: RegisterInfo;
  /** The connector's `registerTotals`, asked in the background when `storeRegister` came without running totals (#3335). */
  readStoreTotals?: (registerId: string) => Promise<RegisterInfo['counters'] | undefined>;
  /** The connector's `storeClock`, asked when a register is opened, for at most 3 seconds. Without it the clock is only compared with the register's last use. */
  readStoreClock?: () => Promise<StoreClock | undefined>;
  /** The store uses register sessions; `false` turns everything off, as WCPOS's `sessionsOn`. */
  enabled: boolean;
  /** The signed-in cashier, for the facts and `opened_by`/`closed_by`. */
  actor: Actor;
  /** The store's IANA zone, or `'device'`: the business day a session opens on. */
  timezone: string;
  /** The app's version, stamped on the closure. */
  softwareVersion: string;
  /** A sale is at tender (`sale.stage.kind === 'tender'`): counting and closing refuse. */
  tenderInProgress: boolean;
  /** The count variance, in minor units, over which the app asks for approval. The store's `capabilities.registerApproval.thresholdMinor` wins over it (ADR-082). */
  varianceThreshold?: number;
  /** `'HH:mm'` on the device's clock. An open session is `overdue` once this time first passes after it opened:
   * one opened after the time is due at the same time the next day (WCPOS v2). */
  expectedCloseTime?: string;
  /** The cashier may not see expected figures while counting: pass `useCashier(connector, context).blind` (no `viewReports`). */
  blind?: boolean;
  /** The closure's register name, and a person id's display name. */
  labels?: { registerName?: string; resolveCashierName?: (id: string) => string };
}

type Reservation = RegisterBucket['closure_reservation'];
const unstamped = { selector: { sessionId: { $exists: false } } } as const;
/** The orders holding a payment of a session other than their own. */
const otherSessionQuery: MangoQuery<PosOrder> = { selector: { otherSessionTakenAt: { $gt: '' } }, index: 'otherSessionTakenAt' };

// Retry missing opening sales every 30 seconds so the live count catches up without a remount.
const PAGE_SALE_RETRY_MS = 30_000;
// Count every failed try for the session (opening, 30 second retries, close and variance reads). An app restart resets the count.
const PAGE_SALE_FAILURE_LIMIT = 5;
const pageSaleFailures = new Map<string, number>();

async function bookPageSales(
  orders: RxCollection<PosOrder>, sessions: RegisterSessionCollection, registerId: string, sessionId: string, currency?: string,
) {
  const stored = await store.readSession(sessions, sessionId);
  if (stored?.status !== 'open' && stored?.status !== 'counting') return { stored, stillHeld: false };
  const listed = stored.opening_held_order_ids ?? [];
  for (const sale of await readFresh(orders, unstamped)) {
    if (!isHeldOrderPay(sale, registerId)) continue;
    if (!listed.includes(sale.id)) {
      if (currency !== undefined && sale.currency.toUpperCase() !== currency.toUpperCase()) continue;
      if (heldOrderPayCashMinor([sale], registerId, currency) !== 0) continue;
    }
    try {
      const doc = await orders.findOne(sale.id).exec(true);
      await doc.incrementalModify((order) => bookHeldOrderPay(order, sessionId, sessions, registerId));
    } catch (error) {
      try {
        registerFactsLogger.error('Register page sale booking failed', {
          context: { type: 'register.booking-failed', registerId, orderId: sale.id, error: safeErrorString(error) },
        });
      } catch {
        // A failing sink must not fail the open.
      }
    }
  }
  const after = listed.length ? await orders.storageInstance.findDocumentsById([...listed], false) : [];
  const held = after.filter((order) => isHeldOrderPay(order, registerId));
  if (!held.length) {
    pageSaleFailures.delete(sessionId);
    return { stored, stillHeld: false };
  }
  const failures = (pageSaleFailures.get(sessionId) ?? 0) + 1;
  pageSaleFailures.set(sessionId, failures);
  const sales = failures >= PAGE_SALE_FAILURE_LIMIT ? held.map((sale) => ({
    saleId: sale.id, ...(sale.serverRefs?.orderId ? { storeOrderId: sale.serverRefs.orderId } : {}),
    amountMinor: zCountedPayments(sale).reduce((sum, leg) => sum + leg.amountMinor, 0),
    cashMinor: drawerCountedPayments(sale).filter((leg) => leg.method === 'cash').reduce((sum, leg) => sum + leg.amountMinor, 0),
    currency: sale.currency,
  })) : undefined;
  return { stored, stillHeld: true, sales };
}

type LeaveOut = readonly { saleId: string; amountMinor: number }[];

function pageSalesForClose({ stored, stillHeld, sales }: Awaited<ReturnType<typeof bookPageSales>>, leaveOut?: LeaveOut) {
  if (!stored) throw new RegisterSessionRequiredError();
  if (!stillHeld) return { stored, closedWithout: [] };
  if (!sales || leaveOut?.length !== sales.length || !sales.every(({ saleId, amountMinor }) =>
    leaveOut.some((entry) => entry.saleId === saleId && entry.amountMinor === amountMinor))) {
    throw new store.RegisterPageSaleNotBookedError(sales);
  }
  return { stored, closedWithout: sales.map((sale) => ({
    sale_id: sale.saleId, store_order_id: sale.storeOrderId ?? null,
    amount_minor: sale.amountMinor, cash_minor: sale.cashMinor, currency: sale.currency,
  })) };
}

type Snapshot = {
  unlistedRefunds?: UnlistedRefund[];
  retryId?: string;
  refundedOrders: PosOrder[];
  heldCashMinor: number;
  lastClosure: Closure | null;
  lastCountHeldCashMinor: number;
  refused: PosOrder[]; // Of every session.
  visiting: PosOrder[]; // Sold elsewhere, with a payment of this session.
  rows: RegisterSession[]; closureRows: Closure[]; reservation: Reservation;
  entries: CashMovement[]; sales: PosOrder[]; carried: PosOrder[]; refundRows: PosRefund[]; parked: { data?: unknown }[];
  everyClosure?: Closure[]; // Every register's; read only when a sale here has a payment sent without a session.
  /** The register's open and closure command rows (ADR-082 d4, d7, d9), and its refused rows of any type: pick by type or key. */
  commandRows: RegisterCommand[];
};

/** ADR-082 d7: a closure the store refused with either approval code, for the app's "Manager approval needed again" card. */
export interface ApprovalNeeded {
  closureId: string; sessionId: string;
  /** The variance to send to the approval route: the refusal's, else counted minus tillExpected from the row. */
  variance: Record<string, number>;
  refundIds?: string[];
  heldPayments?: RegisterHeldPayment[];
  code: 'register_approval_required' | 'register_approval_invalid';
  reason?: string;
  /** `isLiveAtStore` for the refused closure's session: the approval route can be used for it. */
  liveAtStore: boolean;
}

const isTenderMap = (value: unknown): value is Record<string, number> => typeof value === 'object' && value !== null
  && !Array.isArray(value) && Object.values(value).every((figure) => typeof figure === 'number');

/** The lowest-`seq` closure row refused with either approval code; the outbox holds every later closure behind it. */
function approvalNeededOf(commandRows: readonly RegisterCommand[], sessions: readonly RegisterSession[], contract?: number): ApprovalNeeded | null {
  const row = commandRows.filter((command) => command.type === 'register.closure.submit' && command.syncStatus === 'rejected'
    && CLOSURE_HOLDING_REJECTIONS.has(command.error?.code ?? '')).sort((a, b) => a.seq - b.seq)[0];
  if (!row) return null;
  const { closureId, sessionId, counted, tillExpected } = row.payload as { closureId: string; sessionId: string; counted?: unknown; tillExpected?: unknown };
  const data = row.error?.data;
  const at7 = (contract ?? 0) >= 7 && row.version >= 7;
  const refundIds = at7 ? sendableRefundIds(row.payload.refundIds) : undefined;
  const heldPayments = at7 ? sendableHeldPayments(row.payload.heldPayments) : undefined;
  return {
    ...(refundIds === undefined ? {} : { refundIds: [...refundIds] }),
    ...(heldPayments === undefined ? {} : { heldPayments: heldPayments.map(payment => ({ ...payment })) }),
    closureId, sessionId, code: row.error!.code as ApprovalNeeded['code'],
    variance: isTenderMap(data?.variance) ? data.variance
      : closureVariance(isTenderMap(counted) ? counted : {}, isTenderMap(tillExpected) ? tillExpected : {}),
    ...(typeof data?.reason === 'string' ? { reason: data.reason } : {}),
    liveAtStore: isLiveAtStore(sessions.find((session) => session.id === sessionId),
      commandRows.find((command) => command.key === `session.open:${sessionId}`)),
  };
}

const reservationOf = (register: RegisterDocument | null, storeKey: string, registerId: string) =>
  register?.stores[storeKey]?.registers?.[registerId]?.closure_reservation;

/** A closed session whose close didn't finish: its closure row was never written. */
const unwritten = (row: RegisterSession, closureRows: readonly { id: string }[]) =>
  row.status === 'closed' && row.closure_id === row.id && !closureRows.some((closure) => closure.id === row.id);

const latestClosure = (rows: Closure[]) => [...rows].sort((a, b) => b.closed_at.localeCompare(a.closed_at))[0] ?? null;

function lastCountFigures(closureRows: Closure[], waiting: readonly PosOrder[], registerId: string, currency?: string) {
  const lastClosure = latestClosure(closureRows);
  const leftOut = new Set(lastClosure ? closureFigures(lastClosure).heldOutSales.map((sale) => sale.saleId) : []);
  return {
    lastClosure,
    lastCountHeldCashMinor: heldOrderPayCashMinor(waiting.filter((sale) => leftOut.has(sale.id)), registerId, currency),
  };
}

/**
 * The session for this register: first the one an unapplied closure reservation names (its close
 * was interrupted after the number was reserved, perhaps after its row was written), so it can
 * finish; then the open or counting one; then a conflict one; then a closed one whose closure row was never written; null if any status is unknown.
 */
function currentSession(rows: RegisterSession[], closureRows: Closure[], reservation: Reservation) {
  if (rows.some((row) => !store.isKnownSessionStatus(row.status))) return null;
  return (reservation && !reservation.applied ? rows.find((row) => row.id === reservation.row.session_id) : undefined)
    ?? rows.find((row) => row.status === 'open' || row.status === 'counting')
    ?? rows.find((row) => row.status === 'conflict')
    ?? rows.find((row) => unwritten(row, closureRows))
    ?? null;
}

/** The closure's counted map, as `closeSession` hands it to `writeClosure`: cash is always present. */
const closedCount = (counted: Record<string, number>) => ({ ...counted, cash: counted.cash ?? 0 });
/** The store's match (ADR-082 d5): the same keys, and each the same figure. */
const sameVariance = (a: Record<string, number>, b: Record<string, number>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([method, value]) => a[method] === value);

/** WCPOS v2: the close time first due after the session opened, on the device's clock. A session opened
 * at or after the day's close time is due at that time the next day; once due, it stays due until closed. */
function closeDueAt(openedAtGmt: string, expectedCloseTime: string): number | null {
  const [hour, minute] = expectedCloseTime.split(':').map(Number);
  const opened = new Date(openedAtGmt);
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || Number.isNaN(opened.getTime())) return null;
  const due = new Date(opened.getFullYear(), opened.getMonth(), opened.getDate(), hour, minute);
  if (due.getTime() <= opened.getTime()) due.setDate(due.getDate() + 1);
  return due.getTime();
}

export function useRegisterSession(options: UseRegisterSessionOptions) {
  const { sessions, movements, closures, orders, register, storeKey, registerId, enabled, actor, timezone, tenderInProgress, expectedCloseTime, labels } = options;
  const { commands, refunds, drafts } = options;
  // ADR-082 d3: the store's threshold wins over the app's; the gate and RegisterCount use this one.
  const varianceThreshold = options.capabilities?.registerApproval?.thresholdMinor ?? options.varianceThreshold;
  const commandEnabled = (options.capabilities?.register ?? 0) >= 1;
  const canTakeOver = (options.capabilities?.register ?? 0) >= 2 && options.capabilities?.registerTakeOver !== false;
  const commandTarget = useMemo(() => enabled && commandEnabled && commands && sessions && movements && closures && register && registerId
    ? { commands, sessions, movements, closures, host: register, storeKey, registerId, registerContract: options.capabilities?.register, deviceName: options.deviceName } : null,
  [enabled, commandEnabled, commands, sessions, movements, closures, register, storeKey, registerId, options.capabilities?.register, options.deviceName]);
  const commandTargetRef = useRef(commandTarget);
  commandTargetRef.current = commandTarget;
  const reconcile = (row?: RegisterSession) => {
    const target = commandTargetRef.current;
    if (!target) return;
    void reconcileRegisterCommands({ ...target, observed: row ? [row] : undefined }).catch((error: unknown) => {
      try {
        registerCommandsLogger.error('Register command reconcile failed', { context: { registerId: target.registerId, error: safeErrorString(error) } });
      } catch {
        // A failing log sink must not affect a register action either.
      }
    });
  };
  useEffect(reconcile, [commandTarget]);
  useEffect(() => {
    if (!commandTarget) return;
    const subscription = commandTarget.commands.find({ selector: { registerId: commandTarget.registerId } }).$.subscribe(() => {
      void adoptRegisterResults(commandTarget);
    });
    return () => subscription.unsubscribe();
  }, [commandTarget]);
  const source = useMemo(() => {
    if (!enabled || !sessions || !movements || !closures || !orders || !registerId || !register || refunds === null) return null;
    return combineLatest([
      watchFresh(sessions, { selector: { register_id: registerId } }),
      watchFresh(closures, { selector: { register_id: registerId } }),
      observeRegister$(register).pipe(map((document) => reservationOf(document, storeKey, registerId))),
      commandTarget ? watchFresh(commandTarget.commands, { selector: {
        registerId, $or: [{ type: { $in: ['register.session.open', 'register.closure.submit'] } }, { syncStatus: 'rejected' }],
      } }) : of([] as RegisterCommand[]),
    ]).pipe(switchMap(([rows, closureRows, reservation, commandRows]) => {
      const current = currentSession(rows, closureRows, reservation);
      if (!current) {
        return combineLatest([
          watchFresh(orders, unstamped),
          refunds ? watchFresh(refunds, { selector: { registerId, status: 'applied' } }).pipe(switchMap((applied) =>
            applied.length ? combineLatest([
              watchFresh(orders, { selector: { $or: [{ syncStatus: 'rejected' }, ...refundedOrderSelector(applied).$or] } }),
              watchFresh(sessions, { selector: {} }),
              watchFresh(closures, { selector: {} }),
            ]).pipe(map(([known, allSessions, allClosures]) => unlistedRefunds({
              refunds: applied, orders: known, sessions: allSessions, closures: allClosures, registerId,
            })))
              : of([]))) : of([]),
        ]).pipe(map(([waiting, unlistedRefunds]): Snapshot => ({
          unlistedRefunds,
          rows, closureRows, reservation, entries: [], sales: [], carried: [], refundRows: [], refundedOrders: [], parked: [], refused: [], visiting: [], commandRows,
          heldCashMinor: heldOrderPayCashMinor(waiting, registerId, options.currency),
          ...lastCountFigures(closureRows, waiting, registerId, options.currency),
        })));
      }
      const lastClosure = latestClosure(closureRows);
      const listed = current.status === 'open' || current.status === 'counting' ? current.opening_held_order_ids : undefined;
      return combineLatest([
        watchFresh(movements, { selector: { session_id: current.id } }),
        watchFresh(orders, { selector: { sessionId: current.id } }).pipe(switchMap((sales) =>
          sales.some((order) => order.payments.some((payment) => payment.sentWithoutSession))
            ? watchFresh(closures, { selector: {} }).pipe(map((everyClosure) => ({ sales, everyClosure }))) : of({ sales, everyClosure: [] }))),
        watchFresh(orders, { selector: { toCheckSessionId: current.id } }),
        // Noted refunds keep their earlier counting session, so they contribute no live terms.
        (refunds ? watchFresh(refunds, { selector: { $or: [{ sessionId: current.id }, { appliedSessionId: current.id }, { 'lateAnswer.sessionId': current.id }] } }) : of([] as PosRefund[]))
          .pipe(switchMap((refundRows) => refundRows.length
            ? watchFresh(orders, { selector: refundedOrderSelector(refundRows) }).pipe(map((refundedOrders) => ({ refundRows, refundedOrders })))
            : of({ refundRows, refundedOrders: [] }))),
        drafts ? watchFresh(drafts, { selector: {} }) : of([]),
        watchFresh(orders, { selector: { syncStatus: 'rejected' } }),
        listed?.length ? watchFresh(orders, unstamped) : of([]),
        watchFresh(orders, otherSessionQuery),
      ]).pipe(map(([entries, saleData, carried, refundData, parked, refused, waiting, otherSession]) => ({
        rows, closureRows, reservation, entries, ...saleData, carried, ...refundData, parked, refused, visiting: visitingOrders(current.id, otherSession), commandRows, heldCashMinor: 0,
        lastClosure, lastCountHeldCashMinor: 0,
        retryId: listed && waiting.some((sale) => listed.includes(sale.id) && isHeldOrderPay(sale, registerId)) ? current.id : undefined,
      })));
    }));
  }, [enabled, sessions, movements, closures, orders, register, storeKey, registerId, commandTarget, refunds, drafts, options.currency]);
  // A latest-value ref: an `actions` object from an earlier render still sees the current flag.
  const tender = useRef(tenderInProgress);
  tender.current = tenderInProgress;
  // Whose guards this hook meets: `orders` can be null while it opens, and `sessions` lives in the same database (#3326).
  const database = orders?.database ?? sessions?.database;
  const closing = useSyncExternalStore(subscribeClosing, () => isRegisterClosing(registerId ?? '', database));
  const storeRow = options.storeRegister?.id === registerId ? options.storeRegister : undefined;
  // By register, as last seen: an `actions` object kept from before a register switch opens the register it was made for.
  const mismatches = useRef(new Map<string, RegisterInfo['currencyMismatch']>());
  if (storeRow) mismatches.current.set(storeRow.id, storeRow.currencyMismatch);
  const [observed, setObserved] = useState<{ source: typeof source; snapshot: Snapshot } | null>(null);
  const [failedSource, setFailedSource] = useState<typeof source>(null);
  useEffect(() => {
    if (!source) return;
    const subscription = source.subscribe({
      next: (snapshot) => setObserved({ source, snapshot }),
      error: (error) => {
        registerFactsLogger.error('Register session snapshot failed', { context: { type: 'register.snapshot-failed', registerId, error: safeErrorString(error) } });
        setFailedSource(source);
      },
    });
    return () => subscription.unsubscribe();
  }, [source, registerId]);
  // WCPOS re-evaluates `overdue` each minute.
  const [, setMinute] = useState(0);
  useEffect(() => {
    if (!enabled || !expectedCloseTime) return;
    const timer = setInterval(() => setMinute((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, [enabled, expectedCloseTime]);

  // Only an emission from the current source is trusted: a changed register or collection starts empty.
  const data = source && observed?.source === source ? observed.snapshot : null;

  const session = data ? currentSession(data.rows, data.closureRows, data.reservation) : null;
  // The store's running totals, asked at start, on another number, and after a session opened or closed. One run at a
  // time for a register; a request during it schedules one more. Nothing waits for them.
  const totals = useRef(new Map<string, (() => Promise<void>) | undefined>());
  const adoptTotals = (id: string, run: () => Promise<void>) => {
    const running = totals.current.has(id);
    totals.current.set(id, running ? run : undefined);
    if (running) return;
    void run().catch((error: unknown) => {
      registerFactsLogger.error('Register totals read failed', { context: { registerId: id, error: safeErrorString(error) } });
    }).finally(() => {
      const next = totals.current.get(id);
      totals.current.delete(id);
      if (next) adoptTotals(id, next);
    });
  };
  const settled = data !== null && !closing;
  const liveId = data?.rows.find((row) => row.status === 'open' || row.status === 'counting')?.id;
  const { readStoreTotals } = options;
  const withoutTotals = !!storeRow?.counters && !storeRow.currencyMismatch && storeRow.counters.perpetualSalesTotalMinor === undefined;
  const storeNumber = storeRow?.counters?.lastClosureNumber, readable = !!readStoreTotals;
  const askTotals = useRef(() => {});
  askTotals.current = () => {
    if (!storeRow || !readStoreTotals || !register || !sessions || !orders) return;
    adoptTotals(storeRow.id, () => adoptStoreTotals({ host: register, storeKey, row: storeRow, read: () => readStoreTotals(storeRow.id), sessions, orders,
      refunds: refunds ?? undefined }));
  };
  // Not on the row or the reader themselves: an app may make either anew on each render.
  useEffect(() => {
    if (settled && withoutTotals && readable) askTotals.current();
  }, [source, settled, withoutTotals, storeNumber, liveId, readable]);
  // The orphan-stamp sweep (`store.sweepOrphanStamps`): one run at a time, and a request during a
  // run schedules one more, which reads afresh (carrying `full` forward if any waiting call asked
  // for it). A failure is logged, never thrown into the UI.
  const sweeper = useRef<{
    running?: Promise<void>; queued?: Promise<void>; queuedFull?: boolean | 'start';
    target?: Parameters<typeof store.sweepOrphanStamps>[0] & { liveId?: string };
  }>({});
  sweeper.current.target = enabled && sessions && closures && orders && registerId && register
    ? { sessions, closures, orders, registerId, register, storeKey,
      liveId: session?.status === 'open' || session?.status === 'counting' ? session.id : undefined } : undefined;
  const sweep = (full: boolean | 'start' = false): Promise<void> => {
    const state = sweeper.current;
    if (state.running) {
      state.queuedFull = full === 'start' ? full : state.queuedFull || full;
      return (state.queued ??= state.running.then(() => {
        const runFull = state.queuedFull;
        state.queued = undefined;
        state.queuedFull = undefined;
        return sweep(runFull);
      }));
    }
    const target = state.target;
    if (!target) return Promise.resolve();
    const run = store.sweepOrphanStamps({ ...target, full: !!full }).then(async () => {
      if (target.liveId && full === 'start') {
        const { orders, sessions, registerId, liveId } = target;
        await bookPageSales(orders, sessions, registerId, liveId, options.currency);
      }
    }).catch((error: unknown) => {
      try {
        registerFactsLogger.error('Register orphan-stamp sweep failed', { context: { type: 'register.sweep-failed', registerId: target.registerId, error: String(error) } });
      } catch {
        // A failing sink must not throw into the UI either.
      }
    }).finally(() => { state.running = undefined; });
    return (state.running = run);
  };
  // On start (this source's first snapshot), it sweeps every closure, ignoring `swept_closure_ids`
  // (`full`): the once-per-start repair for an insert that raced a close or a server close made
  // while the app was closed. Later, on a closure it hasn't seen (such as one a sync writes) and
  // after `closeSession`'s own closure, it runs the bounded, fast-path sweep instead.
  const seen = useRef<{ source: typeof source; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!data) return;
    const ids = data.closureRows.map((row) => row.id);
    if (seen.current?.source !== source) {
      seen.current = { source, ids: new Set(ids) };
      void sweep('start');
    } else if (ids.some((id) => !seen.current!.ids.has(id))) {
      ids.forEach((id) => seen.current!.ids.add(id));
      void sweep();
    }
  }, [data, source]);
  const commandRows = data?.commandRows ?? [];
  const open = session ? commandRows.find((row) => row.key === `session.open:${session.id}`) : undefined;
  const refusal = open?.error?.data as RegisterSessionAlreadyOpenData | undefined;
  const conflict = session?.status !== 'conflict' || !commandTarget ? undefined
    : open?.syncStatus === 'pending' && typeof open.payload.supersedes === 'string'
      ? { sessionId: open.payload.supersedes, takingOver: true, canTakeOver }
      : open?.syncStatus === 'rejected' && refusal
        ? { sessionId: refusal.sessionId, openedAt: refusal.openedAt, openedBy: refusal.openedBy, deviceName: refusal.deviceName, takingOver: false, canTakeOver } : undefined;
  const entries = data?.entries ?? [];
  const sales = data?.sales ?? [];
  const replaced = replacedOrderIds(sales, data?.refused);
  const salesIds = new Set(sales.map((order) => order.id));
  // The orders this session's money is on, those sold elsewhere included, as in `writeClosure`.
  const { visiting, replaced: replacedMoney, money } = sessionMoney(session?.id ?? '', sales, data?.visiting ?? [], data?.refused);
  const retryId = data?.retryId;
  useEffect(() => {
    if (!retryId || !orders || !sessions || !registerId) return;
    const timer = setInterval(() => {
      void bookPageSales(orders, sessions, registerId, retryId, options.currency).catch((error: unknown) => {
        registerFactsLogger.error('Register page sale retry failed', { context: { registerId, error: safeErrorString(error) } });
      });
    }, PAGE_SALE_RETRY_MS);
    return () => clearInterval(timer);
  }, [source, retryId, orders, sessions, registerId, options.currency]);
  const carried = (data?.carried ?? []).filter((order) => !salesIds.has(order.id));
  const parked = data?.parked;
  const refundedOrders = data?.refundedOrders ?? [];
  const standing = refundsOfStandingSales(data?.refundRows ?? [], adminRejectedOrderIds(data?.refused ?? []), refundedOrders);
  // The drawer ledger's terms; their `expected` is `deriveExpected`'s own result for the same rows.
  const sale = options.liveSale?.();
  const countedSale = session && countEachSaleOnce({ sessionId: session.id, orders: [...sales, ...visiting], drafts: parked ?? [], liveSaleId: sale?.saving ? undefined : sale?.saleId,
    currency: options.currency,
    liveLegs: sale?.saving ? [] : sale?.takenLegs ?? [], liveRoundings: sale?.saving ? [] : sale?.cashRoundings ?? [] });
  const legRows = countedSale ? [...parkedLedgerRows(countedSale.drafts), ...liveLedgerRows(countedSale.liveLegs)] : [];
  const splitRefunds = splitPageRefunds(standing, refundedOrders);
  const known = [...new Map([...visiting, ...sales, ...carried].map((order) => [order.id, order])).values()];
  const replacedForChecks = replacedOrderIds(known, data?.refused); // As in `writeClosure`: for the cards to check only, the money uses `replacedMoney`.
  const boundOnZ = sales.filter((order) => !replaced.has(order.id));
  const pageRows = pagePaymentRows(money.filter((order) => salesIds.has(order.id)));
  const terms = session && countedSale
    ? deriveDrawerTerms({ owedRows: terminalRefundsOwedRows(known.filter((order) => !replacedMoney.has(order.id)))
      .concat(refundOwedRows(standing)),
      pageRows,
      toCheckRows: toCheckLedgerRows(known.filter((order) => !replacedForChecks.has(order.id))), session: { id: session.id, countedFloatMinor: session.counted_float_minor }, movements: entries, ledgerRowsBySession: [...paymentLedgerRows(money), ...legRows],
      ...splitRefunds, soldWithoutSessionMinor: [...soldWithoutSession(session.id, boundOnZ, ledgerPaymentIds(session.id, countedSale, money),
        data?.everyClosure ?? []).values()].reduce((sum, minor) => sum + minor, 0) })
    : null;
  const expected = terms ? terms.expected : {};
  const paymentMethods = session ? paymentMethodTotals({ sessionId: session.id, rows: [...paymentLedgerRows(money), ...legRows],
    pageRows, ...splitRefunds }) : {};
  const now = new Date();
  const dueAt = session?.status === 'open' && expectedCloseTime ? closeDueAt(session.opened_at_gmt, expectedCloseTime) : null;
  const overdue = dueAt !== null && now.getTime() > dueAt;

  const requireOpen = () => store.requireOpenSession(sessions ?? undefined, registerId, enabled);
  /** The conflict session to act on, read past the query cache; RegisterSessionRequiredError when there is none. */
  const freshConflict = async () => {
    if (!commandTarget) throw new RegisterSessionRequiredError();
    const target = commandTarget;
    const row = currentSession(await readFresh(target.sessions, { selector: { register_id: target.registerId } }),
      await readFresh(target.closures, { selector: { register_id: target.registerId } }),
      reservationOf(await readRegister(target.host), target.storeKey, target.registerId));
    if (row?.status !== 'conflict') throw new RegisterSessionRequiredError();
    return { target, sessionId: row.id };
  };
  // A non-null id means `sessions` was there to find it.
  const requireSaleSession = async () => {
    const id = await requireOpen();
    return id === null ? null : { id, sessions: sessions as RegisterSessionCollection };
  };
  const live = () => {
    if (!enabled || !sessions || !movements || !closures || !orders || !registerId || !register || refunds === null) throw new RegisterSessionRequiredError();
    return { sessions, movements, closures, orders, registerId, register, refunds, drafts, liveSale: options.liveSale };
  };
  const current = () => {
    if (!session) throw new RegisterSessionRequiredError();
    return session;
  };
  const parkedFresh = async () => { const { drafts } = live(); return drafts ? readFresh(drafts, { selector: {} }) : []; };
  // One read of the live sale: its taken legs and their rounding entries (#1281), both empty while it saves.
  const liveTaken = () => {
    const sale = live().liveSale?.();
    return { liveSaleId: sale?.saving ? undefined : sale?.saleId, liveLegs: sale?.saving ? [] : sale?.takenLegs ?? [], liveRoundings: sale?.saving ? [] : sale?.cashRoundings ?? [],
      liveOutsideLegs: sale?.saving ? [] : sale?.outsideSessionLegs };
  };
  // As `writeClosure` derives the Z's expected figures, from the same rows, past the query cache.
  const freshExpected = async (row: RegisterSession) => {
    const { movements, orders, refunds } = live();
    const sales = await readFresh(orders, { selector: { sessionId: row.id } });
    const refundRows = refunds ? await readFresh(refunds, { selector: { $or: [{ sessionId: row.id }, { appliedSessionId: row.id }, { 'lateAnswer.sessionId': row.id }] } }) : [];
    const refundedOrders = refundRows.length ? await readFresh(orders, { selector: refundedOrderSelector(refundRows) }) : [];
    const refused = await readFresh(orders, { selector: { syncStatus: 'rejected' } });
    const standing = refundRows.length ? refundsOfStandingSales(refundRows,
      adminRejectedOrderIds(refused), refundedOrders) : [];
    const { visiting, money } = sessionMoney(row.id, sales, await readFresh(orders, otherSessionQuery), refused);
    const countedSale = countEachSaleOnce({ sessionId: row.id, currency: options.currency, orders: [...sales, ...visiting], drafts: await parkedFresh(), ...liveTaken() });
    const split = splitPageRefunds(standing, refundedOrders);
    const expected = deriveExpected({
      session: { id: row.id, countedFloatMinor: row.counted_float_minor },
      movements: await readFresh(movements, { selector: { session_id: row.id } }),
      ledgerRowsBySession: [...paymentLedgerRows(money), ...parkedLedgerRows(countedSale.drafts), ...liveLedgerRows(countedSale.liveLegs)],
      refunds: split.refunds,
    });
    const at7 = (options.capabilities?.register ?? 0) >= 7;
    let refundIds: string[] | undefined;
    if (at7 && refunds) {
      const { countedRefunds, lateRefunds } = closureRefunds(split.refunds, split.pageRefundRows, row.id);
      refundIds = sendableRefundIds([...countedRefunds, ...lateRefunds].map(refund => refund.id));
    }
    const heldPayments = at7 ? sendableHeldPayments(heldPaymentsOf(row.id, countedSale, money)) : undefined;
    return { expected, refundIds, heldPayments };
  };
  const closureApprovalInput = async (counted: Record<string, number>, confirm?: { leaveOut?: LeaveOut }) => {
    const { orders, sessions, registerId } = live();
    const { stored } = pageSalesForClose(await bookPageSales(orders, sessions, registerId, current().id, options.currency), confirm?.leaveOut);
    const { expected, refundIds, heldPayments } = await freshExpected(stored);
    return { variance: closureVariance(closedCount(counted), expected),
      ...(refundIds === undefined ? {} : { refundIds }), ...(heldPayments === undefined ? {} : { heldPayments }) };
  };
  const refuseDuringTender = () => {
    if (tender.current) throw new RegisterTenderInProgressError();
    // With no session there is nothing to hold: the caller's own `current()` refuses.
    if (live().liveSale?.().saving || (session && completionHoldsSession(session.id))) throw new RegisterSaleSavingError();
  };
  const needsUpgrade = data?.rows.some((row) => !store.isKnownSessionStatus(row.status)) ?? false;
  const nameOf = (id: string | null | undefined) => !id ? '' : id === actor.id ? actor.name : labels?.resolveCashierName?.(id) ?? '';

  return {
    session,
    unlistedRefunds: data?.unlistedRefunds ?? [],
    heldCashMinor: data?.heldCashMinor ?? 0,
    /** Cash still held from sales left out of the last closure, in minor units. */
    lastCountHeldCashMinor: data?.lastCountHeldCashMinor ?? 0,
    /** The other till's live session, or the session this till is waiting to take over. Offer Take over only when `canTakeOver`. */
    conflict,
    /** This register's store has another currency and no session is live here: `openSession` refuses, so offer another register. */
    registerRefused: data !== null && session === null && !needsUpgrade && !closing && storeRow?.currencyMismatch === 'other',
    /** The currency of this register's store could not be told: its totals are not used, and this till counts its own. */
    storeTotalsUnused: storeRow?.currencyMismatch === 'unknown',
    /** Any unknown session status in the current snapshot means the register needs upgrade. */
    needsUpgrade,
    movements: entries,
    expected,
    /** `expected`'s drawer ledger, term by term with row counts (`deriveDrawerTerms`); `null` without a session. */
    terms,
    /**
     * Minor units: the payment lines the Z would freeze if the session closed now; `{}` without a session. Pass it to
     * `createClosureContext` (X report) and `handoverSlip`. Like `expected`, it is not hidden while `blind`.
     */
    paymentMethods,
    salesCount: sales.filter((order) => !replaced.has(order.id) && saleFigures(order).counts).length,
    overdue,
    /** A `closeSession` for this register is in flight, in any hook instance: the session can already be stored `closed` while its closure isn't written yet. */
    closing,
    lastClosure: data?.lastClosure ?? null,
    /** The store has not received `lastClosure`: `waiting` to be sent, or `refused` (itself, or held back behind a refused
     * command). `undefined` once the store has it, without a last closure, or when the store takes no register commands. */
    lastClosureSending: data?.lastClosure ? closureSending(data.lastClosure, commandRows, data.rows) : undefined,
    lastClosed: (data?.rows ?? []).filter((row) => row.status === 'closed')
      .sort((a, b) => (b.closed_at_gmt ?? '').localeCompare(a.closed_at_gmt ?? ''))[0] ?? null,
    varianceThreshold,
    /** ADR-082 d4: the store holds the current session (`isLiveAtStore`), so the app's approval route can be used. */
    liveAtStore: isLiveAtStore(session, open),
    /** ADR-082 d7: a closure the store refused with either approval code, or `null`; recover it with `actions.reapproveClosure`. */
    approvalNeeded: approvalNeededOf(commandRows, data?.rows ?? [], options.capabilities?.register),
    /** ADR-082 d9: each listed closure's approval status by closure id; show `unverified` beside the approver's name. */
    closureApprovalStatus: Object.fromEntries((data?.closureRows ?? []).map((closure) => [closure.id, closureApprovalStatus(closure,
      commandRows.find((row) => row.key === `closure.submit:${closure.id}`), options.capabilities)])) as Record<string, ClosureApprovalStatus>,
    enabled,
    /** The store's IANA zone, or `'device'`: the business day a session opens on. */
    timezone: options.timezone,
    /** True while an enabled, bound register waits for its first snapshot; ends if the snapshot fails (logged as `register.snapshot-failed`). */
    loading: !!enabled && !!registerId && data === null && !(source !== null && failedSource === source),
    blind: options.blind ?? false,
    /** Pass straight to useSale's `session` option: `complete()` then stamps through `stampSession`. */
    saleSession: session && sessions && (session.status === 'open' || session.status === 'counting') ? { id: session.id, sessions } : undefined,
    /** The open session's id, `null` when sessions are off, else `RegisterSessionRequiredError`. Call it when tender starts and before a card terminal captures. */
    requireOpen,
    /** `requireOpen()`, returning `{ id, sessions }`: pass it to useSale's `startTender`, which pins it (the rendered `saleSession` can lag). */
    requireSaleSession,
    actions: {
      holdClose: <T>(run: () => Promise<T>) => holdClose(registerId ?? '', database, run),
      takeOver: async () => {
        const { target, sessionId } = await freshConflict();
        await takeOverSession({ ...target, sessionId, registerContract: options.capabilities?.register,
          registerTakeOver: options.capabilities?.registerTakeOver });
      },
      chooseAnotherRegister: async () => {
        const { target, sessionId } = await freshConflict();
        await abandonSession({ ...target, sessionId });
      },
      /** ADR-082 d7: sends `approvalNeeded`'s closure again with a new proof and approver; `RegisterReapproveError` unless it is refused with either approval code at contract 3. */
      reapproveClosure: async (input: { closureId: string; approval: string; approvedBy: string }) => {
        if (!commandTarget) throw new RegisterSessionRequiredError();
        await reapproveClosure({ ...input, commands: commandTarget.commands, registerContract: options.capabilities?.register });
      },
      /**
       * Refuses with `RegisterSessionAlreadyOpenError` while the register has a live session or
       * another open is running (in any hook instance), and with `RegisterCloseIncompleteError`
       * while an earlier close hasn't finished: a new session would lock the till behind it.
       * An unknown stored status refuses with `RegisterNeedsUpgradeError`.
       * A register whose store has another currency refuses with `RegisterOtherCurrencyError`.
       * A conflict session refuses with `RegisterSessionConflictError`; superseded and abandoned sessions do not block.
       * A device clock that can't be right refuses with `RegisterClockRefusedError`; one that looks wrong with
       * `RegisterClockQuestionError`, which `acceptClock` answers for 10 minutes. Neither writes anything of the opening.
       */
      openSession: async (input: {
        expectedFloatMinor: number | null;
        countedFloatMinor: number;
        lateRefunds?: { refundId: string; cashMinor: number; answer: 'paid_out' | 'not_yet' }[];
        heldCashMinor?: number;
        /** The left-out cash used to calculate the expected float. If omitted, it is not checked. */
        lastCountHeldCashMinor?: number;
        /** The cashier confirmed a count below the held cash, so the float is zero. */
        acceptBelowHeld?: boolean;
        /** The cashier opens anyway: what the `RegisterClockQuestionError` showed. */
        acceptClock?: OpeningClockQuestion;
      }) => {
        // A double tap in one database: the second call sees the first's promise, set before its first await.
        const key = registerId ?? '';
        if (entryOf(openingByRegister, key, database)) throw new RegisterSessionAlreadyOpenError();
        const run = (async () => {
          const { sessions, closures, orders, registerId, register } = live();
          const refuseOtherCurrency = () => { if (mismatches.current.get(registerId) === 'other') throw new RegisterOtherCurrencyError(); };
          refuseOtherCurrency();
          // Swept before the wait below: a sweep that starts after it could be of another register.
          await sweep(true);
          // Asked before the reads below, so a session opened during the wait is still seen.
          const storeClock = await readStoreClockInTime(options.readStoreClock);
          // The storage, not the rendered snapshot or a cached query, which can lag a new write.
          const rows = await readFresh(sessions, { selector: { register_id: registerId } });
          if (rows.some((row) => !store.isKnownSessionStatus(row.status))) throw new store.RegisterNeedsUpgradeError();
          if (rows.some((row) => row.status === 'conflict')) throw new store.RegisterSessionConflictError(canTakeOver);
          if (rows.some((row) => row.status === 'open' || row.status === 'counting')) throw new RegisterSessionAlreadyOpenError();
          // Closure rows before the reservation: a close reserves, then inserts its row, then applies the
          // reservation, so a close landing between the two reads is still caught by one of them.
          const closureRows = await readFresh(closures, { selector: { register_id: registerId } });
          const reservation = reservationOf(await readRegister(register), storeKey, registerId);
          if ((reservation && !reservation.applied) || rows.some((row) => unwritten(row, closureRows))) {
            throw new RegisterCloseIncompleteError();
          }
          const waiting = await readFresh(orders, unstamped);
          const cashMinor = heldOrderPayCashMinor(waiting, registerId, options.currency);
          if (cashMinor !== (input.heldCashMinor ?? 0)) throw new RegisterHeldCashChangedError();
          if (input.lastCountHeldCashMinor !== undefined &&
              input.lastCountHeldCashMinor !== lastCountFigures(closureRows, waiting, registerId, options.currency).lastCountHeldCashMinor) {
            throw new RegisterHeldCashChangedError();
          }
          const { lateRefunds, acceptClock, ...opening } = input;
          // The store's held-cash guard, run before the clock is judged and before any answer is written.
          const refuseBelowHeld = () => {
            if (!Number.isSafeInteger(cashMinor) || cashMinor < 0 || (input.acceptBelowHeld
              ? !Number.isSafeInteger(input.countedFloatMinor) || input.countedFloatMinor < 0 : input.countedFloatMinor < cashMinor)) {
              throw new store.RegisterOpeningCountBelowHeldError();
            }
          };
          const judgeClock = () => judgeOpeningClock({ now: Date.now(), storeClock, lastUse: lastUseOf(rows, closureRows), accepted: acceptClock });
          let clock: OpeningClockQuestion | null;
          let id: string | undefined;
          if (lateRefunds !== undefined) {
            refuseBelowHeld();
            const applied = refunds ? await readFresh(refunds, { selector: { registerId, status: 'applied' } }) : [];
            const pending = unlistedRefunds({
              refunds: applied, registerId,
              orders: await readFresh(orders, { selector: { $or: [{ syncStatus: 'rejected' }, ...refundedOrderSelector(applied).$or] } }),
              sessions: await readFresh(sessions, { selector: {} }),
              closures: await readFresh(closures, { selector: {} }),
            });
            const answers = new Map(lateRefunds.map((entry) => [entry.refundId, entry]));
            const cash = pending.filter((row) => row.cashMinor > 0);
            if (answers.size !== lateRefunds.length || cash.length !== answers.size ||
                cash.some((row) => {
                  const entry = answers.get(row.refundId);
                  return !entry?.answer || entry.cashMinor !== row.cashMinor;
                })) {
              throw new RegisterLateRefundsChangedError();
            }
            refuseOtherCurrency(); // Again, right before the first write: the store's row may have changed during the reads.
            clock = judgeClock();
            id = mintUuid();
            const at = new Date().toISOString();
            // A crash or failed insert leaves answers for a missing session. The next opening finds them again.
            for (const { refundId } of pending) {
              const before = applied.find((refund) => refund.id === refundId)!;
              const answer = answers.get(refundId)?.answer ?? 'no_cash';
              const lateAnswer: PosRefund['lateAnswer'] = { sessionId: id, answer, by: actor.id, at };
              const doc = await refunds!.findOne(refundId).exec();
              if (!doc) throw new RegisterLateRefundsChangedError();
              await doc.incrementalModify((stored) => {
                const previous = before.lateAnswer, current = stored.lateAnswer;
                if (stored.status !== 'applied' || stored.appliedSessionId !== before.appliedSessionId ||
                    previous?.sessionId !== current?.sessionId || previous?.answer !== current?.answer ||
                    previous?.by !== current?.by || previous?.at !== current?.at) throw new RegisterLateRefundsChangedError();
                return { ...stored, lateAnswer, ...(answer === 'not_yet' ? { appliedSessionId: lateAnswer.sessionId } : {}) };
              });
            }
          } else {
            refuseOtherCurrency();
            refuseBelowHeld();
            clock = judgeClock();
          }
          const orderIds = waiting.filter((sale) => heldOrderPayCashMinor([sale], registerId, options.currency) > 0).map((sale) => sale.id);
          // One moment for both: at midnight a second clock read could fall on the next day.
          const openedAt = new Date().toISOString();
          const [year, month, day] = store.businessDayOf(openedAt, timezone).split('-').map(Number);
          const row = await store.openSession(sessions, {
            ...opening, id, held: { cashMinor, orderIds }, registerId, openedBy: actor.id, businessDay: { year, month, day }, openedAt, storeKey: options.storeKey,
            openingClock: clock && { by: actor.id, shown_at: clock.shown, compared_at: clock.compared, compared_with: clock.comparedWith },
          });
          await bookPageSales(orders, sessions, registerId, row.id, options.currency).catch((error: unknown) => {
            registerFactsLogger.error('Register page sale read failed', { context: { registerId, error: safeErrorString(error) } });
          });
          await carryUncheckedCards({ orders, closures, registerId, sessionId: row.id }).catch((error: unknown) => {
            registerFactsLogger.error('Register card carry failed', { context: { registerId, error: safeErrorString(error) } });
          });
          recordRegisterFact({
            kind: 'session-opened', actor, sessionId: row.id, registerId: row.register_id,
            amount: row.counted_float_minor, variance: row.opening_variance_minor,
          });
          if (clock) {
            const { shown, compared, comparedWith } = clock;
            recordRegisterFact({ kind: 'opening-clock-accepted', actor, sessionId: row.id, registerId: row.register_id, shown, compared, comparedWith });
          }
          return row;
        })();
        const remove = setEntry(openingByRegister, key, database, run);
        try {
          return await run;
        } finally {
          remove();
          reconcile();
        }
      },
      startCounting: async () => {
        let row: Awaited<ReturnType<typeof store.startCounting>> | undefined;
        try {
        refuseDuringTender();
        row = await store.startCounting(live().sessions, current().id);
        recordRegisterFact({ kind: 'counting-started', actor, sessionId: row.id, registerId: row.register_id });
        return row;
        } finally {
          reconcile(row?.toJSON());
        }
      },
      backToSelling: async () => {
        let row: Awaited<ReturnType<typeof store.backToSelling>> | undefined;
        try {
        row = await store.backToSelling(live().sessions, current().id);
        recordRegisterFact({ kind: 'counting-abandoned', actor, sessionId: row.id, registerId: row.register_id });
        return row;
        } finally {
          reconcile(row?.toJSON());
        }
      },
      /**
       * `counted` maps each tender to its counted minor units. An interrupted close resumes with
       * the count persisted on the session, not the one passed to the retry (WCPOS uses the retry's).
       * After five failed bookings, `leaveOut` must match every still-held sale id and amount to close without them.
       * Leaving sales out requires `approvedBy` when `varianceThreshold` is set.
       * Within the threshold that id is taken on trust and no `approval` is asked for, so a till that has lost the
       * store can still close.
       * Over `varianceThreshold` (`closeNeedsApproval`, as `RegisterCount`), a close without
       * `approvedBy` throws `RegisterApprovalRequiredError` before any write, blind or not; so does one without
       * `approval` at contract 3 with the store's `registerApproval` while the session is `liveAtStore`, except offline (ADR-082 d5).
       * `storeUnreachable` is the error from this close's approval request when it could not reach the store.
       * Only an error `neutralFailureClass` calls `'offline'` counts, and the value is never stored.
       * A resumed close (the stored session already closed) isn't gated again. `approvedBy` reaches the Z
       * (`breakdowns.approved_by`), and `approvedByName` its `approved_by_name`.
       * `approval` is the store's opaque proof (ADR-082): it goes to the session's
       * `approver_token` and from there only onto a version 3 or later closure command, never onto the Z, a fact or a log. With
       * `approvedVariance` (the variance the app sent to its approval route), a close whose `closureVariance` differs
       * throws `RegisterApprovalRequiredError` before any write. At version 7, `approvedRefundIds` and `approvedHeldPayments`
       * must each match the fresh list in any order if supplied. A resumed close skips these checks.
       * One close per register and database runs at a time, in any hook instance: a call while one is in flight joins
       * it, getting its closure or error, and its own `counted`, `approvedBy` and `approvedByName` are ignored.
       */
      closeSession: async (input: { counted: Record<string, number>; approvedBy?: string; approvedByName?: string; approval?: string; approvedVariance?: Record<string, number>; approvedRefundIds?: string[]; approvedHeldPayments?: RegisterHeldPayment[]; storeUnreachable?: unknown; note?: string; leaveOut?: LeaveOut }) => {
        refuseDuringTender();
        const key = registerId ?? '';
        const inFlight = entryOf(closingByRegister, key, database);
        if (inFlight) return inFlight;
        const run = (async () => {
        const pending = waitForHolds(key, database);
        if (pending) await pending;
        const { sessions, movements, closures, orders, register, refunds, registerId } = live();
        const open = current();
        // The gate reads the stored session and the Z's own inputs past the query cache, not this
        // render's snapshot, which can lag a sale or a close that already landed (#168 review).
        const { stored, closedWithout } = pageSalesForClose(await bookPageSales(orders, sessions, registerId, open.id, options.currency), input.leaveOut);
        if (closedWithout.length && varianceThreshold != null && !input.approvedBy) throw new RegisterApprovalRequiredError();
        // ADR-082 d5: at contract 3 with the store's threshold, a close without the store's proof may still need one.
        const proofChecked = (options.capabilities?.register ?? 0) >= 3 && options.capabilities?.registerApproval != null && !input.approval;
        if (stored.status !== 'closed' && (!input.approvedBy || input.approvedVariance || input.approvedRefundIds !== undefined || input.approvedHeldPayments !== undefined || proofChecked)) {
          const { expected: fresh, refundIds, heldPayments } = await freshExpected(stored);
          const over = closeNeedsApproval(input.counted.cash ?? 0, fresh.cash ?? 0, varianceThreshold);
          if (over && !input.approvedBy) throw new RegisterApprovalRequiredError();
          // Once the store has applied the open, only an offline failure of this close's approval request lets
          // an approver close over the threshold without proof. Decision 7 recovers the store's refusal.
          if (over && proofChecked && commandTarget && neutralFailureClass(input.storeUnreachable) !== 'offline' && isLiveAtStore(stored,
            (await readFresh(commandTarget.commands, { selector: { key: `session.open:${stored.id}` } }))[0])) throw new RegisterApprovalRequiredError();
          // ADR-082 d5: a sale or a movement since the approval moved the variance the proof is bound to; ask again.
          if (input.approvedVariance && !sameVariance(input.approvedVariance, closureVariance(closedCount(input.counted), fresh))) throw new RegisterApprovalRequiredError();
          if (input.approvedRefundIds !== undefined) {
            const approved = new Set(input.approvedRefundIds);
            if (!refundIds || approved.size !== new Set(refundIds).size || !refundIds.every(id => approved.has(id))) throw new RegisterApprovalRequiredError();
          }
          if (input.approvedHeldPayments !== undefined) {
            const approved = new Map(input.approvedHeldPayments.map(payment => [payment.clientPaymentId, payment]));
            if (!heldPayments || heldPayments.length !== input.approvedHeldPayments.length || !heldPayments.every(payment => {
              const match = approved.get(payment.clientPaymentId);
              return match?.method === payment.method && match.amountMinor === payment.amountMinor;
            })) throw new RegisterApprovalRequiredError();
          }
        }
        // By id, not `open` (plain data): `store.closeSession`'s guard runs again inside
        // `incrementalModify` on the stored document, so a close that already landed keeps its count, time, actor and approver.
        const closed = await store.closeSession(sessions, open.id, { counted: input.counted, closedBy: actor.id, approvedBy: input.approvedBy, approval: input.approval, note: input.note, timezone, closedWithout });
        if (closedWithout.length) pageSaleFailures.delete(open.id);
        // The session stores no approver name, so a close resumed without this call's name (after
        // a restart, say) falls back to `nameOf`.
        const approvedByName = (input.approvedBy && closed.approved_by === input.approvedBy && input.approvedByName) || nameOf(closed.approved_by);
        const { cash = 0, ...otherTenders } = closed.counted ?? input.counted;
        // Read past the query cache: the Z's figures are derived from these rows.
        const refundRows = refunds ? await readFresh(refunds, { selector: { $or: [{ sessionId: closed.id }, { appliedSessionId: closed.id }, { 'lateAnswer.sessionId': closed.id }] } }) : undefined;
        await carryUncheckedCards({ orders, closures, registerId, sessionId: closed.id }).catch((error: unknown) => {
          registerFactsLogger.error('Register card carry failed', { context: { registerId, error: safeErrorString(error) } });
        });
        const closure = await store.writeClosure({
          currency: options.currency,
          closures, register, storeKey, session: closed,
          counted: cash, otherTenders, timezone, softwareVersion: options.softwareVersion,
          movements: await readFresh(movements, { selector: { session_id: closed.id } }),
          orders: await readFresh(orders, { selector: { $or: [{ sessionId: closed.id }, { toCheckSessionId: closed.id }] } }),
          decidedOrders: await readFresh(orders, { selector: { captureChangedAt: { $gt: '' } }, index: 'captureChangedAt' }),
          outsideSessionOrders: await readFresh(orders, { selector: { noSessionTakenAt: { $gt: '' } }, index: 'noSessionTakenAt' }),
          otherSessionOrders: await readFresh(orders, otherSessionQuery),
          registerSessions: await readFresh(sessions, { selector: { register_id: registerId } }),
          drafts: await parkedFresh(), ...liveTaken(),
          refunds: refundRows,
          refundedOrders: refundRows?.length ? await readFresh(orders, { selector: refundedOrderSelector(refundRows) }) : [],
          ...await readFresh(orders, { selector: { syncStatus: 'rejected' } }).then((refusedOrders) => ({ refusedOrders, rejectedOrderIds: [...adminRejectedOrderIds(refusedOrders)] })),
          resolveCashierName: labels?.resolveCashierName,
          labels: {
            register_name: labels?.registerName ?? '', closed_by_name: nameOf(closed.closed_by),
            opened_by_name: nameOf(closed.opened_by), approved_by_name: approvedByName,
          },
        });
        // A stamp that raced this close, a resumed one included, is swept before the close returns.
        await sweep();
        // The fact's operationId is the closure id: a repeated or concurrent close logs it once.
        if (!closedFacts.has(closure.id)) {
          closedFacts.add(closure.id);
          // The approver the Z froze, not this call's: a repeat close never replaces it.
          if (closed.approved_by) {
            recordRegisterFact({ kind: 'approval-granted', actor, sessionId: closed.id, registerId: closed.register_id, approvedBy: closed.approved_by });
          }
          recordRegisterFact({
            kind: 'session-closed', actor, sessionId: closed.id, registerId: closed.register_id,
            closureId: closure.id, number: closure.number, counted: closure.counted, variance: closure.variance,
          });
        }
        return closure;
        })();
        const remove = setEntry(closingByRegister, key, database, run); // Before this call's first await, so a second call sees it.
        notifyClosing();
        try {
          return await run;
        } finally {
          remove();
          notifyClosing();
          reconcile();
        }
      },
      /** The variance and, at contract 7, known refund ids and held payments for this approval, read together as the gate reads them. */
      closureApprovalInput,
      closureVariance: async (counted: Record<string, number>, confirm?: { leaveOut?: LeaveOut }) =>
        (await closureApprovalInput(counted, confirm)).variance,
      recordMovement: async (input: { type: 'paid_in' | 'paid_out' | 'no_sale'; amountMinor: number; reason: string }) => {
        try {
        // `live()` first: missing collections or host refuse before `requireOpen` writes anything.
        const { sessions, movements, closures, registerId } = live();
        const sessionId = await requireOpen();
        const row = await store.recordMovement(sessions, movements, closures, { ...input, sessionId: sessionId!, actor: actor.id });
        recordRegisterFact({
          kind: 'movement-recorded', actor, sessionId: row.session_id, registerId,
          movementId: row.id, movementType: row.type, amount: row.amountMinor,
        });
        return row;
        } finally {
          reconcile();
        }
      },
      sessionsOff: () => !enabled,
      noSessionCash: async (input: { paymentId: string; noSessionRegisterId: string; takenAt?: string }) => {
        if (!sessions || !closures || !registerId) throw new RegisterSessionRequiredError();
        return store.noSessionCash(sessions, closures, { ...input, registerId });
      },
      returnEarlierCash: async ({ noSessionRegisterId, ...input }: { saleId: string; paymentId: string; takenIn?: string; noSessionRegisterId?: string; takenAt?: string; amountMinor: number; reason: string }) => {
        try {
          if (!sessions || !movements || !closures || !registerId) return 'unproven' as const;
          let takenIn: string | null = input.takenIn ?? '';
          // Asked before a session is needed: cash no closing report names is voided, or refused, with none open too.
          if (!takenIn && noSessionRegisterId !== undefined) {
            const answer = await store.noSessionCash(sessions, closures, { paymentId: input.paymentId, noSessionRegisterId, takenAt: input.takenAt, registerId });
            if (answer !== 'named') return answer === 'not_named' ? 'same_session' as const : answer;
            takenIn = null;
          }
          const sessionId = await requireOpen();
          if (!sessionId) throw new RegisterSessionRequiredError();
          const result = await store.recordCashReturn(sessions, movements, closures, commands ?? undefined, orders, {
            ...input, takenIn, sessionId, actor: actor.id,
          });
          if (typeof result === 'string') return result;
          const { row, isNew } = result;
          if (isNew) recordRegisterFact({
            kind: 'movement-recorded', actor, sessionId: row.session_id, registerId,
            movementId: row.id, movementType: row.type, amount: row.amountMinor,
          });
          return 'recorded' as const;
        } finally {
          reconcile();
        }
      },
      earlierCashReturned: async (paymentId: string) => {
        if (!sessions || !movements || !closures || !registerId) throw new RegisterSessionRequiredError();
        const found = await store.findCashReturn(movements, sessions, closures, commands ?? undefined, paymentId);
        if (found.state === 'unproven') throw new Error('cash_return_unproven');
        return found.state === 'recorded';
      },
      voidMovement: async (id: string) => {
        if (isCashReturnId(id)) throw new store.RegisterMovementLinkedError();
        try {
        const { sessions, movements, closures, registerId } = live();
        await requireOpen();
        const row = await store.voidMovement(sessions, movements, id, actor.id, closures);
        recordRegisterFact({
          kind: 'movement-voided', actor, sessionId: row.session_id, registerId,
          movementId: row.id, movementType: row.type, amount: row.amountMinor, voids: id,
        });
        return row;
        } finally {
          reconcile();
        }
      },
    },
  };
}
