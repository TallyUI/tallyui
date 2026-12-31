import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, ScrollView, View } from 'react-native';
import type { useRegisterSession } from '@tallyui/pos';
import { closureDrawerLedger, closureFigures, countVariance, TAX_ROUNDING_MIXED_NOTE, TAX_STORE_PAID_NOTE, REFUND_TAX_NOTE, LATE_REFUND_NOTE, notedLateRefundNote, varianceText } from '@tallyui/pos';

import { useFormatMoney, minorUnitDigits, type PaymentMethodDescriptor } from '@tallyui/core';
import { useIntlLocale, useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { zoneOption } from '../lib/zone-option';
import { legTitle } from '../sale/tender-ledger';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogContent, DialogTitle } from '../ui/dialog';
import { Text } from '../ui/text';
import { tenderText, varianceWord } from './register-count';

/**
 * The completion checkmark's entrance: fades and scales in over 180ms unless the platform
 * reports reduced motion (`AccessibilityInfo.isReduceMotionEnabled`; on web, react-native-web
 * resolves it from `matchMedia('(prefers-reduced-motion: reduce)')`), in which case it appears
 * at once. Plain `Animated`, not `react-native-reanimated`: no new dependency.
 */
function useCompletionMotion() {
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.6)).current;
  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (cancelled) return;
      if (reduced) {
        opacity.setValue(1);
        scale.setValue(1);
        return;
      }
      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: false }),
        Animated.timing(scale, { toValue: 1, duration: 180, useNativeDriver: false }),
      ]).start();
    });
    return () => {
      cancelled = true;
    };
  }, [opacity, scale]);
  return { opacity, scale };
}

export interface ClosureSheetProps {
  /** `useRegisterSession`'s return value: reads `lastClosure` and `blind`. */
  register: ReturnType<typeof useRegisterSession>;
  /** ISO 4217 code, for the figures. */
  currency: string;
  /** Renders no print button when absent — printing is a later job (registers c2). */
  onPrint?: () => void | Promise<void>;
  onDone: () => void;
  /** The store's methods, for the names in the list of changed payment methods. */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  /**
   * `'dialog'` (the default) is the centred "Register closed" dialog. `'side'` is WCPOS v2's eod-3 right-hand sheet:
   * titled "Closure #n written", the figures scroll, and the footer holds Print closure (outline) and Done (primary) in one row.
   */
  presentation?: 'dialog' | 'side';
}

/**
 * Confirms a closed session from `register.lastClosure`: the local closure number always, and
 * the counted figures and variance per tender unless `blind`. Port provenance (ADR-032
 * amendment 1): WCPOS `next` `3b5331b5c` `closure-sheet.tsx` (LEDGER 54, 62). Leaves out the
 * Z-report preview, print/reprint and the server-number adoption (registers c2) — `onPrint` is
 * an optional hook for a host that later wires up printing; without it, no button renders.
 * Blind counts hide the figures except for held-out sales the cashier already confirmed.
 * `presentation="side"` follows WCPOS v2's eod-3 side sheet ("Closure #n written", Print closure and Done in one footer row; TallyUI#1960).
 * Its figures add v2's DRAWER ledger (`closureDrawerLedger`, omitted when its terms do not add up to expected cash), an Other tenders heading and, last, a Session block (cashiers, sales, items sold, discounts, average sale, No sale count) from the closure's own figures, hidden while blind.
 */
export function ClosureSheet({ register, currency, onPrint, onDone, paymentMethods: storeMethods, presentation = 'dialog' }: ClosureSheetProps) {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const { lastClosure: closure, blind } = register;
  const digits = minorUnitDigits(currency);
  const { opacity, scale } = useCompletionMotion();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!closure) return null;
  const drawerMethods = new Set([...Object.keys(closure.counted), ...Object.keys(closure.expected)]);
  const { cardsToCheck, terminalRefundsOwed, heldCashNotInSales, discardedParkedSales, takenOutsideSession, tenderCorrections, tenderCorrectionsUnconfirmed, cashiers, transactionCount, movements,
    itemsSold, discountMinor, discountCount, paymentMethods, heldOutSales, lateCardPayments: late } = closureFigures(closure);
  const methods = [...drawerMethods];
  for (const { id, salesMinor, refundsMinor } of paymentMethods) {
    if (id !== 'cash' && !drawerMethods.has(id) && (salesMinor !== 0 || refundsMinor !== 0)) methods.push(id);
  }
  const noSaleCount = movements.filter(({ type, voided }) => type === 'no_sale' && !voided).length;
  const ledger = presentation === 'side' ? closureDrawerLedger(closure) : null;
  const approvedByName = closure.breakdowns.approved_by_name;
  const approvedById = closure.breakdowns.approved_by;
  const note = closure.breakdowns.variance_note;
  const noted = closure.breakdowns.noted_late_refunds;
  const cardDate = (closedAt?: string) => {
    const date = closedAt && new Date(closedAt);
    return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString(locale, { day: 'numeric', month: 'short', ...zoneOption(register.timezone) }) : undefined;
  };
  const cardText = (card: NonNullable<typeof late>['lines'][number]) => {
    const date = cardDate(card.closedAt);
    const values = { n: card.closureNumber, date, amount: formatMoney({ amount: card.amountMinor, currency }) };
    if (card.state === 'captured') return t(date ? 'closure_sheet.late_card_confirmed_date' : 'closure_sheet.late_card_confirmed', values);
    if (card.holdOpen) return t(date ? 'closure_sheet.late_card_hold_open_date' : 'closure_sheet.late_card_hold_open', values);
    return t(date ? 'closure_sheet.late_card_not_taken_date' : 'closure_sheet.late_card_not_taken', values);
  };
  const cardTotal = (label: string, value: string | undefined, key = label) => (
    <View key={key} className="flex-row justify-between">
      <Text>{label}</Text><Text className="tabular-nums">{value}</Text>
    </View>
  );
  const tenderChanges = (rows: typeof tenderCorrections, confirmed: boolean) => rows.length > 0 && (
    <View testID={confirmed ? 'closure-tender-changes' : 'closure-tender-changes-unconfirmed'} className="gap-1">
      <Text className="text-muted-foreground text-xs font-semibold uppercase">
        {t(confirmed ? 'closure_sheet.tender_changes' : 'closure_sheet.tender_changes_unconfirmed')}
      </Text>
      {rows.map((row, index) => {
        const { from, to } = row, approver = row.approvedByName || row.approvedBy;
        // Two methods of one kind have one word for the kind, so their ids tell them apart.
        const name = (tender: typeof from) => (storeMethods && legTitle(storeMethods, tender))
          || (from.method === to.method && tender.methodId) || tenderText(tender.method, t);
        const values = { sale: row.sale, amount: formatMoney({ amount: row.amountMinor, currency: row.currency ?? currency }), from: name(from), to: name(to) };
        const id = `closure-tender-change-${confirmed ? 'confirmed' : 'unconfirmed'}-${index}-${row.paymentId}`; // One payment can have several rows.
        return (
          <View key={id} testID={id}>
            <Text>{confirmed ? t('closure_sheet.tender_change', { ...values, cashier: row.byName || row.by }) : t('closure_sheet.tender_change_unconfirmed', values)}</Text>
            {confirmed && !!approver && <Text className="text-muted-foreground text-xs">{t('closure_panel.approved_by', { name: approver })}</Text>}
          </View>
        );
      })}
      {!confirmed && <Text className="text-muted-foreground text-xs">{t('closure_sheet.tender_changes_unconfirmed_note')}</Text>}
    </View>
  );
  const approvedBy =
    typeof approvedByName === 'string' && approvedByName
      ? approvedByName
      : typeof approvedById === 'string' && approvedById
        ? approvedById
        : '';
  const print = async () => {
    if (!onPrint) return;
    setBusy(true);
    setError('');
    try {
      await onPrint();
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };
  // Outside `body`: in the side sheet the body scrolls, so the error sits just above the pinned Print button, never below the fold (#2307 review).
  const printError = !!error && (
    <Text testID="closure-print-error" role="alert" className="text-destructive">
      {error}
    </Text>
  );
  const check = (
    <Animated.View
      testID="closure-check"
      style={{ opacity, transform: [{ scale }] }}
      className="bg-success/10 h-10 w-10 items-center justify-center rounded-full"
    >
      <Text className="text-success text-lg font-bold" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {'✓'}
      </Text>
    </Animated.View>
  );
  const body = (
      <>
        {!blind && (
          <View testID="closure-figures" className="gap-3">
            {methods.includes('cash') && (() => {
              // v2's closure hero (closure-body.tsx): the signed cash variance, then Counted and Expected boxes.
              const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
              const countedMinor = closure.counted.cash ?? 0;
              const expectedMinor = closure.expected.cash ?? 0;
              const varianceMinor = closure.variance.cash ?? countVariance(countedMinor, expectedMinor);
              const word = varianceWord(
                varianceMinor === 0 ? 'register.exact' : varianceMinor < 0 ? 'register.short' : 'register.over',
                t,
              );
              const signed =
                varianceMinor < 0
                  ? `−${money(Math.abs(varianceMinor))}`
                  : varianceMinor > 0
                    ? `+${money(Math.abs(varianceMinor))}`
                    : money(0);
              const tone =
                varianceMinor < 0 ? 'text-destructive' : varianceMinor > 0 ? 'text-success' : 'text-foreground';
              return (
                <View key="cash" className="gap-3">
                  <View className="items-center gap-1">
                    <Text testID="closure-variance-eyebrow" className="text-muted-foreground text-xs font-semibold uppercase">
                      {t('closure_panel.variance_eyebrow', { word })}
                    </Text>
                    <Text testID="closure-variance-cash" className={`text-4xl font-bold tabular-nums text-center ${tone}`}>
                      {signed}
                    </Text>
                  </View>
                  <View className="flex-row gap-2">
                    {([['closure_panel.counted', 'closure-counted-cash', countedMinor], ['closure_panel.expected', 'closure-expected-cash', expectedMinor]] as const).map(
                      ([labelKey, testID, minor]) => (
                        <View key={testID} className="border-border flex-1 rounded-lg border px-3 py-2.5">
                          <Text className="text-muted-foreground text-sm">{t(labelKey)}</Text>
                          <Text testID={testID} className="text-xl font-bold tabular-nums">{money(minor)}</Text>
                        </View>
                      ),
                    )}
                  </View>
                </View>
              );
            })()}
            {ledger && (
              <View testID="closure-drawer-ledger">
                <Text testID="closure-drawer-eyebrow" className="text-muted-foreground text-xs font-semibold uppercase">
                  {t('closure_sheet.drawer')}
                </Text>
                {([
                  ['float', 'register_side.float', ledger.floatMinor, false],
                  ['cash-sales', 'register_side.cash_sales', ledger.cashSalesMinor, false],
                  ['cash-refunds', 'register_side.cash_refunds', ledger.cashRefundsMinor, true],
                  ['late-refunds', 'register_side.late_refunds', ledger.lateCashRefundsMinor, true],
                  ['paid-in', 'register.paid_in', ledger.paidInMinor, false],
                  ['paid-out', 'register.paid_out', ledger.paidOutMinor, true],
                  ['expected', 'closure_panel.expected', ledger.expectedMinor, false],
                  ['counted', 'closure_panel.counted', ledger.countedMinor, false],
                ] as const).map(([key, label, amount, signedOut]) => {
                  if (key === 'late-refunds' && amount <= 0) return null;
                  return (
                    <View key={key} testID={`closure-ledger-${key}`} className="min-h-11 flex-row items-center justify-between gap-2 border-b border-border">
                      <Text className={key === 'expected' ? 'font-semibold' : undefined}>{t(label)}</Text>
                      <Text className={key === 'expected' ? 'tabular-nums font-semibold' : 'tabular-nums'}>
                        {signedOut && amount > 0 ? '−' : ''}{formatMoney({ amount, currency }) ?? ''}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
            {presentation === 'side' && methods.some((method) => method !== 'cash') && (
              <Text testID="closure-other-tenders" className="text-muted-foreground text-xs font-semibold uppercase">
                {t('register_panel.other_tenders')}
              </Text>
            )}
            {methods.filter((method) => method !== 'cash').map((method) => {
              const entry = paymentMethods.find(({ id }) => id === method);
              const inDrawer = drawerMethods.has(method);
              const name = inDrawer ? undefined : entry?.name;
              const countedMinor = inDrawer ? closure.counted[method] : undefined;
              const expectedMinor = closure.expected[method] ?? 0;
              const varianceMinor = countedMinor === undefined ? undefined : closure.variance[method] ?? countVariance(countedMinor, expectedMinor);
              return (
                <View key={method} className="gap-1">
                  <Text className="text-muted-foreground text-xs font-semibold">{name ?? tenderText(method, t)}</Text>
                  {inDrawer && <Text testID={`closure-counted-${method}`} className="min-h-11 tabular-nums">
                    {countedMinor === undefined ? t('closure_panel.not_counted') : t('closure_panel.counted_amount', { amount: formatMoney({ amount: countedMinor, currency }) })}
                  </Text>}
                  {entry && (
                    <Text testID={`closure-sales-${method}`} className="min-h-11 tabular-nums">
                      {t('closure_panel.sales_amount', { amount: formatMoney({ amount: entry.salesMinor, currency }) })}
                    </Text>
                  )}
                  {entry && entry.refundsMinor !== 0 && (
                    <Text testID={`closure-refunds-${method}`} className="min-h-11 tabular-nums">
                      {t('closure_panel.refunds_amount', {
                        amount: entry.refundsMinor > 0
                          ? `−${formatMoney({ amount: entry.refundsMinor, currency })}`
                          : `+${formatMoney({ amount: -entry.refundsMinor, currency })}`,
                      })}
                    </Text>
                  )}
                  {inDrawer && <Text testID={`closure-expected-${method}`} className="min-h-11 tabular-nums">
                    {t('closure_panel.expected_amount', { amount: formatMoney({ amount: expectedMinor, currency }) })}
                  </Text>}
                  {varianceMinor !== undefined && <Text testID={`closure-variance-${method}`} className="min-h-11 tabular-nums">
                    {varianceText(
                      varianceMinor,
                      digits,
                      (major) => formatMoney({ amount: Math.round(major * 10 ** digits), currency }) ?? '',
                      (key) => varianceWord(key, t),
                    )}
                  </Text>}
                </View>
              );
            })}
            {cardsToCheck && cardsToCheck.count > 0 && (
              <View testID="closure-cards-to-check" className="flex-row justify-between">
                <Text>{t('register.label_count', { label: t('register_panel.cards_to_check'), number: cardsToCheck.count })}</Text>
                <Text>{formatMoney({ amount: cardsToCheck.amountMinor, currency })}</Text>
              </View>
            )}
            {cardsToCheck?.carried.map(card => {
              const date = cardDate(card.closedAt);
              return (
                <View key={card.paymentId} testID={`closure-cards-to-check-carried-${card.paymentId}`} className="flex-row justify-between">
                  <Text>{card.closureNumber === undefined ? t('closure_sheet.cards_to_check_carried')
                    : t(date ? 'closure_sheet.cards_to_check_carried_date' : 'closure_sheet.cards_to_check_carried_number', { n: card.closureNumber, date })}</Text>
                  <Text>{formatMoney({ amount: card.amountMinor, currency })}</Text>
                </View>
              );
            })}
            {terminalRefundsOwed && terminalRefundsOwed.count > 0 && <View testID="closure-terminal-refunds-owed" className="flex-row justify-between">
              <Text>{t('register.label_count', { label: t('register_panel.refunds_owed'), number: terminalRefundsOwed.count })}</Text>
              <Text>{formatMoney({ amount: terminalRefundsOwed.amountMinor, currency })}</Text></View>}
            {heldCashNotInSales && <View testID="closure-held-not-in-sales" className="flex-row justify-between">
              <Text>{t('closure_sheet.held_cash_not_in_sales')}</Text>
              <Text>{formatMoney({ amount: heldCashNotInSales.amountMinor, currency })}</Text></View>}
            {/* U6: information only; these amounts are already in the tenders above. */}
            {discardedParkedSales.map((entry) => {
              const amount = entry.unreadable ? entry.totalMinor : Object.keys(entry.byMethod).length === 0 ? undefined : Object.values(entry.byMethod).reduce((sum, minor) => sum + minor, 0);
              return (
                <View key={entry.draftId} testID={`closure-discarded-${entry.draftId}`} className="gap-1">
                  <View className="flex-row justify-between">
                    <Text>{t('closure_sheet.discarded_parked_sale', { id: entry.draftId })}</Text>
                    {amount !== undefined && <Text testID={`closure-discarded-${entry.draftId}-amount`}>{formatMoney({ amount, currency: entry.currency ?? currency })}</Text>}
                  </View>
                  {entry.cashGivenBackMinor !== undefined && <Text testID={`closure-discarded-${entry.draftId}-given-back`} className="text-muted-foreground text-xs">
                    {t('closure_sheet.discarded_cash_given_back', { amount: formatMoney({ amount: entry.cashGivenBackMinor, currency: entry.currency ?? currency }) })}
                  </Text>}
                  {entry.cashKeptMinor !== undefined && <Text testID={`closure-discarded-${entry.draftId}-kept`} className="text-muted-foreground text-xs">
                    {t('closure_sheet.discarded_cash_kept', { amount: formatMoney({ amount: entry.cashKeptMinor, currency: entry.currency ?? currency }) })}
                  </Text>}
                  {!!(entry.approvedByName ?? entry.approvedBy) && (
                    <Text className="text-muted-foreground text-xs">{t('closure_panel.approved_by', { name: entry.approvedByName ?? entry.approvedBy })}</Text>
                  )}
                  {entry.unreadable && (
                    <Text testID={`closure-discarded-${entry.draftId}-note`} className="text-muted-foreground text-xs">{t('closure_sheet.discarded_unreadable')}</Text>
                  )}
                </View>
              );
            })}
            {/* A counted one is already in the tenders above; one in the sales total is in no tender; any other is in no figure. */}
            {takenOutsideSession.map((entry) => (
              <View key={entry.paymentId} testID={`closure-outside-session-${entry.paymentId}`} className="gap-1">
                <View className="flex-row justify-between">
                  <Text>{t(entry.method === 'cash' ? 'closure_sheet.outside_session_cash' : 'closure_sheet.outside_session_payment', { id: entry.saleId })}</Text>
                  <Text testID={`closure-outside-session-${entry.paymentId}-amount`}>{formatMoney({ amount: entry.amountMinor, currency: entry.currency ?? currency })}</Text>
                </View>
                <Text className="text-muted-foreground text-xs">
                  {`${tenderText(entry.method, t)} · ${new Date(entry.takenAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', ...zoneOption(register.timezone) })}`}
                </Text>
                <Text testID={`closure-outside-session-${entry.paymentId}-note`} className="text-muted-foreground text-xs">
                  {[t(entry.counted ? 'closure_sheet.outside_session_counted' : 'closure_sheet.outside_session_not_counted'),
                    ...(entry.inSales ? [t('closure_sheet.outside_session_in_sales')] : []),
                    ...(entry.discarded ? [t('closure_sheet.outside_session_discarded')] : [])].join('; ')}
                </Text>
              </View>
            ))}
            {tenderChanges(tenderCorrections, true)}
            {tenderChanges(tenderCorrectionsUnconfirmed, false)}
            {presentation === 'side' && (cashiers.length > 0 || transactionCount !== undefined || noSaleCount > 0 || itemsSold !== undefined || discountMinor !== undefined) && (
              <>
                <Text testID="closure-session" className="text-muted-foreground text-xs font-semibold uppercase">
                  {t('closure_sheet.session')}
                </Text>
                {cashiers.length > 0 && (
                  <View testID="closure-session-cashiers" className="flex-row justify-between">
                    <Text>{t('closure_sheet.cashiers')}</Text>
                    <Text className="tabular-nums">{cashiers.map(({ name }) => name).join(', ')}</Text>
                  </View>
                )}
                {transactionCount !== undefined && (
                  <View testID="closure-session-sales" className="flex-row justify-between">
                    <Text>{t('closure_sheet.sales')}</Text>
                    <Text className="tabular-nums">{String(transactionCount)}</Text>
                  </View>
                )}
                {itemsSold !== undefined && (
                  <View testID="closure-session-items-sold" className="flex-row justify-between">
                    <Text>{t('closure_sheet.items_sold')}</Text>
                    <Text className="tabular-nums">{String(itemsSold)}</Text>
                  </View>
                )}
                {discountMinor !== undefined && (
                  <View testID="closure-session-discounts" className="flex-row justify-between">
                    <Text>{t('closure_sheet.discounts')}</Text>
                    <Text className="tabular-nums">{`${discountCount} · ${formatMoney({ amount: discountMinor, currency })}`}</Text>
                  </View>
                )}
                {transactionCount !== undefined && transactionCount !== 0 && (
                  <View testID="closure-session-average-sale" className="flex-row justify-between">
                    <Text>{t('closure_sheet.average_sale')}</Text>
                    <Text className="tabular-nums">{formatMoney({ amount: Math.round(closure.period_sales_total_minor / transactionCount), currency })}</Text>
                  </View>
                )}
                {noSaleCount > 0 && (
                  <View testID="closure-session-no-sale" className="flex-row justify-between">
                    <Text>{t('register.no_sale')}</Text>
                    <Text className="tabular-nums">{String(noSaleCount)}</Text>
                  </View>
                )}
              </>
            )}
          </View>
        )}
        {/* Not a figure: shows who approved the close even while blind. */}
        {!!approvedBy && (
          <View className="flex-row flex-wrap gap-x-2">
            <Text testID="closure-approved-by">{t('closure_panel.approved_by', { name: approvedBy })}</Text>
            {/* ADR-082 d9: the store has not yet applied this closure with its proof. */}
            {register.closureApprovalStatus[closure.id] === 'unverified' && (
              <Text testID="closure-approval-unverified" className="text-muted-foreground">
                {t('closure_sheet.approval_unverified')}
              </Text>
            )}
          </View>
        )}
        {/* #3570: words, not a figure, so it shows blind too. */}
        {!!register.lastClosureSending && (
          <Text testID="closure-not-received" className={register.lastClosureSending === 'waiting' ? 'text-muted-foreground' : undefined}>
            {register.lastClosureSending === 'waiting' ? t('closure_sheet.not_received_waiting') : t('closure_sheet.not_received')}
          </Text>
        )}
        {/* v2's note line: words, not money, so it shows blind too. */}
        {typeof note === 'string' && !!note.trim() && (
          <Text testID="closure-variance-note" className="text-muted-foreground">{t('closure_sheet.note', { note })}</Text>
        )}
        {heldOutSales.map((entry) => {
          const saleCurrency = entry.currency ?? currency;
          const amount = formatMoney({ amount: entry.amountMinor, currency: saleCurrency });
          const sale = entry.storeOrderId ? t('register.sale_order', { amount, id: entry.storeOrderId }) : amount;
          const name = entry.confirmedByName || entry.confirmedBy;
          return (
            <View key={entry.saleId} testID={`closure-held-out-${entry.saleId}`} className="gap-1">
              <Text>{t('closure_sheet.held_out', { sale })}</Text>
              <Text>{t('closure_sheet.held_out_reason')}</Text>
              {entry.cashMinor > 0 && (
                <Text>{t('closure_sheet.held_out_cash', { cash: formatMoney({ amount: entry.cashMinor, currency: saleCurrency }) })}</Text>
              )}
              {!!name && <Text>{t('closure_sheet.confirmed_by', { name })}</Text>}
              {!!entry.confirmedAt && (
                <Text className="text-muted-foreground">
                  {new Date(entry.confirmedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', ...zoneOption(register.timezone) })}
                </Text>
              )}
            </View>
          );
        })}
        {/* Not a figure either (#287). The wording is approved by the Front desk, 2026-09-30. */}
        {closure.breakdowns.tax_rounding_mixed === true && (
          <Text testID="closure-tax-rounding-mixed" className="text-muted-foreground">
            {TAX_ROUNDING_MIXED_NOTE}
          </Text>
        )}
        {closure.breakdowns.tax_includes_store_paid === true && (
          <Text testID="closure-tax-store-paid" className="text-muted-foreground">
            {TAX_STORE_PAID_NOTE}
          </Text>
        )}
        {/* ADR-097: a note, not a figure, so it shows blind too. */}
        {closure.breakdowns.refunds_tax_partial === true && (
          <Text testID="closure-refund-tax-note" className="text-muted-foreground">
            {REFUND_TAX_NOTE}
          </Text>
        )}
        {/* #1537: words, not a figure, so it shows blind too. */}
        {Array.isArray(closure.breakdowns.late_refunds) && closure.breakdowns.late_refunds.length > 0 && (
          <Text testID="closure-late-refund-note" className="text-muted-foreground">
            {LATE_REFUND_NOTE}
          </Text>
        )}
        {Array.isArray(noted) && noted.length > 0 && (
          <>
            {!blind && noted.map(row => {
              if (!row || typeof row !== 'object' || typeof row.refund_id !== 'string' || !Number.isFinite(row.amount_minor)
                || (row.answer !== 'paid_out' && row.answer !== 'no_cash')) return null;
              const values = { n: row.closure_number, amount: formatMoney({ amount: row.amount_minor, currency }) };
              const paid = row.answer === 'paid_out';
              const line = Number.isFinite(row.closure_number)
                ? (paid ? t('closure_sheet.late_refund_paid_out', values) : t('closure_sheet.late_refund_no_cash', values))
                : (paid ? t('closure_sheet.late_refund_paid_out_no_closure', values) : t('closure_sheet.late_refund_no_cash_no_closure', values));
              return (
                <Text key={row.refund_id} testID={`closure-noted-late-refund-${row.refund_id}`}>
                  {line}
                </Text>
              );
            })}
            <Text testID="closure-noted-late-refund-note" className="text-muted-foreground">
              {notedLateRefundNote(noted)}
            </Text>
          </>
        )}
        {late && (
          <View testID="closure-late-card-payments" className="gap-2">
            <Text className="text-base font-medium">{t('closure_sheet.late_card_payments')}</Text>
            <Text testID="closure-late-card-note" className="text-muted-foreground">{t('closure_sheet.late_card_note')}</Text>
            {!blind && late.lines.map(card => (
              <View key={card.paymentId} testID={`closure-late-card-${card.paymentId}`}>
                <Text>{cardText(card)}</Text>
                {card.saleCount !== undefined && <Text className="text-muted-foreground">
                  {t(card.saleCount === 1 ? 'closure_sheet.late_card_add_sale' : 'closure_sheet.late_card_remove_sale')}
                </Text>}
              </View>
            ))}
            {!blind && late.lines.length > 0 && (
              <View testID="closure-late-card-totals" className="gap-1">
                {late.inMinor !== undefined && late.inMinor > 0 && cardTotal(t('closure_sheet.late_card_in'), formatMoney({ amount: late.inMinor, currency }))}
                {late.outMinor !== undefined && late.outMinor > 0 && cardTotal(t('closure_sheet.late_card_out'), formatMoney({ amount: -late.outMinor, currency }))}
                {late.netMinor !== undefined && cardTotal(t('closure_sheet.late_card_net'), formatMoney({ amount: late.netMinor, currency }))}
                {late.saleCount !== undefined && cardTotal(t('closure_sheet.late_card_sales'), `${late.saleCount > 0 ? '+' : ''}${late.saleCount}`)}
                {late.taxRates.map(({ ratePpm, code, netMinor, taxMinor }, index) => {
                  const rate = (ratePpm / 10000).toLocaleString(locale, { maximumFractionDigits: 4 });
                  const net = formatMoney({ amount: netMinor, currency });
                  const label = code && late.taxRates.some((other, i) => i !== index && other.ratePpm === ratePpm)
                    ? t('closure_sheet.late_card_tax_code', { rate, code, net }) : t('closure_sheet.late_card_tax', { rate, net });
                  return cardTotal(label, formatMoney({ amount: taxMinor, currency }), String(index));
                })}
              </View>
            )}
            {!blind && late.unknown.map(card => (
              <View key={card.paymentId} testID={`closure-late-card-unknown-${card.paymentId}`}>
                <Text>{cardText(card)}</Text>
                <Text className="text-muted-foreground">{t('closure_sheet.late_card_unknown', { n: card.closureNumber })}</Text>
              </View>
            ))}
          </View>
        )}
      </>
  );
  const content = presentation === 'side' ? (
      <DialogContent testID="closure-sheet" side="right" className="flex-col overflow-hidden">
        <View className="flex-row items-center gap-3">
          {check}
          <DialogTitle testID="closure-title">{t('closure_sheet.title_written', { number: closure.number })}</DialogTitle>
        </View>
        <ScrollView testID="closure-body" className="flex-1" contentContainerClassName="gap-4">
          {body}
        </ScrollView>
        {printError}
        <View testID="closure-footer" className="flex-row gap-2 border-t border-border pt-4">
          {!blind && !!onPrint && (
            <Button testID="closure-print" variant="outline" size="lg" className="flex-1" disabled={busy} onPress={print}>
              <Text>{busy ? t('closure_panel.printing') : t('closure_sheet.print_closure')}</Text>
            </Button>
          )}
          <Button testID="closure-done" size="lg" className="flex-1" onPress={onDone}>
            <Text>{t('common.done')}</Text>
          </Button>
        </View>
      </DialogContent>
  ) : (
      <DialogContent testID="closure-sheet">
        {check}
        <DialogTitle testID="closure-title">{t('closure_sheet.title')}</DialogTitle>
        <DialogBody testID="closure-body">
          {/* The number stays visible, blind or not: the Z report references it (the Front desk, 2026-09-28). */}
          <Text testID="closure-number" className="text-muted-foreground min-h-11">{t('closure_panel.title', { number: closure.number })}</Text>
          {body}
        </DialogBody>
        {printError}
        {!blind && !!onPrint && (
          <Button testID="closure-print" size="lg" disabled={busy} onPress={print}>
            <Text>{busy ? t('closure_panel.printing') : t('closure_sheet.print_z')}</Text>
          </Button>
        )}
        <Button testID="closure-done" variant="outline" size="lg" onPress={onDone}>
          <Text>{t('common.done')}</Text>
        </Button>
      </DialogContent>
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onDone();
      }}
    >
      {content}
    </Dialog>
  );
}
