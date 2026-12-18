import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { StockStatus } from '@tallyui/core';
import { DEFAULT_TILE_FIELDS, type TileFields } from '@tallyui/pos';
import { Image } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { VStack } from '../ui';
import { Icon } from '../ui/icon';
import { ChevronLeftIcon } from '../ui/icon/chevron-left-icon';
import { TileStack } from './category-tile';
import { InCartBadge } from './in-cart-badge';
import { POSTER_BAND, PosterWords } from './poster-words';
import { PressVeil } from './press-veil';
import { ProductImage } from './product-image';
import { STOCK_STATUS_KEYS } from './product-stock-badge';

// v2's variation tile (P/tiles/variation-tile.tsx:129-213): the photo heads the tile, then the small product name above one chip per option value
// (P/option-chips.tsx:7-23), then price and stock. The chips are labels; a tap on the tile adds the variant.
// Its words follow the grid's Tile Fields as v2's gridFields (variation-tile.tsx:136,180): name off keeps name and
// chips as the label, SKU then barcode after the price, and out of stock still shows while the price does.
export function VariantTile({ doc, name, chips, price, stockStatus, onPress, testID, fields: tileFields, sku, barcode, inCart, poster = false, imageUrl }: {
  /** The parent product's document; its photo heads the tile as v2's variation tile picture (VariantSummary carries no image of its own). */
  doc?: unknown;
  poster?: boolean;
  /** The parent product's picture URL. The poster draws it and a card keeps drawing `doc`'s photo. */
  imageUrl?: string;
  name: string; chips: string[]; price?: string; stockStatus: StockStatus; onPress: () => void; testID: string;
  fields?: Partial<TileFields>; sku?: string; barcode?: string;
  /** How many of this variant the cart holds, top-right as v2's per-variation InCartCount (variation-tile.tsx:176-177). */
  inCart?: number;
}) {
  const t = useT();
  const fields: TileFields = { ...DEFAULT_TILE_FIELDS, ...tileFields };
  const facts = [fields.sku && sku ? t('pos_products.sku_value', { sku }) : '', fields.barcode ? barcode ?? '' : ''].filter(Boolean);
  const showStock = fields.stock || (stockStatus === 'out_of_stock' && fields.price);
  const showPrice = price && fields.price;
  const words = fields.name || showPrice || facts.length || showStock ? <>
    {fields.name ? <>
      <Text className="text-xs text-muted-foreground" numberOfLines={1}>{name}</Text>
      <View testID={`${testID}-chips`} className="flex-row flex-wrap gap-1">
        {chips.map((chip, index) => (
          <Text key={index} className="rounded bg-foreground/12 px-1.5 text-xs font-bold text-foreground">{chip}</Text>
        ))}
      </View>
    </> : null}
    {showPrice ? <Text className={poster ? 'text-base font-bold text-foreground' : 'text-sm font-semibold text-foreground'}>{price}</Text> : null}
    {facts.map((fact, index) => <Text key={index} className="text-xs text-muted-foreground" numberOfLines={1}>{fact}</Text>)}
    {showStock
      ? <Text className="text-xs text-muted-foreground">{fields.stock ? t(STOCK_STATUS_KEYS[stockStatus] ?? STOCK_STATUS_KEYS.unknown) : t('pos_products.sold_out')}</Text>
      : null}
  </> : null;
  return (
    <Pressable accessibilityRole="button" testID={testID} onPress={onPress}
      {...(fields.name ? {} : { accessibilityLabel: [name, ...chips].join(t('common.list_separator')) })}>
      {({ pressed }) => <>
        {poster ? (
          <View testID={`${testID}-face`} className={cn('overflow-hidden rounded-lg border border-border', imageUrl ? 'bg-card' : 'bg-primary/10')}>
            <View testID={`${testID}-square`} className="aspect-square">
              {imageUrl ? (
                <Image.Root testID={`${testID}-photo`} source={{ uri: imageUrl }} alt="" aria-hidden contentFit="cover"
                  className="absolute inset-0" style={{ width: '100%', height: '100%' }} />
              ) : (
                <View testID={`${testID}-fallback`} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
                  className="absolute inset-0 items-center justify-center">
                  <Text className="text-3xl font-semibold text-primary">{name.trim().charAt(0).toUpperCase() || '?'}</Text>
                </View>
              )}
            </View>
            <View testID={`${testID}-band`} style={{ height: POSTER_BAND }} />
            {words ? <PosterWords scrim={!!imageUrl} testID={`${testID}-words`}>{words}</PosterWords> : null}
          </View>
        ) : <VStack space="sm" className="rounded-lg border border-border bg-card p-3">
          {doc != null ? <ProductImage doc={doc} size={80} className="self-center rounded-md" testID={`${testID}-photo`} aria-hidden /> : null}
          {words}
        </VStack>}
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
        <View testID="variations-parent-tile-back" aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
          className="absolute top-2 right-2 size-6 items-center justify-center rounded-full border border-border bg-card">
          <Icon size="sm" className="text-muted-foreground"><ChevronLeftIcon size={16} /></Icon>
        </View>
      </>}
    </Pressable>
  );
}
