import { Children, cloneElement, type ReactElement, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useFormatMoney, type Money } from '@tallyui/core';
import { Image } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Text, HStack, type HStackProps } from '../ui';
import { CART_COLUMNS, CART_PICKING_QUANTITY, cartColumnSlots, type CartColumnSettings } from './cart-columns';

export interface CartLineProps extends Omit<HStackProps, 'children'> {
  name: string;
  /** The variant's chosen options, shown as one "Name: Value · Name: Value" line under the name. */
  attributes?: Record<string, string>;
  quantity: number;
  unitPrice: Money;
  /** One picked unit's price, shown as “{amount} each” under the name before the options. */
  pickedUnitPrice?: Money;
  /** The regular unit price; shown struck through above unitPrice only when it is above unitPrice (and
   * `columns.price.onSale` is not false), and in the Regular Price column. */
  regularUnitPrice?: Money;
  lineTotal: Money;
  /** The total before discounts and coupons, struck through above a lower lineTotal unless `columns.total.onSale` is false. */
  lineOriginalTotal?: Money;
  /** The Subtotal column's figure: quantity × unit price before discounts (Cart passes the line's display amount).
   * Without it the Subtotal cell shows "—". */
  lineSubtotal?: Money;
  /** Show the Price column (default true). Cart hides it while picking, on a narrow cart or on a phone. */
  showPrice?: boolean;
  /** Replaces the quantity's text, e.g. a LinePopover that edits it (Cart's `lineEditor="popover"`). */
  quantitySlot?: ReactNode;
  /** Replaces the unit price's text (the struck regular price stays above it). */
  priceSlot?: ReactNode;
  /** Which columns show, as CartColumnHeads' `columns` (v2's Cart Settings › Columns); the default is the look above. */
  columns?: CartColumnSettings;
  /** The SKU, in the SKU column and, with `columns.name.sku`, under the name. */
  sku?: string;
  /** The image in the Image column; without it the cell stays empty at its width. */
  imageUrl?: string;
  /** With `columns.quantity.split` and a quantity above 1, a Split link under the quantity calls this. */
  onSplit?: () => void;
  /** As CartColumnHeads' `picking`: the quantity column takes its wider picking width (default false). */
  picking?: boolean;
  locale?: string;
  className?: string;
  /** The line strip's press target (`CartLineStrip`): wraps the Total cell's content, or with Total hidden the last visible
   * cell's that holds no button of its own (not Quantity, nor Price while `priceSlot` is set). */
  wrapTotal?: (content: ReactNode) => ReactNode;
}

// Name and attributes: WCPOS v2 packages/core/src/screens/main/pos/cart/cells/product-name.tsx; price:
// cells/price.tsx; total: cells/product-total.tsx; MIT, WCPOS.
/**
 * A single cart line in the columns of CartColumnHeads: quantity, the name with its attributes, the unit price
 * (with the regular price struck through when it is higher) and the line total.
 *
 * ```tsx
 * <CartLine name="Coffee" quantity={2} unitPrice={unitPrice} lineTotal={lineTotal} />
 * ```
 */
export function CartLine({ name, attributes, quantity, unitPrice, pickedUnitPrice, regularUnitPrice, lineTotal, lineOriginalTotal, lineSubtotal, showPrice = true, quantitySlot, priceSlot,
  columns, sku, imageUrl, onSplit, picking = false, locale, className, wrapTotal, ...props }: CartLineProps) {
  const formatMoney = useFormatMoney();
  const t = useT();
  const each = pickedUnitPrice && formatMoney(pickedUnitPrice, locale);
  const options = Object.entries(attributes ?? {}).map(([key, value]) => t('common.attribute_value', { name: key, value })).join(t('common.detail_separator'));
  const sameCurrency = regularUnitPrice?.currency === unitPrice.currency;
  const regular = (columns?.price?.onSale ?? true) && regularUnitPrice && sameCurrency && regularUnitPrice.amount > unitPrice.amount
    ? formatMoney(regularUnitPrice, locale) ?? '—' : null;
  const original = (columns?.total?.onSale ?? true) && lineOriginalTotal && lineOriginalTotal.currency === lineTotal.currency
    && lineOriginalTotal.amount > lineTotal.amount ? formatMoney(lineOriginalTotal, locale) : null;
  const slots = cartColumnSlots(columns, { showPrice });
  const target = slots.includes('total') ? 'total' : slots.filter((id) => id !== 'quantity' && !(id === 'price' && priceSlot)).pop();
  const cells: Record<(typeof slots)[number], ReactElement<{ children?: ReactNode }>> = {
    fill: <View key="fill" className="flex-1" />,
    quantity: <View key="quantity" testID="cart-line-quantity" className={(picking ? CART_PICKING_QUANTITY : CART_COLUMNS.quantity).cell}>
      {quantitySlot ?? <Text testID="cart-line-quantity-value" numberOfLines={1} className={cn(!picking && 'max-w-11', 'text-sm tabular-nums')}>{quantity < 0 ? `−${-quantity}` : quantity}</Text>}
      {columns?.quantity?.split && quantity > 1 && onSplit ? <Pressable accessibilityRole="button" accessibilityLabel={t('pos_cart.split_line', { name })}
        testID="cart-line-split" onPress={onSplit} className="min-h-11 justify-center">
        <Text className="text-xs text-primary">{t('pos_cart.split_qty')}</Text></Pressable> : null}
    </View>,
    image: <View key="image" className={CART_COLUMNS.image.cell}>
      {imageUrl ? <Image.Root testID="cart-line-image" source={{ uri: imageUrl }} alt="" contentFit="cover" className="rounded-md"
        style={{ width: 40, height: 40 }} /> : null}
    </View>,
    name: <View key="name" className={CART_COLUMNS.name.cell}>
      <Text className="text-base" numberOfLines={2}>{name}</Text>
      {pickedUnitPrice ? <Text testID="cart-line-picked-each" className="text-xs text-muted-foreground tabular-nums">
        {each === undefined ? '—' : t('pos_checkout.amount_each', { amount: each })}</Text> : null}
      {options ? <Text className="text-xs text-muted-foreground" numberOfLines={2}>{options}</Text> : null}
      {columns?.name?.sku && sku ? <Text testID="cart-line-sku" className="text-sm text-muted-foreground">{sku}</Text> : null}
    </View>,
    sku: <View key="sku" className={CART_COLUMNS.sku.cell}>
      {sku ? <Text className="text-sm text-muted-foreground" numberOfLines={1}>{sku}</Text> : null}
    </View>,
    price: <View key="price" testID="cart-line-price" className={CART_COLUMNS.price.cell}>
      {regular ? <Text accessibilityLabel={t('pos_cart.regular_price_amount', { amount: regular })} style={{ textDecorationLine: 'line-through' }}
        numberOfLines={1} className="text-right text-base leading-tight tabular-nums text-muted-foreground line-through">{regular}</Text> : null}
      {priceSlot ?? <Text className="text-right text-base tabular-nums text-muted-foreground">{formatMoney(unitPrice, locale) ?? '—'}</Text>}
    </View>,
    regularPrice: <View key="regularPrice" className={CART_COLUMNS.regularPrice.cell}>
      <Text testID="cart-line-regular-price" numberOfLines={1} className="text-right text-base tabular-nums text-muted-foreground">
        {formatMoney(regularUnitPrice && sameCurrency ? regularUnitPrice : unitPrice, locale) ?? '—'}</Text>
    </View>,
    subtotal: <View key="subtotal" className={CART_COLUMNS.subtotal.cell}>
      <Text testID="cart-line-subtotal" numberOfLines={1} className="text-right text-base tabular-nums">{(lineSubtotal && formatMoney(lineSubtotal, locale)) ?? '—'}</Text>
    </View>,
    total: <View key="total" className={CART_COLUMNS.total.cell}>
      {original ? <Text testID="cart-line-original-total" accessibilityLabel={t('pos_cart.original_total_amount', { amount: original })}
        style={{ textDecorationLine: 'line-through' }} numberOfLines={1}
        className="text-right text-base leading-tight tabular-nums text-muted-foreground line-through">{original}</Text> : null}
      <Text className="text-right text-base font-semibold tabular-nums">{formatMoney(lineTotal, locale) ?? '—'}</Text>
    </View>,
  };
  return (
    <HStack space="none" className={cn('py-2.5', className)} {...props}>
      {slots.map((id) => wrapTotal && id === target ? cloneElement(cells[id], {}, wrapTotal(Children.toArray(cells[id].props.children))) : cells[id])}
    </HStack>
  );
}
