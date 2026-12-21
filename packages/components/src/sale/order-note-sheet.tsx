// Port of WCPOS v2's Order details note field, MIT, WCPOS:
// packages/core/src/screens/main/pos/cart/foot.tsx, note-row.tsx, order-sheet.tsx,
// and buttons/edit-order-meta/form.tsx:431-444 (note), 599-625 (Tax exempt), relative to that cart directory.
// buttons/edit-order-meta/form.tsx:637-655 (custom fields) and screens/main/components/meta-data-form.tsx
// packages/components/src/dialog/index.tsx (DialogFooter).
// The exemption reason fields are TallyUI's own; v2 has none.
import { useState, type JSX, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { ORDER_META_KEY_MAX, ORDER_META_MAX, ORDER_NOTE_MAX } from '@tallyui/core';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { useIsPhone } from '../lib/use-is-phone';
import { RecordTabs } from '../record/record-tabs';
import { Dialog, DialogBody, DialogContent, DialogTitle } from '../ui/dialog';
import { PlusIcon } from '../ui/icon/plus-icon';
import { PrinterIcon } from '../ui/icon/printer-icon';
import { Textarea } from '../ui/textarea';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Notice } from '../ui/notice';
import { Switch } from '../ui/switch';
import { Button } from '../ui/button';
import { Text } from '../ui/text';

export interface OrderNoteSheetProps {
  /** The note as it stands; the sheet edits it live, as v2's autosaved field does. */
  value: string;
  onChangeText: (text: string) => void;
  onOpenChange: (open: boolean) => void;
  /** The note's name: the field's label and accessible name, and `pos_cart.add_label` with it lower-cased as its placeholder.
   * Default the catalogue's `common.customer_note` ("Customer note" in English; WooCommerce's customer_note, which the
   * customer sees), and then the placeholder is `pos_cart.add_customer_note`. */
  label?: string;
  /** v2's Order details "Tax exempt" switch (edit-order-meta/form.tsx). Absent: no row. */
  taxExempt?: { checked: boolean; onCheckedChange: (on: boolean) => void; error?: string | null };
  /** The staff-only exemption reason fields, drawn under the Tax exempt switch while it is on. Absent: no fields. */
  taxExemptReason?: { required: boolean; text: string; certificateId: string;
    onChange: (next: { text: string; certificateId: string }) => void; notSent?: boolean; error?: string | null };
  /** v2's Order details custom fields (MetaDataForm): the order meta as key · value rows with Remove.
   * The add button reads "+ Custom field" and takes its accessible name from its visible text, as v2's PropertyAdd does.
   * The "Custom fields" heading shows only over public fields or an open draft.
   * `onSet` is `useSale().setMeta`: a value sets the field, null removes it, false means refused. Keys starting with "_" are private:
   * drawn read-only behind a Hidden fields row (v2 lets them be edited; TallyUI refuses `_` writes), still counted toward
   * ORDER_META_MAX. Absent: no section. */
  customFields?: {
    entries: ReadonlyArray<{ key: string; value: string }>;
    onSet: (key: string, value: string | null) => boolean;
    error?: string | null;
    /** Payment has started or money is taken: values are shown but not editable; no Remove, no add button, no draft. */
    readOnly?: boolean;
    /** Called when the draft's Cancel is pressed, so the caller can drop the error it shows. */
    onDismissError?: () => void;
  };
  /** v2's JSON tab: what it shows (the order as the host holds it). Present: the body sits under Form / JSON tabs; absent: no tabs. */
  json?: unknown;
  /** v2's Order details Print: the footer draws Print beside Close; pressing it closes the sheet, then calls `onPrint`,
   * where the host opens or prints this sale's receipt. Absent: Close only, as before. */
  onPrint?: () => void;
  /** Which edge the sheet opens from. Default `'left'`, as v2 opens Order details away from the cart. */
  side?: 'left' | 'right';
  /** The host's own footer buttons (v2's Void), drawn at the footer's left before Close and Print. The host owns
   * their press, including closing the sheet. Absent, or a value that draws nothing (an empty array or fragment, a boolean, `''`, `0`): the footer is as before. */
  actions?: ReactNode;
  /** v2's Hand over block (edit-order-meta/form.tsx): where the order waits, display only. Each value is the text the host
   * already resolved (a status label, a cashier's name, a store and register name). A row is drawn only for a value that is not blank,
   * in v2's order Status, Cashier, Store, Register; with none, no block. Nothing here edits or sends the order. */
  handOver?: { status?: string; cashier?: string; store?: string; register?: string };
}

/** v2's property key (text/ladder.ts:14 key) is 13 px, regular and muted. Label already sets text-sm. */
const KEY_LABEL = 'font-normal text-muted-foreground';

/** v2's form row (note.jpg): the label in a 128 px column left of its field, 12 px apart; stacked on a phone. */
function FieldRow({ phone, testID, label, children }: { phone: boolean; testID: string; label: ReactNode; children: ReactNode }): JSX.Element {
  return <View testID={testID} className={phone ? 'gap-2' : 'flex-row items-start gap-3'}>
    <View className={phone ? undefined : 'w-32 shrink-0 pt-2'}>{label}</View>
    <View className={phone ? undefined : 'min-w-0 flex-1'}>{children}</View>
  </View>;
}

/** The sheet's title and ✕, its fields (under v2's Form / JSON tabs when `json` is given), then Close, outside the tabs as in v2's note.jpg.
 * With `onPrint` or `actions`, v2's footer row: actions, Close, Print; stacked on a phone as Print, Close, actions. Print closes the sheet first. */
function NoteSheetFrame({ phone, json, onClose, onPrint, side, actions, children }: { phone: boolean; json: unknown; onClose: () => void; onPrint?: () => void;
  side: 'left' | 'right'; actions?: ReactNode; children: ReactNode }): JSX.Element {
  const t = useT();
  const hasActions = draws(actions);
  return (
    <DialogContent side={side} testID="order-note-sheet" className="max-w-160 p-4" showClose closeLabel={t('common.close')}>
      <DialogTitle>{t('pos_cart.order_details')}</DialogTitle>
      {json === undefined ? <DialogBody testID="order-note-body" keyboardShouldPersistTaps="handled">{children}</DialogBody>
      : <RecordTabs testID="order-note-tabs" json={json} inset={false} tabs={[{ value: 'form', label: t('common.form'),
        content: <ScrollView className="flex-1" contentContainerClassName="gap-4 pt-4">{children}</ScrollView> }]} />}
      {onPrint || hasActions ? phone ?
        // v2's DialogFooter phone branch (MIT, WCPOS): full-width Print above Close, Void last, set apart by 28 px and a rule.
        <View testID="order-note-footer" className="gap-2">
          {onPrint ? <Button variant="outline" className="w-full" testID="order-note-print" onPress={() => { onClose(); onPrint(); }}>
            <View testID="order-note-print-icon" aria-hidden className="text-foreground">
              <PrinterIcon size={16} className="text-foreground" />
            </View>
            <Text>{t('common.print')}</Text>
          </Button> : null}
          <Button variant="outline" className="w-full" testID="order-note-close" onPress={onClose}><Text>{t('common.close')}</Text></Button>
          {hasActions ? <View testID="order-note-actions" className="mt-5 gap-2 border-t border-border pt-7">{actions}</View> : null}
        </View> : <View testID="order-note-footer" className="-mx-4 flex-row flex-wrap justify-end gap-2 border-t border-border px-4 pt-4">
        {hasActions ? <View testID="order-note-actions" className="mr-auto flex-row flex-wrap gap-2">{actions}</View> : null}
        <Button variant="outline" className="h-11" testID="order-note-close" onPress={onClose}><Text>{t('common.close')}</Text></Button>
        {onPrint ? <Button variant="outline" className="h-11" testID="order-note-print" onPress={() => { onClose(); onPrint(); }}>
          <View testID="order-note-print-icon" aria-hidden className="text-foreground">
            <PrinterIcon size={16} className="text-foreground" />
          </View>
          <Text>{t('common.print')}</Text>
        </Button> : null}
      </View> : <Button testID="order-note-close" onPress={onClose}>
        <Text>{t('common.close')}</Text>
      </Button>}
    </DialogContent>
  );
}

export function OrderNoteSheet({ value, onChangeText, onOpenChange, label, taxExempt, taxExemptReason, customFields, json, onPrint, side = 'left', actions, handOver }: OrderNoteSheetProps): JSX.Element {
  const t = useT();
  const phone = useIsPhone();
  const name = label ?? t('common.customer_note');
  const [draft, setDraft] = useState<{ key: string; value: string } | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const hiddenCount = customFields?.entries.filter((entry) => entry.key.startsWith('_')).length ?? 0;
  function add() {
    if (!draft || !customFields) return;
    const key = draft.key.trim();
    if (customFields.entries.some((entry) => !entry.key.startsWith('_') && entry.key === key)) {
      setDraftError(t('pos_cart.custom_field_exists', { key }));
      return;
    }
    if (customFields.onSet(draft.key, draft.value)) setDraft(null);
  }
  const reasonLabel = taxExemptReason?.required ? t('pos_cart.exemption_reason_required') : t('pos_cart.exemption_reason');
  const handOverRows = handOver ? ([
    ['status', t('common.status'), handOver.status],
    ['cashier', t('common.cashier'), handOver.cashier],
    ['store', t('common.store'), handOver.store],
    ['register', t('register.register'), handOver.register],
  ] as const).filter(([, , text]) => text?.trim()) : [];
  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* v2 opens the order sheet away from the cart so the cart's note row stays in view. */}
      <NoteSheetFrame phone={phone} json={json} onClose={() => onOpenChange(false)} onPrint={onPrint} side={side} actions={actions}>
        <FieldRow phone={phone} testID="order-note-row" label={<Label nativeID="order-note-label" className={KEY_LABEL}>{name}</Label>}>
          <Textarea testID="order-note-input" value={value} onChangeText={onChangeText}
            accessibilityLabel={name} accessibilityLabelledBy="order-note-label"
            placeholder={label == null ? t('pos_cart.add_customer_note') : t('pos_cart.add_label', { label: label.toLowerCase() })} />
        </FieldRow>
        {handOverRows.length > 0 ? <Notice testID="order-hand-over" tone="warning" icon={null} live={false} title={t('pos_cart.hand_over')}>
          <Text testID="order-hand-over-hint" className="text-muted-foreground">{t('pos_cart.hand_over_hint')}</Text>
          <View className="gap-2 pt-2">
            {handOverRows.map(([field, caption, text]) =>
              <View key={field} testID={`order-hand-over-${field}`} className={phone ? 'gap-1' : 'flex-row items-center gap-3'}>
                <Text testID={`order-hand-over-${field}-label`} className={phone ? `text-sm ${KEY_LABEL}` : `w-32 shrink-0 text-sm ${KEY_LABEL}`}>{caption}</Text>
                <Text testID={`order-hand-over-${field}-value`} className={phone ? 'text-base text-foreground' : 'min-w-0 flex-1 text-base text-foreground'}>{text}</Text>
              </View>)}
          </View>
        </Notice> : null}
        {taxExempt ? <View className="gap-1">
          <View testID="order-tax-exempt-row" className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1 gap-1">
              <Label nativeID="order-tax-exempt-label" className={KEY_LABEL}>{t('common.tax_exempt')}</Label>
              <Text testID="order-tax-exempt-hint" className="text-xs text-muted-foreground">{t('pos_cart.tax_exempt_hint')}</Text>
            </View>
            <Switch testID="order-tax-exempt-switch" accessibilityLabel={t('common.tax_exempt')} accessibilityLabelledBy="order-tax-exempt-label"
              checked={taxExempt.checked} onCheckedChange={taxExempt.onCheckedChange} />
          </View>
          {taxExempt.checked && taxExemptReason ? <>
            <FieldRow phone={phone} testID="order-tax-exempt-reason-row" label={<Label nativeID="order-tax-exempt-reason-label" className={KEY_LABEL}>{reasonLabel}</Label>}>
              <Textarea testID="order-tax-exempt-reason-input" maxLength={200} value={taxExemptReason.text}
                accessibilityLabel={reasonLabel} accessibilityLabelledBy="order-tax-exempt-reason-label"
                onChangeText={(text) => taxExemptReason.onChange({ text, certificateId: taxExemptReason.certificateId })} />
            </FieldRow>
            <FieldRow phone={phone} testID="order-tax-exempt-certificate-row" label={<Label nativeID="order-tax-exempt-certificate-label" className={KEY_LABEL}>{t('pos_cart.certificate_number_optional')}</Label>}>
              <Input><Input.Field testID="order-tax-exempt-certificate-input" maxLength={64} value={taxExemptReason.certificateId}
                accessibilityLabel={t('pos_cart.certificate_number_optional')} accessibilityLabelledBy="order-tax-exempt-certificate-label"
                onChangeText={(certificateId) => taxExemptReason.onChange({ text: taxExemptReason.text, certificateId })} /></Input>
            </FieldRow>
            {taxExemptReason.notSent ? <Text testID="order-tax-exempt-reason-not-sent" className="text-sm text-muted-foreground">{t('pos_cart.exemption_reason_not_sent')}</Text> : null}
            {taxExemptReason.error ? <Text accessibilityRole="alert" testID="order-tax-exempt-reason-error" className="text-sm text-destructive">{taxExemptReason.error}</Text> : null}
          </> : null}
          {taxExempt.error ? <Text accessibilityRole="alert" testID="order-tax-exempt-error" className="text-sm text-destructive">{taxExempt.error}</Text> : null}
        </View> : null}
        {customFields ? <View className="gap-2" testID="order-custom-fields">
          {customFields.entries.some((entry) => !entry.key.startsWith('_')) || draft !== null ?
            <View className="pt-2">
              <Text testID="order-custom-fields-heading" nativeID="order-custom-fields-label" role="heading" aria-level={2} className="text-base font-semibold text-foreground">{t('common.custom_fields')}</Text>
            </View> : null}
          {customFields.entries.map((entry, index) => entry.key.startsWith('_') ? null :
            <View key={entry.key} className="flex-row items-center gap-3">
              <Text className={phone ? 'flex-1 text-sm text-muted-foreground' : 'w-32 shrink-0 text-sm text-muted-foreground'} testID={`order-custom-field-key-${index}`}>{entry.key}</Text>
              <Input className="flex-1" disabled={customFields.readOnly}><Input.Field testID={`order-custom-field-value-${index}`} accessibilityLabel={entry.key} aria-disabled={customFields.readOnly}
                value={entry.value} maxLength={ORDER_NOTE_MAX} onChangeText={(text) => customFields.onSet(entry.key, text)} /></Input>
              {customFields.readOnly ? null : <Button variant="ghost" size="sm" testID={`order-custom-field-remove-${index}`} accessibilityLabel={t('common.remove_2', { name: entry.key })}
                onPress={() => customFields.onSet(entry.key, null)}><Text>{t('common.remove')}</Text></Button>}
            </View>)}
          {/* v2's meta-data-form.tsx "Hidden fields" row; its rows open read-only here, as TallyUI refuses every "_" write. */}
          {hiddenCount > 0 ? <View className="flex-row items-center gap-3" testID="order-hidden-fields">
            <Text testID="order-hidden-fields-label" className={phone ? 'text-sm text-muted-foreground' : 'w-32 shrink-0 text-sm text-muted-foreground'}>{t('common.hidden_fields')}</Text>
            <Text testID="order-hidden-fields-count" className="flex-1">{t('pos_cart.fields_count', { count: hiddenCount })}</Text>
            <Button variant="link" size="sm" testID="order-hidden-fields-toggle" aria-expanded={hiddenOpen}
              accessibilityLabel={hiddenOpen ? t('pos_cart.hide_hidden_fields') : t('pos_cart.show_hidden_fields')}
              onPress={() => setHiddenOpen(!hiddenOpen)}><Text>{hiddenOpen ? t('common.hide') : t('common.show')}</Text></Button>
          </View> : null}
          {hiddenOpen ? customFields.entries.map((entry, index) => entry.key.startsWith('_') ?
            <View key={entry.key} className="flex-row items-center gap-3 pl-4">
              <Text className={phone ? 'flex-1 text-sm text-muted-foreground' : 'w-32 shrink-0 text-sm text-muted-foreground'} testID={`order-hidden-field-key-${index}`}>{entry.key}</Text>
              <Text className="flex-1" testID={`order-hidden-field-value-${index}`}>{entry.value}</Text>
            </View> : null) : null}
          {customFields.readOnly ? <Text testID="order-custom-fields-read-only" className="text-sm text-muted-foreground">{t('pos_cart.custom_fields_read_only')}</Text>
          : draft !== null ? <View className="gap-2" testID="order-custom-field-new">
            <Input><Input.Field testID="order-custom-field-new-key" accessibilityLabel={t('pos_cart.new_field_key')} placeholder={t('common.key')} maxLength={ORDER_META_KEY_MAX}
              value={draft.key} onChangeText={(key) => { setDraft({ ...draft, key }); setDraftError(null); }} /></Input>
            <Input><Input.Field testID="order-custom-field-new-value" accessibilityLabel={t('pos_cart.new_field_value')} placeholder={t('common.value')} maxLength={ORDER_NOTE_MAX}
              value={draft.value} onChangeText={(value) => setDraft({ ...draft, value })} /></Input>
            {draftError !== null ? <Text accessibilityRole="alert" testID="order-custom-field-new-error" className="text-sm text-destructive">{draftError}</Text> : null}
            <View className="flex-row gap-2">
              <Button variant="outline" testID="order-custom-field-new-cancel" onPress={() => { setDraft(null); setDraftError(null); customFields.onDismissError?.(); }}><Text>{t('common.cancel')}</Text></Button>
              <Button testID="order-custom-field-new-save" disabled={draft.key.trim() === ''} onPress={add}><Text>{t('common.add')}</Text></Button>
            </View>
          </View> : customFields.entries.length < ORDER_META_MAX ?
            <Button variant="outline" size="sm" className="self-start" testID="order-custom-field-add"
              onPress={() => setDraft({ key: '', value: '' })}>
              <View testID="order-custom-field-add-icon" aria-hidden className="text-foreground">
                <PlusIcon size={16} className="text-foreground" />
              </View>
              <Text>{t('common.custom_field')}</Text>
            </Button> : null}
          {customFields.error ? <Text accessibilityRole="alert" testID="order-custom-fields-error" className="text-sm text-destructive">{customFields.error}</Text> : null}
        </View> : null}
      </NoteSheetFrame>
    </Dialog>
  );
}
