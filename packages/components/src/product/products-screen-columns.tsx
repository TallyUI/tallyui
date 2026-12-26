import { Fragment, useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useProductTraits, useTraitContext, type ProductTraits, type TraitContext, type VariantOptionGroup } from '@tallyui/core';
import { productSortValue } from '@tallyui/pos';
import type { ProductEditController } from '@tallyui/pos';
import { View } from 'react-native';
import { useT } from '../i18n';
import en from '../i18n/locales/en/components.json';
import { ChevronRightIcon, HStack, Switch, Text, VStack } from '../ui';
import { ProductImage } from './product-image';
import { ProductTitle } from './product-title';
import { ProductPrice } from './product-price';
import { ProductStockBadge } from './product-stock-badge';
import { EditableBarcodeCell, EditableNameCell, EditablePriceCell, EditableStockCell } from './products-screen-edit-cells';
import type { ProductTableColumn } from './product-table';

// v2's Products thumbnail is `h-20` (80 px) in components/product/image.tsx.
const IMAGE_SIZE = 80;
// The ids productSortValue knows (PRODUCT_SORT_FIELDS); image and stockStatus stay unsortable.
const SORTABLE = new Set(['name', 'stock', 'category', 'price']);

function VariationCount({ count, groups }: { count: number; groups: VariantOptionGroup[] }) {
  const t = useT();
  return (
    <>
      {groups.map((group) => group.values.length > 0 ? (
        <Text key={group.id ?? group.name} testID="product-variant-option" className="text-xs">
          <Text className="text-xs text-muted-foreground">{group.name + ': '}</Text>
          {group.values.map((value, index) => (
            <Fragment key={index}>
              <Text className="text-xs text-primary">{value}</Text>
              {index < group.values.length - 1 ? <Text className="text-xs">{', '}</Text> : null}
            </Fragment>
          ))}
        </Text>
      ) : null)}
      <HStack space="none" testID="product-variations" className="mt-1 items-center gap-1">
        <Text testID="product-variation-count" className="text-sm font-medium text-muted-foreground">{t('products.n_variations', { count })}</Text>
        <ChevronRightIcon size={14} className="text-muted-foreground" />
      </HStack>
    </>
  );
}

function ReadOnlyStock({ quantity }: { quantity: number | undefined }) {
  const t = useT();
  return (
    <VStack space="none" className="items-center gap-1">
      <Text testID="product-stock-quantity">{quantity === undefined ? '—' : String(quantity)}</Text>
      {/* Read-only, unlike v2's editable field and switch: edits go through each platform's own API (a later row). */}
      <HStack space="none" className="items-center gap-1.5">
        <Switch size="sm" disabled checked={quantity !== undefined} testID="product-manage-stock" accessibilityLabel={t('products_screen.manage')} />
        <Text className="text-sm font-medium text-muted-foreground">{t('products_screen.manage')}</Text>
      </HStack>
    </VStack>
  );
}

/**
 * WCPOS v2's Products screen read columns: image, product (with its variation count), stock with the Manage switch,
 * stock status, categories and price. Pass them to `ProductTable columns={...}`. Supply `edit` for inline stock,
 * and editable Regular price and Sale price columns after the read-only Price column, as v2. Supply `nameEdit` for an inline name.
 * Supply `barcode` to add the Barcode column after Product.
 */
export function productsScreenColumns(
  traits: ProductTraits, context?: TraitContext, options?: {
    currencySymbol?: string; edit?: ProductEditController;
    /** A controller whose `targetOf` maps a row to the product record that carries `name` (ADR-095 d9); with it the Product cell's name is an inline field, as v2. Separate from `edit` because a price or stock target can be a variant. */
    nameEdit?: ProductEditController;
    /** Adds v2's Barcode column after Product. With `edit`, a row with at most one variant edits its barcode inline;
     * `readOnly` keeps every row plain text (for example while the till is offline). */
    barcode?: { readOnly?: boolean };
    /** `useT()`'s `t`, to translate the headers; without it they read the bundled English catalogue. */
    t?: TFunction;
  },
): ProductTableColumn[] {
  const t = options?.t ?? ((key: keyof typeof en) => en[key]);
  const edit = options?.edit;
  const columns: ProductTableColumn[] = [
    // Fixed width: the thumb plus the cell's px-3 on both sides (12 + 12), so the centred thumb fills it.
    { id: 'image', header: t('common.image'), hideHeader: true, width: IMAGE_SIZE + 24, align: 'center', resizable: false,
      render: (doc) => <ProductImage doc={doc} size={IMAGE_SIZE} contentFit="contain" showPlaceholder className="rounded-md" /> },
    { id: 'name', header: t('common.product'), flex: 3, render: (doc) => {
      const count = traits.getVariantCount(doc);
      return (
        <VStack space="none">
          {options?.nameEdit ? <EditableNameCell doc={doc} edit={options.nameEdit} traits={traits} numberOfLines={2} />
            : <ProductTitle doc={doc} numberOfLines={2} />}
          {traits.hasVariants(doc) ? <VariationCount count={count} groups={traits.getVariantOptions?.(doc) ?? []} /> : null}
        </VStack>
      );
    } },
    { id: 'stock', header: t('common.stock'), flex: 1.5, align: 'center', render: (doc) => {
      if (edit) return <EditableStockCell doc={doc} edit={edit} traits={traits} />;
      // "Manages stock" from the core contract, not a new trait: getStock's quantity is "the total on hand when every
      // variant is tracked, else undefined" (packages/core/src/types/traits/product.ts, getStock).
      return <ReadOnlyStock quantity={traits.getStock(doc).quantity} />;
    } },
    { id: 'stockStatus', header: t('products_screen.stock_status'), flex: 1.5, render: (doc) => (
      <View testID="product-stock-status"><ProductStockBadge doc={doc} showAsOf={false} variant="plain" /></View>
    ) },
    { id: 'category', header: t('common.categories'), flex: 2, render: (doc) => <Text testID="product-categories" numberOfLines={1}>{traits.getCategoryNames(doc).join(', ') || '—'}</Text> },
    // One Price column: ProductPrice draws a sale price with the price it replaces, from getPrices, and v2's min - max
    // range when variant prices differ. v2's separate Regular and Sale price columns would need the deprecated
    // getRegularPrice / getSalePrice, so they are left out.
    { id: 'price', header: t('common.price'), flex: 1.5, align: 'right',
      render: (doc) => <ProductPrice doc={doc} currencySymbol={options?.currencySymbol} variantPrices="range" className="font-normal text-foreground" /> },
  ];
  if (options?.barcode) {
    const readOnly = options.barcode.readOnly === true;
    // 13 digits at 16 px with the field's px-3 need 147 px in the Mac's font and 156 px in a wide one (Verdana);
    // inside its border the field gets 163 px in a 1280 px window and 160 px in a 1265 px one.
    columns.splice(2, 0, { id: 'barcode', header: t('common.barcode'), flex: 2.7,
      render: (doc) => <EditableBarcodeCell doc={doc} edit={readOnly ? undefined : edit} traits={traits} /> });
  }
  if (edit) {
    const props = { edit, traits, context, currencySymbol: options?.currencySymbol };
    columns.push(
      { id: 'regularPrice', header: t('products_screen.regular_price'), flex: 1.5, align: 'right',
        render: (doc) => <EditablePriceCell {...props} doc={doc} field="basePrice" /> },
      { id: 'salePrice', header: t('products_screen.sale_price'), flex: 1.5, align: 'right',
        render: (doc) => <EditablePriceCell {...props} doc={doc} field="salePrice" /> });
  }
  return columns.map((column) => SORTABLE.has(column.id)
    ? { ...column, sortValue: (doc) => productSortValue(doc, column.id, traits, context) } : column);
}

/** `productsScreenColumns` from the ConnectorProvider's traits, memoised; requires a ConnectorProvider. */
export function useProductsScreenColumns(options?: {
  currencySymbol?: string; edit?: ProductEditController; nameEdit?: ProductEditController; barcode?: { readOnly?: boolean };
}): ProductTableColumn[] {
  const t = useT();
  const traits = useProductTraits();
  const context = useTraitContext();
  const { currencySymbol, edit, nameEdit, barcode } = options ?? {};
  const hasBarcode = barcode !== undefined;
  const readOnly = barcode?.readOnly;
  return useMemo(() => productsScreenColumns(traits, context, { currencySymbol, edit, nameEdit, barcode: hasBarcode ? { readOnly } : undefined, t }),
    [traits, context, currencySymbol, edit, nameEdit, hasBarcode, readOnly, t]);
}
