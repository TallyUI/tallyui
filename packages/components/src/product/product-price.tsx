import { useFormatMoney, minorUnitDigits, moneyToMajor, resolvePrice, resolvePriceRange, useProductTraits, useTraitContext } from '@tallyui/core';
import type { Money } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { Platform, View, type TextStyle, type ViewProps } from 'react-native';
import { useT } from '../i18n';
import { Text, type TextProps } from '../ui';
import { PRICE_RANGE_SEPARATOR, priceRangeParts } from './price-range';

// The standard visually hidden (sr-only) clip: in the accessibility tree, with no visible area. clip and whiteSpace
// are web CSS that TextStyle does not type; this style is only rendered on web.
const VISUALLY_HIDDEN = {
  position: 'absolute', width: 1, height: 1, margin: 0, padding: 0, borderWidth: 0,
  overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap',
} as unknown as TextStyle;

export interface ProductPriceProps extends Omit<TextProps, 'children'> {
  /** The raw RxDB product document (connector-specific shape) */
  doc: any;
  /**
   * Currency to show when the product is priced in several. Defaults to the
   * provider's store currency, then to the first currency listed.
   */
  currency?: string;
  /** BCP 47 locale for number formatting. Defaults to the runtime locale. */
  locale?: string;
  /** Symbol to prepend when the currency is unknown (defaults to '$') */
  currencySymbol?: string;
  /**
   * When the connector's variants have differing prices, show
   * `{fromLabel} <lowest price>` instead of the default variant's price.
   * Defaults to true.
   */
  showFromPrice?: boolean;
  /** How a product whose variant prices differ shows them: `'from'` (default) is `{formatFrom} <lowest>`;
   *  `'range'` is v2's Products screen `<lowest> - <highest>`, right-justified and wrapping.
   *  The range row takes the caller's other props (testID, accessibility props) once and its accessible label reads the range. */
  variantPrices?: 'from' | 'range';
  /** The separator Text between the two prices with `variantPrices="range"`. Defaults to `PRICE_RANGE_SEPARATOR` (`' - '`).
   *  A blank or whitespace-only value falls back to `PRICE_RANGE_SEPARATOR`, as v2 always draws a dash between the two prices. */
  rangeSeparator?: string;
  /**
   * Label shown before the lowest price when variant prices differ.
   * @deprecated Use formatFrom.
   */
  fromLabel?: string;
  /**
   * Formats the lowest price when variant prices differ, for languages
   * whose word order puts the label after the price. Defaults to
   * `` (price) => `from ${price}` ``. Wins over `fromLabel` when both are given.
   */
  formatFrom?: (price: string) => string;
  /** Show the price a sale replaces, struck through. Default true. False renders an on-sale price like a regular one. */
  showWas?: boolean;
  /** Show the struck regular price after the sale price with 'words' (default) or before it as a compact 'tag'. */
  wasStyle?: 'words' | 'tag';
  /** The no-price dash keeps its muted colour. */
  className?: string;
}

/**
 * Displays a product's price, and the price it replaces while on sale.
 *
 * Reads the backend-neutral price list (`getPrices`), so a WooCommerce sale
 * price, a Medusa sale price list and a Shopify compare-at price all render
 * the same way.
 *
 * ```tsx
 * <ProductPrice doc={productDocument} currency="EUR" />
 * ```
 */
export function ProductPrice({ doc, currency, locale, currencySymbol = '$', className, showFromPrice = true, variantPrices = 'from', rangeSeparator = PRICE_RANGE_SEPARATOR, fromLabel, formatFrom, showWas = true, wasStyle = 'words', ...textProps }: ProductPriceProps) {
  const t = useT();
  const formatMoney = useFormatMoney();
  const { getPrices, getVariants } = useProductTraits();
  const traitContext = useTraitContext();
  const effectiveCurrency = currency ?? traitContext.currency;

  // Unknown currency ('XXX'): plain decimal behind the fallback symbol.
  const format = (money: Money) =>
    formatMoney(money, locale)
    ?? `${currencySymbol}${moneyToMajor(money).toFixed(minorUnitDigits(money.currency))}`;

  const variants = showFromPrice ? getVariants?.(doc, traitContext) : undefined;
  const range = variants && variants.length >= 2 ? resolvePriceRange(variants, effectiveCurrency) : undefined;

  const applyFormatFrom = formatFrom ?? (fromLabel !== undefined ? (price: string) => `${fromLabel} ${price}` : (price: string) => t('pos_products.from_price', { price }));

  if (range && range.min.amount !== range.max.amount) {
    const priceClassName = cn('text-sm font-medium text-price', className);
    if (variantPrices === 'range') {
      const { testID, style, accessibilityLabel, 'aria-label': ariaLabel, ...rest } = textProps;
      const [min, max] = priceRangeParts(range, format);
      if (max !== undefined) {
        const separator = rangeSeparator.trim() ? rangeSeparator : PRICE_RANGE_SEPARATOR;
        return (
          <View {...(rest as ViewProps)} testID={testID ?? 'product-price-range'} accessible
            aria-label={ariaLabel ?? accessibilityLabel ?? [min, separator.trim(), max].join(' ')}
            className="flex-row flex-wrap justify-end gap-1">
            <Text className={priceClassName} style={[{ fontVariant: ['tabular-nums'] }, style]}>{min}</Text>
            <Text className={priceClassName} style={[{ fontVariant: ['tabular-nums'] }, style]}>{separator}</Text>
            <Text className={priceClassName} style={[{ fontVariant: ['tabular-nums'] }, style]}>{max}</Text>
          </View>
        );
      }
    }
    const price = format(range.min);
    const text = applyFormatFrom(price);
    const at = text.indexOf(price);
    // v2 tile-words.tsx draws "from" as its own small muted Text, gap-x-1.5 from the bold price; the text content stays
    // `text`. The 2 px margin and the space make about v2's 6 px gap on web.
    const label = (words: string, side: string) => words ? <Text className={`text-xs font-normal text-muted-foreground ${side}`}>{words}</Text> : null;
    const before = at === -1 ? '' : text.slice(0, at);
    const after = at === -1 ? '' : text.slice(at + price.length);
    const afterWords = after.trimStart();
    return (
      <Text
        className={priceClassName}
        {...textProps}
        style={[{ fontVariant: ['tabular-nums'] }, textProps.style]}
      >
        {at === -1 ? text : <>
          {label(before.trimEnd(), 'mr-0.5')}{before.slice(before.trimEnd().length)}{price}{after.slice(0, after.length - afterWords.length)}{label(afterWords, 'ml-0.5')}
        </>}
      </Text>
    );
  }

  const resolved = resolvePrice(getPrices(doc, traitContext), effectiveCurrency);

  if (!resolved) {
    return (
      <Text className={cn('text-sm', className, 'text-muted-foreground')} {...textProps}>
        -
      </Text>
    );
  }

  if (resolved.was && showWas) {
    if (wasStyle === 'tag') {
      const current = format(resolved.current);
      const was = format(resolved.was);
      const wasWords = t('pos_products.was_price', { price: was });
      // On web the outer Text is a generic div, which may not carry an accessible name, so a screen reader reads the
      // text itself: the struck price is hidden from it and a visually hidden "(was …)" follows the sale price.
      // Native Text honours accessibilityLabel, so native keeps the label and draws no hidden text.
      const web = Platform.OS === 'web';
      return (
        <Text
          className={cn('text-sm font-semibold text-sale', className)}
          {...textProps}
          accessibilityLabel={web ? textProps.accessibilityLabel : textProps['aria-label'] ?? textProps.accessibilityLabel ?? `${current} ${wasWords}`}
          style={[{ fontVariant: ['tabular-nums'] }, textProps.style]}
        >
          <Text aria-hidden={web || undefined} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            className="text-xs font-normal text-muted-foreground line-through" style={{ textDecorationLine: 'line-through' }}>{was}</Text>{' '}
          {current}
          {web ? <Text style={VISUALLY_HIDDEN}>{` ${wasWords}`}</Text> : null}
        </Text>
      );
    }
    return (
      <Text
        className={cn('text-sm font-semibold text-sale', className)}
        {...textProps}
        style={[{ fontVariant: ['tabular-nums'] }, textProps.style]}
      >
        {format(resolved.current)}{' '}
        <Text className="text-muted-foreground line-through" style={{ textDecorationLine: 'line-through' }}>{t('pos_products.was_price', { price: format(resolved.was) })}</Text>
      </Text>
    );
  }

  return (
    <Text
      className={cn('text-sm font-medium text-price', className)}
      {...textProps}
      style={[{ fontVariant: ['tabular-nums'] }, textProps.style]}
    >
      {format(resolved.current)}
    </Text>
  );
}
