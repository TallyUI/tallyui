// Port of WCPOS v2's Order details note field, MIT, WCPOS:
// packages/core/src/screens/main/pos/cart/foot.tsx, note-row.tsx, order-sheet.tsx,
// and buttons/edit-order-meta/form.tsx:431-444 (note), 599-625 (Tax exempt), relative to that cart directory.
// buttons/edit-order-meta/form.tsx:637-655 (custom fields) and screens/main/components/meta-data-form.tsx
// The exemption reason fields are TallyUI's own; v2 has none.
import { useState, type JSX, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { ORDER_META_KEY_MAX, ORDER_META_MAX, ORDER_NOTE_MAX } from '@tallyui/core';
import { useT } from '../i18n';
import { RecordTabs } from '../record/record-tabs';
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog';
import { Textarea } from '../ui/textarea';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { Button } from '../ui/button';
import { Text } from '../ui/text';

export interface OrderNoteSheetProps {
  /** The note as it stands; the sheet edits it live, as v2's autosaved field does. */
  value: string;
  onChangeText: (text: string) => void;
  onOpenChange: (open: boolean) => void;
  /** The note's name: the field's label and accessible name, and "Add <label lower-cased>" as its placeholder.
   * Default "Customer note" (WooCommerce's customer_note, which the customer sees). */
  label?: string;
  /** v2's Order details "Tax exempt" switch (edit-order-meta/form.tsx). Absent: no row. */
  taxExempt?: { checked: boolean; onCheckedChange: (on: boolean) => void; error?: string | null };
  /** The staff-only exemption reason fields, drawn under the Tax exempt switch while it is on. Absent: no fields. */
  taxExemptReason?: { required: boolean; text: string; certificateId: string;
    onChange: (next: { text: string; certificateId: string }) => void; notSent?: boolean; error?: string | null };
  /** v2's Order details custom fields (MetaDataForm): the order meta as key · value rows with Remove, and "Add custom field".
   * `onSet` is `useSale().setMeta`: a value sets the field, null removes it, false means refused. Keys starting with "_" are private:
   * drawn read-only behind a Hidden fields row (v2 lets them be edited; TallyUI refuses `_` writes), still counted toward
   * ORDER_META_MAX. Absent: no section. */
  customFields?: {
    entries: ReadonlyArray<{ key: string; value: string }>;
    onSet: (key: string, value: string | null) => boolean;
    error?: string | null;
    /** Payment has started or money is taken: values are shown but not editable; no Remove, no Add custom field, no draft. */
    readOnly?: boolean;
    /** Called when the draft's Cancel is pressed, so the caller can drop the error it shows. */
    onDismissError?: () => void;
  };
  /** v2's JSON tab: what it shows (the order as the host holds it). Present: the body sits under Form / JSON tabs; absent: no tabs. */
  json?: unknown;
  /** v2's Order details Print: the footer draws Print beside Close; pressing it closes the sheet, then calls `onPrint`,
   * where the host opens or prints this sale's receipt. Absent: Close only, as before. */
  onPrint?: () => void;
}

/** The sheet's title, its fields (under v2's Form / JSON tabs when `json` is given), then Close, outside the tabs as in v2's note.jpg.
 * With `onPrint`, v2's footer row: Close, then Print (order-sheet.tsx); Print closes the sheet first. */
function NoteSheetFrame({ json, onClose, onPrint, children }: { json: unknown; onClose: () => void; onPrint?: () => void; children: ReactNode }): JSX.Element {
  const t = useT();
  return (
    <DialogContent side="left" testID="order-note-sheet">
      <DialogTitle>Order details</DialogTitle>
      {json === undefined ? children : <RecordTabs testID="order-note-tabs" json={json} tabs={[{ value: 'form', label: t('common.form'),
        content: <ScrollView className="flex-1" contentContainerClassName="gap-4 pt-4">{children}</ScrollView> }]} />}
      {onPrint ? <View testID="order-note-footer" className="flex-row flex-wrap justify-end gap-2">
        <Button variant="outline" testID="order-note-close" onPress={onClose}><Text>Close</Text></Button>
        <Button variant="outline" testID="order-note-print" onPress={() => { onClose(); onPrint(); }}><Text>{t('common.print')}</Text></Button>
      </View> : <Button testID="order-note-close" onPress={onClose}>
        <Text>Close</Text>
      </Button>}
    </DialogContent>
  );
}

export function OrderNoteSheet({ value, onChangeText, onOpenChange, label = 'Customer note', taxExempt, taxExemptReason, customFields, json, onPrint }: OrderNoteSheetProps): JSX.Element {
  const [draft, setDraft] = useState<{ key: string; value: string } | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const hiddenCount = customFields?.entries.filter((entry) => entry.key.startsWith('_')).length ?? 0;
  function add() {
    if (!draft || !customFields) return;
    const key = draft.key.trim();
    if (customFields.entries.some((entry) => !entry.key.startsWith('_') && entry.key === key)) {
      setDraftError(`This sale already has a custom field named "${key}".`);
      return;
    }
    if (customFields.onSet(draft.key, draft.value)) setDraft(null);
  }
  const reasonLabel = taxExemptReason?.required ? 'Exemption reason (required)' : 'Exemption reason';
  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* v2 opens the order sheet away from the cart so the cart's note row stays in view. */}
      <NoteSheetFrame json={json} onClose={() => onOpenChange(false)} onPrint={onPrint}>
        <Label nativeID="order-note-label">{label}</Label>
        <Textarea testID="order-note-input" value={value} onChangeText={onChangeText}
          accessibilityLabel={label} accessibilityLabelledBy="order-note-label"
          placeholder={`Add ${label.toLowerCase()}`} />
        {taxExempt ? <View className="gap-1">
          <View className="flex-row items-center justify-between">
            <Label nativeID="order-tax-exempt-label">Tax exempt</Label>
            <Switch testID="order-tax-exempt-switch" accessibilityLabel="Tax exempt" accessibilityLabelledBy="order-tax-exempt-label"
              checked={taxExempt.checked} onCheckedChange={taxExempt.onCheckedChange} />
          </View>
          <Text className="text-sm text-muted-foreground">Removes all tax from this order, including fees and shipping.</Text>
          {taxExempt.checked && taxExemptReason ? <>
            <Label nativeID="order-tax-exempt-reason-label">{reasonLabel}</Label>
            <Textarea testID="order-tax-exempt-reason-input" maxLength={200} value={taxExemptReason.text}
              accessibilityLabel={reasonLabel} accessibilityLabelledBy="order-tax-exempt-reason-label"
              onChangeText={(text) => taxExemptReason.onChange({ text, certificateId: taxExemptReason.certificateId })} />
            <Label nativeID="order-tax-exempt-certificate-label">Certificate number (optional)</Label>
            <Input><Input.Field testID="order-tax-exempt-certificate-input" maxLength={64} value={taxExemptReason.certificateId}
              accessibilityLabel="Certificate number (optional)" accessibilityLabelledBy="order-tax-exempt-certificate-label"
              onChangeText={(certificateId) => taxExemptReason.onChange({ text: taxExemptReason.text, certificateId })} /></Input>
            {taxExemptReason.notSent ? <Text testID="order-tax-exempt-reason-not-sent" className="text-sm text-muted-foreground">This store cannot receive the reason yet. It stays on this till only.</Text> : null}
            {taxExemptReason.error ? <Text accessibilityRole="alert" testID="order-tax-exempt-reason-error" className="text-sm text-destructive">{taxExemptReason.error}</Text> : null}
          </> : null}
          {taxExempt.error ? <Text accessibilityRole="alert" testID="order-tax-exempt-error" className="text-sm text-destructive">{taxExempt.error}</Text> : null}
        </View> : null}
        {customFields ? <View className="gap-2" testID="order-custom-fields">
          <Label nativeID="order-custom-fields-label">Custom fields</Label>
          {customFields.entries.map((entry, index) => entry.key.startsWith('_') ? null :
            <View key={entry.key} className="flex-row items-center gap-2">
              <Text className="flex-1" testID={`order-custom-field-key-${index}`}>{entry.key}</Text>
              <Input className="flex-1" disabled={customFields.readOnly}><Input.Field testID={`order-custom-field-value-${index}`} accessibilityLabel={entry.key} aria-disabled={customFields.readOnly}
                value={entry.value} maxLength={ORDER_NOTE_MAX} onChangeText={(text) => customFields.onSet(entry.key, text)} /></Input>
              {customFields.readOnly ? null : <Button variant="ghost" testID={`order-custom-field-remove-${index}`} accessibilityLabel={`Remove ${entry.key}`}
                onPress={() => customFields.onSet(entry.key, null)}><Text>Remove</Text></Button>}
            </View>)}
          {/* v2's meta-data-form.tsx "Hidden fields" row; its rows open read-only here, as TallyUI refuses every "_" write. */}
          {hiddenCount > 0 ? <View className="flex-row items-center gap-2" testID="order-hidden-fields">
            <Text className="flex-1">Hidden fields <Text testID="order-hidden-fields-count" className="text-muted-foreground">
              {hiddenCount === 1 ? '1 field' : `${hiddenCount} fields`}</Text></Text>
            <Button variant="ghost" testID="order-hidden-fields-toggle" aria-expanded={hiddenOpen}
              accessibilityLabel={hiddenOpen ? 'Hide hidden fields' : 'Show hidden fields'}
              onPress={() => setHiddenOpen(!hiddenOpen)}><Text>{hiddenOpen ? 'Hide' : 'Show'}</Text></Button>
          </View> : null}
          {hiddenOpen ? customFields.entries.map((entry, index) => entry.key.startsWith('_') ?
            <View key={entry.key} className="flex-row items-center gap-2 pl-4">
              <Text className="flex-1" testID={`order-hidden-field-key-${index}`}>{entry.key}</Text>
              <Text className="flex-1 text-muted-foreground" testID={`order-hidden-field-value-${index}`}>{entry.value}</Text>
            </View> : null) : null}
          {customFields.readOnly ? <Text testID="order-custom-fields-read-only" className="text-sm text-muted-foreground">Custom fields can't change once payment has started.</Text>
          : draft !== null ? <View className="gap-2" testID="order-custom-field-new">
            <Input><Input.Field testID="order-custom-field-new-key" accessibilityLabel="New field key" placeholder="Key" maxLength={ORDER_META_KEY_MAX}
              value={draft.key} onChangeText={(key) => { setDraft({ ...draft, key }); setDraftError(null); }} /></Input>
            <Input><Input.Field testID="order-custom-field-new-value" accessibilityLabel="New field value" placeholder="Value" maxLength={ORDER_NOTE_MAX}
              value={draft.value} onChangeText={(value) => setDraft({ ...draft, value })} /></Input>
            {draftError !== null ? <Text accessibilityRole="alert" testID="order-custom-field-new-error" className="text-sm text-destructive">{draftError}</Text> : null}
            <View className="flex-row gap-2">
              <Button variant="outline" testID="order-custom-field-new-cancel" onPress={() => { setDraft(null); setDraftError(null); customFields.onDismissError?.(); }}><Text>Cancel</Text></Button>
              <Button testID="order-custom-field-new-save" disabled={draft.key.trim() === ''} onPress={add}><Text>Add</Text></Button>
            </View>
          </View> : customFields.entries.length < ORDER_META_MAX ?
            <Button variant="outline" testID="order-custom-field-add" onPress={() => setDraft({ key: '', value: '' })}><Text>Add custom field</Text></Button> : null}
          {customFields.error ? <Text accessibilityRole="alert" testID="order-custom-fields-error" className="text-sm text-destructive">{customFields.error}</Text> : null}
        </View> : null}
      </NoteSheetFrame>
    </Dialog>
  );
}
