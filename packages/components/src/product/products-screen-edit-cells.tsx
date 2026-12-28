import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View, type TextInput } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { minorUnitDigits, ProductEditPricesChangedError, resolvePrice, useFormatMoney, useMoneyFormat,
  type Money, type ProductEditField, type ProductEditSnapshot, type ProductEditTarget, type ProductTraits, type TraitContext } from '@tallyui/core';
import type { ProductEditCell, ProductEditController, ProductEditNotice } from '@tallyui/pos';
import { useT } from '../i18n';
import { moneyInputText } from '../lib/money-input';
import { limitPrice, MAX_COUNT, READ_AS_SCAN } from '../sale/entry-limits';
import { parsePrice } from '../sale/price-form';
import { saleErrorText } from '../sale/sale-error-text';
import { Button, HStack, Switch, Text, Textarea, Toast, ToastClose, ToastDescription, VStack } from '../ui';
import { EntryKeypad } from './entry-keypad';
import { KEYPAD_CELLS } from './keypad-cells';
import { ProductTitle } from './product-title';

type Describe = (field: ProductEditField, snapshot: ProductEditSnapshot) => string | undefined;

export function noticeFor(cell: ProductEditCell | null, field: ProductEditField, key?: string) {
  const matches = (item: ProductEditNotice) => item.field === field && item.key === key;
  return cell?.notice && matches(cell.notice) ? cell.notice : cell?.earlierNotices?.find(matches);
}

export function productEditNoticeText(t: ReturnType<typeof useT>, notice: ProductEditNotice, describe: Describe): string {
  switch (notice.kind) {
    case 'conflict': {
      const value = describe(notice.field, notice.snapshot);
      return value === undefined ? t('product_edit.notice_conflict_gone') : t('product_edit.notice_conflict', { value });
    }
    case 'already': {
      const value = describe(notice.field, notice.snapshot);
      return value === undefined ? t('product_edit.notice_already_unknown') : t('product_edit.notice_already', { value });
    }
    case 'refused':
      if (notice.code === 'forbidden') return t('product_edit.notice_forbidden');
      if (notice.code === 'not_found') return t('product_edit.notice_not_found');
      if (notice.reason === 'sale_not_below_regular') return t('product_edit.notice_sale_not_below_regular');
      return notice.message?.trim() || t('product_edit.notice_refused');
    case 'read_failed': return t('product_edit.notice_read_failed');
    case 'unconfirmed': return notice.error instanceof ProductEditPricesChangedError ? notice.error.message
      : t('product_edit.notice_unconfirmed');
  }
}

function ProductEditNoticeToast({ notice, describe, dismiss }: {
  notice: ProductEditNotice; describe: Describe; dismiss: () => void;
}) {
  const t = useT();
  return <Toast testID="product-edit-notice" variant={notice.kind === 'already' ? 'default' : 'destructive'}>
    <ToastDescription>{productEditNoticeText(t, notice, describe)}</ToastDescription>
    <ToastClose accessibilityRole="button" accessibilityLabel={t('product_edit.dismiss')} onPress={dismiss} />
  </Toast>;
}

interface CellProps { doc: unknown; edit: ProductEditController; traits: ProductTraits }

function targetKey(target: ProductEditTarget | null) {
  return JSON.stringify([target?.productId, target?.variantId]);
}

function useCellTyping(cell: ProductEditCell | null, commitQueued: boolean, setCommitQueued: (queued: boolean) => void, typedDuringRead: boolean, unchanged: (old: ProductEditSnapshot) => boolean,
  applySnapshot: (keep: boolean) => void, field?: ProductEditField, format?: ReturnType<typeof useMoneyFormat>) {
  const phase = cell?.phase, snapshot = cell?.snapshot;
  const state = useRef({ focused: false, unsent: false, sent: false, closed: false, dropped: false });
  const previous = useRef({ snapshot, field, format });
  const previousPhase = useRef(phase);
  const latest = useRef({ typedDuringRead, unchanged, applySnapshot });
  useEffect(() => { latest.current = { typedDuringRead, unchanged, applySnapshot }; });
  useEffect(() => {
    if (phase !== 'saving') state.current.sent = false;
    if (phase === 'idle') state.current.unsent = false;
  }, [phase]);
  useEffect(() => {
    const old = previous.current, draft = state.current;
    previous.current = { snapshot, field, format };
    const focusedDraft = draft.focused && draft.unsent;
    const keep = field === old.field && format === old.format && (latest.current.typedDuringRead ||
      (focusedDraft && !!snapshot && !!old.snapshot && latest.current.unchanged(old.snapshot)));
    if (!keep) {
      draft.unsent = false;
      if (focusedDraft && snapshot && snapshot !== old.snapshot && previousPhase.current === 'saving') draft.closed = true;
    }
    latest.current.applySnapshot(keep);
  }, [snapshot, field, format]);
  useEffect(() => { previousPhase.current = phase; }, [phase]);
  // React keeps a hidden cell's state, so drop what was typed during the read as the cell hides.
  // The hiding itself can blur the cell afterwards; `dropped` stops that blur from queueing the text again.
  useLayoutEffect(() => () => {
    if (previousPhase.current !== 'reading') return;
    state.current.unsent = false;
    state.current.dropped = true;
    latest.current.applySnapshot(false);
  }, []);
  return {
    dropped: () => state.current.dropped,
    setFocus(focused: boolean) {
      if (focused) state.current.dropped = false;
      state.current.focused = focused;
      state.current.closed = false;
      if (!focused) state.current.unsent = false;
      // Back in the cell before the queued commit was sent: the text is a draft again, sent on the next leave or Enter.
      else if (commitQueued) { state.current.unsent = true; setCommitQueued(false); }
    },
    sent() { state.current.sent = true; state.current.unsent = false; },
    type() {
      const draft = state.current;
      const allowed = phase === 'open' || phase === 'reading' || (phase === 'saving' && draft.focused && !draft.sent);
      if (allowed && !draft.closed) { draft.unsent = true; draft.dropped = false; setCommitQueued(false); return true; }
      // The cashier has typed keys the cell does not hold, so the next ones would complete another number.
      if (draft.focused) draft.closed = true;
      return false;
    },
  };
}

/** Whether the text means something the cell has `shown` for this field when typing began during a read: the table's value, or the
 * value of the snapshot still held. The cashier then changed nothing, and sending it would undo a newer value at the store. */
function typedBack(shown: (string | undefined)[] | undefined, text: string, numberOf?: (text: string) => number | string) {
  const value = numberOf?.(text);
  return !!shown?.some((old) => old !== undefined && (text.trim() === old.trim() || (typeof value === 'number' && value === numberOf?.(old))));
}

/** The values the store may have from this cell: the one sent last, and the own one it replaced. While the store `holds` one, it has what
 * this cell sent, so whatever is typed over it is meant, the table's old value too. A finished save or read keeps only what the store has;
 * a new session (idle without a notice) and a new table value while the cell is at rest forget all. */
function useOwnValue<T>(table: string, cell: ProductEditCell | null, stored: T | undefined) {
  const phase = cell?.phase;
  const [own, setOwn] = useState<{ values: T[]; table: string; phase: typeof phase }>({ values: [], table, phase });
  // Settled while rendering, so it is done before the effect that sends a commit queued during the read.
  if (own.table !== table || own.phase !== phase) {
    const busy = [own.phase, phase].some((item) => item === 'saving' || item === 'reading');
    const forget = (own.table !== table && !busy) || (phase === 'idle' && !cell?.notice);
    setOwn({ values: forget ? [] : phase === 'open' ? own.values.filter((value) => value === stored) : own.values, table, phase });
  }
  const held = own.values.filter((value) => value === stored);
  return { add: (value: T) => setOwn({ values: [...held, value], table, phase }), holds: held.length > 0 };
}

// The barcode field and its hidden copy share every class that decides where a line ends and how high it is.
const BARCODE_BOX = 'rounded-md border px-3 py-2 text-[14px] leading-[20px] web:text-[16px] web:leading-[24px] web:[font-family:inherit]';
interface BarcodeCellProps { doc: unknown; edit?: ProductEditController; traits: ProductTraits }
export function EditableBarcodeCell(props: BarcodeCellProps) {
  const target = !props.edit || props.traits.getVariantCount(props.doc) > 1 ? null : props.edit.targetOf(props.doc);
  return <BarcodeCell key={targetKey(target)} {...props} target={target} />;
}

function BarcodeCell({ doc, edit, traits, target }: BarcodeCellProps & { target: ProductEditTarget | null }) {
  const t = useT();
  const display = traits.getBarcode(doc);
  const cell = edit && target ? edit.stateOf(target) : null;
  const notice = noticeFor(cell, 'barcode');
  const snapshot = cell?.snapshot;
  const inputRef = useRef<TextInput>(null);
  const [text, setText] = useState('');
  const [readDisplay, setReadDisplay] = useState<string | null>(null);
  const typedDuringRead = readDisplay !== null;
  const keepTyped = readDisplay === (snapshot?.barcode?.value ?? '');
  const [commitQueued, setCommitQueued] = useState(false);
  const latest = useRef({ keepTyped, commit, snapshot });
  useEffect(() => { latest.current = { keepTyped, commit, snapshot }; });
  const typing = useCellTyping(cell, commitQueued, setCommitQueued, keepTyped, old => !typedDuringRead && old.barcode?.value === snapshot?.barcode?.value, keep => {
    setReadDisplay(null);
    if (keep) return;
    setCommitQueued(false);
    setText(snapshot?.barcode?.value ?? '');
  });
  useEffect(() => {
    if (notice?.kind === 'refused') {
      setText(latest.current.snapshot?.barcode?.value ?? '');
    }
  }, [notice]);
  useEffect(() => {
    if (commitQueued && cell?.phase === 'open') {
      setCommitQueued(false);
      if (latest.current.keepTyped) latest.current.commit();
    }
    if (cell?.phase === 'idle') { setCommitQueued(false); setReadDisplay(null); }
  }, [cell?.phase, commitQueued]);

  const plain = <Text testID="product-barcode">{display || '—'}</Text>;
  if (!edit || !target || !cell) return plain;
  function blurOrSubmit() {
    if (cell?.phase === 'reading' && typedDuringRead) setCommitQueued(!typing.dropped());
    else commit();
  }
  function commit() {
    if (!edit || !target || (cell?.phase !== 'open' && cell?.phase !== 'saving') || !snapshot?.barcode) return;
    if (text === (snapshot.barcode.value ?? '')) return;
    const next = text.trim() === '' ? null : text.trim();
    setText(next ?? '');
    if (next !== snapshot.barcode.value) { typing.sent(); edit.commit(target, 'barcode', next); }
  }
  const describe: Describe = (field, fresh) => field === 'barcode' && fresh.barcode ? fresh.barcode.value ?? t('product_edit.no_barcode') : undefined;
  const shown = cell.phase === 'open' || cell.phase === 'saving' || (cell.phase === 'reading' && typedDuringRead) ? text : display ?? '';
  const webNode = () => Platform.OS === 'web' ? inputRef.current as unknown as HTMLTextAreaElement | null : null;
  return <VStack space="none" className="gap-1 self-stretch">
    {cell.phase === 'open' && !snapshot?.barcode ? <>
      {plain}
      <Text testID="product-edit-locked">{t('product_edit.not_editable')}</Text>
    </> : // As wide as its column. In a table as wide as its content it counts for the 201 px of a one-line input, whatever the text.
    <View className="min-w-0 self-stretch web:w-[201px] web:min-w-full web:max-w-full">
      {/* A one-line field cuts the last digits off without a sign, and the rest reads as another barcode. This hidden copy of the
          text wraps in the same box, so it gives the field its height at every column width. */}
      <Text testID="product-barcode-measure" pointerEvents="none" maxFontSizeMultiplier={0}
        aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        className={BARCODE_BOX + ' border-transparent opacity-0 web:invisible'}>{shown || ' '}</Text>
      <FontTextInput ref={inputRef} testID="product-edit-barcode" accessibilityLabel={t('common.barcode')} multiline blurOnSubmit
        className={BARCODE_BOX + ' absolute inset-0 h-full w-full web:resize-none border-border bg-background text-foreground'}
        textAlignVertical="top" autoCapitalize="none" autoCorrect={false} value={shown}
        // Tab selects a one-line field's text but not a textarea's, and a scan during the read must replace the number. A click (:active) places the caret.
        onFocus={() => { if (webNode()?.matches(':not(:active)')) webNode()?.select(); typing.setFocus(true); edit.open(target, 'barcode'); }}
        onBlur={() => { typing.setFocus(false); blurOrSubmit(); }} onSubmitEditing={blurOrSubmit}
        onChangeText={(raw) => {
          if (!typing.type()) return;
          const next = raw.replace(/[\r\n]/g, ''), node = webNode();
          if (node && next !== raw) {
            const caret = raw.slice(0, node.selectionStart).replace(/[\r\n]/g, '').length;
            // Written now, as in the name cell, so React's controlled restore does not move the caret to the end.
            node.value = next;
            node.setSelectionRange(caret, caret);
          }
          setText(next);
          if (cell.phase === 'reading' && !typedDuringRead) setReadDisplay(display ?? '');
        }} />
    </View>}
    {cell.phase === 'reading' || cell.phase === 'saving' ? <ActivityIndicator size="small" testID="product-edit-busy" /> : null}
    {notice ? <ProductEditNoticeToast notice={notice} describe={describe} dismiss={() => cell.earlierNotices ? edit.dismiss(target, notice) : edit.dismiss(target)} /> : null}
  </VStack>;
}

function useRestoreOnRefusal(notice: ProductEditNotice | null | undefined, field: ProductEditField,
  snapshot: ProductEditSnapshot | null | undefined, restore: () => void) {
  const latest = useRef(restore);
  const restored = useRef(false);
  useEffect(() => { latest.current = restore; });
  useEffect(() => { restored.current = false; }, [snapshot, field]);
  useEffect(() => {
    if (notice?.kind === 'refused' && notice.field === field) {
      latest.current();
      restored.current = true;
    }
  }, [notice, field]);
  return restored;
}

type NameCellProps = CellProps & { numberOfLines?: number };
export function EditableNameCell(props: NameCellProps) {
  const target = props.edit.targetOf(props.doc);
  return <NameCell key={targetKey(target)} {...props} target={target} />;
}

function NameCell({ doc, edit, traits, numberOfLines, target }: NameCellProps & { target: ProductEditTarget | null }) {
  const t = useT();
  const cell = target ? edit.stateOf(target) : null;
  const snapshot = cell?.snapshot;
  const notice = noticeFor(cell, 'name');
  const name = snapshot?.name;
  const [editing, setEditing] = useState(false);
  const [height, setHeight] = useState(44);
  const textareaRef = useRef<TextInput>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [typedDuringRead, setTypedDuringRead] = useState(false);
  const [started, setStarted] = useState<(string | undefined)[]>();
  const own = useOwnValue<string>(traits.getName(doc), cell, name?.value.trim());
  const [commitQueued, setCommitQueued] = useState(false);
  const latest = useRef({ typedDuringRead, commit });
  useEffect(() => { latest.current = { typedDuringRead, commit }; });
  const typing = useCellTyping(cell, commitQueued, setCommitQueued, typedDuringRead, old => old.name?.value === name?.value, keep => {
    if (latest.current.typedDuringRead) setTypedDuringRead(false);
    if (keep) return;
    setCommitQueued(false); setStarted(undefined);
    setText(name?.value ?? '');
    setError(undefined);
  });
  useRestoreOnRefusal(notice, 'name', snapshot, () => setText(name?.value ?? ''));
  useEffect(() => {
    if (commitQueued && cell?.phase === 'open') { setCommitQueued(false); if (latest.current.commit()) setEditing(false); }
    if (cell?.phase === 'idle') { setCommitQueued(false); setTypedDuringRead(false); setStarted(undefined); setEditing(false); }
  }, [cell?.phase, commitQueued]);
  // scrollHeight never drops below the box's inner height, so measure with the box collapsed.
  // Updating React state here would cause a render loop.
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !textareaRef.current) return;
    const node = textareaRef.current as unknown as HTMLTextAreaElement;
    node.style.height = '0px';
    const scrollHeight = node.scrollHeight;
    node.style.height = Math.max(44, scrollHeight) + 'px';
  });

  if (!target || !cell) return <ProductTitle doc={doc} numberOfLines={numberOfLines} />;
  const shown = cell.phase === 'open' || cell.phase === 'saving' || (cell.phase === 'reading' && typedDuringRead) ? text : traits.getName(doc);
  function blurOrSubmit() {
    if (cell?.phase === 'reading' && typedDuringRead) setCommitQueued(!typing.dropped());
    else if (commit()) setEditing(false);
  }
  function commit() {
    if (!target || (cell?.phase !== 'open' && cell?.phase !== 'saving') || !name) return true;
    if (!own.holds && typedBack(started, text)) { setText(name.value); setError(undefined); setStarted(undefined); return true; }
    const next = text.trim();
    if (!next) { setError(t('product_edit.name_required')); return false; }
    setStarted(undefined);
    if (next !== name.value.trim()) { typing.sent(); own.add(next); edit.commit(target, 'name', next); }
    return true;
  }
  const describe: Describe = (field, fresh) => field === 'name' && fresh.name ? '“' + fresh.name.value + '”' : undefined;
  return <VStack space="none" className="gap-1 self-stretch">
    {cell.phase === 'open' && !name ? <>
      <ProductTitle doc={doc} numberOfLines={numberOfLines} />
      <Text testID="product-edit-locked">{t('product_edit.not_editable')}</Text>
    </> : !editing ?
    // At rest v2's EditableField is an outline Button with h-ctl (44) and rounded-control (8 px).
    // TallyUI's Button defaults to 40 px and rounded-md, hence h-11 rounded-lg.
    <Button variant="outline" testID="product-edit-name" className="h-11 max-w-full self-stretch justify-start rounded-lg border-border web:hover:bg-accent"
      onPress={() => { typing.setFocus(true); setEditing(true); edit.open(target, 'name'); }}>
      <Text className="min-w-0 shrink font-bold" numberOfLines={1}>{shown}</Text>
    </Button> :
    // v2's Textarea grows from one control's height (min-h-ctl, py-3).
    <Textarea testID="product-edit-name" accessibilityLabel={t('common.name')} autoFocus blurOnSubmit
      onFocus={() => typing.setFocus(true)}
      className="min-h-11 self-stretch rounded-lg border-border bg-background px-3 py-3 text-base text-foreground"
      ref={textareaRef}
      {...(Platform.OS !== 'web' && {
        style: { height: Math.max(44, height) },
        onContentSizeChange: (event) => setHeight(event.nativeEvent.contentSize.height),
      })}
      value={shown} onBlur={() => { typing.setFocus(false); blurOrSubmit(); }} onSubmitEditing={blurOrSubmit}
      onChangeText={(next) => {
        if (!typing.type()) return;
        const normalised = next.replace(/\s*[\r\n]+\s*/g, ' ');
        if (Platform.OS === 'web' && normalised !== next) {
          const node = textareaRef.current as unknown as HTMLTextAreaElement | null;
          if (node && typeof node.selectionStart === 'number') {
            const caret = Math.min(normalised.length, next.slice(0, node.selectionStart).replace(/\s*[\r\n]+\s*/g, ' ').length);
            // Write now so React's controlled restore after layout effects won't move the caret to the end.
            node.value = normalised;
            node.setSelectionRange(caret, caret);
          }
        }
        setText(normalised); setError(undefined);
        if (cell.phase === 'reading') { if (!typedDuringRead) setStarted([shown, name?.value]); setTypedDuringRead(true); }
      }} />}
    {cell.phase === 'reading' || cell.phase === 'saving' ? <ActivityIndicator size="small" testID="product-edit-busy" /> : null}
    {error ? <Text testID="product-edit-error">{error}</Text> : null}
    {notice ? <ProductEditNoticeToast notice={notice} describe={describe} dismiss={() => cell.earlierNotices ? edit.dismiss(target, notice) : edit.dismiss(target)} /> : null}
  </VStack>;
}

/** The snapshot's basis as a short line, when it differs from the price the table shows; undefined when they agree. A shown price without its own tax flag
 * (the store-level setting applies) never differs on tax. */
function basisHint(t: ReturnType<typeof useT>, price: { currency: string; taxInclusive: boolean }, shown: { currency: string; taxInclusive?: boolean }): string | undefined {
  const currency = price.currency.toUpperCase();
  const currencyDiffers = currency !== shown.currency.toUpperCase();
  const taxDiffers = shown.taxInclusive !== undefined && shown.taxInclusive !== price.taxInclusive;
  if (currencyDiffers) {
    if (!taxDiffers) return t('product_edit.basis_currency', { currency });
    return t(price.taxInclusive ? 'product_edit.basis_currency_inclusive' : 'product_edit.basis_currency_exclusive', { currency });
  }
  return taxDiffers ? t(price.taxInclusive ? 'product_edit.basis_inclusive' : 'product_edit.basis_exclusive') : undefined;
}

type PriceCellProps = CellProps & {
  field: 'basePrice' | 'salePrice'; context?: TraitContext; currencySymbol?: string; look?: 'quiet' | 'field';
};
export function EditablePriceCell(props: PriceCellProps) {
  const target = props.edit.targetOf(props.doc);
  return <PriceCell key={targetKey(target)} {...props} target={target} />;
}

function PriceCell({ doc, field, edit, traits, context, currencySymbol = '$', look = 'quiet', target }: PriceCellProps & { target: ProductEditTarget | null }) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const format = useMoneyFormat();
  const display = (money: Money) => formatMoney(money) ?? `${currencySymbol}${moneyInputText(money.amount, money.currency, format)}`;
  const resolved = resolvePrice(traits.getPrices(doc, context), context?.currency);
  const pulled = field === 'basePrice' ? resolved?.was ?? resolved?.current : resolved?.was && resolved.current;
  const shown = pulled ?? resolved?.current;
  const cell = target ? edit.stateOf(target) : null;
  const snapshot = cell?.snapshot;
  const notice = noticeFor(cell, field);
  const price = snapshot?.[field];
  const [draft, setText] = useState<string>();
  const storedText = price?.amount == null ? '' : moneyInputText(price.amount, price.currency, format);
  const text = draft ?? storedText;
  const [error, setError] = useState<string>();
  const [readAsScan, setReadAsScan] = useState(false);
  const [typedDuringRead, setTypedDuringRead] = useState(false);
  const [started, setStarted] = useState<(string | undefined)[]>();
  const own = useOwnValue<number | null>(`${field} ${pulled?.amount} ${pulled?.currency}`, cell, price?.amount);
  const [commitQueued, setCommitQueued] = useState(false);
  const latest = useRef({ typedDuringRead, commit });
  useEffect(() => { latest.current = { typedDuringRead, commit }; });
  const typing = useCellTyping(cell, commitQueued, setCommitQueued, typedDuringRead, old => old[field]?.amount === price?.amount &&
    old[field]?.currency === price?.currency && old[field]?.taxInclusive === price?.taxInclusive, keep => {
    if (latest.current.typedDuringRead) setTypedDuringRead(false);
    if (keep) return;
    setCommitQueued(false); setStarted(undefined);
    setText(undefined);
    setError(undefined);
  }, field, format);
  const restored = useRestoreOnRefusal(notice, field, snapshot, () => setText(undefined));
  useEffect(() => {
    if (commitQueued && cell?.phase === 'open') { setCommitQueued(false); latest.current.commit(); }
    if (cell?.phase === 'idle') { setCommitQueued(false); setTypedDuringRead(false); setStarted(undefined); }
  }, [cell?.phase, commitQueued]);

  if (!target || !cell) return <Text>{pulled ? display(pulled) : '—'}</Text>;
  const hint = (cell.phase === 'open' || cell.phase === 'saving') && price && shown ? basisHint(t, price, shown) : undefined;
  function blurOrSubmit() {
    if (cell?.phase === 'reading' && typedDuringRead) setCommitQueued(!typing.dropped());
    else commit();
  }
  function commit() {
    if (!target || (cell?.phase !== 'open' && cell?.phase !== 'saving') || !price) return;
    if (restored.current && draft === undefined) return;
    if (!own.holds && typedBack(started, text, raw => parsePrice(raw, price.currency, format))) { setText(undefined); setError(undefined); setStarted(undefined); return; }
    // A product with no sale price yet has only its regular price to compare a new one with.
    const stored = Math.max(price.amount ?? 0, snapshot?.basePrice?.amount ?? 0);
    const amount = field === 'salePrice' && !text.trim() ? null
      : limitPrice(parsePrice(text, price.currency, format), text, price.currency, stored, format);
    if (typeof amount === 'string') setError(amount);
    else { if (amount !== price.amount) { typing.sent(); own.add(amount); } setStarted(undefined); edit.commit(target, field, amount); }
  }
  const describe: Describe = (changed, fresh) => {
    if (changed !== field) return undefined;
    const value = fresh[field];
    if (!value) return undefined;
    return value.amount === null ? t('product_edit.no_sale_price') : display({ amount: value.amount, currency: value.currency });
  };
  const showSnapshot = cell.phase === 'open' || cell.phase === 'saving';
  const busy = cell.phase === 'reading' && !typedDuringRead;
  const value = showSnapshot || (cell.phase === 'reading' && typedDuringRead) ? text : pulled ? moneyInputText(pulled.amount, pulled.currency, format) : '';
  const label = t(field === 'basePrice' ? 'products_screen.regular_price' : 'products_screen.sale_price');
  const focus = () => { typing.setFocus(true); edit.open(target, field); };
  const blur = () => { typing.setFocus(false); blurOrSubmit(); };
  const change = (next: string) => {
    if (!typing.type()) return false;
    setReadAsScan(false);
    setText(next); setError(undefined);
    if (cell.phase === 'reading') { if (!typedDuringRead) setStarted([value, price && storedText]); setTypedDuringRead(true); }
    return true;
  };
  function close(discard: boolean) {
    if (!discard) return blur();
    typing.setFocus(false);
    setText(undefined); setError(undefined);
    setTypedDuringRead(false); setStarted(undefined); setCommitQueued(false);
  }
  const money = showSnapshot ? price?.amount == null ? null : { amount: price.amount, currency: price.currency } : pulled;
  return <VStack space="none" className="gap-1 self-stretch">
    {cell.phase === 'open' && !price ? <>
      <Text>{pulled ? display(pulled) : '—'}</Text>
      <Text testID="product-edit-locked">{t('product_edit.not_editable')}</Text>
    </> : <>{KEYPAD_CELLS ? <EntryKeypad kind="price" testID={`product-edit-${field}`} label={label}
      text={value} rest={(showSnapshot || typedDuringRead) && text !== storedText ? text : money ? display(money) : '—'}
      places={minorUnitDigits(price?.currency ?? shown?.currency ?? context?.currency ?? '')} separator={format?.decimalSeparator || '.'}
      busy={busy} onOpen={focus} onText={change} onClose={close}
      onScan={() => setReadAsScan(true)}
      className={look === 'field' ? 'mx-0 h-11 min-w-10 max-w-full rounded-lg border border-border bg-card px-3' : undefined} />
      : <FontTextInput testID={`product-edit-${field}`} accessibilityLabel={label}
        inputMode="decimal" className="min-w-0 self-stretch rounded-md border border-border bg-background px-3 py-2 text-right text-foreground"
        value={value} onFocus={focus} onBlur={blur} onSubmitEditing={blurOrSubmit} onChangeText={change} />}
      {hint ? <Text testID="product-edit-basis" className="text-right text-xs text-muted-foreground">{hint}</Text> : null}
    </>}
    {cell.phase === 'reading' || cell.phase === 'saving' ? <ActivityIndicator size="small" testID="product-edit-busy" /> : null}
    {error || readAsScan ? <Text testID="product-edit-error">{saleErrorText(t, error || READ_AS_SCAN)}</Text> : null}
    {notice ? <ProductEditNoticeToast notice={notice} describe={describe} dismiss={() => cell.earlierNotices ? edit.dismiss(target, notice) : edit.dismiss(target)} /> : null}
  </VStack>;
}

export function EditableStockCell(props: CellProps) {
  const target = props.edit.targetOf(props.doc);
  return <StockCell key={targetKey(target)} {...props} target={target} />;
}

function StockCell({ doc, edit, traits, target }: CellProps & { target: ProductEditTarget | null }) {
  const t = useT();
  const quantity = traits.getStock(doc).quantity;
  const cell = target ? edit.stateOf(target) : null;
  const snapshot = cell?.snapshot;
  const notice = noticeFor(cell, 'stockOnHand');
  const manageNotice = noticeFor(cell, 'manageStock');
  const stock = snapshot?.stockOnHand;
  const manage = snapshot?.manageStock?.value;
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [readAsScan, setReadAsScan] = useState(false);
  const [typedDuringRead, setTypedDuringRead] = useState(false);
  const [started, setStarted] = useState<(string | undefined)[]>();
  const own = useOwnValue<number | null>(String(quantity), cell, stock?.quantity);
  const [commitQueued, setCommitQueued] = useState(false);
  const latest = useRef({ typedDuringRead, commit });
  useEffect(() => { latest.current = { typedDuringRead, commit }; });
  const typing = useCellTyping(cell, commitQueued, setCommitQueued, typedDuringRead, old => old.stockOnHand?.quantity === stock?.quantity &&
    old.stockOnHand?.location?.id === stock?.location?.id, keep => {
    if (latest.current.typedDuringRead) setTypedDuringRead(false);
    if (keep) return;
    setCommitQueued(false); setStarted(undefined);
    setText(String(stock?.quantity ?? ''));
    setError(undefined);
  });
  const restored = useRestoreOnRefusal(notice, 'stockOnHand', snapshot, () => setText(String(stock?.quantity ?? '')));
  useEffect(() => {
    if (commitQueued && cell?.phase === 'open') { setCommitQueued(false); latest.current.commit(); }
    if (cell?.phase === 'idle') { setCommitQueued(false); setTypedDuringRead(false); setStarted(undefined); }
  }, [cell?.phase, commitQueued]);

  function blurOrSubmit() {
    if (cell?.phase === 'reading' && typedDuringRead) setCommitQueued(!typing.dropped());
    else commit();
  }
  function commit() {
    if (!target || (cell?.phase !== 'open' && cell?.phase !== 'saving') || !stock) return;
    if (restored.current && text === String(stock.quantity ?? '')) return;
    if (!own.holds && typedBack(started, text, raw => /^-?\d+$/.test(raw.trim()) ? Number(raw) : raw)) {
      setText(String(stock.quantity ?? '')); setError(undefined); setStarted(undefined);
      return;
    }
    if (text.trim() === '' && stock.quantity === null) return;
    const count = Number(text.trim());
    if (!/^-?\d+$/.test(text.trim())) setError(t('product_edit.whole_number'));
    // A count already over the limit in the store can still be corrected, up to its own size.
    else if (Math.abs(count) > Math.max(MAX_COUNT, Math.abs(stock.quantity ?? 0))) setError(t('pos_cart.number_too_large'));
    else { if (count !== stock.quantity) { typing.sent(); own.add(count); } setStarted(undefined); edit.commit(target, 'stockOnHand', count); }
  }
  const describe: Describe = (field, fresh) => {
    if (field === 'stockOnHand' && fresh.stockOnHand) return String(fresh.stockOnHand.quantity ?? t('product_edit.no_count'));
    if (field === 'manageStock' && fresh.manageStock) return fresh.manageStock.value === 'inherit'
      ? t('product_edit.parent_setting') : t(fresh.manageStock.value === 'on' ? 'product_edit.stock_management_on' : 'product_edit.stock_management_off');
    return undefined;
  };
  const locked = cell?.phase === 'open' && !stock;
  const showSnapshot = cell?.phase === 'open' || cell?.phase === 'saving';
  const toggles = cell?.phase === 'open' && !!manage;
  const reads = target !== null && cell?.phase === 'idle';
  function readManage() {
    if (target && cell?.phase === 'idle') edit.open(target, 'manageStock');
  }
  const value = showSnapshot || (cell?.phase === 'reading' && typedDuringRead) ? text : String(quantity ?? '');
  const label = t('products_screen.stock_on_hand');
  const focus = () => { if (target) { typing.setFocus(true); edit.open(target, 'stockOnHand'); } };
  const blur = () => { typing.setFocus(false); blurOrSubmit(); };
  function change(next: string) {
    if (!cell || !typing.type()) return false;
    setReadAsScan(false);
    setText(next); setError(undefined);
    if (cell.phase === 'reading') { if (!typedDuringRead) setStarted([value, stock && String(stock.quantity ?? '')]); setTypedDuringRead(true); }
    return true;
  }
  function close(discard: boolean) {
    if (!discard) return blur();
    typing.setFocus(false);
    setText(String(stock?.quantity ?? '')); setError(undefined);
    setTypedDuringRead(false); setStarted(undefined); setCommitQueued(false);
  }
  return <VStack space="none" className="items-center gap-1 self-stretch">
    {!target || locked ? <Text testID="product-stock-quantity">{quantity === undefined || manage === 'off' ? '—' : String(quantity)}</Text>
      // The Manage switch's coarse-pointer band overlaps the input's bottom edge, so the input must win those taps.
      : KEYPAD_CELLS ? <EntryKeypad kind="count" testID="product-edit-stockOnHand" label={label}
        text={value} rest={(showSnapshot || typedDuringRead) && text !== String(stock?.quantity ?? '') ? text : value || '—'}
        places={0} busy={cell?.phase === 'reading' && !typedDuringRead} onOpen={focus} onText={change} onClose={close}
        onScan={() => setReadAsScan(true)}
        className="relative z-10 w-full items-center text-center" />
      : <FontTextInput testID="product-edit-stockOnHand" accessibilityLabel={label} inputMode="numeric"
        className="relative z-10 min-w-0 self-stretch rounded-md border border-border bg-background px-3 py-2 text-center text-foreground"
        value={value} onFocus={focus} onBlur={blur} onSubmitEditing={blurOrSubmit} onChangeText={change} />}
    {locked ? <Text testID="product-edit-locked">{t('product_edit.not_editable')}</Text> : null}
    {cell?.phase === 'reading' || cell?.phase === 'saving' ? <ActivityIndicator size="small" testID="product-edit-busy" /> : null}
    {target && (error || readAsScan) ? <Text testID="product-edit-error">{error || saleErrorText(t, READ_AS_SCAN)}</Text> : null}
    {showSnapshot && stock?.location ? <Text testID="product-edit-location">{t('product_edit.at_location', { location: stock.location.name })}</Text> : null}
    <HStack space="none" className="items-center gap-1.5">
      <Switch size="sm" disabled={!toggles && !reads} checked={manage === 'on' || ((!manage || manage === 'inherit') && quantity !== undefined)}
        onCheckedChange={(checked) => {
          if (target && toggles) edit.commit(target, 'manageStock', checked ? 'on' : 'off');
          else readManage();
        }}
        testID="product-manage-stock" accessibilityLabel={t('products_screen.manage')} />
      <Text className="text-sm font-medium text-muted-foreground">{t('products_screen.manage')}</Text>
    </HStack>
    {target && [notice, manageNotice].map((item) => item ?
      <ProductEditNoticeToast key={item.field} notice={item} describe={describe} dismiss={() => cell?.earlierNotices ? edit.dismiss(target, item) : edit.dismiss(target)} /> : null)}
  </VStack>;
}
