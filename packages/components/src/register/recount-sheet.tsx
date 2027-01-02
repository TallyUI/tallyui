import { useRef, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import type { RecountResult } from '@tallyui/pos';
import { denominationTotal, RECOUNT_REASON_LIMIT, recountApproval, recountCounted, recountReason, recountTenders } from '@tallyui/pos';

import type { ApproverCredentials, Cashier, StoreClosure } from '@tallyui/core';
import { minorUnitDigits, useCurrencySymbol, useMoneyFormat } from '@tallyui/core';
import { useT } from '../i18n';
import { moneyInputText } from '../lib/money-input';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Text } from '../ui/text';
import { amountRefusal, amountRefusalText } from './amount-refusal';
import { DenominationGrid, TenderAmountField } from './count-fields';
import { readAmount } from './read-amount';
import { tenderText } from './register-count';

type Refusal = Extract<RecountResult, { refused: string }>['refused'];

const REFUSAL_KEYS: Record<Refusal, string> = {
  approval_required: 'recount_sheet.refusal_approval_required',
  approval_invalid: 'recount_sheet.refusal_approval_invalid',
  approval_forbidden: 'recount_sheet.refusal_approval_forbidden',
  approval_locked: 'recount_sheet.refusal_approval_locked',
  invalid: 'recount_sheet.refusal_invalid',
  not_found: 'recount_sheet.refusal_not_found',
};
const refusalMessages = new Map(Object.entries(REFUSAL_KEYS));

/** The dialog's top and bottom margin at phone height, as `RefundModal`'s. */
const DIALOG_VERTICAL_MARGIN = 64;

export interface RecountSheetProps {
  /** The store closure to recount, as `closures.get` returns it (with `corrections`).
   * Read once when the sheet mounts; to recount another closure, remount the sheet (key={closure.id}). */
  closure: StoreClosure;
  /** ISO 4217 code: the amount format and the minor-unit digits sent. */
  currency: string;
  /** False disables Record count and shows "Connect to recount" (v2: recount is online only, ADR-093). */
  online: boolean;
  /** The signed-in cashier from `connector.cashier`; undefined or null when the connector has none. Never infer permission from its absence (desk Q2). */
  cashier?: Cashier | null;
  /** Sends the recount, normally `useClosureRecount(...).recount` bound to `closure.id`. */
  onRecount: (input: { counted: Record<string, number>; reason: string; approval?: ApproverCredentials }) => Promise<RecountResult>;
  /** Called after the store records the recount, with the closure it returned. The sheet stays busy until it settles (v2 LEDGER 21), then closes. */
  onSaved: (closure: StoreClosure | undefined) => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
}

/**
 * Records an online recount of one store Z closure (ADR-093; WCPOS v2 `reports/closures/recount-sheet.tsx`).
 * Every tender is typed afresh: nothing is prefilled from the closure and no variance is shown (desk Q4).
 * A reason is required; a manager's approval is optional without a cashier, hidden for one who may
 * manage closures, and required otherwise or once the store asks for it (desk Q2).
 */
export function RecountSheet({ closure, currency, online, cashier, onRecount, onSaved, onOpenChange }: RecountSheetProps) {
  const t = useT();
  const currencySymbol = useCurrencySymbol();
  const format = useMoneyFormat();
  const digits = minorUnitDigits(currency);
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = Math.max(320, windowHeight - DIALOG_VERTICAL_MARGIN);
  const [tenders] = useState(() => recountTenders(closure));
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [pieces, setPieces] = useState<Record<number, number>>({});
  const [notesOpen, setNotesOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [approvalRequired, setApprovalRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Synchronous claims: two taps before a render send one recount, and once the store has recorded
  // one, no retry in this sheet's life may send a second correction.
  const busyRef = useRef(false);
  const recordedRef = useRef(false);
  const [recorded, setRecorded] = useState(false);

  const usingTiles = Object.keys(pieces).length > 0;
  const cashText = usingTiles ? moneyInputText(denominationTotal(pieces), currency, format) : texts.cash ?? '';
  const textOf = (method: string) => (method === 'cash' ? cashText : texts[method] ?? '');
  const canonical = Object.fromEntries(tenders.map((method) => [method, readAmount(textOf(method), format)]));
  const refusalOf = (method: string) => (method === 'cash' && usingTiles ? undefined : amountRefusal(textOf(method), canonical[method], digits));
  const amounts = recountCounted(tenders, Object.fromEntries(tenders.map((method) => [method, canonical[method] ?? ''])), digits);
  const sentReason = recountReason(reason);
  const reasonTooLong = [...reason.trim()].length > RECOUNT_REASON_LIMIT;
  const mode = recountApproval(cashier, approvalRequired);
  const user = username.trim();
  const approvalFilled = !!user && !!password;
  const approvalPartial = !!user !== !!password;
  const disabled = !!closure.currencyMismatch || !online || busy || recorded || 'invalid' in amounts || tenders.some(refusalOf) || sentReason === null
    || (mode === 'required' && !approvalFilled) || (mode === 'optional' && approvalPartial);

  const release = () => {
    busyRef.current = false;
    setBusy(false);
  };
  const save = async () => {
    if (disabled || busyRef.current || recordedRef.current || 'invalid' in amounts || sentReason === null) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const approval = mode !== 'hidden' && approvalFilled ? { approval: { username: user, password } } : {};
    let result: RecountResult;
    try {
      result = await onRecount({ counted: amounts.counted, reason: sentReason, ...approval });
    } catch {
      setError('recount_sheet.failed');
      return release();
    }
    if ('refused' in result) {
      if (result.refused === 'approval_required') setApprovalRequired(true);
      setError(refusalMessages.get(result.refused) ?? 'recount_sheet.refused');
      return release();
    }
    recordedRef.current = true;
    setRecorded(true);
    setPassword('');
    try {
      await onSaved(result.closure);
    } catch {
      setError('recount_sheet.refresh_failed');
      return release();
    }
    release();
    onOpenChange(false);
  };

  const addPieces = (value: number, n: number) => setPieces((previous) => ({ ...previous, [value]: (previous[value] ?? 0) + n }));
  const field = (method: string) => {
    const refusal = refusalOf(method);
    return <TenderAmountField
      key={method}
      testID={`recount-tender-${method}`}
      label={t('register_count.tender_counted', { tender: tenderText(method, t), symbol: currencySymbol(currency) })}
      value={textOf(method)}
      refusal={refusal && amountRefusalText(t, refusal, digits)}
      onChangeText={(value) => {
        // Typing cash clears the tiles, as RegisterCount (LEDGER 65).
        if (method === 'cash') setPieces({});
        setTexts((previous) => ({ ...previous, [method]: value }));
      }}
    />;
  };
  const credential = (id: 'username' | 'password', label: string, value: string, onChangeText: (value: string) => void) => (
    <View className="gap-2">
      <Label nativeID={`recount-${id}-label`}>{label}</Label>
      <Input>
        <Input.Field
          testID={`recount-${id}`}
          value={value}
          onChangeText={onChangeText}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={id === 'password'}
          accessibilityLabel={label}
          accessibilityLabelledBy={`recount-${id}-label`}
        />
      </Input>
    </View>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // A recount or its refresh in flight cannot be dismissed (v2 LEDGER 21).
        if (!open && busyRef.current) return;
        onOpenChange(open);
      }}
    >
      <DialogContent testID="recount-sheet" className="flex-col overflow-hidden" style={{ maxHeight }}>
        <DialogTitle>{t('recount_sheet.title')}</DialogTitle>
        <ScrollView testID="recount-scroll" className="flex-1" contentContainerClassName="gap-3">
          {closure.currencyMismatch && <Text testID="recount-currency">
            {t(closure.currencyMismatch === 'other' ? 'recount_sheet.other_currency' : 'recount_sheet.unknown_currency')}
          </Text>}
          {tenders.filter((method) => method === 'cash').map(field)}
          <Button
            testID="recount-denominations"
            variant="ghost"
            className="min-h-11 flex-row justify-start gap-2 self-start px-0"
            aria-expanded={notesOpen}
            onPress={() => setNotesOpen(!notesOpen)}
          >
            <View className="text-muted-foreground">{notesOpen ? <ChevronDownIcon size={18} className="text-muted-foreground" /> : <ChevronRightIcon size={18} className="text-muted-foreground" />}</View>
            <Text>{t('register_count.by_notes_and_coins')}</Text>
          </Button>
          {notesOpen && (
            <View testID="recount-denomination-tiles" className="gap-2">
              <DenominationGrid currency={currency} pieces={pieces} onAdd={addPieces} />
            </View>
          )}
          {tenders.filter((method) => method !== 'cash').map(field)}
          <Label testID="recount-reason-label" nativeID="recount-reason-label" className="text-base font-normal">{t('recount_sheet.reason')}</Label>
          <Input>
            <Input.Field
              testID="recount-reason"
              value={reason}
              onChangeText={setReason}
              accessibilityLabel={t('recount_sheet.reason')}
              accessibilityLabelledBy="recount-reason-label"
            />
          </Input>
          {reasonTooLong && (
            <Text testID="recount-reason-error" className="text-destructive">{t('recount_sheet.reason_too_long')}</Text>
          )}
          {mode !== 'hidden' && (
            <View testID="recount-approval" className="gap-3">
              <Text testID="recount-approval-heading" role="heading" aria-level={3} className="font-semibold">
                {mode === 'required' ? t('recount_sheet.approval') : t('recount_sheet.approval_optional')}
              </Text>
              {credential('username', t('recount_sheet.username'), username, setUsername)}
              {credential('password', t('recount_sheet.password'), password, setPassword)}
            </View>
          )}
          {!online && <Text testID="recount-offline" className="text-muted-foreground">{t('recount_sheet.offline')}</Text>}
          {!!error && <Text testID="recount-error" role="alert" className="text-destructive">{t(error)}</Text>}
        </ScrollView>
        {/* Pinned below the scroll, as RegisterCount's footer: the tiles must never push it past the fold. */}
        <Button testID="recount-save" className="min-h-14" disabled={disabled} onPress={save}>
          <Text>{busy ? t('recount_sheet.recording') : t('recount_sheet.record')}</Text>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
