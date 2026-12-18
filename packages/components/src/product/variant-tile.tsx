import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { StockStatus } from '@tallyui/core';
import { DEFAULT_TILE_FIELDS, type TileFields } from '@tallyui/pos';
import { useT } from '../i18n';
import { VStack } from '../ui';
import { TileStack } from './category-tile';
import { InCartBadge } from './in-cart-badge';
import { PressVeil } from './press-veil';
import { ProductImage } from './product-image';
import { STOCK_STATUS_KEYS } from './product-stock-badge';

// v2's variation tile (P/tiles/variation-tile.tsx:129-213): the photo heads the tile, then the small product name above one chip per option value
// (P/option-chips.tsx:7-23), then price and stock. The chips are labels; a tap on the tile adds the variant.
// Its words follow the grid's Tile Fields as v2's gridFields (variation-tile.tsx:136,180): name off keeps name and
// chips as the label, SKU then barcode after the price, and out of stock still shows while the price does.
export function VariantTile({ doc, name, chips, price, stockStatus, onPress, testID, fields: tileFields, sku, barcode, inCart }: {
  /** The parent product's document; its photo heads the tile as v2's variation tile picture (VariantSummary carries no image of its own). */
  doc?: unknown;
  name: string; chips: string[]; price?: string; stockStatus: StockStatus; onPress: () => void; testID: string;
  fields?: Partial<TileFields>; sku?: string; barcode?: string;
  /** How many of this variant the cart holds, top-right as v2's per-variation InCartCount (variation-tile.tsx:176-177). */
  inCart?: number;
}) {
  const t = useT();
  const fields: TileFields = { ...DEFAULT_TILE_FIELDS, ...tileFields };
  const facts = [fields.sku && sku ? t('pos_products.sku_value', { sku }) : '', fields.barcode ? barcode ?? '' : ''].filter(Boolean);
  const showStock = fields.stock || (stockStatus === 'out_of_stock' && fields.price);
  return (
    <Pressable accessibilityRole="button" testID={testID} onPress={onPress}
      {...(fields.name ? {} : { accessibilityLabel: [name, ...chips].join(t('common.list_separator')) })}>
      {({ pressed }) => <>
        <VStack space="sm" className="rounded-lg border border-border bg-card p-3">
          {doc != null ? <ProductImage doc={doc} size={80} className="self-center rounded-md" testID={`${testID}-photo`} aria-hidden /> : null}
          {fields.name ? <>
            <Text className="text-xs text-muted-foreground" numberOfLines={1}>{name}</Text>
            <View testID={`${testID}-chips`} className="flex-row flex-wrap gap-1">
              {chips.map((chip, index) => (
                <Text key={index} className="rounded bg-foreground/12 px-1.5 text-xs font-bold text-foreground">{chip}</Text>
              ))}
            </View>
          </> : null}
          {price && fields.price ? <Text className="text-sm font-semibold text-foreground">{price}</Text> : null}
          {facts.map((fact, index) => <Text key={index} className="text-xs text-muted-foreground" numberOfLines={1}>{fact}</Text>)}
          {showStock
            ? <Text className="text-xs text-muted-foreground">{fields.stock ? t(STOCK_STATUS_KEYS[stockStatus] ?? STOCK_STATUS_KEYS.unknown) : t('pos_products.sold_out')}</Text>
            : null}
        </VStack>
        <PressVeil pressed={pressed} className="rounded-lg" />
        <InCartBadge count={inCart ?? 0} className="absolute right-2 top-2" testID={`${testID}-in-cart`} />
      </>}
    </Pressable>
  );
}

// v2's ParentTile is the tapped tile moved to slot 0, a stacked poster (P/tiles/variation-tile.tsx:216-255).
// With `poster` the caller passes the poster face as children. The top-right chevron marks the tile as Back.
export function VariantParentTile({ doc, onPress, children, poster = false, stacked = false }: {
  doc: unknown; onPress: () => void; children: ReactNode; poster?: boolean; stacked?: boolean;
}) {
  const t = useT();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} testID="variations-parent-tile" onPress={onPress}>
      {({ pressed }) => <>
        {stacked ? <TileStack id="variations-parent-tile" /> : null}
        {poster ? children : <VStack space="sm" className="items-center rounded-lg border border-border bg-card p-3">
          <ProductImage doc={doc} size={80} className="rounded-md" />
          {children}
        </VStack>}
        <PressVeil pressed={pressed} className="rounded-lg" />
        <View aria-hidden pointerEvents="none"
          className="absolute right-2 top-2 h-6 w-6 items-center justify-center rounded-full bg-foreground/12">
          <Text className="text-base leading-none text-foreground">‹</Text>
        </View>
      </>}
    </Pressable>
  );
}
