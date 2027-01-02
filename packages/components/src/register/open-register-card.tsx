import { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { useRegisterSession } from '@tallyui/pos';
import { parseMinor, validAmount } from '@tallyui/pos';

import { useCurrencySymbol, useFormatMoney, useMoneyFormat, minorUnitDigits } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { decimalRows, typeDecimal } from '../input/decimal-entry';
import { Keypad } from '../input/keypad';
import { monotonicNow } from '../lib/clock';
import { errorText } from '../lib/error-text';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { moneyInputText } from '../lib/money-input';
import { zoneOption } from '../lib/zone-option';
import { useHeroFieldFit } from '../scale/hero-figure';
import { useRowChevronSize } from '../scale/sort-icon-size';
import { Button } from '../ui/button';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Text } from '../ui/text';
import { amountRefusal, amountRefusalText } from './amount-refusal';
import { keypadText, readAmount } from './read-amount';

const AMOUNT_LABEL_ID = 'open-register-amount-label';
const CONFIRM_PRESS_GUARD_MS = 500;
type RefundAnswer = 'paid_out' | 'not_yet';
type ClockQuestion = NonNullable<Parameters<ReturnType<typeof useRegisterSession>['actions']['openSession']>[0]['acceptClock']>;

export interface OpenRegisterCardProps {
  /** `useRegisterSession`'s return value: opens the session through `register.actions.openSession`. */
  register: ReturnType<typeof useRegisterSession>;
  /** ISO 4217 code, for parsing and formatting the typed amount. */
  currency: string;
  /** The store's configured opening float, minor units; preferred over the last counted cash. */
  configuredFloatMinor?: number | null;
  /** v2's keypad under the figure; its first key replaces the suggested amount. Default false. */
  keypad?: boolean;
  /** Called when the Last closure row is pressed; without it the row is plain text. */
  onLastClosure?: () => void;
  /** Called after `openSession` resolves with the float in minor units (zero if short). */
  onOpened?: (countedFloatMinor: number) => void;
  /** Shows "Choose another register" when `register.registerRefused` (its store has another currency); the app opens its picker. */
  onChooseRegister?: () => void;
  className?: string;
}

/**
 * Opens a register session, prefilled with the configured float or the last counted cash.
 * Port provenance (ADR-032 amendment 1): WCPOS `next` `3b5331b5c` `open-register-card.tsx`
 * (LEDGER 52).
 *
 * The chip choices are already resolved once `expectedFloatMinor` is computed: a late-arriving
 * `configuredFloatMinor` or `register.lastClosure` never overwrites what the cashier already
 * typed, because `enteredAmount` only ever starts from it, never re-derives from it.
 */
export function OpenRegisterCard({ register, currency, configuredFloatMinor, keypad, onLastClosure, onOpened, onChooseRegister, className }: OpenRegisterCardProps) {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const currencySymbol = useCurrencySymbol();
  const format = useMoneyFormat();
  const digits = minorUnitDigits(currency);
  const separator = format?.decimalSeparator || '.';
  const { lastClosure, heldCashMinor } = register;
  const [previousHeld, setPreviousHeld] = useState(heldCashMinor);
  const heldAmount = formatMoney({ amount: heldCashMinor, currency });
  const lastCountedMinor = lastClosure?.counted?.cash ?? null;
  const lastCountHeldCashMinor = register.lastCountHeldCashMinor ?? 0;
  const expectedFloatMinor = configuredFloatMinor ?? (lastCountedMinor === null
    ? null : Math.max(0, lastCountedMinor - lastCountHeldCashMinor));
  const [enteredAmount, setEnteredAmount] = useState<string | null>(null);
  const [fromChip, setFromChip] = useState(false);
  const amount = enteredAmount ?? (!heldCashMinor && expectedFloatMinor != null ? moneyInputText(expectedFloatMinor, currency, format) : '');
  const hero = useHeroFieldFit(amount);
  const rowChevronSize = useRowChevronSize();
  const [busy, setBusy] = useState(false);
  const opening = useRef(false);
  const refunds = register.unlistedRefunds ?? [];
  const asked = refunds.filter(row => row.cashMinor > 0);
  const [answers, setAnswers] = useState(new Map<string, { cashMinor: number; answer: RefundAnswer }>());
  const current = new Map<string, { cashMinor: number; answer: RefundAnswer }>();
  for (const { refundId, cashMinor } of asked) {
    const pick = answers.get(refundId);
    if (pick?.cashMinor === cashMinor) current.set(refundId, pick);
  }
  if (current.size !== answers.size) setAnswers(current);
  const missing = current.size !== asked.length;
  const [error, setError] = useState<{
    text?: string;
    refundsChanged?: boolean;
    recount?: boolean;
    /** The figures the message is about: when either changes, the message and its answers go. */
    figures?: { countedMinor: number; heldCashMinor: number };
    /** The next press answers yes to `belowHeld`, `clock` or both. */
    question?: { label: string; at: number; belowHeld?: boolean; clock?: ClockQuestion };
  } | null>(null);
  const figures = error?.figures;
  const question = error?.question;
  if (previousHeld !== heldCashMinor) {
    setPreviousHeld(heldCashMinor);
    setFromChip(false);
    if (enteredAmount && !fromChip && !register.session) {
      setEnteredAmount('');
      setError({ text: t('register.held_cash_changed'), recount: true });
    } else {
      setEnteredAmount(null);
      if (figures) setError(null);
    }
  }
  const canonical = readAmount(amount, format);
  const digitsRefusal = amountRefusal(amount, canonical, digits);
  const valid = !digitsRefusal && canonical !== undefined && validAmount(canonical, digits);
  const countedMinor = valid ? parseMinor(canonical, digits) : NaN;
  const floatMinor = Math.max(0, countedMinor - heldCashMinor);
  // The figures can change while the opening request is in flight.
  if (previousHeld === heldCashMinor && figures && (figures.countedMinor !== countedMinor || figures.heldCashMinor !== heldCashMinor)) {
    setError(null);
  }
  /** In the device's own zone, as its own clock shows it. */
  const clockTime = (time: string) => new Date(time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const open = async () => {
    if (opening.current || !valid || missing) return;
    if (question && monotonicNow() - question.at < CONFIRM_PRESS_GUARD_MS) return;
    opening.current = true;
    setBusy(true);
    setError(null);
    try {
      await register.actions.openSession({
        expectedFloatMinor, countedFloatMinor: countedMinor, heldCashMinor, ...(question?.belowHeld && { acceptBelowHeld: true }),
        ...(question?.clock && { acceptClock: question.clock }),
        ...(configuredFloatMinor == null && lastCountedMinor !== null && { lastCountHeldCashMinor }),
        ...(refunds.length > 0 && { lateRefunds: asked.map(({ refundId, cashMinor }) => ({
          refundId, cashMinor, answer: current.get(refundId)!.answer,
        })) }),
      });
      onOpened?.(floatMinor);
    } catch (e) {
      if (e instanceof Error && e.name === 'RegisterHeldCashChangedError') {
        setEnteredAmount('');
        setFromChip(false);
        setError({ text: t('register.held_cash_changed'), recount: true });
      } else if (e instanceof Error && e.name === 'RegisterLateRefundsChangedError') {
        setAnswers(new Map());
        setError({ refundsChanged: true });
      } else if (e instanceof Error && e.name === 'RegisterOpeningCountBelowHeldError') {
        const counted = formatMoney({ amount: countedMinor, currency });
        const short = formatMoney({ amount: heldCashMinor - countedMinor, currency });
        setError({
          text: t('register.held_cash_recount', { counted, amount: heldAmount, short }), recount: true,
          figures: { countedMinor, heldCashMinor },
          question: { label: t('register.open_short', { short }), at: monotonicNow(), belowHeld: true, clock: question?.clock },
        });
      } else if (e instanceof Error && e.name === 'RegisterClockRefusedError') {
        const { shown } = e as Error & ClockQuestion;
        setError({ text: t('register.clock_refused', { shown: clockTime(shown) }), recount: true, figures: { countedMinor, heldCashMinor } });
      } else if (e instanceof Error && e.name === 'RegisterClockQuestionError') {
        const { shown, compared, comparedWith } = e as Error & ClockQuestion;
        setError({
          text: comparedWith === 'store'
            ? t('register.clock_off_store', { shown: clockTime(shown), store: clockTime(compared) })
            : t('register.clock_off_last_use', { shown: clockTime(shown), last: clockTime(compared) }),
          recount: true, figures: { countedMinor, heldCashMinor },
          question: { label: t('register.open_anyway'), at: monotonicNow(), belowHeld: question?.belowHeld, clock: { shown, compared, comparedWith } },
        });
      } else {
        setError({ text: errorText(t, e) });
      }
    } finally {
      opening.current = false;
      setBusy(false);
    }
  };
  const message = error?.refundsChanged
    ? (asked.length ? t('register.late_refunds_changed') : t('register.late_refunds_changed_none'))
    : error?.text;
  const amountLabel = t('register.cash_in_drawer', { symbol: currencySymbol(currency) });
  const closureTexts = lastClosure && (
    <>
      <Text className="text-muted-foreground">{t('register.last_closure')}</Text>
      <Text className="text-muted-foreground">
        {!register.blind && lastCountedMinor != null
          ? t('register.closure_amount', { closure: t('register.closure_n', { n: lastClosure.number }), amount: formatMoney({ amount: lastCountedMinor, currency }) })
          : t('register.closure_n', { n: lastClosure.number })}
      </Text>
    </>
  );
  const closureRowProps = { testID: 'open-register-last-closure', className: 'flex-row items-center gap-2 border-t border-border pt-3' };
  const closureRow = lastClosure && (onLastClosure ? (
    <Pressable {...closureRowProps} accessibilityRole="button" onPress={onLastClosure}>
      <ChevronRightIcon size={rowChevronSize} className="text-muted-foreground" />
      {closureTexts}
    </Pressable>
  ) : <View {...closureRowProps}>{closureTexts}</View>);
  const cardProps = { testID: 'open-register-card', className: cn('bg-card gap-3 rounded-md p-4', className) };
  const title = <Text className="text-lg font-semibold">{t('register.open_register')}</Text>;
  if (register.registerRefused) return (
    <View {...cardProps}>
      {title}
      <Text testID="open-register-refused">{t('register.refused_other_currency')}</Text>
      {onChooseRegister && (
        <Button testID="open-register-choose" size="lg" onPress={onChooseRegister}><Text>{t('register.choose_another')}</Text></Button>
      )}
      {closureRow}
    </View>
  );
  return (
    <View {...cardProps}>
      {title}
      {heldCashMinor > 0 && (
        <Text testID="open-register-held-cash">{t('register.held_cash', { amount: heldAmount })}</Text>
      )}
      {asked.map(({ refundId, closureNumber, cashMinor, refundedAt }) => {
        const date = new Date(refundedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium', ...zoneOption(register.timezone) });
        const amount = formatMoney({ amount: cashMinor, currency });
        const sentence = closureNumber === undefined
          ? t('register.late_refund_cash_no_closure', { amount, date })
          : t('register.late_refund_cash', { amount, date, n: closureNumber });
        const paidHelp = closureNumber === undefined
          ? t('register.late_refund_paid_out_help_no_closure')
          : t('register.late_refund_paid_out_help');
        const question = t('register.late_refund_question');
        const pick = (answer: RefundAnswer) => {
          if (busy) return;
          setAnswers(previous => new Map(previous).set(refundId, { cashMinor, answer }));
          if (error?.refundsChanged) setError(null);
        };
        return (
          <View key={refundId} testID={`open-register-late-refund-${refundId}`} className="gap-2">
            <Text>{sentence}</Text>
            <Text>{question}</Text>
            <RadioGroup testID={`open-register-late-refund-pick-${refundId}`} aria-label={`${sentence} ${question}`}
              value={current.get(refundId)?.answer ?? ''} disabled={busy} onValueChange={value => pick(value as RefundAnswer)}>
              {([
                ['paid_out', 'paid-out', t('register.late_refund_paid_out'), paidHelp],
                ['not_yet', 'not-yet', t('register.late_refund_not_yet'), t('register.late_refund_not_yet_help')],
              ] as const).map(([answer, key, label, help]) => (
                <View key={answer} className="min-h-11 flex-row items-center gap-2">
                  <RadioGroupItem value={answer} testID={`open-register-late-refund-${key}-${refundId}`} aria-label={label} />
                  <Text className="text-sm font-medium" onPress={() => pick(answer)}>{label}</Text>
                  <Text className="flex-1 text-xs text-muted-foreground">{help}</Text>
                </View>
              ))}
            </RadioGroup>
          </View>
        );
      })}
      <Label testID="open-register-amount-label" nativeID={AMOUNT_LABEL_ID} className="text-base font-normal text-muted-foreground">
        {amountLabel}
      </Label>
      <Input>
        <Input.Field
          testID="open-register-amount"
          value={amount}
          onChangeText={(text) => {
            setEnteredAmount(text);
            setFromChip(false);
            if (error?.recount) setError(null);
          }}
          className="font-bold tabular-nums"
          style={{ fontSize: hero.fontSize }}
          onLayout={hero.onLayout}
          {...(keypad && { showSoftInputOnFocus: false })}
          keyboardType="decimal-pad"
          accessibilityLabel={amountLabel}
          accessibilityLabelledBy={AMOUNT_LABEL_ID}
        />
      </Input>
      {!heldCashMinor && ([
        ['open-register-chip-configured', 'register.float_default_chip', configuredFloatMinor],
        ['open-register-chip-last', 'register.float_last_chip', register.blind ? null : lastCountedMinor],
      ] as const).map(([testID, label, value]) => {
        if (value == null) return null;
        const selected = countedMinor === value;
        return (
          <Pressable key={testID} testID={testID} accessibilityRole="button" aria-pressed={selected}
            className={cn('min-h-11 items-center justify-center rounded-full px-3', selected ? 'bg-primary' : 'bg-muted')}
            onPress={() => {
              setEnteredAmount(moneyInputText(value, currency, format));
              setFromChip(true);
            }}
          >
            <Text className={selected ? 'text-primary-foreground' : 'text-foreground'}>
              {t(label, { amount: formatMoney({ amount: value, currency }) })}
            </Text>
          </Pressable>
        );
      })}
      {keypad && (
        <Keypad testID="open-register-keypad" fit="shrink" rows={decimalRows(t, digits, separator)}
          onPress={(key) => {
            setEnteredAmount(typeDecimal(fromChip ? '' : keypadText(enteredAmount ?? '', format), key, digits, separator, format));
            setFromChip(false);
            if (error?.recount) setError(null);
          }}
        />
      )}
      {expectedFloatMinor !== null && valid && floatMinor !== expectedFloatMinor && (
        <Text testID="opening-variance" className="text-muted-foreground">
          {t('register.opening_variance', { amount: formatMoney({ amount: floatMinor - expectedFloatMinor, currency }) })}
        </Text>
      )}
      {digitsRefusal && <Text role="alert" testID="open-register-invalid" className="text-destructive">{amountRefusalText(t, digitsRefusal, digits)}</Text>}
      {!!message && <Text className="text-destructive">{message}</Text>}
      {valid && missing && (
        <Text testID="open-register-late-refund-needed">{t('register.late_refund_needed')}</Text>
      )}
      {register.storeTotalsUnused && (
        <Text testID="open-register-totals-unused" className="text-muted-foreground">{t('register.store_totals_unused')}</Text>
      )}
      <Button testID="open-register-button" size="lg" disabled={busy || !valid || missing} onPress={open} {...ignoreHeldEnterProps()}>
        <Text>{busy ? t('register.opening') : question?.label ?? t('register.open_register')}</Text>
      </Button>
      {closureRow}
    </View>
  );
}
