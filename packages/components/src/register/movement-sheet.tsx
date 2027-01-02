import { useEffect, useRef, useState } from 'react';
import { Pressable, View, type NativeSyntheticEvent, type TextInput, type TextInputKeyPressEventData } from 'react-native';
import type { MovementType, useRegisterSession } from '@tallyui/pos';
import { movementFieldError, normalizeAmount, parseMinor } from '@tallyui/pos';

import { useCurrencySymbol, useFormatMoney, useMoneyFormat, minorUnitDigits } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { decimalRows, typeDecimal } from '../input/decimal-entry';
import { Keypad } from '../input/keypad';
import { errorText } from '../lib/error-text';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { readMoneyText } from '../lib/money-input';
import { useIsPhone } from '../lib/use-is-phone';
import { tooManyDigits } from '../sale/entry-limits';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Notice } from '../ui/notice';
import { Text } from '../ui/text';
import { keypadText } from './read-amount';

const LABEL_KEYS: Record<MovementType, string> = {
  paid_in: 'register.paid_in',
  paid_out: 'register.paid_out',
  no_sale: 'register.no_sale',
};

// v2's `REASONS` (`movement-sheet.tsx:39`): the store's common reasons per type, v2's keys and order.
const REASON_KEYS: Record<MovementType, readonly { key: string; labelKey: string }[]> = {
  paid_out: [
    { key: 'supplier', labelKey: 'movement_sheet.reason_supplier' },
    { key: 'petty_cash', labelKey: 'movement_sheet.reason_petty_cash' },
    { key: 'bank', labelKey: 'movement_sheet.reason_bank' },
    { key: 'tips', labelKey: 'movement_sheet.reason_tips' },
    { key: 'change', labelKey: 'movement_sheet.reason_change' },
  ],
  paid_in: [
    { key: 'float', labelKey: 'movement_sheet.reason_float' },
    { key: 'change', labelKey: 'movement_sheet.reason_change' },
    { key: 'bank', labelKey: 'movement_sheet.reason_bank' },
  ],
  no_sale: [
    { key: 'change', labelKey: 'movement_sheet.reason_change' },
    { key: 'mistake', labelKey: 'movement_sheet.reason_mistake' },
    { key: 'drawer_check', labelKey: 'movement_sheet.reason_drawer_check' },
  ],
};

const AMOUNT_LABEL_ID = 'movement-amount-label';
const REASON_LABEL_ID = 'movement-reason-label';

export interface MovementSheetProps {
  /** `useRegisterSession`'s return value: records the movement through `register.actions.recordMovement`. */
  register: ReturnType<typeof useRegisterSession>;
  /** The caller mounts this only once a type is chosen, so the sheet always has one to record. */
  type: MovementType;
  /** ISO 4217 code, for parsing the typed amount into minor units. */
  currency: string;
  /** Leads the description line ("Front counter · €100.00 in the drawer · €80.00 after"), as v2's sheet does. */
  registerName?: string;
  onDone?: (id: string, type: MovementType, amountMinor: number) => void;
  onOpenChange: (open: boolean) => void;
  /** A no-sale opens the drawer once recorded (LEDGER 66); there is nothing to open otherwise. */
  onOpenDrawer?: (() => void) | (() => Promise<void>);
  /** Replaces the default reason chips for this type; `[]` shows only "Other…". */
  reasons?: readonly string[];
  /** v2's Pay in / Pay out: a keypad under the amount field edits the same amount (the field still takes typing). Ignored for a no-sale. Default false. */
  keypad?: boolean;
  /** v2's Pay in / Pay out step: the form is drawn in place inside its host (RegisterPanel's `movementInline`), not in its own Dialog, with a Back button that calls `onOpenChange(false)`. Default false. */
  inline?: boolean;
  /** With `inline`: once mounted, focus moves to the amount field, or to Back for a no-sale. Ignored without `inline`. Default false. */
  autoFocus?: boolean;
}

/**
 * Records a paid-in, paid-out or no-sale cash movement. Port provenance (ADR-032 amendment 1):
 * WCPOS `next` `3b5331b5c` `movement-sheet.tsx` (LEDGER 55, 56, 66).
 *
 * The cash moves the moment the cashier confirms, so validation happens before the tap, never
 * after: a refusal afterwards would mean cash already moved with no record of it. A no-sale
 * hides the amount field, always records zero, and opens the drawer once the row is written.
 * Under the title it shows v2's consequence line (`registerName` · the cash expected in the drawer · the cash after this movement),
 * where a blind cashier sees only the register name, and the amount field carries the currency symbol.
 * A paid out that takes a known drawer below zero warns, tones the after-figure bad, and needs a second press; editing the amount disarms it (v2 monorepo#3617).
 * The second press is armed only for the after-figure the cashier saw; a drawer change requires arming again.
 * With `inline`, the same form is drawn in place (no Dialog) under a Back button, for a host that shows it as a step, as v2's register panel does.
 */
export function MovementSheet({ register, type, currency, registerName, onDone, onOpenChange, onOpenDrawer, reasons, keypad, inline, autoFocus }: MovementSheetProps) {
  const t = useT();
  const amountQuestion = type === 'paid_out' ? t('register.amount_question_paid_out') : t('register.amount_question_paid_in');
  const currencySymbol = useCurrencySymbol();
  const formatMoney = useFormatMoney();
  const format = useMoneyFormat();
  const separator = format?.decimalSeparator || '.';
  const digits = minorUnitDigits(currency);
  const [amount, setAmount] = useState('');
  const [armedFor, setArmedFor] = useState<number | undefined>(undefined);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // Two taps before a render must not mint two rows (LEDGER 56): a synchronous ref, not only
  // the rendered busy state, claims the submission the instant the first tap runs.
  const busyRef = useRef(false);
  const [noSaleRecorded, setNoSaleRecorded] = useState(false);
  const noSaleRecordedRef = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [error, setError] = useState('');
  const lastType = useRef(type);
  useEffect(() => {
    // Activity reruns effects when it shows the sheet again, even if the type stayed the same.
    if (lastType.current === type) return;
    lastType.current = type;
    noSaleRecordedRef.current = false;
    setNoSaleRecorded(false);
    setError('');
  }, [type]);
  const reasonRef = useRef<TextInput>(null);
  const amountRef = useRef<TextInput>(null);
  const backRef = useRef<View>(null);
  useEffect(() => {
    if (inline && autoFocus) (amountRef.current ?? backRef.current)?.focus();
  }, [inline, autoFocus]);
  // Escape can still reach the field when the host Dialog prevents default. The ref guards the gap before busy renders.
  const escape = inline ? { onKeyPress: (e: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    if (e.nativeEvent.key === 'Escape' && (!busyRef.current || noSaleRecordedRef.current)) onOpenChange(false);
  } } : {};
  const columns = useIsPhone() ? 2 : 3;
  const chips = reasons
    ? reasons.map((label) => ({ key: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label }))
    : REASON_KEYS[type].map(({ key, labelKey }) => ({ key, label: t(labelKey) }));
  const canonical = readMoneyText(amount, format);
  const refused = !!format && type !== 'no_sale' && amount !== '' && canonical === undefined;
  const fieldError = refused ? 'amount' : movementFieldError({ type, amount: canonical ?? amount, reason });
  const typed = normalizeAmount(canonical ?? amount);
  const tooLarge = type !== 'no_sale' && tooManyDigits(typed);
  const amountMinor = type === 'no_sale' ? 0 : fieldError === 'amount' ? NaN : parseMinor(typed, digits);
  // The server's grammar allows any decimal places and 15 integer digits; the currency and a safe integer allow fewer.
  // recordMovement refuses anything but a safe integer (ADR-068 6a) after the cash has moved, so the same test gates
  // the tap. The amount is checked before the reason.
  const invalid = tooLarge ? 'too_large' : type === 'no_sale' || fieldError === 'amount' ? fieldError
    : Number.isNaN(amountMinor) ? 'places'
    : !Number.isSafeInteger(amountMinor) ? 'amount'
    : fieldError;
  // v2's confirm label (`movement-sheet.tsx:126`): it names the minor amount `confirm` records, in the store's format;
  // an amount the gate refuses (blank, zero, invalid, too many places, too large) reads the bare verb. A no sale keeps "Record".
  const figure = type !== 'no_sale' && !tooLarge && fieldError !== 'amount' && Number.isSafeInteger(amountMinor)
    ? formatMoney({ amount: amountMinor, currency }) : undefined;
  const drawerMinor = !register.blind && typeof register.expected.cash === 'number' ? register.expected.cash : undefined;
  const afterMinor = drawerMinor !== undefined && type !== 'no_sale' && figure !== undefined
    ? drawerMinor + (type === 'paid_in' ? amountMinor : -amountMinor) : undefined;
  const overdraw = type === 'paid_out' && afterMinor !== undefined && afterMinor < 0;
  const armed = overdraw && armedFor === afterMinor;
  const detailSeparator = t('common.detail_separator');
  const drawerLine = [
    registerName,
    drawerMinor !== undefined && t('register.in_the_drawer', { amount: formatMoney({ amount: drawerMinor, currency }) }),
    afterMinor !== undefined && (
      <Text key="after" testID="movement-after" className={cn('text-sm text-muted-foreground', overdraw && 'text-destructive-text')}>
        {t('register.after_amount', { amount: formatMoney({ amount: afterMinor, currency }) })}
      </Text>
    ),
  ].filter(Boolean).flatMap((part, index) => index ? [detailSeparator, part] : [part]);
  const verb = type === 'paid_in' ? (figure ? t('register.put_in', { amount: figure }) : t('register.put_cash_in'))
    : type === 'paid_out' ? (figure ? t('register.take_out', { amount: figure }) : t('register.take_cash_out'))
    : t('movement_sheet.record');
  const editAmount = (next: string | ((amount: string) => string)) => {
    setArmedFor(undefined);
    setAmount(next);
  };
  const confirm = async () => {
    if (invalid || busyRef.current) return;
    if (overdraw && !armed) {
      setArmedFor(afterMinor);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    const trimmedReason = reason.trim();
    try {
      if (type !== 'no_sale' || !noSaleRecordedRef.current) {
        const row = await register.actions.recordMovement({ type, amountMinor, reason: trimmedReason });
        if (type === 'no_sale') {
          noSaleRecordedRef.current = true;
          setNoSaleRecorded(true);
        }
        onDone?.(row.id, type, amountMinor);
      }
      const opening = type === 'no_sale' ? onOpenDrawer?.() : undefined;
      const pending = opening && typeof opening.then === 'function';
      if (pending) await opening;
      if (type === 'no_sale') {
        noSaleRecordedRef.current = false;
        setNoSaleRecorded(false);
      }
      if (!pending || mounted.current) onOpenChange(false);
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const tiles = [...chips, { key: 'other', label: t('movement_sheet.other') }].map(({ key, label }, index) => {
    const other = index === chips.length;
    const testId = !other && key === 'other' ? 'host-other' : key.replace(/_/g, '-');
    const on = !other && reason === label;
    return (
      <Pressable key={`${key}-${index}`} testID={`movement-reason-${testId}`} role="button"
        disabled={noSaleRecorded}
        aria-pressed={other ? undefined : on}
        onPress={() => {
          setReason(on || other ? '' : label);
          if (other) reasonRef.current?.focus();
        }}
        className={cn('flex-1 items-center justify-center rounded-full px-3 py-1.5', on ? 'bg-primary' : 'bg-muted')}>
        <Text className={cn('text-center text-xs font-semibold', on ? 'text-primary-foreground' : 'text-muted-foreground')}>
          {label}
        </Text>
      </Pressable>
    );
  });
  const fields = (
    <>
        {type !== 'no_sale' && (
          <>
            <Label testID="movement-amount-label" nativeID={AMOUNT_LABEL_ID}>
              {amountQuestion}
            </Label>
            <Input>
              <Input.Left>
                <Text testID="movement-amount-symbol" className={cn('text-muted-foreground tabular-nums', keypad ? 'text-2xl' : 'text-sm')}>
                  {currencySymbol(currency)}
                </Text>
              </Input.Left>
              <Input.Field
                ref={amountRef}
                testID="movement-amount"
                {...escape}
                value={amount}
                onChangeText={editAmount}
                keyboardType="decimal-pad"
                className={cn(keypad && 'text-2xl font-semibold tabular-nums', 'pl-1.5')}
                {...(keypad && { showSoftInputOnFocus: false })}
                accessibilityLabel={amountQuestion}
                accessibilityLabelledBy={AMOUNT_LABEL_ID}
              />
            </Input>
            {keypad && (
              <Keypad testID="movement-keypad" fit="shrink" rows={decimalRows(t, digits, separator)}
                onPress={(key) => editAmount((a) => typeDecimal(keypadText(a, format), key, digits, separator, format))} />
            )}
          </>
        )}
        <Label testID="movement-reason-label" nativeID={REASON_LABEL_ID} className="text-base font-normal text-muted-foreground">
          {t('movement_sheet.reason')}
        </Label>
        <View testID="movement-reason-chips" className="w-full gap-2">
          {Array.from({ length: Math.ceil(tiles.length / columns) }, (_, row) => (
            <View key={row} className="flex-row gap-2">
              {Array.from({ length: columns }, (_, column) => (
                <View key={column} className="min-w-0 flex-1">{tiles[row * columns + column]}</View>
              ))}
            </View>
          ))}
        </View>
        <Input>
          <Input.Field
            ref={reasonRef}
            testID="movement-reason"
            editable={!noSaleRecorded}
            {...escape}
            placeholder={t('movement_sheet.reason')}
            value={reason}
            onChangeText={setReason}
            accessibilityLabel={t('movement_sheet.reason')}
            accessibilityLabelledBy={REASON_LABEL_ID}
          />
        </Input>
    </>
  );
  // A second press records the withdrawal, so keep its warning in view outside the scrolling body.
  const notices = (
    <>
        {!!error && noSaleRecorded && (
          <Text role="alert" testID="movement-drawer-error" className="text-destructive">
            {t('movement_sheet.drawer_failed')}
          </Text>
        )}
        {!!error && <Text className="text-destructive">{error}</Text>}
        {!!invalid && (
          <Text testID="movement-invalid" className="text-muted-foreground">
            {invalid === 'too_large' ? t('tender.entry_too_large') : invalid === 'amount' ? t('movement_sheet.invalid_amount') : invalid !== 'places' ? t('movement_sheet.invalid_reason')
              : digits === 0 ? t('movement_sheet.invalid_whole') : t('movement_sheet.invalid_places', { digits })}
          </Text>
        )}
        {overdraw && !invalid && (
          <Notice testID="movement-overdraw" tone="warning" title={t('register.overdraw_title')}>
            {armed ? <Text testID="movement-overdraw-armed">{t('register.overdraw_armed')}</Text> : null}
          </Notice>
        )}
    </>
  );
  const confirmButton = (
    <Button testID="movement-confirm" size="lg" disabled={!!invalid || busy} onPress={confirm} {...ignoreHeldEnterProps()}>
      <Text>{noSaleRecorded ? t('movement_sheet.open_drawer') : busy ? t('movement_sheet.recording') : verb}</Text>
    </Button>
  );
  if (inline) return (
    <View testID="movement-sheet" className="grow gap-3">
      <View className="flex-row items-center gap-2">
        <Button ref={backRef} testID="movement-back" variant="ghost" className="min-h-11" disabled={busy && !noSaleRecorded} onPress={() => onOpenChange(false)}>
          <Text>{t('common.back')}</Text>
        </Button>
        <Text testID="movement-title" role="heading" aria-level={3} className="text-lg font-semibold text-foreground">{t(LABEL_KEYS[type])}</Text>
      </View>
      {!!drawerLine.length && <Text testID="movement-drawer-line" className="text-sm text-muted-foreground">{drawerLine}</Text>}
      {fields}
      {notices}
      {confirmButton}
    </View>
  );
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent testID="movement-sheet" onEscapeKeyDown={(event) => { if (busyRef.current && !noSaleRecordedRef.current) event.preventDefault(); }}>
        <DialogTitle>{t(LABEL_KEYS[type])}</DialogTitle>
        {!!drawerLine.length && <DialogDescription testID="movement-drawer-line">{drawerLine}</DialogDescription>}
        <DialogBody testID="movement-body" keyboardShouldPersistTaps="handled">{fields}</DialogBody>
        {notices}
        {confirmButton}
      </DialogContent>
    </Dialog>
  );
}
