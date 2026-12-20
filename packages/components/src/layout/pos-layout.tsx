import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';
import { draws } from '../lib/draws';
import { CROSSFADE } from '../lib/motion';
import { spacePressProps } from '../lib/space-press';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { InCartBadge } from '../product/in-cart-badge';
import { GiftIcon, ShoppingCartIcon } from '../ui';

function useColumnFade(key: string, enabled: boolean) {
  const opacity = useRef(new Animated.Value(1)).current;
  const previousKey = useRef(key);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    if (key === previousKey.current) return;
    previousKey.current = key;
    if (!enabled || reduced !== false) { opacity.setValue(1); return; }
    opacity.setValue(0);
    const animation = Animated.timing(opacity, { toValue: 1, duration: CROSSFADE, useNativeDriver: Platform.OS !== 'web' });
    animation.start();
    return () => { animation.stop(); opacity.setValue(1); };
  }, [key, enabled, reduced, opacity]);
  return opacity;
}

type Leaving = { key: string; content: ReactNode; opacity: Animated.Value };

// v2's leaving half, FadeOut.duration(CROSSFADE) (pos-columns.tsx:124). Reanimated's exiting animates a snapshot after
// React unmounts the old column; here the old column's subtree stays mounted, inert, for CROSSFADE and then unmounts.
// Detected during render, so the old subtree is never unmounted in between; at most one column leaves at a time.
function useLeavingColumn(key: string, content: ReactNode, enabled: boolean) {
  const shown = useRef({ key, content });
  const [seenKey, setSeenKey] = useState(key);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  const reduced = useReducedMotion();
  if (key !== seenKey) {
    setSeenKey(key);
    const fade = enabled && reduced === false && shown.current.content != null;
    setLeaving(fade ? { ...shown.current, opacity: new Animated.Value(1) } : null);
  } else if (!enabled && leaving) setLeaving(null);
  // The last committed column: a render React throws away (a suspended transition) must not overwrite it.
  useLayoutEffect(() => { shown.current = { key, content }; });
  useLayoutEffect(() => {
    if (!leaving) return;
    const animation = Animated.timing(leaving.opacity, { toValue: 0, duration: CROSSFADE, useNativeDriver: Platform.OS !== 'web' });
    animation.start(({ finished }) => { if (finished) setLeaving((now) => (now === leaving ? null : now)); });
    return () => animation.stop();
  }, [leaving]);
  return leaving;
}

export interface POSLayoutProps extends Omit<ViewProps, 'children'> {
  browseSlot: ReactNode;
  cartSlot: ReactNode;
  headerSlot?: ReactNode;
  /** v2's cart column head (cart/index.tsx:175: the register bar heads the cart column on a wide sale, so the catalogue
   *  starts at the top of the screen). Split layout only: drawn at the top of the cart column, above `cartSlot`, at
   *  tender too. The stacked layout ignores it; a phone keeps its bar in `headerSlot`. */
  cartHeadSlot?: ReactNode;
  layout?: 'split' | 'stacked';
  breakpoint?: number;
  className?: string;
  /** Where the stacked layout's tabs sit. 'bottom' is v2's phone tab bar (Products / Cart, icons, both panes kept
   *  mounted). Default 'top', today's tabs. */
  tabBar?: 'top' | 'bottom';
  /** The cart's item count, shown over the Cart tab's icon in the bottom bar; hidden at 0 or undefined. */
  cartCount?: number;
  /** v2's checkout column (pos-columns.tsx:118-162). When given, its result takes the browse column's place and the
   *  browse slot unmounts, in 'split' once its leave fade ends: in 'split' the cart column stays beside it (as the
   *  ledger); in 'stacked' it is the whole body, with no tabs or tab bar. It is called with the layout in force, so the
   *  app can give the pane its own ledger when the cart is not on screen. */
  renderCheckout?: (layout: 'split' | 'stacked') => ReactNode;
  /** v2 keys its checkout column by what it shows (pos-columns.tsx receipt:<uuid> / checkout / cart): a new key in
   *  split layout fades the column in as opening checkout does, e.g. `receipt:<order id>` when tender gives way to
   *  the receipt. Default: none, so only opening or closing checkout fades. */
  columnKey?: string;
}

export function POSLayout({
  browseSlot,
  cartSlot,
  headerSlot,
  cartHeadSlot,
  layout: layoutProp,
  breakpoint = 768,
  className,
  tabBar = 'top',
  cartCount,
  renderCheckout,
  columnKey,
  ...viewProps
}: POSLayoutProps) {
  const { width } = useWindowDimensions();
  const layout = layoutProp ?? (width >= breakpoint ? 'split' : 'stacked');
  const [activeTab, setActiveTab] = useState<'browse' | 'cart'>('browse');
  const mode = renderCheckout ? 'checkout' : 'products';
  const fadeKey = columnKey ? `${mode}:${columnKey}` : mode;
  const opacity = useColumnFade(fadeKey, layout === 'split');
  const checkout = (mode: 'split' | 'stacked') =>
    <View testID="pos-checkout-column" className="flex-1 bg-card">{renderCheckout?.(mode)}</View>;
  const column = layout === 'split' ? (renderCheckout ? checkout('split') : browseSlot) : null;
  const leaving = useLeavingColumn(fadeKey, column, layout === 'split');

  return (
    <View className={cn('flex-1 bg-background', className)} {...viewProps}>
      {draws(headerSlot) ? <View className="border-b border-border">{headerSlot}</View> : null}

      {layout === 'split' ? (
        <View className="flex-1 flex-row">
          <View className="flex-[3]">
            {/* Each layer is keyed by its fade key, so on a swap the old key's wrapper (and the column under it) survives
                as the leaving layer instead of remounting, while the new key mounts fresh as the current layer. */}
            <Animated.View key={fadeKey} testID="pos-column-fade" style={{ flex: 1, opacity }}>{column}</Animated.View>
            {leaving && (
              <Animated.View key={leaving.key} testID="pos-column-leave" pointerEvents="none" aria-hidden
                importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { opacity: leaving.opacity }]}>
                {leaving.content}
              </Animated.View>
            )}
          </View>
          <View testID="pos-cart-column" className="flex-[2] border-l border-border bg-card">
            {draws(cartHeadSlot) ? (
              <>
                {cartHeadSlot}
                <View testID="pos-cart-column-body" className="min-h-0 flex-1">{cartSlot}</View>
              </>
            ) : cartSlot}
          </View>
        </View>
      ) : renderCheckout ? (
        checkout('stacked')
      ) : tabBar === 'bottom' ? (
        // v2's phone tab bar (apps/main/components/pos-phone-tab-bar.tsx). Both panes stay mounted, as v2's
        // `lazy: false` keeps both tabs: the scan handler lives in Products and the cart keeps its state.
        // The icons use v2's default 18 px Icon size (`size-4.5`).
        // Each tab's `py-1` keeps the bar at v2's ~64 px (sale-phone.jpg).
        <>
          <View className="flex-1">
            <View className={activeTab === 'browse' ? 'flex-1' : 'hidden'}>{browseSlot}</View>
            <View className={activeTab === 'cart' ? 'flex-1' : 'hidden'}>{cartSlot}</View>
          </View>
          <View testID="pos-tab-bar" className="border-t border-border bg-card">
            <View role="tablist" className="flex-row justify-around py-2">
              {(['browse', 'cart'] as const).map((tab) => {
                const active = activeTab === tab;
                const Icon = tab === 'browse' ? GiftIcon : ShoppingCartIcon;
                const tone = active ? 'text-primary' : 'text-muted-foreground';
                const choose = () => setActiveTab(tab);
                return (
                  <Pressable key={tab} role="tab" aria-selected={active} onPress={choose}
                    testID={tab === 'browse' ? 'pos-tab-products' : 'pos-tab-cart'} className="flex-1 items-center gap-1 py-1"
                    {...spacePressProps(choose)}>
                    <View className="relative">
                      <Icon size={18} className={tone} />
                      {tab === 'cart' && cartCount !== undefined && cartCount > 0 ? (
                        <InCartBadge count={cartCount} testID="pos-tab-cart-count" className="absolute -top-2 left-3" />
                      ) : null}
                    </View>
                    <Text className={cn('text-xs', tone)}>{tab === 'browse' ? 'Products' : 'Cart'}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </>
      ) : (
        <>
          <View className="flex-row border-b border-border">
            <Pressable
              onPress={() => setActiveTab('browse')}
              className={cn('flex-1 py-3', activeTab === 'browse' && 'border-b-2 border-primary')}
            >
              <Text className={cn('text-center text-sm font-semibold', activeTab === 'browse' ? 'text-primary' : 'text-muted-foreground')}>
                Browse
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setActiveTab('cart')}
              className={cn('flex-1 py-3', activeTab === 'cart' && 'border-b-2 border-primary')}
            >
              <Text className={cn('text-center text-sm font-semibold', activeTab === 'cart' ? 'text-primary' : 'text-muted-foreground')}>
                Cart
              </Text>
            </Pressable>
          </View>
          <View className="flex-1">
            {activeTab === 'browse' ? browseSlot : cartSlot}
          </View>
        </>
      )}
    </View>
  );
}
