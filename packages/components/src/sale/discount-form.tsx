import { useId, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { formatMoney, useCurrencySymbol, useFormatMoney, useMoneyFormat, minorUnitDigits, moneyFromDecimalString, normalizeMoneyText, type Money, type MoneyFormat } from '@tallyui/core';
import type { AppliedDiscount, CouponRefusal, Discount } from '@tallyui/pos';
import { DiscountBadge } from '../cart';
import { useT } from '../i18n';
import { moneyInputText } from '../lib/money-input';
import { clearReasonDisabled, reasonDisabledProps } from '../lib/reason-disabled';
import { useIsPhone } from '../lib/use-is-phone';
import { useShortcutBlock } from '../shell/shortcuts';
import { DialogFooter } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { PlusIcon } from '../ui/icon/plus-icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList, ComboboxTrigger } from '../ui/combobox';
import { Text as UIText } from '../ui/text';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { limitPrice } from './entry-limits';
import { KeyRow } from './key-row';
import { saleErrorText } from './sale-error-text';
import { couponRefusalText } from './coupon-refusal-text';

/** The cashier's entry as a TallyUI Discount (a percent, or integer minor units), or the inline error to show. */
export function parseDiscount(type: Discount['type'], text: string, currency: string, format?: MoneyFormat): Discount | string {
  // A comma-locale keypad (inputMode="decimal") types "1,50": a single comma is the decimal separator.
  const raw = normalizeMoneyText(text, format).trim();
  const trimmed = !format?.decimalSeparator && !format?.thousandSeparator && raw.split(',').length === 2 ? raw.replace(',', '.') : raw;
  if (!trimmed) return 'Enter a discount.';
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return 'Enter a number.';
  const value = Number(trimmed);
  if (value <= 0) return 'Enter a discount above 0.';
  // Percentages take 2 decimals; a fixed amount takes the currency's own exponent.
  // "1,000" or "1.000" with more digits than allowed is refused, never read as 1.
  const digits = type === 'percentage' ? 2 : minorUnitDigits(currency);
  if ((trimmed.split('.')[1]?.length ?? 0) > digits) return digits ? `Use at most ${digits} decimal places.` : 'Use a whole amount.';
  if (type === 'percentage') return value > 100 ? 'A percentage can be at most 100.' : { type, value };
  const amount = limitPrice(moneyFromDecimalString(trimmed, currency)?.amount ?? 'Enter a number.', trimmed, currency);
  return typeof amount === 'number' ? { type, value: amount } : amount;
}

/** "10%", or a fixed discount's amount as it actually comes off (amountMinor), never the amount requested. */
export const discountLabel = (discount: AppliedDiscount, currency: string, format: (money: Money) => string | undefined = formatMoney) => discount.type === 'percentage'
  ? `${discount.value}%` : format({ amount: discount.amountMinor, currency }) ?? String(discount.amountMinor);

const button = 'rounded-md border border-border px-3 py-2 min-h-11 items-center justify-center';

/** One of the store's coupons, already formatted by the app (v2 add-coupon.tsx:233-286). */
export type DiscountCoupon = { code: string; detail?: string; amountLabel?: string };

/** v2 add-coupon.tsx: pick one of the app's coupons, or type a code in the search box; Apply goes through the app; a refusal stays inline and the dialog open. */
function CouponTab({ coupons, currency, onApplyCoupon, onClose, onNewCoupon, newCouponDisabledReason }: {
  coupons: readonly DiscountCoupon[]; currency: string; onApplyCoupon: (code: string) => Promise<string | CouponRefusal | null>; onClose: () => void;
  onNewCoupon?: () => void; newCouponDisabledReason?: string;
}) {
  const t = useT();
  const phone = useIsPhone();
  const formatStoreMoney = useFormatMoney();
  // A spend limit's bare decimal in the dialog's currency (v2 formats it in the order's); one that does not parse shows as given.
  // WooCommerce sends two decimals even for zero-decimal currencies (#2001 review F2): extra zeros are cut, never rounded.
  const formatAmount = (amount: string | number) => {
    const text = String(amount).trim(), [whole, fraction] = text.split('.'), digits = minorUnitDigits(currency);
    const exact = /^\d+\.\d+$/.test(text) && fraction !== undefined && fraction.length > digits && /^0+$/.test(fraction.slice(digits))
      ? (digits ? `${whole}.${fraction.slice(0, digits)}` : whole) : text;
    const money = moneyFromDecimalString(exact, currency);
    return (money && formatStoreMoney(money)) ?? String(amount);
  };
  const hintId = useId();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | CouponRefusal | null>(null);
  const [applying, setApplying] = useState(false);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<View>(null);
  const typed = search.trim(); const code = typed ? (coupons.find((c) => c.code.toLowerCase() === typed.toLowerCase())?.code ?? typed) : picked;
  const needle = search.trim().toLowerCase();
  const shown = needle ? coupons.filter((c) => [c.code, c.detail ?? ''].some((s) => s.toLowerCase().includes(needle))) : coupons;
  async function apply() {
    if (code === null || applying) return;
    setApplying(true); setError(null);
    let refused: string | CouponRefusal | null;
    const failed = t('pos_cart.failed_to_apply_coupon'); // also v2's fallback for an empty refusal
    try { refused = await onApplyCoupon(code); } catch { refused = failed; }
    setApplying(false);
    if (refused === null) onClose();
    else setError(typeof refused === 'string' ? refused || failed : refused.refusal ? refused : failed);
  }
  // Enter applies the typed code: TallyUI's extension (#1450), since v2 applies only picked rows. The search unmounts, so focus goes to the trigger.
  function submit() {
    if (code === null || applying) return;
    setOpen(false);
    if (Platform.OS === 'web') (triggerRef.current as { focus?: () => void } | null)?.focus?.();
    void apply();
  }
  return <>
    {error ? <Text accessibilityRole="alert" className="text-destructive">{couponRefusalText(t, error, formatAmount)}</Text> : null}
    {/* v2's muted 13 px property key stacks above the picker on a phone. */}
    <KeyRow phone={phone} testID="discount-row-coupon"
      label={<Text className="text-sm text-muted-foreground">{t('common.coupon')}</Text>}>
      <View className="flex-1">
        {/* Always controlled: undefined would hand the primitive its own stale copy of the last pick (aria-selected). '' matches no row. */}
        <Combobox open={open} onOpenChange={setOpen} value={{ value: picked ?? '', label: picked ?? '' }} searchValue={search}
          onValueChange={(next) => { setPicked(next?.value ?? null); setError(null); }}
          onSearchValueChange={(text) => { setSearch(text); if (text) setPicked(null); setError(null); }}>
          {/* v2's FieldBox uses h-ctl (44 px), hence h-11. */}
          <ComboboxTrigger ref={triggerRef} testID="add-coupon-combobox" className="h-11"><Text className={code === null ? 'text-muted-foreground' : 'text-foreground'}>{code ?? t('pos_cart.select_coupon')}</Text>
            <ChevronDownIcon size={16} testID="add-coupon-chevron" className="text-muted-foreground" /></ComboboxTrigger>
          <ComboboxContent>
            <View className="border-b border-border px-2 py-1.5"><ComboboxInput testID="add-coupon-search-input" placeholder={t('pos_cart.search_coupons')} onSubmitEditing={submit} /></View>
            <ComboboxList>
              {shown.map((coupon) => <ComboboxItem key={coupon.code} testID={`add-coupon-option-${coupon.code}`} value={coupon.code} label={coupon.code}>
                <View className="flex-1 flex-row items-center justify-between gap-2">
                  <View className="flex-1 gap-0.5">
                    <Text className="text-sm font-medium text-popover-foreground">{coupon.code}</Text>
                    {coupon.detail ? <Text numberOfLines={1} className="text-xs text-muted-foreground">{coupon.detail}</Text> : null}
                  </View>
                  {coupon.amountLabel ? <Text className="text-sm font-semibold text-primary">{coupon.amountLabel}</Text> : null}
                </View>
              </ComboboxItem>)}
              {/* ui/combobox's ComboboxEmpty has fixed copy, so v2's "No coupons found" (core.json:1126) is drawn here. */}
              {shown.length ? null : <View className="py-6"><Text className="text-center text-sm text-muted-foreground">{t('pos_cart.no_coupons_found')}</Text></View>}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      </View>
      {/* v2 add-coupon.tsx:110-143: "+" beside the picker; a disabled one gives its reason as tooltip and accessibilityHint. */}
      {onNewCoupon ? <Tooltip><TooltipTrigger asChild>
        <IconButton variant="ghost" testID="add-coupon-new" accessibilityLabel={t('pos_cart.new_coupon')}
          {...(newCouponDisabledReason ? reasonDisabledProps(newCouponDisabledReason, hintId) : { ref: clearReasonDisabled })}
          onPress={newCouponDisabledReason ? undefined : onNewCoupon} className={newCouponDisabledReason ? 'opacity-50' : undefined}>
          <View className="text-muted-foreground"><PlusIcon size={20} className="text-muted-foreground" /></View>
        </IconButton>
      </TooltipTrigger><TooltipContent><Text>{newCouponDisabledReason || t('pos_cart.new_coupon')}</Text></TooltipContent></Tooltip> : null}
      {/* RN-web drops accessibilityHint; aria-describedby carries it on web. */}
      {onNewCoupon && newCouponDisabledReason ? <Text id={hintId} className="hidden">{newCouponDisabledReason}</Text> : null}
    </KeyRow>
    {/* Both footers span the host sheet's p-4 while keeping their actions inset. */}
    <DialogFooter bordered className="-mx-4 mt-auto px-4">
      <Pressable accessibilityRole="button" onPress={onClose} className={`${button} bg-card`}><Text className="text-foreground">{t('common.cancel')}</Text></Pressable>
      <Pressable testID="add-coupon-submit" accessibilityRole="button" disabled={code === null || applying} onPress={() => void apply()} className={`${button} ${code === null || applying ? 'bg-selected' : 'bg-primary'}`}>
        <Text className={`font-semibold ${code === null || applying ? 'text-selected-foreground' : 'text-primary-foreground'}`}>{t('common.apply')}</Text></Pressable>
    </DialogFooter>
  </>;
}

/** `onApply` returns a refusal to show inline (the capability gate), or null once applied. `layout="dialog"`: v2's Add Discount body, unnamed: the host's DialogTitle names it (as ChargeForm's). */
export function DiscountForm({ title, currency, onApply, onClose, layout = 'inline', autoFocus, onApplyCoupon, coupons = [], onNewCoupon, newCouponDisabledReason }: {
  title?: string; currency: string; onApply: (discount: Discount) => string | null; onClose: () => void; layout?: 'inline' | 'dialog';
  /** Focus the amount field when the form mounts, and again when the Quick discount tab is shown (v2's Alt+D lands in the amount).
   * Off by default, so a touch device opening the form from a menu keeps its keyboard down. */
  autoFocus?: boolean;
  /**
   * layout="dialog" only: with this, the dialog shows v2's Quick discount / Coupon tabs. Resolve a refusal to show, or null once
   * applied (e.g. sale.applyCoupon). A coded refusal (`{ refusal, code, params }`, e.g. sale.applyCouponDetailed) shows in the locale's words.
   */
  onApplyCoupon?: (code: string) => Promise<string | CouponRefusal | null>;
  /** The coupons the Coupon tab lists (the app's data). Default []. A code typed in the tab's search box can be applied too. */
  coupons?: readonly DiscountCoupon[];
  /** With this, the Coupon tab shows v2's "New coupon" (+) button; creating the coupon is the app's job. */
  onNewCoupon?: () => void;
  /** Already-translated reason the New coupon button is disabled (e.g. offline); shown as its tooltip and accessibility hint. */
  newCouponDisabledReason?: string;
}) {
  useShortcutBlock(true); // #1545 ruling (a): an inline form silences chords while open (it is mounted only while open)
  const phone = useIsPhone();
  const t = useT();
  const dialog = layout === 'dialog';
  const name = dialog ? {} : { role: 'group' as const, accessibilityLabel: title ?? t('common.discount') };
  // The dialog body fills a sheet's height so its footer (mt-auto) sits at the bottom; no bottom padding past the sheet's own.
  const root = dialog ? 'flex-1 gap-2' : 'gap-2 px-3 py-2';
  const [kind, setKind] = useState<'quick' | 'coupon'>('quick'); // v2 add-discount-sheet.tsx:14 opens on Quick discount.
  const [type, setType] = useState<Discount['type']>(dialog ? 'fixed' : 'percentage'); // v2 add-discount.tsx:44 opens at Amount.
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const format = useMoneyFormat();
  const currencySymbol = useCurrencySymbol();
  function apply() {
    const parsed = parseDiscount(type, text, currency, format);
    const refused = typeof parsed === 'string' ? parsed : onApply(parsed);
    setError(refused);
    if (refused === null) onClose();
  }
  const toggle = (['percentage', 'fixed'] as const).map((option) => <Pressable key={option} accessibilityRole="button"
    // v2 Chip: a toggle button is aria-pressed on web (aria-selected is not allowed on role button); accessibilityState.selected is the native announcement.
    accessibilityState={{ selected: type === option }} aria-pressed={type === option} onPress={() => setType(option)}
    className={`${button} ${type === option ? 'bg-primary' : 'bg-card'}`}>
    <Text className={type === option ? 'text-primary-foreground' : 'text-foreground'}>{option === 'percentage' ? t('pos_checkout.percent_tile') : t('common.amount')}</Text>
  </Pressable>);
  const field = <FontTextInput accessibilityLabel={t('pos_cart.discount_value')} value={text} onChangeText={setText} onSubmitEditing={apply}
    autoFocus={autoFocus}
    inputMode="decimal" testID={dialog ? 'discount-amount-input' : undefined}
    {...(dialog ? { placeholder: type === 'fixed' ? moneyInputText(0, currency, format) : '0', placeholderTextColorClassName: 'accent-muted-foreground' }
      : { placeholder: type === 'percentage' ? '%' : currency })}
    className={`min-w-0 flex-1 rounded-md border border-border ${dialog ? 'bg-card text-right' : 'bg-background'} px-3 py-2 text-foreground`} />;
  const cancel = <Pressable accessibilityRole="button" onPress={onClose} className={`${button} bg-card`}>
    <Text className="text-foreground">{t('common.cancel')}</Text></Pressable>;
  // v2 add-discount-sheet.tsx:22-34: the Quick discount / Coupon segments, only when the app can apply a coupon.
  const tabs = dialog && onApplyCoupon ? <ToggleGroup type="single" attached className="mb-4" value={kind} aria-label={t('pos_cart.discount_kind')}
    onValueChange={(value) => { if (value) setKind(value as 'quick' | 'coupon'); }}>
    {(['quick', 'coupon'] as const).map((id) => <ToggleGroupItem key={id} value={id} testID={`add-discount-kind-${id}`}>
      <UIText className="text-base">{id === 'quick' ? t('pos_cart.quick_discount') : t('common.coupon')}</UIText></ToggleGroupItem>)}
  </ToggleGroup> : null;
  if (tabs && onApplyCoupon && kind === 'coupon') return <View testID="discount-form" {...name} className={root}>
    {tabs}<CouponTab coupons={coupons} currency={currency} onApplyCoupon={onApplyCoupon} onClose={onClose}
      onNewCoupon={onNewCoupon} newCouponDisabledReason={newCouponDisabledReason} /></View>;
  return <View testID="discount-form" {...name} className={root}>
    {tabs}
    {title === undefined || dialog ? null : <Text className="font-semibold text-foreground">{title}</Text>}
    {dialog ? <KeyRow phone={phone} testID="discount-row-amount"
      label={<Text className="text-sm text-muted-foreground">{t('common.amount')}</Text>}>
      {field}
      {/* v2 add-discount.tsx AmountUnitToggle, copied from charge-form's FEE-UNIT-SEGMENT. */}
      <View testID="discount-percent-switch" role="group" accessibilityLabel={t('pos_cart.amount_unit')}
        className="w-28 shrink-0 min-h-11 flex-row overflow-hidden rounded-md border border-border bg-card">
        {(['fixed', 'percentage'] as const).map((option) => {
          const selected = type === option;
          return <Pressable key={option} accessibilityRole="button"
            accessibilityLabel={option === 'fixed' ? t('common.amount') : t('pos_checkout.percent_tile')}
            accessibilityState={{ selected }} aria-pressed={selected} onPress={() => setType(option)}
            className={`flex-1 items-center justify-center${option === 'percentage' ? ' border-l border-border' : ''}${selected ? ' bg-selected' : ''}`}>
            <Text className={selected ? 'text-selected-foreground' : 'text-muted-foreground'}>{option === 'fixed' ? currencySymbol(currency) : '%'}</Text>
          </Pressable>;
        })}
      </View>
    </KeyRow> : <View className="flex-row gap-2">{toggle}{field}</View>}
    {error ? <Text accessibilityRole="alert" className="text-destructive">{saleErrorText(t, error)}</Text> : null}
    {dialog ? <DialogFooter bordered className="-mx-4 mt-auto px-4">{cancel}<Pressable testID="add-discount-submit" accessibilityRole="button" onPress={apply}
      className={`${button} bg-primary`}><Text className="font-semibold text-primary-foreground">{t('pos_cart.add_discount')}</Text></Pressable></DialogFooter>
      : <View className="flex-row gap-2">
      <Pressable accessibilityRole="button" onPress={apply} className={`${button} bg-primary`}>
        <Text className="font-semibold text-primary-foreground">{t('common.apply')}</Text></Pressable>
      {cancel}
    </View>}
  </View>;
}

/** Applied discounts as badges; pressing one removes it through TallyUI's builder. Without `onRemove` they only show. */
/** `prefix` names a chip that would otherwise read like a fee, e.g. "Order discount −€0.50". */
/** `amounts` are order.display's figures by discountId (TallyUI ADR-063): "10% −€0.40", or "−€0.40" for a fixed one. */
export function DiscountChips({ discounts, currency, onRemove, prefix, amounts = [] }: {
  discounts: AppliedDiscount[]; currency: string; onRemove?: (id: string) => void; prefix?: string;
  amounts?: { discountId: string; amountMinor: number }[];
}) {
  const t = useT();
  const formatStoreMoney = useFormatMoney();
  if (!discounts.length) return null;
  return <View className="flex-row flex-wrap gap-2 px-3">
    {discounts.map((discount) => {
      const amount = amounts.find((row) => row.discountId === discount.id)?.amountMinor;
      const own = discountLabel(discount, currency, formatStoreMoney);
      const label = [prefix, amount === undefined ? (prefix ? `−${own}` : own) : discount.type === 'percentage' ? own : null,
        amount === undefined ? null : `−${formatStoreMoney({ amount, currency })}`].filter(Boolean).join(' ');
      if (!onRemove) return <View key={discount.id} className="min-h-11 flex-row items-center"><DiscountBadge label={label} className="self-center" /></View>;
      return <Pressable key={discount.id} accessibilityRole="button" accessibilityLabel={t('pos_cart.remove_discount', { label })}
        onPress={() => onRemove(discount.id)} className="min-h-11 flex-row items-center gap-1">
        <DiscountBadge label={label} className="self-center" /><Text className="text-muted-foreground">✕</Text>
      </Pressable>;
    })}
  </View>;
}
