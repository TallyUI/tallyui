import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import type { ProductEditField, ProductEditSnapshot, ProductTraits, TraitContext } from '@tallyui/core';
import type { ProductEditCell, ProductEditController, ProductEditNotice } from '@tallyui/pos';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { changeDraft, conflictOf, ConflictBox, dirty, follow, offers, startRow, type RowHandle as SharedHandle, type RowKind, type RowState as SharedState } from '../lib/edit-row';
import { useIsPhone } from '../lib/use-is-phone';
import type { JsonTreeProps } from '../record/json-tree';
import { RecordTabs } from '../record/record-tabs';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { ConfirmDialog } from '../ui/confirm-dialog';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { FontTextInput } from '../ui/input/font-text-input';
import { Notice } from '../ui/notice';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Text } from '../ui/text';
import { EditablePriceCell, EditableStockCell, noticeFor, productEditNoticeText } from './products-screen-edit-cells';

export interface ProductEditSheetProps {
  /** The product or variant document. Read-only rows read it through `traits`. The JSON tab shows it by default. */
  doc: unknown;
  /** What the JSON tab shows, such as a variant's own record. Defaults to `doc`. */
  json?: unknown;
  /** Copies text to the host's clipboard. Omit to hide the JSON tab's copy buttons. */
  copyText?: JsonTreeProps['copyText'];
  /** From `useProductEdit` in `@tallyui/pos`. The sheet edits `edit.targetOf(doc)`; `null` makes every row read-only. */
  edit: ProductEditController;
  traits: ProductTraits;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Passed to the price rows. */
  context?: TraitContext;
  currencySymbol?: string;
  /** Names for the Tax row: `getTaxClass` returns a key (Vendure's tax category id, Woo's slug, Medusa's
   * `override:<taxRateId>`), shown as the label of the entry with that id, or as the key when none matches.
   * Woo and Vendure can pass the list `Cart` takes; Medusa passes `medusaTaxClassLabels(settings)`, which is display only. */
  taxClasses?: ReadonlyArray<{ id: string; label: string }>;
  /** v2's foot (its Sync): drawn at the start of a ruled bar under the tabs, with the sheet's own Close at the end.
   * Absent, or null, a boolean, '' or 0: no foot, and the sheet renders as before. */
  footer?: ReactNode;
  /** The document is a variant. Read only when `edit.targetOf(doc)` is `null`; a target says it itself.
   * Draws no Name, Categories or Variations row. */
  readOnlyVariant?: boolean;
  /** The product's status in the store's own words, for a Status row shown while the snapshot offers none to edit.
   * Absent or empty: the row is drawn only from the snapshot. */
  readOnlyStatus?: string;
  /** Default 'product-edit-sheet'. */
  testID?: string;
}

/** `sent`: this row's Save is on its way, `going` once the cell was seen saving. A commit the controller ignored never gets there. */
interface RowState<T> extends SharedState<T> { sent?: { value: T; draft: T; going?: boolean } }
type RowHandle<T> = SharedHandle<T, RowState<T>>;

const IDLE: ProductEditCell = { phase: 'idle', snapshot: null, notice: null };
// Stand-ins for an absent key.
const NO_IDS: readonly string[] = [];
const NO_VALUES: Readonly<Record<string, string>> = {};
const INPUT = 'min-w-0 rounded-md border border-border bg-card px-3 py-2 text-foreground';
// The price and stock cells show their own notices.
const CELL_FIELDS: readonly ProductEditField[] = ['basePrice', 'salePrice', 'stockOnHand', 'manageStock'];

const sameText = (a: string, b: string) => a === b;
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));
/** The verb's dirty test and the clean check on a re-read use the same one. */
const unchangedTrimmed = (draft: string, base: string) => draft.trim() === base.trim();
// Every row asks: none drops the pick.
const TRIMMED: RowKind<string> = { same: sameText, unchanged: unchangedTrimmed, resets: false };
const EXACT: RowKind<string> = { same: sameText, unchanged: sameText, resets: false };
const IDS: RowKind<readonly string[]> = { same: sameIds, unchanged: sameIds, resets: false };

/** The row after this cell. The same object when nothing changed. `read` gives `undefined` when the snapshot does not offer the field: not a new value. */
function step<T>(state: RowState<T>, { phase, snapshot, notice, earlierNotices }: ProductEditCell, field: ProductEditField,
  read: (snapshot: ProductEditSnapshot | null) => T | undefined, kind: RowKind<T>, key?: string): RowState<T> {
  const own = notice ? [...(earlierNotices ?? []), notice].filter((item) => item.field === field && item.key === key) : [];
  const value = read(snapshot);
  const { sent } = state;
  let next = state;
  if (sent && phase === 'saving') {
    if (!sent.going) next = { ...state, sent: { ...sent, going: true } };
  } else if (sent) {
    // Our own save: what we sent is the base, so the store's cleaned form of it is no news. A save that waited behind another one can be
    // dropped without a notice, so it counts as saved only when the store's value also moved.
    const saved = sent.going && value !== undefined && !kind.same(state.base, value) && !own.some(({ kind: answer }) => answer === 'refused' || answer === 'conflict' || answer === 'unconfirmed');
    next = { ...state, sent: undefined, ...(saved ? { seen: sent.value, base: sent.value, draft: kind.same(state.draft, sent.draft) ? sent.value : state.draft } : {}) };
  }
  if (value === undefined || kind.same(next.seen, value)) return next;
  const followed = follow<T, RowState<T>>(next, value, kind);
  // The conflict notice on this row names this value already. By value: a later read brings another snapshot object.
  const told = own.flatMap((item) => (item.kind === 'conflict' ? [read(item.snapshot)] : [])).some((named) => named !== undefined && kind.same(named, value));
  return told && followed.fresh ? { ...next, seen: value, base: value, fresh: undefined } : followed;
}

function useRowState<T>(cell: ProductEditCell, field: ProductEditField, read: (snapshot: ProductEditSnapshot | null) => T | undefined, absent: T, kind: RowKind<T>): RowHandle<T> {
  const [state, setState] = useState<RowState<T>>(() => startRow(read(cell.snapshot) ?? absent));
  const next = step(state, cell, field, read, kind);
  if (next !== state) setState(next);
  return [next, setState, kind];
}

/** One row per custom field. A key the store dropped goes, its text too. */
function useMetaRows(cell: ProductEditCell) {
  const [state, setState] = useState<Readonly<Record<string, RowState<string>>>>({});
  const keys = Object.keys(cell.snapshot?.meta?.values ?? state);
  const next: typeof state = Object.fromEntries(keys.map((key) => {
    const read = (from: ProductEditSnapshot | null) => (from?.meta && Object.hasOwn(from.meta.values, key) ? from.meta.values[key] : undefined);
    return [key, Object.hasOwn(state, key) ? step(state[key], cell, 'meta', read, TRIMMED, key) : startRow(read(cell.snapshot) ?? '')];
  }));
  if (keys.length !== Object.keys(state).length || keys.some((key) => next[key] !== state[key])) setState(next);
  const handleOf = (key: string): RowHandle<string> => [next[key], (action) => setState((current) => (Object.hasOwn(current, key)
    ? { ...current, [key]: typeof action === 'function' ? action(current[key]) : action } : current)), TRIMMED];
  return [next, handleOf] as const;
}

function Verb({ id, label, disabled, busy, onPress }: { id: string; label: string; disabled: boolean; busy: boolean; onPress: () => void }) {
  return <Button testID={id} variant="outline" size="sm" className="self-end" disabled={disabled}
    accessibilityState={{ disabled, busy }} onPress={onPress}>
    <Text>{label}</Text>
  </Button>;
}

/** The product edit sheet (ADR-095 d9): v2's product edit modal as a right-hand sheet. Each row saves on its own
 * explicit Save through `edit.commit`, one field per call; the sheet itself writes nothing. Rows, verbs and re-reads
 * follow OrderEditForm (ADR-100) through `lib/edit-row`: a dirty draft survives a re-read, and when that brought another
 * store value the row asks before its next Save. */
export function ProductEditSheet(props: ProductEditSheetProps): JSX.Element {
  // A draft belongs to one target, so remount the sheet when its product or variant changes.
  const target = props.edit.targetOf(props.doc);
  return <TargetSheet key={target ? JSON.stringify([target.productId, target.variantId]) : 'no-target'} {...props} />;
}

function TargetSheet({ doc, edit, traits, open, onOpenChange, context, currencySymbol, taxClasses, footer,
  readOnlyVariant, readOnlyStatus, json = doc, copyText, testID = 'product-edit-sheet' }: ProductEditSheetProps): JSX.Element {
  const t = useT();
  const phone = useIsPhone();
  const target = edit.targetOf(doc);
  const cell = target ? edit.stateOf(target) : IDLE;
  const { phase, notice } = cell;
  const snapshot: ProductEditSnapshot | null = cell.snapshot;
  const live = phase === 'open' || phase === 'saving';
  const name = traits.getName(doc);

  // Open once per opening, target change or ended session, never on a re-render: `edit` is a new object whenever any cell changes.
  const latest = useRef({ edit, target });
  useEffect(() => { latest.current = { edit, target }; });
  const productId = target?.productId;
  const variantId = target?.variantId;
  // Idle without a notice, on a target that was not: the controller's session changed, and its cells went with it.
  // Kept as state, not in an effect: showing a hidden sheet runs effects again with nothing changed.
  const blank = phase === 'idle' && !notice;
  const [seen, setSeen] = useState({ productId, variantId, blank, session: 0 });
  const sameTarget = seen.productId === productId && seen.variantId === variantId;
  const sessionEnded = sameTarget && blank && !seen.blank;
  if (!sameTarget || seen.blank !== blank) setSeen({ productId, variantId, blank, session: seen.session + (sessionEnded ? 1 : 0) });
  useEffect(() => {
    const { edit: controller, target: current } = latest.current;
    if (open && current) controller.open(current, 'name');
  }, [open, productId, variantId, seen.session]);

  const nameRow = useRowState(cell, 'name', (from) => from?.name?.value, '', TRIMMED);
  const skuRow = useRowState(cell, 'sku', (from) => (from?.sku ? from.sku.value ?? '' : undefined), '', EXACT);
  const statusRow = useRowState(cell, 'status', (from) => from?.status?.value, '', EXACT);
  const categoriesRow = useRowState(cell, 'categories', (from) => from?.categories?.ids, NO_IDS, IDS);
  const metaValues = snapshot?.meta?.values ?? NO_VALUES;
  const [metaRows, metaHandle] = useMetaRows(cell);
  const [add, setAdd] = useState<{ key: string; value: string; error?: string; sent: string | null }>({ key: '', value: '', sent: null });
  // The add line clears once the snapshot holds the key it sent.
  if (add.sent !== null && Object.hasOwn(metaValues, add.sent)) setAdd({ key: '', value: '', sent: null });
  // The status the open question names.
  const [confirming, setConfirming] = useState<string | false>(false);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  if (sessionEnded) {
    const drop = <T,>([, setState]: RowHandle<T>) => setState((current) => ({ ...current, draft: current.base, fresh: undefined, error: undefined, sent: undefined }));
    drop(nameRow); drop(skuRow); drop(statusRow); drop(categoriesRow);
    for (const key of Object.keys(metaRows)) drop(metaHandle(key));
    setAdd({ key: '', value: '', sent: null });
    setConfirming(false);
  }

  const id = (part: string) => `${testID}-${part}`;
  const commit = (field: ProductEditField, to: Parameters<ProductEditController['commit']>[2]) => { if (target) edit.commit(target, field, to); };
  const setDraft = <T,>(handle: RowHandle<T>, draft: T) => { changeDraft(handle, () => draft); handle[1]((current) => ({ ...current, error: undefined })); };
  const setError = <T,>([, setState]: RowHandle<T>, error: string) => setState((current) => ({ ...current, error }));
  const send = <T extends string | readonly string[]>([{ draft }, setState]: RowHandle<T>, field: ProductEditField, value: T, to: Parameters<typeof commit>[1] = value) => {
    setState((current) => ({ ...current, sent: { value, draft } }));
    commit(field, to);
  };
  const canSave = <T,>(handle: RowHandle<T>) => phase === 'open' && offers(handle);
  // `canSave` again, not only `disabled`: React Native checks that at the start of a press and runs the newest handler at its end.
  const verb = <T,>(part: string, handle: RowHandle<T>, onPress: () => void) =>
    <Verb id={id(part)} label={t('common.save')} disabled={!canSave(handle)} busy={phase === 'saving'} onPress={() => { if (canSave(handle)) onPress(); }} />;
  const question = <T,>(part: string, handle: RowHandle<T>, line: (value: T) => string) =>
    <ConflictBox id={id(part)} t={t} conflict={conflictOf(t, handle, true, false, (value) => [line(value)])} />;
  const textLine = (value: string) => (value.trim() ? value : t('order_edit.empty_value'));
  const errorLine = (part: string, error?: string) =>
    error ? <Text role="alert" testID={id(`${part}-error`)} className="text-sm text-destructive">{error}</Text> : null;

  const statusLabel = (value: string, fresh: ProductEditSnapshot | null = snapshot) =>
    fresh?.status?.options.find((option) => option.value === value)?.label ?? value;
  const describe = (key?: string) => (field: ProductEditField, fresh: ProductEditSnapshot): string | undefined => {
    switch (field) {
      case 'name': return fresh.name ? `“${fresh.name.value}”` : undefined;
      case 'sku': return fresh.sku ? fresh.sku.value ?? t('product_edit.no_sku') : undefined;
      case 'barcode': return fresh.barcode ? fresh.barcode.value ?? t('product_edit.no_barcode') : undefined;
      case 'status': return fresh.status ? statusLabel(fresh.status.value, fresh) : undefined;
      case 'categories': {
        if (!fresh.categories) return undefined;
        const { ids, options } = fresh.categories;
        return ids.length ? ids.map((each) => options.find((option) => option.id === each)?.name ?? each).join(', ') : t('product_edit.no_categories');
      }
      case 'meta': {
        if (!fresh.meta || key === undefined) return undefined;
        return Object.hasOwn(fresh.meta.values, key) ? fresh.meta.values[key] : t('product_edit.no_value');
      }
      default: return undefined;
    }
  };
  const notices = notice ? [...(cell.earlierNotices ?? []), notice] : [];
  const dismissibleNotice = (item: ProductEditNotice, className?: string) => {
    if (!target) return null;
    const { field, key } = item;
    const tone = item.kind === 'already' ? 'info' : item.kind === 'conflict' ? 'warning' : 'bad';
    return <Notice key={field + (key ?? '')} className={className} tone={tone} testID={id(`notice-${field}`)} title={productEditNoticeText(t, item, describe(key))}
      actions={[{ label: t('product_edit.dismiss'), testID: id(`notice-${field}-dismiss`), onPress: () => cell.earlierNotices ? edit.dismiss(target, item) : edit.dismiss(target) }]} />;
  };
  const rowNotice = (field: ProductEditField, key?: string) => {
    const item = noticeFor(cell, field, key);
    return item && phase !== 'idle' ? dismissibleNotice(item) : null;
  };
  /** A read-only catalogue row: the stored value (when the doc has one), then why it cannot be edited here. */
  const readOnly = (field: 'name' | 'sku' | 'categories' | 'status' | 'meta', value?: string) => {
    const reason = snapshot?.readOnly?.[field]?.reason;
    // As the price cells: the reason shows once the store has answered without the key, or when there is no target at all.
    const settled = !target || live;
    return <View testID={id(`readonly-${field}`)} className="gap-1">
      {value !== undefined ? <Text className="text-sm text-foreground">{value}</Text> : null}
      {reason || settled ? <Text className="text-sm text-muted-foreground">{reason ?? t('product_edit.not_editable')}</Text> : null}
    </View>;
  };
  const writable = (field: 'name' | 'sku' | 'categories' | 'status' | 'meta') => live && !!snapshot?.[field];

  const rows: ReactNode[] = [];
  function row(key: string, title: string, children: ReactNode) {
    const input = key === 'basePrice' || key === 'salePrice' || key === 'stock'
      ? target && (phase !== 'open' || snapshot?.[key === 'stock' ? 'stockOnHand' : key])
      : (key === 'name' || key === 'sku' || key === 'status' || key === 'meta') && writable(key);
    const label = <Text className={phone ? 'text-sm font-medium text-muted-foreground' : 'wrap-anywhere text-sm font-medium text-muted-foreground'}>{title}</Text>;
    rows.push(<View key={key} testID={id(`row-${key}`)} role="group" accessibilityLabel={title}
      className={phone ? 'gap-2 border-b border-border py-3' : 'flex-row items-start gap-3 border-b border-border py-3'}>
      <View className={phone ? '' : input ? 'w-32 shrink-0 pt-2.5' : 'w-32 shrink-0'}>{label}</View>
      <View className={phone ? 'gap-2' : 'flex-1 min-w-0 gap-2'}>{children}</View>
    </View>);
  }

  const variant = target ? target.variantId !== undefined : readOnlyVariant === true;
  if (!variant) {
    const [state] = nameRow;
    row('name', t('common.name'), <>
      {writable('name') ? <>
        <FontTextInput key={state.field} testID={id('input-name')} accessibilityLabel={t('common.name')} className={INPUT} value={state.draft}
          onChangeText={(text) => setDraft(nameRow, text)} />
        {question('name', nameRow, textLine)}
        {errorLine('name', state.error)}
        {verb('save-name', nameRow, () => {
          if (state.draft.trim() === '') setError(nameRow, t('product_edit.name_required'));
          else send(nameRow, 'name', state.draft.trim());
        })}
      </> : readOnly('name', name)}
      {rowNotice('name')}
    </>);
  }
  row('basePrice', t('common.regular_price'),
    // A new cell per session: a focused one would take the rest of a number during the new read.
    <EditablePriceCell look="field" key={seen.session} doc={doc} field="basePrice" edit={edit} traits={traits} context={context} currencySymbol={currencySymbol} />
  );
  const showSalePrice = traits.salePrices !== false;
  if (showSalePrice) {
    row('salePrice', t('product_edit.sale_price'),
      <EditablePriceCell look="field" key={seen.session} doc={doc} field="salePrice" edit={edit} traits={traits} context={context} currencySymbol={currencySymbol} />
    );
  }
  const [sku] = skuRow;
  row('sku', t('common.sku'), <>
    {writable('sku') ? <>
      <FontTextInput key={sku.field} testID={id('input-sku')} accessibilityLabel={t('common.sku')} className={INPUT} value={sku.draft}
        onChangeText={(text) => setDraft(skuRow, text)} />
      {question('sku', skuRow, (value) => value || t('product_edit.no_sku'))}
      {verb('save-sku', skuRow, () => send(skuRow, 'sku', sku.draft.trim(), sku.draft.trim() || null))}
    </> : readOnly('sku', traits.getSku(doc) || '—')}
    {rowNotice('sku')}
  </>);
  row('barcode', t('common.barcode'), <>
    <Text testID={id('readonly-barcode')} className="text-sm text-foreground">{traits.getBarcode(doc) || '—'}</Text>
    {rowNotice('barcode')}
  </>);
  row('stock', t('common.stock'),
    <EditableStockCell key={seen.session} doc={doc} edit={edit} traits={traits} />
  );
  const notTaxable = traits.getTaxStatus?.(doc, target?.variantId) === 'none';
  let taxClass: string | undefined | null;
  try {
    taxClass = notTaxable ? undefined : traits.getTaxClass?.(doc, target?.variantId);
  } catch {
    // A connector may throw on an unresolved class (Medusa's incomplete override index); this sheet is display only.
    taxClass = null;
  }
  row('tax', t('product_edit.tax'),
    <Text testID={id('readonly-tax')} className="text-sm text-foreground">
      {taxClass === null ? t('product_edit.tax_unknown') : notTaxable ? t('product_edit.not_taxable') : taxClass ? taxClasses?.find((entry) => entry.id === taxClass)?.label || taxClass : t('product_edit.standard')}
    </Text>
  );
  if (!variant) {
    const [state] = categoriesRow;
    const categories = snapshot?.categories;
    row('categories', categories?.label ?? t('common.categories'), <>
      {categories && writable('categories') ? <>
        {categories.options.map((option) => <View key={option.id} className="flex-row items-center gap-3">
          <Checkbox testID={id(`category-${option.id}`)} accessibilityLabel={option.name} checked={state.draft.includes(option.id)}
            onCheckedChange={(checked) => changeDraft(categoriesRow, (draft) =>
              [...draft.filter((each) => each !== option.id), ...(checked ? [option.id] : [])])} />
          <Text className="text-sm text-foreground">{option.name}</Text>
        </View>)}
        {question('categories', categoriesRow, (ids) => describe()('categories', { categories: { ...categories, ids: [...ids] } }) ?? '')}
        {verb('save-categories', categoriesRow, () =>
          send(categoriesRow, 'categories', categories.options.filter((option) => state.draft.includes(option.id)).map((option) => option.id)))}
      </> : readOnly('categories', traits.getCategoryNames(doc).join(', ') || '—')}
      {rowNotice('categories')}
    </>);
  }
  const status = snapshot?.status;
  const showStatus = (status && writable('status')) || snapshot?.readOnly?.status || readOnlyStatus;
  if (showStatus) {
    const [state] = statusRow;
    const leaves = (value: string) => !!status?.options.find((option) => option.value === value)?.leavesTill;
    row('status', t('product_edit.status'), <>
      {status && writable('status') ? <>
        <Select value={{ value: state.draft, label: statusLabel(state.draft) }} onValueChange={(option) => { if (option) setDraft(statusRow, option.value); }}>
          <SelectTrigger testID={id('status-select')} accessibilityLabel={t('product_edit.status')} className="h-11">
            <SelectValue placeholder={t('product_edit.status')} className="text-sm text-foreground" numberOfLines={1} />
          </SelectTrigger>
          <SelectContent>
            {status.options.map((option) => <SelectItem key={option.value} value={option.value} label={option.label}
              testID={id(`status-select-${option.value}`)} className="min-h-11">
              <Text className="text-sm">{option.label}</Text>
            </SelectItem>)}
          </SelectContent>
        </Select>
        {question('status', statusRow, (value) => statusLabel(value))}
        {verb('save-status', statusRow, () => {
          // Desk ruling (ADR-095 d9): a status that takes the product off the till asks first, in plain words.
          if (leaves(state.draft) && !leaves(state.base)) setConfirming(state.draft);
          else send(statusRow, 'status', state.draft);
        })}
        <ConfirmDialog open={confirming !== false} onOpenChange={() => setConfirming(false)} testID={id('status-confirm')}
          title={t('product_edit.status_confirm_title')} cancelLabel={t('common.cancel')} confirmLabel={t('product_edit.status_confirm')}
          description={t('product_edit.status_confirm_description', { label: statusLabel(confirming || state.draft), name })}
          // Only the status the question named: the store's may have come in under it.
          onConfirm={() => { if (confirming && confirming === state.draft && canSave(statusRow)) send(statusRow, 'status', confirming); }} />
      </> : readOnly('status', readOnlyStatus || undefined)}
      {rowNotice('status')}
    </>);
  }
  if (!variant && traits.hasVariants(doc)) {
    row('variations', t('product_edit.variations'),
      <View className="flex-row flex-wrap items-center justify-between gap-x-3">
        <Text testID={id('readonly-variations')} className="text-sm text-foreground">
          {t('product_edit.variations_count', { count: traits.getVariantCount(doc) })}
        </Text>
        <Text testID={id('variations-where')} className="text-sm text-muted-foreground">{t('product_edit.variations_where')}</Text>
      </View>
    );
  }
  const meta = snapshot?.meta;
  const writableMeta = meta && writable('meta');
  if (writableMeta || snapshot?.readOnly?.meta) {
    const keys = Object.keys(metaRows).sort();
    const newKeyNotices = notices.filter((item) => item.field === 'meta' && (item.key === undefined || !Object.hasOwn(metaRows, item.key)));
    // Not while the row asks.
    const canRemove = (key: string) => phase === 'open' && (offers(metaHandle(key)) || !dirty(metaHandle(key)));
    const addField = () => {
      if (!meta) return;
      const key = add.key.trim();
      const error = key === '' ? t('product_edit.key_required')
        : Object.hasOwn(meta.values, key) ? t('product_edit.key_exists')
          : meta.locked.includes(key) || meta.lockedPrefixes.some((prefix) => key.startsWith(prefix)) ? t('product_edit.key_locked') : undefined;
      if (error) { setAdd((current) => ({ ...current, error })); return; }
      setAdd((current) => ({ ...current, error: undefined, sent: key }));
      commit('meta', { key, value: add.value });
    };
    row('meta', t('product_edit.custom_fields'),
      writableMeta ? <>
        {keys.map((key) => <View key={key} testID={id(`meta-${key}`)} className="gap-2">
          <View className="flex-row items-center gap-2">
            <Text className="w-28 text-sm text-foreground" numberOfLines={1}>{key}</Text>
            <FontTextInput key={metaRows[key].field} testID={id(`meta-${key}-value`)} accessibilityLabel={key} className={`flex-1 ${INPUT}`} value={metaRows[key].draft}
              onChangeText={(text) => setDraft(metaHandle(key), text)} />
          </View>
          {question(`meta-${key}`, metaHandle(key), textLine)}
          <View className="flex-row justify-end gap-2">
            {/* A press that began on the old value ends with the old button. */}
            <Button key={metaRows[key].moves} testID={id(`meta-${key}-remove`)} variant="ghost" size="sm" disabled={!canRemove(key)}
              accessibilityState={{ disabled: !canRemove(key), busy: phase === 'saving' }} onPress={() => { if (canRemove(key)) commit('meta', { key, value: null }); }}>
              <Text>{t('common.remove')}</Text>
            </Button>
            {verb(`meta-${key}-save`, metaHandle(key), () => send(metaHandle(key), 'meta', metaRows[key].draft, { key, value: metaRows[key].draft }))}
          </View>
          {rowNotice('meta', key)}
        </View>)}
        <View testID={id('meta-new')} className="gap-2">
          <View className="flex-row gap-2">
            <FontTextInput testID={id('meta-add-key')} accessibilityLabel={t('product_edit.key')} placeholder={t('product_edit.key')}
              autoCapitalize="none" className={`w-28 ${INPUT}`} value={add.key}
              onChangeText={(key) => setAdd((current) => ({ ...current, key, error: undefined }))} />
            <FontTextInput testID={id('meta-add-value')} accessibilityLabel={t('product_edit.value')} placeholder={t('product_edit.value')}
              className={`flex-1 ${INPUT}`} value={add.value} onChangeText={(value) => setAdd((current) => ({ ...current, value }))} />
          </View>
          {errorLine('meta-add', add.error)}
          <Verb id={id('meta-add')} label={t('product_edit.add_field')} disabled={phase !== 'open'} busy={phase === 'saving'} onPress={addField} />
          {newKeyNotices.map((item) => rowNotice('meta', item.key))}
        </View>
        {meta.locked.length ? <>
          <Button testID={id('hidden-toggle')} variant="ghost" size="sm" className="self-start px-0" accessibilityState={{ expanded: hiddenOpen }}
            aria-expanded={hiddenOpen}
            onPress={() => setHiddenOpen((was) => !was)}>
            <Text className="text-sm text-muted-foreground">{t('product_edit.hidden_fields', { count: meta.locked.length })}</Text>
          </Button>
          {hiddenOpen ? meta.locked.map((key) => <Text key={key} testID={id(`hidden-${key}`)} className="pl-4 text-sm text-muted-foreground">{key}</Text>) : null}
        </> : null}
      </> : readOnly('meta')
    );
  }

  const topNotices = notices.filter(({ field }) => {
    if (field === 'salePrice') return !showSalePrice;
    if (phase === 'idle') return !CELL_FIELDS.includes(field);
    if (field === 'name' || field === 'categories') return variant;
    if (field === 'status') return !showStatus;
    if (field === 'meta') return !writableMeta;
    return false;
  });
  const hasFooter = draws(footer);

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent side="right" showClose closeLabel={t('common.close')} testID={testID} className="max-w-160 flex-col px-0 pb-0">
      <DialogHeader className="flex-row items-center gap-2 px-6 pr-12">
        <DialogTitle className="flex-1">{t('product_edit.title', { name })}</DialogTitle>
        {phase === 'reading' || phase === 'saving' ? <ActivityIndicator size="small" testID={id('busy')} /> : null}
      </DialogHeader>
      {target && topNotices.map((item, index) => phase === 'idle'
        ? <Notice key={item.field + (item.key ?? '')} tone="bad" testID={id('read-notice')} className="mx-4" title={productEditNoticeText(t, item, describe(item.key))}
          actions={index === topNotices.length - 1 ? [{ label: t('product_edit.read_again'), testID: id('read-again'), primary: true, onPress: () => edit.open(target, 'name') }] : undefined} />
        : dismissibleNotice(item, 'mx-4'))}
      <RecordTabs testID={id('tabs')} json={json} copyText={copyText} tabs={[{
        value: 'edit', label: t('common.edit'),
        content: <ScrollView className="flex-1" contentContainerClassName="px-4 pb-6">{rows}</ScrollView>,
      }]} />
      {hasFooter ? (
        <DialogFooter bordered testID={id('footer')} className="gap-2 px-4 pb-4 sm:items-center sm:justify-between">
          <View testID={id('footer-slot')} className="gap-2 sm:flex-row sm:flex-wrap">{footer}</View>
          <DialogClose asChild>
            <Button variant="outline" className="h-11" testID={id('footer-close')}><Text>{t('common.close')}</Text></Button>
          </DialogClose>
        </DialogFooter>
      ) : null}
    </DialogContent>
  </Dialog>;
}
