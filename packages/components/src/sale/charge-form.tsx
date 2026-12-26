import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { normalizeMoneyText, ORDER_CUSTOM_LINE_SKU_MAX, ORDER_NAME_MAX, useCurrencySymbol, useMoneyFormat } from '@tallyui/core';
import { useT } from '../i18n';
import { useShortcutBlock } from '../shell/shortcuts';
import { moneyInputText } from '../lib/money-input';
import { spacePressProps } from '../lib/space-press';
import { useIsPhone } from '../lib/use-is-phone';
import { DialogFooter } from '../ui/dialog';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';
import { limitPrice } from './entry-limits';
import { KeyRow } from './key-row';
import { parsePrice } from './price-form';
import { saleErrorText } from './sale-error-text';

export interface ChargeFormProps {
  currency: string;
  lineTax?: { none: boolean; classes: boolean };
  taxClasses?: ReadonlyArray<{ id: string; label: string }>;
  shippingTaxFromStore?: boolean;
  /** With `shippingTaxFromStore`, the shipping kind also shows the No tax switch, as v2's Add Shipping Tax control (#1115);
   *  the class stays the store's shipping tax class. */
  shippingNoTax?: boolean;
  /** Given, the form is that kind only and the kind row is not shown (v2's separate Add Fee / Add Shipping /
   * Add Miscellaneous Product entries); absent, the form opens on Fee with the row. */
  kind?: 'fee' | 'shipping' | 'custom';
  /** `'dialog'`: v2's Add Fee sheet body has no heading or name of its own (the host's DialogTitle names it), a 128 px key column
   *  beside each field and a bordered DialogFooter with Cancel then the submit. Keys use v2's normal weight and muted colour.
   *  Amount Includes Tax runs to its switch. On a phone (window under 768 x 480), keys stack above their fields.
   *  The default `'inline'` is unchanged. */
  layout?: 'inline' | 'dialog';
  /** Given, the form edits that charge: prefilled, titled `Edit <name>` as v2's record dialog. */
  initial?: { name: string; amountMinor: number; taxStatus?: 'taxable' | 'none'; taxClass?: string; percent?: number; amountIncludesTax?: boolean;
    sku?: string; methodId?: string; virtual?: boolean; downloadable?: boolean };
  /** The store's shipping methods (v2's ShippingMethodSelect). Given and non-empty, the shipping kind shows a Shipping Method
   *  select after the name; the chosen id goes to `onApply` as `methodId`. Absent or empty, no select and no `methodId`. */
  shippingMethods?: ReadonlyArray<{ id: string; label: string }>;
  /** On the custom kind, shows v2's "+ SKU" add-row after the tax rows; pressing it shows the SKU field. */
  sku?: boolean;
  /** With `sku`, the longest SKU the store accepts; defaults to the order.create custom line bound of 64. */
  skuMaxLength?: number;
  /** On the custom kind, shows v2's "+ Virtual" add-row. */
  virtual?: boolean;
  /** On the custom kind, shows v2's "+ Downloadable" add-row. */
  downloadable?: boolean;
  /** Shows the amount-unit toggle (currency symbol or %) on the fee kind, as v2's AmountUnitToggle. Dialogs show units only on this toggle. */
  allowPercent?: boolean;
  /** The store's tax mode. Given, the fee and shipping kinds show the "Amount Includes Tax" switch (not on a percent fee), which starts at this
   * value (Desk Q4: default = store tax mode, ADR-075). */
  pricesIncludeTax?: boolean;
  /** With `initial`, the amount and its unit are read-only: `onApply` gets `initial`'s, unchecked. An add ignores it. */
  amountReadOnly?: boolean;
  /** The tax controls are read-only: `onApply` gets `initial`'s tax values. An add is taxable, with no class and no `amountIncludesTax`. */
  taxReadOnly?: boolean;
  /** Return a refusal string to show inline or `null` once applied, which calls `onClose`.
   * Return `false` if the host silently declines the charge, for example when the sale has changed.
   * The charge remains unapplied and the form stays open with its values and no message. */
  onApply: (charge: { kind: 'fee' | 'shipping' | 'custom'; name: string; amountMinor: number;
    taxStatus?: 'none'; taxClass?: string; percent?: number; amountIncludesTax?: boolean;
    sku?: string; methodId?: string; virtual?: boolean; downloadable?: boolean }) => string | null | false;
  onClose: () => void;
}

const NAME_LABEL_ID = 'charge-form-name-label';
const AMOUNT_LABEL_ID = 'charge-form-amount-label';
const SKU_LABEL_ID = 'charge-form-sku-label';
const METHOD_LABEL_ID = 'charge-form-method-label';
const INCLUDES_TAX_LABEL_ID = 'charge-form-includes-tax-label';
const TAX_LABEL_ID = 'charge-form-tax-label';

/** v2 tax-select.tsx: the Tax select's values live in two namespaces, `status:none` and `class:<id>` (`class:` is No class). */
const NOT_TAXABLE = 'status:none';
const classValue = (id: string) => `class:${id}`;

const button = 'rounded-md border border-border px-3 py-2 min-h-11 items-center justify-center';
/** A blank name takes v2's default for the kind and the placeholder shows that default as v2's does: add-fee.tsx:71 (`pos_cart.fee`), add-shipping.tsx:73
 * (`common.shipping`) and add-misc-product.tsx:91 (`common.product`), WCPOS monorepo packages/core/src/screens/main/pos/cart. */
/** The name is translated when applied and stored as given; a stored name is never translated again (ADR-102 D3). */
const DEFAULT_NAME_KEY: Record<'fee' | 'shipping' | 'custom', string> = { fee: 'pos_cart.fee', shipping: 'common.shipping', custom: 'common.product' };
/** v2's name labels in add-fee.tsx:99, add-shipping.tsx:97 and add-misc-product.tsx:181. */
const NAME_LABEL_KEY: Record<'fee' | 'shipping' | 'custom', string> = {
  fee: 'pos_cart.fee_name', shipping: 'pos_cart.shipping_method_title', custom: 'common.name',
};

/** `onApply` returns a refusal to show inline, `null` once applied, or `false` to keep the form open silently. */
export function ChargeForm({ currency, lineTax, taxClasses, shippingTaxFromStore, shippingNoTax, kind: fixedKind, layout = 'inline', initial, sku, allowPercent,
  pricesIncludeTax, shippingMethods, virtual, downloadable, skuMaxLength = ORDER_CUSTOM_LINE_SKU_MAX,
  amountReadOnly = false, taxReadOnly = false, onApply, onClose }: ChargeFormProps) {
  // #1545 ruling (a): an inline form silences chords while open (it is mounted only while open)
  useShortcutBlock(true);
  const isPhone = useIsPhone();
  const currencySymbol = useCurrencySymbol();
  const format = useMoneyFormat();
  const t = useT();
  const [stateKind, setKind] = useState<'fee' | 'shipping' | 'custom'>('fee');
  const kind = fixedKind ?? stateKind;
  const title = initial ? t('common.edit_2', { name: initial.name }) : fixedKind === undefined ? t('pos_cart.add_charge')
    : fixedKind === 'fee' ? t('pos_cart.add_fee_lower') : fixedKind === 'shipping' ? t('pos_cart.add_shipping_lower')
    : t('pos_cart.add_miscellaneous_product');
  const [name, setName] = useState(initial?.name ?? '');
  const initialPercent = Boolean(allowPercent) && initial?.percent !== undefined;
  const initialText = initialPercent ? String(initial?.percent) : initial ? moneyInputText(initial.amountMinor, currency, format) : '';
  const initialIncludesTax = initial?.amountIncludesTax ?? pricesIncludeTax ?? false;
  const [unitState, setUnitPercent] = useState(initialPercent);
  const [textState, setText] = useState(initialText);
  const [noTaxState, setNoTax] = useState(initial?.taxStatus === 'none');
  const [includesTaxState, setIncludesTax] = useState(initialIncludesTax);
  const [taxClassState, setTaxClass] = useState(initial?.taxClass ?? '');
  // A read-only field shows `initial`, also when the prop turns on after the cashier typed. `apply` answers from `initial` too.
  const fixedAmount = amountReadOnly ? initial : undefined;
  const unitPercent = fixedAmount ? initialPercent : unitState;
  const text = fixedAmount ? initialText : textState;
  const noTax = taxReadOnly ? initial?.taxStatus === 'none' : noTaxState;
  const includesTax = taxReadOnly ? initialIncludesTax : includesTaxState;
  const taxClass = taxReadOnly ? initial?.taxClass ?? '' : taxClassState;
  const [skuText, setSkuText] = useState(initial?.sku ?? '');
  const [skuOpen, setSkuOpen] = useState(Boolean(initial?.sku));
  const [rows, setRows] = useState({ virtual: { open: !!initial?.virtual, value: initial?.virtual },
    downloadable: { open: !!initial?.downloadable, value: initial?.downloadable } });
  const [methodId, setMethodId] = useState(initial?.methodId ?? '');
  const [error, setError] = useState<string | null>(null);
  const showMethod = kind === 'shipping' && Boolean(shippingMethods?.length);
  // An edited line's method that the list no longer has still shows, by its id, and is kept.
  const method = methodId ? { value: methodId, label: shippingMethods?.find((option) => option.id === methodId)?.label ?? methodId } : undefined;
  const showSku = Boolean(sku) && kind === 'custom';
  const storeShipping = kind === 'shipping' && shippingTaxFromStore;
  const showNoTax = storeShipping ? shippingNoTax : lineTax?.none;
  const showClasses = Boolean(lineTax?.classes && taxClasses?.length);
  const showUnit = Boolean(allowPercent) && kind === 'fee';
  const percentMode = showUnit && unitPercent;
  // Desk ruling (#1060): a percent fee is of the cart in the store's mode, so it has no switch and no amountIncludesTax.
  const showIncludesTax = pricesIncludeTax !== undefined && kind !== 'custom' && !percentMode;
  function apply() {
    if (showSku && skuText.trim().length > skuMaxLength) {
      return setError(t('pos_cart.sku_too_long', { max: skuMaxLength }));
    }
    if (name.trim() !== (initial?.name ?? '').trim() && name.trim().length > ORDER_NAME_MAX) {
      return setError(t('pos_cart.name_too_long', { max: ORDER_NAME_MAX }));
    }
    // v2's fee rules (add-fee.tsx:48-55): `pos_cart.fee_amount_negative`, and zero refused with
    // `pos_cart.discount_amount_invalid` (climb F28). Shipping and custom items accept zero.
    // The negative check comes first, so a fee never shows parsePrice's "0 or more".
    // A percent's range and decimal places are the builder's to refuse, shown inline as its other refusals.
    const number = Number(text.trim().replace(',', '.'));
    // The money amount is read in the store format first, so a COMMA '-1.234,50' is a negative fee too.
    const negative = (percentMode ? number : Number(normalizeMoneyText(text, format).trim().replace(',', '.'))) < 0;
    const price = percentMode ? (Number.isNaN(number) ? 0 : number)
      : limitPrice(parsePrice(text, currency, format), text, currency, initial?.amountMinor, format);
    // A read-only amount is not checked: the cashier cannot repair it, and an old charge can still be renamed.
    const parsed = fixedAmount ? fixedAmount.amountMinor : kind === 'fee' && negative ? t('pos_cart.fee_amount_negative')
      : kind === 'fee' && price === 0 ? t('pos_cart.discount_amount_invalid') : price;
    // A control that is not shown keeps the edited charge's own value. The new keys go only when they carry a value,
    // so a form without allowPercent or pricesIncludeTax sends the same object as before.
    const virtualValue = kind === 'custom' && virtual ? rows.virtual.value : initial?.virtual;
    const downloadableValue = kind === 'custom' && downloadable ? rows.downloadable.value : initial?.downloadable;
    const percent = fixedAmount ? fixedAmount.percent : percentMode ? Number(parsed) : showUnit ? undefined : initial?.percent;
    const refused = typeof parsed === 'string' ? parsed : onApply({
      kind, name: name.trim() || t(DEFAULT_NAME_KEY[kind]), amountMinor: percentMode && !fixedAmount ? 0 : parsed,
      taxStatus: showNoTax && !taxReadOnly ? (noTax ? 'none' : undefined) : initial?.taxStatus === 'none' ? 'none' : undefined,
      taxClass: !taxReadOnly && !storeShipping && lineTax?.classes && taxClasses?.length ? taxClass || undefined : initial?.taxClass,
      ...(percent !== undefined ? { percent } : {}),
      ...(percentMode || (taxReadOnly && percent !== undefined) ? {} : showIncludesTax && !taxReadOnly ? includesTax !== pricesIncludeTax ? { amountIncludesTax: includesTax } : {}
        : initial?.amountIncludesTax !== undefined ? { amountIncludesTax: initial.amountIncludesTax } : {}),
      ...(showSku ? skuText.trim() ? { sku: skuText.trim() } : {} : initial?.sku ? { sku: initial.sku } : {}),
      ...(virtualValue !== undefined ? { virtual: virtualValue } : {}),
      ...(downloadableValue !== undefined ? { downloadable: downloadableValue } : {}),
      ...(showMethod ? methodId ? { methodId } : {} : initial?.methodId ? { methodId: initial.methodId } : {}),
    });
    if (refused === false) return setError(null);
    setError(refused);
    if (refused === null) onClose();
  }
  const toggleIncludesTax = () => setIncludesTax(!includesTax);
  const toggleNoTax = () => setNoTax(!noTax);
  const dialog = layout === 'dialog';
  const phone = dialog && isPhone;
  const keyClass = dialog ? 'font-normal text-muted-foreground' : undefined;
  const taxRow = dialog && !storeShipping && showClasses;
  const taxValue = showNoTax && noTax ? { value: NOT_TAXABLE, label: t('pos_cart.no_tax') }
    : taxClass === '' ? { value: classValue(''), label: t('pos_cart.no_class') }
    : { value: classValue(taxClass), label: taxClasses?.find((option) => option.id === taxClass)?.label ?? taxClass };
  function pickTax(value: string) {
    if (value === NOT_TAXABLE) {
      setNoTax(true);
    } else {
      setNoTax(false);
      setTaxClass(value.slice('class:'.length));
    }
  }
  const inputClass = `min-w-0 ${dialog ? 'flex-1 min-h-11 ' : ''}rounded-md border border-border ${dialog ? 'bg-card' : 'bg-background'} px-3 py-2 text-foreground`;
  const nameLabel = <Label nativeID={NAME_LABEL_ID} className={keyClass}>{t(NAME_LABEL_KEY[kind])}</Label>;
  const nameField = <FontTextInput accessibilityLabelledBy={NAME_LABEL_ID} accessibilityLabel={t(NAME_LABEL_KEY[kind])} value={name} onChangeText={setName}
    placeholder={t(DEFAULT_NAME_KEY[kind])} placeholderTextColorClassName="accent-muted-foreground" className={inputClass} />;
  // v2's Shipping Method select (add-shipping.tsx, shipping-method-select.tsx); no method chosen sends none.
  const methodLabel = <Label nativeID={METHOD_LABEL_ID} className={keyClass}>{t('pos_cart.shipping_method')}</Label>;
  const methodField = showMethod
    ? (
      <Select value={method} onValueChange={(option) => { if (option) setMethodId(option.value); }}>
        <SelectTrigger testID="charge-form-method" accessibilityLabelledBy={METHOD_LABEL_ID} accessibilityLabel={t('pos_cart.shipping_method')}>
          <SelectValue placeholder={t('common.select_shipping_method')} className="text-sm text-foreground" />
        </SelectTrigger>
        <SelectContent>
          {(shippingMethods ?? []).map((option) => <SelectItem key={option.id} testID={`charge-form-method-${option.id}`} value={option.id}
            label={option.label}><Text className="text-sm text-popover-foreground">{option.label}</Text></SelectItem>)}
        </SelectContent>
      </Select>
    ) : null;
  const amountName = dialog && kind === 'custom' ? t('common.price') : t('common.amount');
  const amountLabel = <Label nativeID={AMOUNT_LABEL_ID} className={keyClass}>{amountName}</Label>;
  // All v2 dialogs show right-aligned digits and a zero placeholder without a symbol in the box.
  const amountField = (
    <View className={`flex-row items-center rounded-md border border-border ${dialog ? 'bg-card' : 'bg-background'}${dialog ? ' flex-1 min-w-0 min-h-11' : ''}`}>
      {dialog ? null
        : <Text testID="charge-form-currency" className="pl-3 text-muted-foreground">{percentMode ? '%' : currencySymbol(currency)}</Text>}
      <FontTextInput accessibilityLabelledBy={AMOUNT_LABEL_ID} accessibilityLabel={amountName} value={text} onChangeText={setText} onSubmitEditing={apply}
        editable={fixedAmount ? false : undefined}
        {...(dialog ? { placeholder: moneyInputText(0, currency, format), placeholderTextColorClassName: 'accent-muted-foreground' } : {})}
        inputMode="decimal" className={`min-w-0 flex-1 px-3 py-2 text-foreground${dialog ? ' text-right' : ''}`} />
    </View>
  );
  // v2's AmountUnitToggle (amount-unit-toggle.tsx): the currency symbol or %, on Add Fee only. In the dialog it is v2's
  // SegmentedControl: one joined box, the halves split by a hairline, the selected half bg-selected.
  const unitHalf = (option: boolean) => dialog
    ? `flex-1 items-center justify-center${option ? ' border-l border-border' : ''}${unitPercent === option ? ' bg-selected' : ''}`
    : `${button} ${unitPercent === option ? 'bg-primary' : 'bg-card'}`;
  const unitInk = (option: boolean) => unitPercent === option ? dialog ? 'text-selected-foreground' : 'text-primary-foreground'
    : dialog ? 'text-muted-foreground' : 'text-foreground';
  const unit = showUnit ? (
    <View role="group" accessibilityLabel={t('pos_cart.amount_unit')} testID={dialog ? 'charge-form-unit' : undefined}
      className={dialog ? 'w-28 shrink-0 min-h-11 flex-row overflow-hidden rounded-md border border-border bg-card' : 'flex-row gap-2'}>
      {([false, true] as const).map((option) => <Pressable key={String(option)} testID={option ? 'charge-form-unit-percent' : 'charge-form-unit-amount'}
        // v2 Chip: a toggle button is aria-pressed on web (aria-selected is not allowed on role button); accessibilityState.selected is the native announcement.
        accessibilityRole="button" accessibilityState={{ selected: unitPercent === option, disabled: !!fixedAmount }} aria-pressed={unitPercent === option}
        disabled={!!fixedAmount} onPress={() => setUnitPercent(option)} className={unitHalf(option)}>
        <Text className={unitInk(option)}>{option ? '%' : currencySymbol(currency)}</Text>
      </Pressable>)}
    </View>
  ) : null;
  const amountRow = dialog ? <KeyRow phone={phone} testID="charge-form-row-amount" label={amountLabel}>
    {amountField}{unit}
  </KeyRow> : <>{amountLabel}{amountField}{unit}</>;
  const taxDim = taxReadOnly ? ' opacity-50' : '';
  const skuLabel = <Label nativeID={SKU_LABEL_ID} className={keyClass}>{t('common.sku')}</Label>;
  const skuField = <FontTextInput testID="charge-form-sku-input" accessibilityLabelledBy={SKU_LABEL_ID} accessibilityLabel={t('common.sku')}
    value={skuText} onChangeText={setSkuText} className={inputClass} />;
  const skuRow = dialog ? <KeyRow phone={phone} testID="charge-form-row-sku" label={skuLabel}>
    {skuField}
  </KeyRow> : <>{skuLabel}{skuField}</>;
  const submit = <Pressable testID="charge-form-submit" accessibilityRole="button" onPress={apply} className={`${button} bg-primary`}>
    <Text className="font-semibold text-primary-foreground">{t(initial ? 'common.save' : 'common.add_to_cart')}</Text></Pressable>;
  const cancel = <Pressable testID="charge-form-cancel" accessibilityRole="button" onPress={onClose} className={`${button} bg-card`}>
    <Text className="text-foreground">{t('common.cancel')}</Text></Pressable>;
  return <View testID="charge-form" role={dialog ? undefined : 'group'} accessibilityLabel={dialog ? undefined : title}
    className={dialog ? 'flex-1 gap-2' : 'gap-2 px-3 py-2'}>
    {!dialog && <Text className="font-semibold text-foreground">{title}</Text>}
    {fixedKind === undefined ? <View className="flex-row gap-2">
      {(['fee', 'shipping', 'custom'] as const).map((option) => <Pressable key={option} accessibilityRole="button"
        accessibilityState={{ selected: kind === option }} aria-pressed={kind === option} onPress={() => setKind(option)}
        className={`${button} ${kind === option ? 'bg-primary' : 'bg-card'}`}>
        <Text className={kind === option ? 'text-primary-foreground' : 'text-foreground'}>
          {option === 'fee' ? t('pos_cart.fee') : option === 'shipping' ? t('common.shipping') : t('pos_cart.custom_item')}</Text>
      </Pressable>)}
    </View> : null}
    {dialog ? <KeyRow phone={phone} testID="charge-form-row-name" label={nameLabel}>
      {nameField}
    </KeyRow> : <>{nameLabel}{nameField}</>}
    {showMethod && (dialog ? <KeyRow phone={phone} testID="charge-form-row-method" label={methodLabel}>
      <View className="min-w-0 flex-1">{methodField}</View>
    </KeyRow> : <>{methodLabel}{methodField}</>)}
    {fixedAmount ? <View className="gap-2 opacity-50">{amountRow}</View> : amountRow}
    {/* v2's "Amount Includes Tax" switch on Add Fee and Add Shipping (add-fee.tsx, add-shipping.tsx); in the dialog a key row. */}
    {showIncludesTax && dialog ? <View testID="charge-form-row-includes-tax" className="flex-row items-center gap-3">
      <View className="min-w-0 flex-1"><Label nativeID={INCLUDES_TAX_LABEL_ID} className={keyClass}>{t('pos_cart.amount_includes_tax')}</Label></View>
      <View className="shrink-0">
        <Switch testID="charge-form-includes-tax" accessibilityLabel={t('pos_cart.amount_includes_tax')} accessibilityLabelledBy={INCLUDES_TAX_LABEL_ID}
          checked={includesTax} onCheckedChange={setIncludesTax} disabled={taxReadOnly} />
      </View>
    </View> : showIncludesTax ? <Pressable accessibilityRole="switch" accessibilityLabel={t('pos_cart.amount_includes_tax')}
      accessibilityState={{ checked: includesTax, disabled: taxReadOnly }} aria-checked={includesTax} disabled={taxReadOnly} onPress={toggleIncludesTax}
      className={`${button} ${includesTax ? 'bg-primary' : 'bg-card'}${taxDim}`} {...spacePressProps(toggleIncludesTax, taxReadOnly)}>
      <Text className={includesTax ? 'text-primary-foreground' : 'text-foreground'}>{t('pos_cart.amount_includes_tax')}</Text></Pressable> : null}
    {showNoTax && !taxRow ? <Pressable accessibilityRole="switch" accessibilityLabel={t('pos_cart.no_tax')}
      accessibilityState={{ checked: noTax, disabled: taxReadOnly }} aria-checked={noTax} disabled={taxReadOnly} onPress={toggleNoTax}
      className={`${button} ${noTax ? 'bg-primary' : 'bg-card'}${taxDim}`} {...spacePressProps(toggleNoTax, taxReadOnly)}>
      <Text className={noTax ? 'text-primary-foreground' : 'text-foreground'}>{t('pos_cart.no_tax')}</Text></Pressable> : null}
    {storeShipping ? shippingNoTax && noTax ? null
      : <Text className="text-muted-foreground">{t('pos_cart.shipping_tax_note')}</Text> : <>
      {taxRow ? <KeyRow phone={phone} testID="charge-form-row-tax"
        label={<Label nativeID={TAX_LABEL_ID} className={keyClass}>{t('common.tax')}</Label>}>
        <View className="min-w-0 flex-1">
          <Select value={taxValue} disabled={taxReadOnly} onValueChange={(option) => { if (option) pickTax(option.value); }}>
            <SelectTrigger testID="charge-form-tax" className={taxReadOnly ? 'opacity-50' : undefined} accessibilityLabelledBy={TAX_LABEL_ID} accessibilityLabel={t('common.tax')}>
              <SelectValue placeholder={t('pos_cart.tax_class')} className="text-sm text-foreground" />
            </SelectTrigger>
            <SelectContent>
              {showNoTax && <SelectItem testID="charge-form-tax-not-taxable" value={NOT_TAXABLE} label={t('pos_cart.no_tax')}>
                <Text className="text-sm text-popover-foreground">{t('pos_cart.no_tax')}</Text>
              </SelectItem>}
              <SelectItem testID="charge-form-tax-no-class" value={classValue('')} label={t('pos_cart.no_class')}>
                <Text className="text-sm text-popover-foreground">{t('pos_cart.no_class')}</Text>
              </SelectItem>
              {taxClasses?.map((option) => <SelectItem key={option.id} testID={`charge-form-tax-class-${option.id}`} value={classValue(option.id)}
                label={option.label}><Text className="text-sm text-popover-foreground">{option.label}</Text></SelectItem>)}
            </SelectContent>
          </Select>
        </View>
      </KeyRow> : showClasses ? <View role="group" accessibilityLabel={t('pos_cart.tax_class')} className="flex-row flex-wrap gap-2">
        {[{ id: '', label: t('pos_cart.no_class') }, ...taxClasses!].map((option) => <Pressable key={option.id} accessibilityRole="button"
          accessibilityState={{ selected: taxClass === option.id, disabled: taxReadOnly }} aria-pressed={taxClass === option.id}
          disabled={taxReadOnly} onPress={() => setTaxClass(option.id)}
          className={`${button} ${taxClass === option.id ? 'bg-primary' : 'bg-card'}${taxDim}`}>
          <Text className={taxClass === option.id ? 'text-primary-foreground' : 'text-foreground'}>{option.label}</Text>
        </Pressable>)}
      </View> : null}
    </>}
    {/* v2's "+ SKU" add-row (add-misc-product.tsx) on the custom item. */}
    {showSku ? skuOpen ? skuRow : <Pressable testID="charge-form-add-sku" accessibilityRole="button" onPress={() => setSkuOpen(true)}
      className={`${button} bg-card self-start`}>
      <Text className="text-foreground">{`+ ${t('common.sku')}`}</Text></Pressable> : null}
    {kind === 'custom' && (['virtual', 'downloadable'] as const).map((key) => {
      if (!(key === 'virtual' ? virtual : downloadable)) return null;
      const label = key === 'virtual' ? t('products.virtual') : t('products.downloadable');
      const checked = rows[key].value === true;
      const setRow = (open: boolean, value: boolean) => setRows(current => ({ ...current, [key]: { open, value } }));
      const toggle = () => setRow(true, !checked);
      return rows[key].open ? <View key={key} className="flex-row gap-2">
        <Pressable testID={`charge-form-${key}`} accessibilityRole="switch" accessibilityLabel={label}
          accessibilityState={{ checked }} aria-checked={checked} onPress={toggle} className={`${button} ${checked ? 'bg-primary' : 'bg-card'}`}
          {...spacePressProps(toggle)}>
          <Text className={checked ? 'text-primary-foreground' : 'text-foreground'}>{label}</Text></Pressable>
        <Pressable testID={`charge-form-remove-${key}`} accessibilityRole="button" accessibilityLabel={t('common.remove_2', { name: label })}
          onPress={() => setRow(false, false)} className={`${button} bg-card`}>
          <Text className="text-foreground">{t('common.remove')}</Text></Pressable>
      </View> : <Pressable key={key} testID={`charge-form-add-${key}`} accessibilityRole="button" onPress={() => setRow(true, true)}
        className={`${button} bg-card self-start`}>
        <Text className="text-foreground">{`+ ${label}`}</Text></Pressable>;
    })}
    {error ? <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, error)}</Text> : null}
    {dialog ? <DialogFooter bordered className="-mx-4 mt-auto px-4">{cancel}{submit}</DialogFooter>
      : <View className="flex-row gap-2">{submit}{cancel}</View>}
  </View>;
}
