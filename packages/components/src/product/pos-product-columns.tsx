import { useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useProductTraits, useTraitContext, type ProductTraits, type TraitContext } from '@tallyui/core';
import { productSortValue } from '@tallyui/pos';
import { useT } from '../i18n';
import en from '../i18n/locales/en/components.json';
import { Text, VStack } from '../ui';
import { ProductPrice } from './product-price';
import { ProductStockBadge } from './product-stock-badge';
import type { ProductTableColumn } from './product-table';
import { ProductTitle } from './product-title';

export type PosProductColumnId = 'name' | 'sku' | 'barcode' | 'type' | 'category' | 'stock' | 'price';
export interface PosProductColumnsOptions {
  currencySymbol?: string;
  /** Which columns show, merged over v2's defaults: name and price on, the rest off. */
  show?: Partial<Record<PosProductColumnId, boolean>>;
  /** Lines under the name, merged over v2's defaults: stock and categories on, sku and barcode off. */
  underName?: Partial<Record<'stock' | 'categories' | 'sku' | 'barcode', boolean>>;
  /** `useT()`'s `t`, to translate the headers; without it they read the bundled English catalogue. */
  t?: TFunction;
}

export function posProductColumns(
  traits: ProductTraits, context?: TraitContext, options?: PosProductColumnsOptions,
): ProductTableColumn[] {
  const t = options?.t ?? ((key: keyof typeof en) => en[key]);
  const underName = { stock: true, categories: true, ...options?.underName };
  const columns: (ProductTableColumn & { id: PosProductColumnId })[] = [
    { id: 'name', header: t('common.product_name'), flex: 3, render: (doc) => {
      const categories = underName.categories && traits.getCategoryNames(doc).join(', ');
      const sku = underName.sku && traits.getSku(doc);
      const barcode = underName.barcode && traits.getBarcode(doc);
      return (
        <VStack space="none">
          <ProductTitle doc={doc} numberOfLines={2} />
          {underName.stock ? <ProductStockBadge doc={doc} showQuantity showAsOf={false} testID="pos-product-under-stock" /> : null}
          {categories ? <Text testID="pos-product-under-categories" className="text-xs text-muted-foreground" numberOfLines={1}>{categories}</Text> : null}
          {sku ? <Text testID="pos-product-under-sku" className="text-xs text-muted-foreground">{sku}</Text> : null}
          {barcode ? <Text testID="pos-product-under-barcode" className="text-xs text-muted-foreground">{barcode}</Text> : null}
        </VStack>
      );
    } },
    { id: 'sku', header: t('common.sku'), render: (doc) => <Text>{traits.getSku(doc) || '—'}</Text> },
    { id: 'barcode', header: t('common.barcode'), render: (doc) => <Text>{traits.getBarcode(doc) || '—'}</Text> },
    { id: 'type', header: t('common.type'), render: (doc) => <Text>{traits.getType(doc) || '—'}</Text> },
    { id: 'category', header: t('common.categories'), render: (doc) => <Text testID="pos-product-categories" numberOfLines={1}>{traits.getCategoryNames(doc).join(', ') || '—'}</Text> },
    { id: 'stock', header: t('common.stock'), align: 'center', render: (doc) => <ProductStockBadge doc={doc} showQuantity className="self-center" /> },
    { id: 'price', header: t('common.price'), align: 'right', render: (doc) => <ProductPrice doc={doc} currencySymbol={options?.currencySymbol} /> },
  ];
  return columns.filter(({ id }) => options?.show?.[id] ?? (id === 'name' || id === 'price')).map((column) => ({
    ...column, sortValue: column.id === 'type' ? (doc) => traits.getType(doc) || undefined
      : (doc) => productSortValue(doc, column.id, traits, context),
  }));
}

/** `traits` replaces the ConnectorProvider's product traits when given: pass the same traits you give Catalogue
 *  when they are filtered (e.g. private categories left out). Left out, the provider's traits are used. */
export function usePosProductColumns(options?: PosProductColumnsOptions, traits?: ProductTraits): ProductTableColumn[] {
  const t = useT();
  const fromProvider = useProductTraits();
  const used = traits ?? fromProvider;
  const context = useTraitContext();
  // A function cannot enter the JSON key: `t` (the caller's, else the provider's) is a dependency of its own.
  const { t: givenT, ...rest } = options ?? {};
  const headerT = givenT ?? t;
  const optionsKey = JSON.stringify(rest);
  return useMemo(() => posProductColumns(used, context, { ...JSON.parse(optionsKey), t: headerT }), [used, context, optionsKey, headerT]);
}
