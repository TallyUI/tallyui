import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Image } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { Icon } from '../ui/icon';
import { CategoryIcon } from '../ui/icon/category-icon';
import { ChevronLeftIcon } from '../ui/icon/chevron-left-icon';
import { ViewGridIcon } from '../ui/icon/view-grid-icon';
import { useT } from '../i18n';

// v2's POSTER_BAND (48 px) matches the Catalogue's poster band.
const POSTER_BAND = 48;
// Literal classes, so the stylesheet keeps them (v2 poster-tile/style.ts TINTS).
const TINTS = ['bg-tile-tint-0', 'bg-tile-tint-1', 'bg-tile-tint-2', 'bg-tile-tint-3', 'bg-tile-tint-4', 'bg-tile-tint-5'] as const;
/** Modulo six, a digits-only key counts as its number (as v2 does for numeric ids); other keys use the sum of their UTF-16 code units. */
function tintOf(key: string): (typeof TINTS)[number] {
  if (/^\d+$/.test(key)) return TINTS[Array.from(key).reduce((remainder, digit) => (remainder * 10 + Number(digit)) % 6, 0)];
  let sum = 0;
  for (let index = 0; index < key.length; index += 1) sum += key.charCodeAt(index);
  return TINTS[((sum % 6) + 6) % 6];
}

// v2 poster-tile/style.ts CARD, FAR and NEAR: the two cards drawn behind a stacked tile.
const CARD = 'absolute rounded-lg border border-border bg-card';
const FAR = { top: 6, left: 6, right: -6, bottom: -6, opacity: 0.6 };
const NEAR = { top: 3, left: 3, right: -3, bottom: -3 };

/** The two cards behind a stacked tile; drawn first inside the tile's Pressable. */
export function TileStack({ id }: { id: string }) {
  return (
    <View testID={`${id}-stack`} pointerEvents="none" className="absolute inset-0">
      <View testID={`${id}-stack-far`} className={CARD} style={FAR} />
      <View testID={`${id}-stack-near`} className={CARD} style={NEAR} />
    </View>
  );
}

export interface CategoryTileProps {
  name: string;
  /**
   * The category's photo; without one, or when it fails to load, the tile shows its tint, or the name's initial
   * on the primary wash when there is no `tintKey`. A new URL gets its own chance to load.
   */
  imageUrl?: string;
  /** Without a photo, the tile takes one of six tile tints chosen from this key (v2 `tintOf`), with no initial (as v2), and its name and count use foreground ink. Pass the category id. Without it, the primary wash and the name's initial as before. A digits-only key counts as its number modulo six, as v2 does for numeric ids. */
  tintKey?: string;
  /** Fills the tile with the primary colour, with no photo and no initial, and inks the name and count primary-foreground, as v2's All products tile. Wins over `imageUrl` and `tintKey` (default false). */
  filled?: boolean;
  /** Products in the category, shown under the name when above 0. */
  count?: number;
  /** Draws two cards behind the tile, as v2's poster tile does (default false). */
  stacked?: boolean;
  /** The corner mark: `folder` for a category, `all` (a grid) for the All products tile. A bare glyph in the tile's ink on a tint or the filled face; a small card circle over a photo (v2 poster-tile Mark). Decoration only. */
  mark?: 'folder' | 'all';
  /** Draws v2's back badge, a left chevron top-right in the mark's circle, as on a level's first tile. Decoration only (default false). */
  back?: boolean;
  /** The tile's accessible label (default `name`). */
  accessibilityLabel?: string;
  onPress?: () => void;
  testID?: string;
  className?: string;
}

/**
 * A category as a portrait tile with a square picture and a band under it.
 * The name sits over the foot. Without a photo, the tile shows
 * a per-key tint with no initial as v2 draws it (the name's initial on the primary wash without a key).
 * With `filled`, only the solid primary face and its labels replace the photo or tint.
 *
 * Ported from WCPOS v2 `TermTile`, packages/core/src/screens/main/pos/products/browse/term-tile.tsx
 * (MIT, WCPOS): the picture fills the square (`contentFit="cover"`), else a tint; the name bold over two
 * lines with the count under it. The stack and the mark follow v2's `PosterTile` (poster-tile/index.tsx).
 */
export function CategoryTile({ name, imageUrl, tintKey, filled = false, count, stacked = false, mark, back = false, accessibilityLabel, onPress, testID, className }: CategoryTileProps) {
  const t = useT();
  const id = testID ?? 'category-tile';
  // Keyed by the URL, as v2's useTermPicture: a failed photo falls back to the tint (or the initial), a new URL is tried.
  const [failed, setFailed] = useState<string | null>(null);
  const photo = !filled && imageUrl && imageUrl !== failed ? imageUrl : undefined;
  const tinted = !filled && !photo && tintKey !== undefined;
  return (
    <Pressable testID={testID} role="button" accessibilityLabel={accessibilityLabel ?? name} onPress={onPress} className={className}>
      {stacked ? <TileStack id={id} /> : null}
      <View testID={`${id}-face`} className={cn('overflow-hidden rounded-lg border border-border', filled ? 'bg-primary border-transparent' : photo ? 'bg-card' : tinted ? tintOf(tintKey) : 'bg-primary/10')}>
        <View testID={`${id}-square`} className="aspect-square">
          {photo ? (
            <Image.Root key={photo} testID={`${id}-image`} source={{ uri: photo }} alt="" contentFit="cover"
              onError={() => setFailed(photo)} className="absolute inset-0" style={{ width: '100%', height: '100%' }} />
          ) : filled || tinted ? null : (
            <View testID={`${id}-fallback`} className="absolute inset-0 items-center justify-center">
              <Text className="text-3xl font-semibold text-primary">{name.trim().charAt(0).toUpperCase() || '?'}</Text>
            </View>
          )}
        </View>
        <View testID={`${id}-band`} style={{ height: POSTER_BAND }} />
        <View className={cn('absolute inset-x-0 bottom-0 px-2.5 py-2', photo && 'bg-card/80')}>
          <Text className={cn('font-bold', filled ? 'text-primary-foreground' : 'text-foreground')} numberOfLines={2}>{name}</Text>
          {count !== undefined && count > 0 ? <Text className={cn('text-xs', filled ? 'text-primary-foreground' : tinted ? 'text-foreground' : 'text-muted-foreground')}>{t('pos_products.n_products', { count })}</Text> : null}
        </View>
        {mark ? (
          <View testID={`${id}-mark`} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            className={cn('absolute top-2 left-2', photo && 'size-6 items-center justify-center rounded-full border border-border bg-card')}>
            <Icon testID={`${id}-mark-icon`} size={photo ? 'sm' : 'md'} className={photo ? 'text-muted-foreground' : filled ? 'text-primary-foreground' : tinted ? 'text-foreground' : 'text-primary'}>
              {mark === 'all' ? <ViewGridIcon size={photo ? 16 : 20} /> : <CategoryIcon size={photo ? 16 : 20} />}
            </Icon>
          </View>
        ) : null}
        {back ? (
          <View testID={`${id}-back`} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            className="absolute top-2 right-2 size-6 items-center justify-center rounded-full border border-border bg-card">
            <Icon size="sm" className="text-muted-foreground"><ChevronLeftIcon size={16} /></Icon>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
