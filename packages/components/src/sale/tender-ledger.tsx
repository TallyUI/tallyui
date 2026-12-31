/**
 * The payments ledger, as WCPOS v2's LedgerLegs (monorepo main, packages/core/src/screens/main/pos/checkout/tender/ledger-pane.tsx):
 * each leg with its status, Next and Cancel payment. On the receipt the ledger is read-only, as in v2's LedgerLegs. `closing` is v2's checkout cart (cart/stilled-cart.tsx): a Payments
 * heading, the legs, then Total, Paid and a Remaining (or Paid in full) lead row. Internal: TenderPane and Cart render it.
 */
import { useEffect, useReducer, useState, type JSX } from 'react';
import { Pressable, Text, View } from 'react-native';
import { defaultPaymentMethods, useFormatMoney, wireMethodOf, type PaymentMethodDescriptor } from '@tallyui/core';
import { canVoidLeg, cashToReturnMinor, countsTowardPaid, driverForMethod, HOLD_RELEASE_NOT_SAVED, legStatus, REGISTER_CLOSING, SALE_SAVING, type Payment, type PaymentDriver, type PaymentDriverRegistry, type PaymentLegStatus, type ResolvePartialLegResult, type useSale } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { heldTillLeg } from './held-leg';
import { offeredMethods } from './offered-methods';
import { PaymentReleaseDialog } from './payment-release-dialog';
import { legRecordedAt, RestartReleaseDialog } from './restart-release-dialog';
import { shortTime } from './since-text';
import { copyChangeMinor, payBackCuts, payBackLine, payBackRefused, refundDueMinor, tillChangeMinor } from './till-change';
import { refusalOf, voidLeg } from './void-leg';
import { claimVoid, releaseVoid, warnUnpairedBeforeVoid } from './void-in-flight';
import { useTakeInFlight } from './take-in-flight';
import { cancelRefusals, setCompleteArm } from './complete-arm';

/** #1980: release refusals whose message asks the cashier to press Release payment again; every other refusal clears the offer. */
const RETRYABLE_RELEASE = new Set<string>([HOLD_RELEASE_NOT_SAVED, REGISTER_CLOSING, SALE_SAVING]);
/** v2 labels.ts statusLabel, as catalogue keys. */
const STATUS_LABEL: Record<PaymentLegStatus, string> = {
  pending: 'pos_checkout.status_pending', authorized: 'pos_checkout.status_authorized', captured: 'pos_checkout.status_captured',
  failed: 'pos_checkout.status_failed', voided: 'pos_checkout.status_voided',
};
/** v2 labels.ts statusVariant: coloured by what the cashier has to do about the leg. */
const STATUS_TONE: Record<PaymentLegStatus, string> = {
  pending: 'text-muted-foreground', authorized: 'text-success', captured: 'text-success', failed: 'text-destructive', voided: 'text-muted-foreground',
};

/** A leg's method title from every host method, device ones included, matched as the ledger's descriptorOf matches. Titles only: never the input to canVoidLeg. */
export function legTitle(methods: readonly PaymentMethodDescriptor[] | undefined, leg: { method: string; methodId?: string }): string | undefined {
  return (methods ?? defaultPaymentMethods()).find((method) => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method)?.title;
}

// One leg's line in v2's cancel-payment view (use-tender-flow.ts cancelOne): voidable cash not captured by the server goes back as
// `cashMinor` cash, any other voidable leg is voided on its method, and a leg the till cannot void is refunded from the order.
export function cancelLine(t: ReturnType<typeof useT>, money: (minor: number) => string, leg: ReturnType<typeof useSale>['order']['payments'][number],
  descriptor: PaymentMethodDescriptor | undefined, voidable: boolean, cashMinor: number, title?: string): string {
  if (!voidable) return t('pos_checkout.refund_on_method', { amount: money(leg.amountMinor), title: descriptor?.title ?? title ?? leg.methodId ?? leg.method });
  return descriptor?.kind === 'cash' && descriptor.capture.mode !== 'server'
    ? t('pos_checkout.return_cash', { amount: money(cashMinor) })
    : t('pos_checkout.void_on_method', { amount: money(leg.amountMinor), title: descriptor?.title ?? title ?? leg.methodId ?? leg.method });
}

export function TenderLedger({ sale, methods, closing = false, confirmVoid = false, beforeVoid, afterVoid, approveRelease, partialDriver, drivers, legNote }: { sale: ReturnType<typeof useSale>; methods?: PaymentMethodDescriptor[]; closing?: boolean;
  /** A host's own muted line under a leg (e.g. "Recorded offline"); null or '' draws none. Already translated. */
  legNote?: (leg: Payment) => string | null;
  /** The host's payment drivers: a held server leg's Check payment and its reader-side void go through its provider's driver (ruling B). Absent (or its driver has no `void`), Cancel payment leaves a leg with a payment intent held with `void_unsupported`, and only a leg with no intent voids locally (#1889). A till without a driver passes an empty registry so the ledger can say so and offer release. */
  drivers?: PaymentDriverRegistry;
  /** The host checks the manager right. Without it an uncheckable payment can only be parked. */
  approveRelease?: (input: { orderId: string; legId: string; amountMinor: number; currency: string; reference?: string; status: 'pending' | 'authorized'; reason: string }) => Promise<{ approvedBy: string; approvedByName?: string } | null>;
  /** The payment driver that took a leg, for its `void` (#1662 S1b). Absent, or returning a driver without `void`, the cashier refunds on the reader instead. */
  partialDriver?: (leg: Payment) => PaymentDriver | undefined;
  /** v2's "Cancel this payment?" before a leg is voided (use-tender-flow.ts cancelOne). Default false: Cancel payment voids at once. */
  confirmVoid?: boolean;
  /**
   * Runs before Cancel payment voids the leg (a host journalling each void first, as v2's awaited cancelOnePayment); the
   * void waits for it. Returning `false` or throwing keeps the leg (the host reports its own error). Absent, the void is immediate.
   */
  beforeVoid?: (leg: Payment) => boolean | void | Promise<boolean | void>;
  /** Runs after a void that beforeVoid approved, with voidTender's result: false means the leg was kept (voided, locked or finished elsewhere meanwhile), so the host reverses what beforeVoid journalled. Not called without beforeVoid, nor when beforeVoid refuses. */
  afterVoid?: (leg: Payment, voided: boolean) => void }): JSX.Element | null {
  const formatMoney = useFormatMoney();
  const t = useT();
  const locale = useIntlLocale();
  /** The id of the leg the one question is about (confirmVoid). */
  const [asking, setAsking] = useState<string | null>(null);
  const [askingRefund, setAskingRefund] = useState<string | null>(null);
  /** #1944: the held leg whose release the cashier is confirming after its void answered `unknown_payment`. */
  const [releasing, setReleasing] = useState<string | null>(null);
  const [restartReleasing, setRestartReleasing] = useState<string | null>(null);
  const [resolving, setResolving] = useState<ReadonlySet<string>>(new Set());
  const [heldBusy, setHeldBusy] = useState<ReadonlySet<string>>(new Set());
  const [heldErrors, setHeldErrors] = useState<Record<string, string | undefined>>({});
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [results, setResults] = useState<Record<string, ResolvePartialLegResult | undefined>>({});
  /** The ids of the legs whose beforeVoid is in flight here: drives their disabled Cancel payment. The guard is the shared set in void-in-flight.ts. */
  const [voiding, setVoiding] = useState<ReadonlySet<string>>(new Set());
  const { order, stage } = sale;
  const taking = useTakeInFlight(order.id);
  const [, driversChanged] = useReducer((n: number) => n + 1, 0);
  useEffect(() => drivers?.subscribe(driversChanged), [drivers]);
  useEffect(() => { warnUnpairedBeforeVoid(beforeVoid, afterVoid); }, [beforeVoid, afterVoid]);
  const finished = stage.kind === 'receipt';
  if (stage.kind !== 'tender' && !finished) return null;

  const offered = offeredMethods(methods);
  /** The leg's offered descriptor: its own id and its wire method both match, so a card-kind `cash` id never reads as Cash. */
  const descriptorOf = (leg: { method: string; methodId?: string }) => offered.find((method) => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method);
  const isHeld = (leg: Payment) => legStatus(leg) === 'pending' && leg.captureMode === 'server' && !leg.partial && !heldTillLeg(order, leg) && !taking;
  const isReopenedHold = (leg: Payment) => leg.reopened && leg.captureMode === 'server' && !!leg.paymentIntentId && legStatus(leg) !== 'voided' && !leg.partial && !taking;
  const heldDriver = (leg: Payment) => {
    const descriptor = (methods ?? defaultPaymentMethods()).find((method) => method.id === (leg.methodId ?? leg.method) && wireMethodOf(method) === leg.method && method.capture.mode === 'server');
    if (!descriptor) return null;
    const driver = drivers && driverForMethod(drivers, descriptor);
    return driver ? { descriptor, driver } : undefined;
  };
  const money = (minor: number) => formatMoney({ amount: minor, currency: order.currency }) ?? '';
  const balance = order.balanceDueMinor;
  // A sale that owes money it can't pay back is not paid in full: the Tender pane says why.
  const cannotPayBack = payBackRefused(t, money, order, sale.paymentMethods) !== null;
  const settled = order.payments.some(countsTowardPaid) && !cannotPayBack;
  /** v2's paid_in_full_at: the time of the last settled leg (settled.at(-1)); plain Paid in full when it has none. */
  const paidAt = order.payments.filter(countsTowardPaid).at(-1)?.takenAt;
  const paidInFull = paidAt ? t('pos_checkout.paid_in_full_at', { time: shortTime(paidAt, locale) }) : t('pos_checkout.paid_in_full');
  const firstPending = order.payments.find((leg) => legStatus(leg) === 'pending');
  const askedLeg = order.payments.find((leg) => leg.id === asking);
  const refund = order.payments.find((leg) => leg.id === askingRefund)?.partial;
  const asked = askedLeg && descriptorOf(askedLeg);
  /** #1944, #1980: release an in-sale or reopened hold only through the confirm after an unknown_payment answer. */
  const releasable = (leg: Payment) => (isHeld(leg) || isReopenedHold(leg)) && !!leg.paymentIntentId && heldErrors[leg.id] === 'unknown_payment';
  const releaseLeg = order.payments.find((leg) => leg.id === releasing);
  const question = askedLeg && (asked || isReopenedHold(askedLeg)) ? cancelLine(t, money, askedLeg, asked, true, sale.isEarlierCash(askedLeg.id) ? cashToReturnMinor(order, askedLeg) : askedLeg.amountMinor, legTitle(methods, askedLeg)) : undefined;

  const cancel = async (leg: Payment) => {
    if (refusalOf(sale, leg.id) || (!beforeVoid && !sale.isEarlierCash(leg.id))) { voidLeg(sale, leg.id); return; }
    if (!claimVoid(order.id, leg.id)) return; // #1271: another view, or this ledger before a remount, is journalling this leg
    setVoiding((ids) => new Set(ids).add(leg.id));
    try {
      if (beforeVoid) {
        try { if (await beforeVoid(leg) === false) return; } catch { return; }
      }
      const answer = voidLeg(sale, leg.id);
      const voided = typeof answer === 'boolean' ? answer : await answer;
      try { if (beforeVoid) afterVoid?.(leg, voided); } catch { /* the host reports its own error */ }
    } finally {
      releaseVoid(order.id, leg.id);
      setVoiding((ids) => { const next = new Set(ids); next.delete(leg.id); return next; });
    }
  };

  const voidHeld = async (leg: Payment) => {
    const orderId = order.id;
    setHeldErrors((errors) => ({ ...errors, [leg.id]: undefined }));
    const driver = heldDriver(leg)?.driver;
    if (leg.paymentIntentId) {
      // #1889 ruling 6 Dec: no local void while a hold may exist
      if (typeof driver?.void !== 'function') {
        setHeldErrors((errors) => ({ ...errors, [leg.id]: 'void_unsupported' }));
        return;
      }
      // ruling B capture rule: a cancel sent and not yet answered bars capture; the bar is written to the leg before the cancel goes, so it outlives this view, a reload and a fresh driver
      if (!sale.barTenderCapture(leg.id)) { if (sale.voidRefusal(leg.id)) sale.voidTender(leg.id); return; } // the sale refuses the bar only where it refuses the void; voidTender shows that refusal. Never a local void without the bar
      setHeldBusy((ids) => new Set(ids).add(leg.id));
      try {
        const result = await driver.void({ legId: leg.id, providerRefs: { paymentIntentId: leg.paymentIntentId }, amountMinor: leg.amountMinor, currency: order.currency });
        if (result?.ok !== true) {
          const reason = result?.ok === false && typeof result.reason === 'string' ? result.reason : 'void_failed';
          if (reason === 'already_captured' || reason === 'payment_recorded') sale.noteTenderTaken(leg.id, orderId);
          setHeldErrors((errors) => ({ ...errors, [leg.id]: reason }));
          return;
        }
      } catch (error) {
        // #1889: only a confirmed cancel releases the leg; a refused or failed one keeps it held (ruling B H2: the cashier voids after the provider check)
        const reason = error instanceof Error && error.message ? error.message : 'void_failed';
        if (reason === 'already_captured' || reason === 'payment_recorded') sale.noteTenderTaken(leg.id, orderId);
        setHeldErrors((errors) => ({ ...errors, [leg.id]: reason }));
        return;
      } finally {
        setHeldBusy((ids) => { const next = new Set(ids); next.delete(leg.id); return next; });
      }
    }
    await cancel(leg);
  };

  const voidReopenedHold = async (leg: Payment) => {
    setHeldErrors((errors) => ({ ...errors, [leg.id]: undefined }));
    const driver = heldDriver(leg)?.driver;
    if (typeof driver?.void !== 'function') {
      setHeldErrors((errors) => ({ ...errors, [leg.id]: 'void_unsupported' }));
      return;
    }
    if (sale.voidRefusal(leg.id)) { await sale.cancelReopenedHold({ legId: leg.id, driver }); return; }
    setHeldBusy((ids) => new Set(ids).add(leg.id));
    try {
      if (beforeVoid) {
        if (!claimVoid(order.id, leg.id)) return;
        setVoiding((ids) => new Set(ids).add(leg.id));
        try { if (await beforeVoid(leg) === false) return; } catch { return; } finally {
          releaseVoid(order.id, leg.id);
          setVoiding((ids) => { const next = new Set(ids); next.delete(leg.id); return next; });
        }
      }
      const result = await sale.cancelReopenedHold({ legId: leg.id, driver });
      if (result.outcome === 'provider') setHeldErrors((errors) => ({ ...errors, [leg.id]: result.reason }));
      try { afterVoid?.(leg, result.outcome === 'cancelled'); } catch { /* the host reports its own error */ }
    } finally { setHeldBusy((ids) => { const next = new Set(ids); next.delete(leg.id); return next; }); }
  };

  const releaseReopened = async (leg: Payment) => {
    setHeldBusy((ids) => new Set(ids).add(leg.id));
    try {
      if (beforeVoid) {
        if (!claimVoid(order.id, leg.id)) return;
        setVoiding((ids) => new Set(ids).add(leg.id));
        try { if (await beforeVoid(leg) === false) return; } catch { return; } finally {
          releaseVoid(order.id, leg.id);
          setVoiding((ids) => { const next = new Set(ids); next.delete(leg.id); return next; });
        }
      }
      const result = await sale.releaseReopenedHold({ legId: leg.id });
      if (!(result.outcome === 'refused' && RETRYABLE_RELEASE.has(result.error))) setHeldErrors((errors) => ({ ...errors, [leg.id]: undefined }));
      try { afterVoid?.(leg, result.outcome === 'cancelled'); } catch { /* the host reports its own error */ }
    } finally { setHeldBusy((ids) => { const next = new Set(ids); next.delete(leg.id); return next; }); }
  };

  const releaseRestart = async (leg: Payment, confirm: Parameters<typeof sale.releaseUncheckedLeg>[1]) => {
    setHeldBusy((ids) => new Set(ids).add(leg.id));
    try {
      if (beforeVoid) {
        if (!claimVoid(order.id, leg.id)) return;
        setVoiding((ids) => new Set(ids).add(leg.id));
        try { if (await beforeVoid(leg) === false) return; } catch { return; } finally {
          releaseVoid(order.id, leg.id);
          setVoiding((ids) => { const next = new Set(ids); next.delete(leg.id); return next; });
        }
      }
      const released = sale.releaseUncheckedLeg(leg.id, confirm);
      try { afterVoid?.(leg, released); } catch { /* the host reports its own error */ }
    } finally { setHeldBusy((ids) => { const next = new Set(ids); next.delete(leg.id); return next; }); }
  };

  const restartLeg = !taking && order.payments.find((leg) => leg.id === restartReleasing);
  const dialogKind = restartLeg ? sale.restartRelease(restartLeg.id) : null;
  const dialogChange = restartLeg ? sale.restartAmountChange(restartLeg.id) : null;
  const recordedAt = restartLeg && dialogKind === 'no_charge_found' ? legRecordedAt(restartLeg.id) : undefined;
  const legs = <View testID="tender-ledger" className="gap-1">
    {order.payments.length === 0 ? <Text className="text-muted-foreground">{t('pos_checkout.no_payments_yet')}</Text> : order.payments.map((leg) => {
      const status = legStatus(leg);
      const voided = status === 'voided';
      const note = legNote?.(leg);
      const descriptor = descriptorOf(leg);
      const inFlight = taking || voiding.has(leg.id);
      const restartUnknown = !taking && sale.restartLegs.unknown.includes(leg.id);
      const restartRecheck = !taking && sale.restartLegs.recheck.includes(leg.id);
      const held = isHeld(leg) && !restartUnknown, provider = held ? heldDriver(leg) : undefined;
      const kind = !taking ? sale.restartRelease(leg.id) : null, change = !taking ? sale.restartAmountChange(leg.id) : null;
      const lookup = restartUnknown && kind === 'lookup_first', over = !restartUnknown && !restartRecheck && kind === 'server_amount_differs';
      const check = lookup || (restartRecheck && kind !== 'store_cannot_find') ? heldDriver(leg) : undefined;
      const heldDisabled = heldBusy.has(leg.id) || voiding.has(leg.id);
      const { partial } = leg;
      const { release } = leg;
      const checked = checks[leg.id];
      const sentence = finished || taking || kind || restartUnknown || restartRecheck || partial || heldTillLeg(order, leg) || leg.captureMode !== 'server' ? null
        : status === 'authorized' ? 'pos_checkout.release_authorized'
        : held && leg.providerTaken && heldErrors[leg.id] !== 'already_captured' && heldErrors[leg.id] !== 'payment_recorded'
          ? typeof provider?.driver.void === 'function' || !leg.paymentIntentId || releasable(leg) ? 'pos_checkout.release_taken_check' : 'pos_checkout.release_taken'
        : !held || !leg.paymentIntentId || !drivers || typeof provider?.driver.void === 'function' || releasable(leg) ? null
        : provider === null && drivers.list().length > 0 ? 'pos_checkout.release_unknown_method'
        : typeof provider?.driver.settle !== 'function' ? 'pos_checkout.release_no_driver'
        : checked ? 'pos_checkout.release_checked' : 'pos_checkout.release_check_first';
      const offer = sentence === 'pos_checkout.release_authorized' || sentence === 'pos_checkout.release_no_driver' || sentence === 'pos_checkout.release_checked';
      const taken = partial ? money(partial.chargedMinor) : '';
      const driver = partial && !partial.resolution ? partialDriver?.(leg) : undefined;
      const busy = resolving.has(leg.id), disabled = busy || taking;
      const result = results[leg.id];
      const voidLabel = t(busy ? 'pos_checkout.partial_voiding' : 'pos_checkout.partial_void');
      return <View key={leg.id} testID={`tender-leg-${leg.id}`} className="gap-1 border-b border-border py-2">
        <View className="flex-row items-center gap-2">
          <Text className={cn('flex-1 font-semibold text-foreground', voided && 'line-through')}>{descriptor?.title ?? legTitle(methods, leg) ?? leg.methodId ?? leg.method}</Text>
          <Text className={cn('text-foreground', voided && 'line-through')}>{money(leg.amountMinor)}</Text>
          <Text testID={`tender-leg-${leg.id}-status`} className={cn('text-sm font-semibold', STATUS_TONE[status])}>{release ? t('pos_checkout.status_released') : voided ? t('pos_checkout.cancelled') : t(STATUS_LABEL[status])}</Text>
        </View>
        {release ? <>
          <Text testID={`tender-leg-${leg.id}-released`}>{t('pos_checkout.release_done', { name: release.approvedByName || release.approvedBy, time: shortTime(release.at, locale), reason: release.reason })}</Text>
          {!leg.paymentIntentId?.trim() ? <Text testID={`tender-leg-${leg.id}-released-no-reference`}>{t('pos_checkout.release_no_reference')}</Text> : null}
        </> : null}
        {leg.reference ? <Text className="text-sm text-muted-foreground">{leg.reference}</Text> : null}
        {closing && leg.method === 'cash' && leg.tenderedMinor !== undefined && !voided ? <Text testID={`tender-leg-${leg.id}-tendered`} className="text-sm text-muted-foreground">{t('pos_checkout.tendered_change', { tendered: money(leg.tenderedMinor), change: money(leg.changeMinor ?? 0) })}</Text> : null}
        {leg.takenAt ? <Text testID={`tender-leg-${leg.id}-time`} className="text-sm text-muted-foreground">{shortTime(leg.takenAt, locale)}</Text> : null}
        {sale.earlierCash && sale.isEarlierCash(leg.id) && sale.voidRefusal(leg.id) !== 'after_close' ? <Text testID={`tender-leg-${leg.id}-earlier-cash`} className="text-muted-foreground text-sm">{t('pos_checkout.earlier_cash_note')}</Text> : null}
        {note ? <Text testID={`tender-leg-${leg.id}-note`} className="text-sm text-muted-foreground">{note}</Text> : null}
        {!finished && leg === firstPending ? <Text className="text-sm text-muted-foreground">{t('pos_checkout.next_leg')}</Text> : null}
        {partial ? <>
          <Text testID={`tender-leg-${leg.id}-partial`}>{partial.resolution
            ? t(partial.resolution === 'voided' ? 'pos_checkout.partial_voided' : 'pos_checkout.partial_marked_refunded', { taken, time: shortTime(partial.resolvedAt!, locale) })
            : t(partial.chargedMinor > leg.amountMinor ? 'pos_checkout.partial_taken_over' : 'pos_checkout.partial_taken', { taken, requested: money(leg.amountMinor) })}</Text>
          {partial.reference ? <Text testID={`tender-leg-${leg.id}-partial-ref`}>{t('pos_checkout.partial_ref', { reference: partial.reference })}</Text> : null}
          {!partial.resolution ? <>
            {result?.outcome === 'unrecorded' ? null : typeof driver?.void === 'function' && result?.outcome !== 'void_unsupported' ? !finished && <Pressable testID={`tender-leg-${leg.id}-partial-void`} accessibilityRole="button" accessibilityLabel={voidLabel}
              disabled={disabled} accessibilityState={{ disabled }} className="self-start min-h-11 justify-center px-2" onPress={async () => {
                setResults((prev) => ({ ...prev, [leg.id]: undefined }));
                setResolving((ids) => new Set(ids).add(leg.id));
                const next = await sale.resolvePartialLeg({ action: 'void', legId: leg.id, driver });
                setResults((prev) => ({ ...prev, [leg.id]: next }));
                setResolving((ids) => { const nextIds = new Set(ids); nextIds.delete(leg.id); return nextIds; });
              }}><Text>{voidLabel}</Text></Pressable>
              : <Text testID={`tender-leg-${leg.id}-partial-hint`}>{t('pos_checkout.partial_no_void', { taken })}</Text>}
            {!finished && <Pressable testID={`tender-leg-${leg.id}-partial-refunded`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.partial_refunded_button')}
              disabled={disabled} accessibilityState={{ disabled }} className="self-start min-h-11 justify-center border border-border px-2" onPress={() => {
                if (result?.outcome !== 'void_unsupported' && result?.outcome !== 'unrecorded') setResults((prev) => ({ ...prev, [leg.id]: undefined }));
                setAskingRefund(leg.id);
              }}><Text>{t('pos_checkout.partial_refunded_button')}</Text></Pressable>}
            {result?.outcome === 'void_failed' || result?.outcome === 'unrecorded' || result?.outcome === 'refused' ? <Text testID={`tender-leg-${leg.id}-partial-error`} className="text-sm text-destructive">{result.outcome === 'void_failed'
              ? t('pos_checkout.partial_void_failed', { reason: result.reason! }) : result.outcome === 'unrecorded' ? t('pos_checkout.partial_void_unrecorded', { taken }) : t('pos_checkout.partial_refused')}</Text> : null}
          </> : null}
        </> : null}
        {restartUnknown ? <Text testID={`tender-leg-${leg.id}-restart-unknown`}>{t(lookup ? 'pos_checkout.restart_lookup_note' : 'pos_checkout.restart_unknown_note')}</Text> : null}
        {restartRecheck ? <Text testID={`tender-leg-${leg.id}-restart-recheck`}>{t(kind === 'store_cannot_find' ? 'pos_checkout.restart_not_found_note' : 'pos_checkout.restart_recheck_note')}</Text> : null}
        {lookup || (restartRecheck && kind !== 'store_cannot_find') ? <>
          {!finished && typeof check?.driver.settle === 'function' ? <Pressable testID={`tender-leg-${leg.id}-restart-check`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.check_payment')}
            disabled={heldDisabled} accessibilityState={{ disabled: heldDisabled }} className="self-start min-h-11 justify-center px-2" onPress={async () => {
              const refusals = cancelRefusals(stage);
              setHeldErrors((errors) => ({ ...errors, [leg.id]: undefined }));
              setHeldBusy((ids) => new Set(ids).add(leg.id));
              try {
                const reply = await sale.settleTerminalLeg({ driver: check.driver, method: check.descriptor, legId: leg.id, transport: check.driver.status$.get().reader?.transport ?? 'network' });
                if (stage.kind === 'tender' && cancelRefusals(stage) === refusals && (reply.outcome === 'captured' || reply.outcome === 'authorized')) setCompleteArm(stage, order.id, leg.id);
                if (reply.outcome === 'held' && reply.failureReason !== 'saving' && reply.failureReason !== 'register_closing' && reply.failureReason !== 'not_found') setHeldErrors((errors) => ({ ...errors, [leg.id]: lookup ? 'restart_lookup_retry' : 'restart_pending' }));
              } finally { setHeldBusy((ids) => { const next = new Set(ids); next.delete(leg.id); return next; }); }
            }}><Text>{t('pos_checkout.check_payment')}</Text></Pressable> : null}
          {lookup && heldErrors[leg.id] === 'restart_lookup_retry' ? <Text testID={`tender-leg-${leg.id}-restart-lookup-retry`} className="text-sm text-destructive">{t('pos_checkout.restart_lookup_retry')}</Text> : null}
          {restartRecheck && heldErrors[leg.id] === 'restart_pending' ? <Text testID={`tender-leg-${leg.id}-restart-recheck-error`} className="text-sm text-destructive">{t('pos_checkout.restart_recheck_pending')}</Text> : null}
        </> : null}
        {change || over ? <Text testID={`tender-leg-${leg.id}-restart-amount`}>{change ? t('pos_checkout.restart_amount_changed', { till: money(change.tillMinor), server: money(change.serverMinor) }) : t('pos_checkout.restart_amount_changed_to', { server: money(leg.amountMinor) })}</Text> : null}
        {over ? <Text testID={`tender-leg-${leg.id}-restart-amount-over`}>{t('pos_checkout.restart_amount_over_note')}</Text> : null}
        {!finished && (over || (!change && ((restartUnknown && kind === 'no_charge_found') || (restartRecheck && kind === 'store_cannot_find')))) ? <Pressable testID={`tender-leg-${leg.id}-restart-release`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.release_payment')}
          disabled={heldDisabled} accessibilityState={{ disabled: heldDisabled }} className="self-start min-h-11 justify-center px-2" onPress={() => setRestartReleasing(leg.id)}>
          <Text className="text-destructive">{t('pos_checkout.release_payment')}</Text></Pressable> : null}
        {sentence ? <Text testID={`tender-leg-${leg.id}-uncheckable`}>{t(sentence)}</Text> : null}
        {offer && !approveRelease ? <Text testID={`tender-leg-${leg.id}-release-needs-manager`}>{t('pos_checkout.release_needs_manager')}</Text> : null}
        {offer && approveRelease ? <PaymentReleaseDialog key={`${order.id}:${status}:${leg.amountMinor}`} sale={sale} leg={leg} amount={money(leg.amountMinor)}
          check={sentence === 'pos_checkout.release_checked' ? 'not_settled' : 'not_possible'} disabled={heldDisabled}
          approveRelease={approveRelease} beforeVoid={beforeVoid} afterVoid={afterVoid} /> : null}
        {held ? <>
          {!sentence && !releasable(leg) ? <Text testID={`tender-leg-${leg.id}-unknown`}>{t('pos_checkout.server_leg_unknown')}</Text> : null}
          {!finished && leg.paymentIntentId && typeof provider?.driver.settle === 'function' ? <Pressable testID={`tender-leg-${leg.id}-check`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.check_payment')}
            disabled={heldDisabled} accessibilityState={{ disabled: heldDisabled }} className="self-start min-h-11 justify-center px-2" onPress={async () => {
              const refusals = cancelRefusals(stage);
              setHeldErrors((errors) => ({ ...errors, [leg.id]: undefined }));
              setHeldBusy((ids) => new Set(ids).add(leg.id));
              const { driver, descriptor } = provider;
              setChecks((prev) => ({ ...prev, [leg.id]: false }));
              // a server leg's reader is on the network; the transport is only echoed into the result
              const reply = await sale.settleTerminalLeg({ driver, method: descriptor, legId: leg.id, transport: driver.status$.get().reader?.transport ?? 'network' });
              if (reply.outcome === 'held' && reply.failureReason !== 'saving' && reply.failureReason !== 'register_closing' && reply.failureReason !== 'settle_unsupported' && reply.failureReason !== 'capture_barred') {
                setChecks((prev) => ({ ...prev, [leg.id]: true }));
              }
              if (stage.kind === 'tender' && cancelRefusals(stage) === refusals && (reply.outcome === 'captured' || reply.outcome === 'authorized')) setCompleteArm(stage, order.id, leg.id);
              setHeldBusy((ids) => { const next = new Set(ids); next.delete(leg.id); return next; });
            }}><Text>{t('pos_checkout.check_payment')}</Text></Pressable> : null}
        </> : null}
        {held || isReopenedHold(leg) ? <>
          {!finished && <Pressable testID={`tender-leg-${leg.id}-held-void`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.cancel_payment')}
            disabled={heldDisabled} accessibilityState={{ disabled: heldDisabled }} className="self-start min-h-11 justify-center px-2" onPress={() => (confirmVoid ? setAsking(leg.id) : void (held ? voidHeld(leg) : voidReopenedHold(leg)))}>
            <Text className="text-destructive">{t('pos_checkout.cancel_payment')}</Text>
          </Pressable>}
          {heldErrors[leg.id] !== undefined && heldErrors[leg.id] !== 'restart_lookup_retry' && heldErrors[leg.id] !== 'restart_pending' ? <Text testID={`tender-leg-${leg.id}-held-error`} className="text-sm text-destructive">{releasable(leg) ? t('pos_checkout.server_leg_unknown')
            : heldErrors[leg.id] === 'already_captured' || heldErrors[leg.id] === 'payment_recorded' ? t('pos_checkout.held_void_already_taken')
            : held && drivers && heldErrors[leg.id] === 'void_unsupported' ? t('pos_checkout.cannot_cancel_here')
            : heldErrors[leg.id] === 'declined' ? t('pos_checkout.held_void_declined') : t('pos_checkout.partial_void_failed', { reason: heldErrors[leg.id] })}</Text> : null}
          {!finished && releasable(leg) ? <Pressable testID={`tender-leg-${leg.id}-release`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.release_payment')}
            disabled={heldDisabled} accessibilityState={{ disabled: heldDisabled }} className="self-start min-h-11 justify-center px-2" onPress={() => setReleasing(leg.id)}>
            <Text className="text-destructive">{t('pos_checkout.release_payment')}</Text>
          </Pressable> : null}
        </> : null}
        {!finished && sentence !== 'pos_checkout.release_authorized' && !partial && descriptor && canVoidLeg(leg, descriptor) && !heldTillLeg(order, leg) && !restartUnknown ? <Pressable testID={`tender-leg-${leg.id}-void`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.cancel_payment')}
          disabled={inFlight} accessibilityState={{ disabled: inFlight }}
          onPress={() => (confirmVoid ? setAsking(leg.id) : void cancel(leg))} className="self-start min-h-11 justify-center px-2">
          <Text className="text-destructive">{t('pos_checkout.cancel_payment')}</Text>
        </Pressable> : null}
      </View>;
    })}
    {/* ADR-094: each live cash rounding, signed, under the legs. */}
    {order.cashRoundings?.map((entry) => <View key={`rounding-${entry.paymentId}`} testID={`tender-rounding-${entry.paymentId}`} className="flex-row items-center gap-2 border-b border-border py-2">
      <Text className="flex-1 text-muted-foreground">{t('pos_checkout.rounding')}</Text>
      <Text className="text-foreground">{money(entry.minor)}</Text>
    </View>)}
    {!closing && balance === 0 && settled ? <Text className="text-sm text-success">{paidInFull}</Text> : null}
    {confirmVoid ? <ConfirmDialog testID="tender-leg-void-dialog" tone="destructive" title={t('pos_checkout.cancel_payment_question')} description={askedLeg && isHeld(askedLeg) ? t('pos_checkout.server_leg_unknown') : question}
      confirmLabel={t('pos_checkout.cancel_payment')} open={!taking && asking !== null} onOpenChange={(open) => { if (!open) setAsking(null); }}
      onConfirm={() => { if (askedLeg) void (isReopenedHold(askedLeg) ? voidReopenedHold(askedLeg) : isHeld(askedLeg) ? voidHeld(askedLeg) : cancel(askedLeg)); }} /> : null}
    {releaseLeg ? <ConfirmDialog testID="tender-leg-release-dialog" tone="destructive" title={t('pos_checkout.release_payment_question')}
      description={t('pos_checkout.release_payment_note', { intent: releaseLeg.paymentIntentId })} confirmLabel={t('pos_checkout.release_payment')}
      open={!taking && releasable(releaseLeg)} onOpenChange={(open) => { if (!open) setReleasing(null); }}
      onConfirm={() => { if (releasable(releaseLeg)) void (isReopenedHold(releaseLeg) ? releaseReopened(releaseLeg) : cancel(releaseLeg)); }} /> : null}
    {restartLeg && dialogKind && dialogKind !== 'lookup_first' ? <RestartReleaseDialog key={dialogKind} kind={dialogKind} amount={money(restartLeg.amountMinor)} from={dialogChange ? money(dialogChange.tillMinor) : undefined} time={recordedAt ? shortTime(recordedAt, locale) : undefined}
      onCancel={() => setRestartReleasing(null)} onRelease={() => { setRestartReleasing(null); void releaseRestart(restartLeg, dialogKind === 'no_charge_found' ? { noChargeFound: true } : dialogKind === 'store_cannot_find' ? { storeCannotFind: true } : { serverAmountDiffers: true }); }} /> : null}
    {refund && askingRefund !== null ? <ConfirmDialog testID="tender-leg-partial-refund-dialog" tone="default" title={t('pos_checkout.partial_refund_question')}
      description={t('pos_checkout.partial_refund_note')} open={!taking} onOpenChange={(open) => { if (!open) setAskingRefund(null); }}
      confirmLabel={refund.reference ? t('pos_checkout.partial_refund_confirm', { taken: money(refund.chargedMinor), reference: refund.reference }) : t('pos_checkout.partial_refund_confirm_noref', { taken: money(refund.chargedMinor) })}
      onConfirm={async () => {
        const next = await sale.resolvePartialLeg({ action: 'refunded', legId: askingRefund });
        setResults((prev) => ({ ...prev, [askingRefund]: next }));
      }} /> : null}
  </View>;
  if (!closing) return legs;

  // As TenderPane: on a sale finished elsewhere, only the change of cash taken here that the finished order does not hold.
  const moneyOut = !sale.finishedElsewhere;
  const tillChange = moneyOut ? tillChangeMinor(order, sale.paymentMethods) : copyChangeMinor(order, sale.heldElsewhere), cuts = moneyOut ? payBackCuts(order, sale.paymentMethods) : null, refundDue = moneyOut ? refundDueMinor(order) : 0;
  const row = (label: string, minor: number) => <View className="flex-row justify-between">
    <Text className="text-sm text-muted-foreground">{label}</Text><Text className="text-sm text-foreground">{money(minor)}</Text>
  </View>;
  return <View testID="cart-payments" className="gap-2 border-t border-border p-2">
    <Text className="font-semibold text-foreground">{t('pos_checkout.payments_tab')}</Text>
    {legs}
    <View testID="tender-ledger-totals" className="gap-1.5">
      {row(t('common.total'), order.totalMinor)}
      {row(t('pos_checkout.paid'), order.paidMinor)}
      {tillChange > 0 ? <View testID="tender-ledger-change">{row(t('pos_checkout.change'), tillChange)}</View> : null}
      {cuts?.map((cut, index) => <Text key={cut.paymentId} testID={`tender-ledger-pay-back-${index}`} className="text-sm text-foreground">{payBackLine(t, money, cut, order, sale.paymentMethods)}</Text>)}
      {refundDue > 0 ? <Text testID="tender-ledger-refund-due" className="text-sm text-foreground">{t('pos_checkout.refund_due', { amount: money(refundDue) })}</Text> : null}
      {cannotPayBack ? null : <View testID="tender-ledger-lead" className="mt-1.5 flex-row justify-between border-t border-border pt-2">
        {balance === 0 && settled ? <Text className="font-semibold text-success">{paidInFull}</Text> : <>
          <Text className="font-semibold text-foreground">{t('pos_checkout.remaining')}</Text>
          <Text testID="tender-ledger-remaining" className="font-semibold text-foreground">{money(order.balanceDueMinor)}</Text>
        </>}
      </View>}
    </View>
  </View>;
}
