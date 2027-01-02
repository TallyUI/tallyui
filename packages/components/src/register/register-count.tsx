import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import type { RegisterHeldPayment } from '@tallyui/core';
import type { UnbookedPageSale, useRegisterSession } from '@tallyui/pos';
import {
  closeNeedsApproval,
  countVariance,
  denominationTotal,
  parseMinor,
  validAmount,
} from '@tallyui/pos';

import { COUNT_NOTE_MAX_CODE_POINTS, useCurrencySymbol, useFormatMoney, useMoneyFormat, minorUnitDigits } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { decimalRows, typeDecimal } from '../input/decimal-entry';
import { Keypad } from '../input/keypad';
import { draws } from '../lib/draws';
import { errorText } from '../lib/error-text';
import { keypadBuffer, moneyInputText } from '../lib/money-input';
import { useIsPhone } from '../lib/use-is-phone';
import { useHeroFieldFit } from '../scale/hero-figure';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { IconButton } from '../ui/icon-button';
import { ArrowDownIcon } from '../ui/icon/arrow-down-icon';
import { ArrowUpIcon } from '../ui/icon/arrow-up-icon';
import { CashRegisterIcon } from '../ui/icon/cash-register-icon';
import { CheckIcon } from '../ui/icon/check-icon';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { ChevronLeftIcon } from '../ui/icon/chevron-left-icon';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Text } from '../ui/text';
import { ToneDisc } from '../ui/tone-disc';
import { amountRefusal, amountRefusalText } from './amount-refusal';
import { DenominationGrid, TenderAmountField } from './count-fields';
import { keypadText, readAmount } from './read-amount';

const AMOUNT_LABEL_ID = 'count-amount-label';

/** The count's result band by variance sign, with v2's glyph and capitalised word. */
const BAND = {
  bad: { band: 'bg-bad-bg', text: 'text-destructive-text', wordKey: 'register_count.short', icon: ArrowDownIcon },
  ok: { band: 'bg-ok-bg', text: 'text-ok', wordKey: 'register_count.over', icon: ArrowUpIcon },
  muted: { band: 'bg-muted', text: 'text-muted-foreground', wordKey: 'register_count.exact', icon: CheckIcon },
} as const;

/** The exact refusal shown when Close is over `varianceThreshold` and the host gives no `approve` (the Front desk, 2026-09-28).
 * The English of `register_count.approval_required`, which `RegisterCount` shows. */
export const APPROVAL_REQUIRED_TEXT = 'Manager approval needed. Ask a manager to approve, or count again.';

/** `varianceText`'s `t`: maps the three variance ids to catalogue words. */
export function varianceWord(key: string, t: ReturnType<typeof useT>): string {
  if (key === 'register.exact') return t('register_count.exact');
  if (key === 'register.short') return t('register_count.variance_short');
  return t('register_count.variance_over');
}

/** Plain-English label for a tender method key: `external` is the till's card tender ('Card');
 * other keys are title-cased. Shared with `ClosureSheet` and `RegisterPanel`.
 * On screen the package uses `tenderText`, which reads the catalogue. */
export const tenderLabel = (method: string) =>
  new Map([['cash', 'Cash'], ['external', 'Card']]).get(method) ??
  method.charAt(0).toUpperCase() + method.slice(1);

export function tenderText(method: string, t: ReturnType<typeof useT>): string {
  if (method === 'cash') return t('common.cash');
  if (method === 'external') return t('register_count.tender_card');
  return tenderLabel(method);
}

export interface RegisterCountProps {
  /** `useRegisterSession`'s return value: `expected`, `blind`, `varianceThreshold`, and `backToSelling`/`closeSession`. */
  register: ReturnType<typeof useRegisterSession>;
  /** ISO 4217 code: denomination faces, parsing and display. */
  currency: string;
  /**
   * Above `register.varianceThreshold`, Close asks for this first, with the count it would close
   * on. `null` refuses and the count stays; without it, Close refuses outright with
   * `APPROVAL_REQUIRED_TEXT`. Its `approvedBy`, `approvedByName`, `approval` (the store's opaque
   * proof, ADR-082), `approvedVariance` and (at register version 7) `approvedRefundIds` and `approvedHeldPayments`
   * from `actions.closureApprovalInput` go to `closeSession`,
   * which enforces the same gate and puts the approver on the Z. A count edited while this is
   * pending, or a variance that moved since (the hook's gate), asks again on the next Close.
   * Also asked on every close that leaves a sale out, whatever the count. Pass the same
   * `leaveOut` to `actions.closureVariance(counted, { leaveOut })`. Without `approve`, the
   * hook decides whether that close is allowed. A zero-argument function still fits.
   */
  approve?: (input: { counted: Record<string, number>; leaveOut?: { saleId: string; amountMinor: number }[] }) => Promise<{
    approvedBy: string;
    approvedByName?: string;
    approval?: string;
    approvedVariance?: Record<string, number>;
    approvedRefundIds?: string[];
    approvedHeldPayments?: RegisterHeldPayment[];
    /** The error from this close's approval request when it could not reach the store.
     * Only an error `neutralFailureClass` calls `'offline'` counts, and the value is never stored. */
    storeUnreachable?: unknown;
  } | null>;
  /** The host's Z-report print, as `ClosureSheet`'s: given, Close reads "Close & print" and awaits it after a successful close; a print failure is the host's to show. */
  onPrint?: () => void | Promise<void>;
  /** Shown instead of the store's message when closing the register or going back to selling fails; the host's `approve` and `onPrint` failures, and the approval-required and sale-in-progress refusals, keep their own text. */
  failureText?: string;
  /** The register's name: the title reads "Close {registerName}", as v2. Without it the title stays "Count the drawer". */
  registerName?: string;
  /** A muted line under the title, as v2's close sheet (its host builds "store · open since time · age · cashier"). Hidden when absent. */
  description?: string;
  /** v2's footer Cancel: shown below Close on a phone and to its left otherwise. It only calls this (the host closes the sheet). Back to selling stays the header's back button. */
  onCancel?: () => void;
  /** While true, Close, back, Cancel and the leave-out button cannot be pressed and no close starts, for example while the app is leaving the count. The typed counts stay. */
  disabled?: boolean;
  /** v2's count-pane notices (records not yet on the server, carts still open), rendered after the notes-and-coins and Other tenders rows, blind or not; the host builds them, usually as `Notice`s. */
  notices?: ReactNode;
  className?: string;
}

/** A store call's rejection, marked so `attempt` can show `failureText` for it and not for the host's own. */
class StoreCallFailed { constructor(readonly cause: unknown) {} }
async function saving(call: () => Promise<unknown>) {
  try {
    await call();
  } catch (e) {
    // The hook's own refusals keep their text (by name: components import no class from pos, ADR-064).
    const own = e instanceof Error && (e.name === 'RegisterApprovalRequiredError' || e.name === 'RegisterTenderInProgressError' || e.name === 'RegisterSaleSavingError'
      || e.name === 'RegisterPageSaleNotBookedError');
    throw own ? e : new StoreCallFailed(e);
  }
}

/**
 * Counts the drawer at close, keypad first as v2: the cash amount typed by its keypad (which folds
 * away once a valid amount loses focus) or by notes and coins (a section closed by default), other
 * tenders kept as typed, a live Expected and Short / Over / Exact result box, and Close (gated by `approve` over threshold, then
 * `onPrint` when given), a header back button (Back to selling), and an optional Cancel. Keypad and fold: WCPOS v2 (monorepo main) `register-count.tsx`.
 * Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `register-count.tsx` (LEDGER
 * 59, 60, 65, 67). Leaves out WCPOS's ApproveSheet and server-demanded `approval_required`
 * (registers c2) — `approve` is the host's own gate, and it runs regardless of `blind`: dropping
 * the server flag would otherwise leave a blind count with no gate at all over threshold.
 */
export function RegisterCount({ register, currency, approve, onPrint, failureText, registerName, description, onCancel, disabled = false, notices, className }: RegisterCountProps) {
  const t = useT();
  const isPhone = useIsPhone();
  const formatMoney = useFormatMoney();
  const currencySymbol = useCurrencySymbol();
  const { session, expected, blind, varianceThreshold, actions } = register;
  const format = useMoneyFormat();
  const separator = format?.decimalSeparator || '.';
  const digits = minorUnitDigits(currency);
  const [pieces, setPieces] = useState<Record<number, number>>({});
  // Resumes an interrupted close's persisted count (LEDGER 59); ordinary counting starts blank.
  const [cashText, setCashText] = useState(() =>
    session?.counted?.cash != null ? moneyInputText(session.counted.cash, currency, format) : '',
  );
  const [others, setOthers] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(session?.counted ?? {})
        .filter(([method]) => method !== 'cash')
        .map(([method, minor]) => [method, moneyInputText(minor, currency, format)]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refusal, setRefusal] = useState('');
  const [sales, setSales] = useState<(UnbookedPageSale & { label: string })[]>([]);
  const [confirming, setConfirming] = useState<typeof sales>();
  const [keypadOpen, setKeypadOpen] = useState(true);
  const [notesOpen, setNotesOpen] = useState(false);
  const [tendersOpen, setTendersOpen] = useState(false);
  const [note, setNote] = useState('');

  const usingTiles = Object.keys(pieces).length > 0;
  const tilesTotal = denominationTotal(pieces);
  const displayAmount = usingTiles ? moneyInputText(tilesTotal, currency, format) : cashText;
  const hero = useHeroFieldFit(displayAmount);
  const cashCanonical = readAmount(cashText, format);
  const cashRefusal = usingTiles ? undefined : amountRefusal(cashText, cashCanonical, digits);
  const valid = usingTiles || (!cashRefusal && cashCanonical !== undefined && validAmount(cashCanonical, digits));
  const amountMinor = usingTiles ? tilesTotal : valid && cashCanonical !== undefined ? parseMinor(cashCanonical, digits) : NaN;
  const variance = countVariance(amountMinor, expected.cash ?? 0);
  const tone = variance < 0 ? 'bad' : variance > 0 ? 'ok' : 'muted';
  const Icon = BAND[tone].icon;
  const needsApproval = valid && closeNeedsApproval(amountMinor, expected.cash ?? 0, varianceThreshold);

  const otherMethods = Object.keys(expected).filter((method) => method !== 'cash');
  const otherCounted = otherMethods
    .map((method) => [method, others[method] ?? ''] as const)
    .filter(([, value]) => value.trim() !== '');
  const otherCanonical = otherCounted.map(([method, value]) => [method, readAmount(value, format)] as const);
  const otherRefusals = new Map(otherCanonical.map(([method, value]) => [method, amountRefusal(others[method] ?? '', value, digits)]));
  const firstOtherRefusal = [...otherRefusals.values()].find(Boolean);
  const otherTendersInvalid = !!firstOtherRefusal || otherCanonical.some(([, value]) => value === undefined || !validAmount(value, digits));
  const counted: Record<string, number> = {
    cash: amountMinor,
    ...Object.fromEntries(otherCanonical.map(([method, value]) => [method, value === undefined ? NaN : parseMinor(value, digits)])),
  };
  // The count on screen now, for an approval that resolves after the cashier edited it.
  const shownCount = useRef('');
  shownCount.current = JSON.stringify(counted);

  // The amount and its keypad are one focus region: on the web a key takes focus before its press
  // lands, and a cashier may enter the count by keys alone, so the keypad collapses when focus
  // LEAVES the region (to a tile, another tender, the footer), never on a move within it (v2).
  const regionRef = useRef<View>(null);
  const pressing = useRef(false);
  const cancelFold = useRef(() => {});
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const mark = (event: Event) => { pressing.current = event.type === 'pointerdown'; };
    for (const type of ['pointerdown', 'pointerup']) document.addEventListener(type, mark, true);
    return () => {
      for (const type of ['pointerdown', 'pointerup']) document.removeEventListener(type, mark, true);
      cancelFold.current();
    };
  }, []);
  const leaveRegion = (event?: { nativeEvent?: unknown }) => {
    const next = (event?.nativeEvent as { relatedTarget?: unknown } | undefined)?.relatedTarget;
    const region = regionRef.current as unknown as { contains?: (node: unknown) => boolean } | null;
    if ((next && region?.contains?.(next)) || !valid) return;
    if (!pressing.current) return setKeypadOpen(false);
    // A press blurs on pointerdown; folding then shifts the layout before release and swallows its click.
    const fold = () => { cancelFold.current(); setKeypadOpen(false); };
    cancelFold.current();
    cancelFold.current = () => ['pointerup', 'click'].forEach((type) => window.removeEventListener(type, fold));
    ['pointerup', 'click'].forEach((type) => window.addEventListener(type, fold));
  };
  const pressKey = (key: string) => {
    // Leaving the tiles starts a fresh count: the typed buffer behind them is stale. So does a zero
    // whose places are full (Clear writes 0.00): a digit could not join it (v2).
    const fresh = usingTiles;
    setPieces({});
    setCashText((previous) => {
      const text = keypadText(previous, format);
      const canonical = keypadBuffer(text, separator, format) ?? text;
      const point = canonical.indexOf(separator);
      const fullZero = Number(canonical.replace(separator, '.')) === 0 && point >= 0 && canonical.length - point - 1 >= digits;
      return typeDecimal(fresh || fullZero ? '' : text, key, digits, separator, format);
    });
  };

  const attempt = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      // The hook's own gate (by name: components import no class from pos, ADR-064).
      if (e instanceof Error && e.name === 'RegisterApprovalRequiredError') setRefusal(t('register_count.approval_required'));
      else if (e instanceof Error && e.name === 'RegisterPageSaleNotBookedError') {
        const list = (e as Error & { sales?: UnbookedPageSale[] }).sales ?? [];
        const entries = list.map((sale) => {
          const amount = formatMoney({ amount: sale.amountMinor, currency: sale.currency }) ?? '';
          const label = sale.storeOrderId ? t('register.sale_order', { amount, id: sale.storeOrderId }) : amount;
          return { ...sale, label };
        });
        setSales(entries);
        setError(entries.length ? t(entries.length === 1 ? 'register_count.not_booked_single' : 'register_count.not_booked_several', {
          sales: entries.map(({ label }) => label).join(', '),
        }) : errorText(t, e));
      } else if (e instanceof StoreCallFailed) setError(failureText ?? errorText(t, e.cause));
      else setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const addPieces = (value: number, n: number) => {
    setPieces((previous) => ({ ...previous, [value]: (previous[value] ?? 0) + n }));
    setKeypadOpen(false);
  };

  const onClose = (leaveOut?: { saleId: string; amountMinor: number }[]) => {
    // The leave-out dialog can stay open while a scan changes a field behind it.
    if (disabled || !valid || otherTendersInvalid) return;
    setRefusal('');
    if (!leaveOut && needsApproval && !approve) {
      setError('');
      setRefusal(t('register_count.approval_required'));
      return;
    }
    void attempt(async () => {
      const input = { counted, ...(leaveOut ? { leaveOut } : {}) };
      const close: Parameters<typeof actions.closeSession>[0] = { ...input, ...(note ? { note } : {}) };
      if (approve && (needsApproval || leaveOut)) {
        const asked = shownCount.current;
        const result = await approve(input);
        if (!result) {
          setRefusal(t('register_count.approval_not_granted'));
          return;
        }
        // The approval is for the count it was asked with; one edited meanwhile asks again.
        if (shownCount.current !== asked) {
          setRefusal(t('register_count.approval_required'));
          return;
        }
        close.approvedBy = result.approvedBy;
        close.approvedByName = result.approvedByName;
        if (result.approval) close.approval = result.approval;
        if (result.approvedVariance) close.approvedVariance = result.approvedVariance;
        if (result.approvedRefundIds !== undefined) close.approvedRefundIds = result.approvedRefundIds;
        if (result.approvedHeldPayments !== undefined) close.approvedHeldPayments = result.approvedHeldPayments;
        if (result.storeUnreachable !== undefined) close.storeUnreachable = result.storeUnreachable;
      }
      await saving(() => actions.closeSession(close));
      await onPrint?.();
    });
  };

  // Guarded as RegisterPanel is, for a caller rendering this before the hook's first snapshot.
  if (!session) return null;

  const buttonWidth = isPhone ? 'w-full' : undefined;
  const closeButton = (
    <Button key="close" testID="count-close" size="lg" className={buttonWidth}
      disabled={!valid || otherTendersInvalid || busy || disabled} onPress={() => onClose()}>
      <Text>{busy ? t('register_count.closing') : onPrint ? t('register_count.close_and_print') : t('common.close_register')}</Text>
    </Button>
  );
  const cancelButton = onCancel && (
    <Button key="cancel" testID="count-cancel" variant="outline" size="lg" className={buttonWidth} disabled={busy || disabled} onPress={onCancel}>
      <Text>{t('common.cancel')}</Text>
    </Button>
  );

  return (
    <View testID="register-count" className={cn('bg-card flex-1 rounded-md', className)}>
      {/* A host shorter than header + list minimum + footer scrolls the whole count; a tall host leaves header and footer pinned. */}
      <ScrollView testID="count-frame" className="flex-1" contentContainerClassName="flex-grow" keyboardShouldPersistTaps="handled">
        {/* Above the tile list, as the footer is below it: on a tall host the way back stays in view while the tiles scroll (v2's dialog header). */}
        <View testID="count-header" className="min-h-11 flex-row items-center gap-3 px-4 py-3">
          <IconButton testID="count-back" variant="ghost" size="lg" accessibilityLabel={t('register_count.back_to_selling')} disabled={busy || disabled}
            onPress={() => attempt(() => saving(actions.backToSelling))}>
            <ChevronLeftIcon size={18} />
          </IconButton>
          <ToneDisc tone="muted" icon={CashRegisterIcon} size="sm" testID="count-header-mark" />
          <View className="min-w-0 flex-1">
            <Text testID="count-title" role="heading" aria-level={2} className="text-lg font-semibold" numberOfLines={1}>{registerName ? t('register_count.title_close', { name: registerName }) : t('register_count.title')}</Text>
            {!!description && <Text testID="count-description" className="text-sm text-muted-foreground">{description}</Text>}
          </View>
        </View>
        <ScrollView testID="count-scroll" className="flex-1 basis-0 min-h-32" contentContainerClassName="gap-4 px-4 py-5" nestedScrollEnabled>
          <Label testID="count-amount-label" nativeID={AMOUNT_LABEL_ID} className="text-base font-normal text-muted-foreground">
            {t('register_count.cash_counted')}
          </Label>
          {/* The region: a blur leaving the field or a key for a target outside it collapses the keypad. */}
          <View ref={regionRef} testID="count-entry" className="gap-4" onBlur={leaveRegion}>
          {/* v2's count: the amount is a hero figure typed in place, its currency symbol in the field. */}
          <Input className="h-16">
            <Input.Left>
              <Text testID="count-amount-symbol" className="text-2xl text-muted-foreground tabular-nums">
                {currencySymbol(currency)}
              </Text>
            </Input.Left>
            <Input.Field
              testID="count-amount"
              className="font-bold tabular-nums pl-1.5 placeholder:font-normal"
              style={{ fontSize: hero.fontSize }}
              onLayout={hero.onLayout}
              placeholder={moneyInputText(0, currency, format)}
              value={displayAmount}
              onChangeText={(value) => {
                // Typing clears the tiles, and a later tile tap replaces the typed amount (LEDGER 65).
                setPieces({});
                setCashText(value);
              }}
              keyboardType="decimal-pad"
              accessibilityLabel={t('register_count.cash_counted')}
              accessibilityLabelledBy={AMOUNT_LABEL_ID}
              onBlur={leaveRegion}
              onFocus={() => setKeypadOpen(true)}
              onPressIn={() => setKeypadOpen(true)}
            />
          </Input>
          {keypadOpen ? (
            <View testID="count-keypad">
              <Keypad testID="count" rows={decimalRows(t, digits, separator)} onPress={pressKey} />
            </View>
          ) : (
            <Text testID="count-tap-to-change" className="text-muted-foreground">{t('register_count.tap_to_edit')}</Text>
          )}
          </View>
          {cashRefusal && <Text role="alert" testID="count-invalid" className="text-destructive">{amountRefusalText(t, cashRefusal, digits)}</Text>}
          {/* v2's result box: Expected, then a tinted band with the word and the unsigned amount. */}
          {!blind && valid && (
            <View testID="count-result" className="overflow-hidden rounded-lg border border-border">
              <View className="min-h-11 flex-row items-center justify-between px-3">
                <Text className="text-muted-foreground">{t('register_count.expected')}</Text>
                <Text testID="count-expected" className="tabular-nums">{formatMoney({ amount: expected.cash ?? 0, currency })}</Text>
              </View>
              <View testID="count-band" className={cn('min-h-11 flex-row items-center justify-between px-3', BAND[tone].band)}>
                <View testID="count-result-lead" className="flex-row items-center gap-2">
                  <Icon size={18} testID="count-result-icon" className={BAND[tone].text} />
                  <Text testID="count-result-word" className={cn('font-semibold', BAND[tone].text)}>{t(BAND[tone].wordKey)}</Text>
                </View>
                <Text testID="count-variance" className="font-semibold tabular-nums">{formatMoney({ amount: Math.abs(variance), currency })}</Text>
              </View>
            </View>
          )}
          <View testID="count-note-field" className="gap-2">
          {/* v2's count note, blind or not; the store keeps a blank one as null. */}
          {/* Caps input at the count note's wire limit (#1218); the till still cuts at 1000 code points before sending. */}
          <Label testID="count-note-label" nativeID="count-note-label" className="text-muted-foreground">{t('register_count.note')}</Label>
          <Input className="h-16">
            <Input.Field
              testID="count-note"
              maxLength={COUNT_NOTE_MAX_CODE_POINTS}
              placeholder={t('register_count.note_placeholder')}
              value={note}
              onChangeText={setNote}
              accessibilityLabelledBy="count-note-label"
            />
          </Input>
          </View>
          <View testID="count-denominations-fold" className="border-t border-border">
          <Button
            testID="count-denominations"
            variant="ghost"
            className="min-h-11 flex-row justify-start gap-2 self-start px-0"
            aria-expanded={notesOpen}
            onPress={() => setNotesOpen(!notesOpen)}
          >
            <View className="text-muted-foreground">{notesOpen ? <ChevronDownIcon size={18} className="text-muted-foreground" /> : <ChevronRightIcon size={18} className="text-muted-foreground" />}</View>
            <Text>{t('register_count.by_notes_and_coins')}</Text>
          </Button>
          </View>
          {notesOpen && (
          <View testID="count-denomination-tiles" className="gap-2">
            <DenominationGrid currency={currency} pieces={pieces} onAdd={addPieces} />
            <Button
              testID="count-clear"
              variant="ghost"
              className="min-h-11 self-end"
              onPress={() => {
                setPieces({});
                setCashText(moneyInputText(0, currency, format));
              }}
            >
              <Text>{t('register_count.clear')}</Text>
            </Button>
          </View>
          )}
          {/* Deviation from v2: v2 shows this toggle even when there is no other tender to open. */}
          {otherMethods.length > 0 && (
          <View testID="count-other-tenders-fold" className="border-t border-border">
          <Button
            testID="count-other-tenders"
            variant="ghost"
            className="min-h-11 flex-row justify-start gap-2 self-start px-0"
            aria-expanded={tendersOpen}
            onPress={() => setTendersOpen(!tendersOpen)}
          >
            <View className="text-muted-foreground">{tendersOpen ? <ChevronDownIcon size={18} className="text-muted-foreground" /> : <ChevronRightIcon size={18} className="text-muted-foreground" />}</View>
            <Text>{t('register_count.other_tenders')}</Text>
          </Button>
          {!tendersOpen && firstOtherRefusal && (
            <Text role="alert" testID="count-other-tenders-invalid" className="text-destructive">{amountRefusalText(t, firstOtherRefusal, digits)}</Text>
          )}
          </View>
          )}
          {tendersOpen && otherMethods.map((method) => {
            const label = t('register_count.tender_counted', { tender: tenderText(method, t), symbol: currencySymbol(currency) });
            const refused = otherRefusals.get(method);
            return (
              <TenderAmountField
                key={method}
                testID={`count-tender-${method}`}
                label={label}
                value={others[method] ?? ''}
                refusal={refused && amountRefusalText(t, refused, digits)}
                onChangeText={(value) => setOthers((previous) => ({ ...previous, [method]: value }))}
              />
            );
          })}
          {/* v2's notices after the fold rows (#1959): the host's pending-records and open-carts Notices. */}
          {draws(notices) && <View testID="count-notices" className="gap-2">{notices}</View>}
          {!!refusal && (
            <Text testID="count-manager-line" className="text-warning-text min-h-11">
              {refusal}
            </Text>
          )}
          {!!error && (
            <Text testID="count-error" className="text-destructive min-h-11">
              {error}
            </Text>
          )}
          {sales.length > 0 && (
            <ConfirmDialog
              testID="count-leave-out-confirm"
              trigger={
                <Button testID="count-leave-out" variant="outline" className="min-h-11" disabled={!valid || otherTendersInvalid || busy || disabled}>
                  <Text>{t(sales.length === 1 ? 'register_count.leave_out_single' : 'register_count.leave_out_several')}</Text>
                </Button>
              }
              open={confirming === sales}
              onOpenChange={(open) => setConfirming(open ? sales : undefined)}
              title={t(sales.length === 1 ? 'register_count.leave_out_title_single' : 'register_count.leave_out_title_several')}
              description={sales.map(({ label, cashMinor, currency }) => [
                t('register_count.stays_out', { sale: label }),
                cashMinor > 0 && t('register_count.leave_out_cash', { cash: formatMoney({ amount: cashMinor, currency }) }),
                t('register_count.next_open'),
              ].filter(Boolean).join(' ')).join('\n')}
              confirmLabel={t(sales.length === 1 ? 'register_count.leave_out_confirm_single' : 'register_count.leave_out_confirm_several')}
              onConfirm={() => {
                if (confirming === sales) onClose(confirming.map(({ saleId, amountMinor }) => ({ saleId, amountMinor })));
              }}
            />
          )}
        </ScrollView>
        {/* Below the tile list, not inside it: at phone height the tiles alone can push these past the fold,
            and the Front desk asked for Close to stay reachable without hunting; a host too short for both scrolls the frame. */}
        <View testID="count-footer" className={isPhone ? 'gap-2 border-t border-border p-4 flex-col' : 'flex-row justify-end gap-2 border-t border-border p-4'}>
          {isPhone ? [closeButton, cancelButton] : [cancelButton, closeButton]}
        </View>
      </ScrollView>
    </View>
  );
}
