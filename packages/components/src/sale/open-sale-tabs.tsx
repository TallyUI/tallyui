import { useEffect, useRef, useState, type JSX } from 'react';
import { Animated, Platform, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import { isPartlyPaid, type OpenSale } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { CROSSFADE, EASE, NEW_TAB_WIDTH, PLUS_WIDTH } from '../lib/motion';
import { spacePressProps } from '../lib/space-press';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { useShortcut } from '../shell/shortcuts';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { ChevronUpIcon } from '../ui/icon/chevron-up-icon';
import { PlusIcon } from '../ui/icon/plus-icon';
import { Text } from '../ui/text';
import { centredOffset, leadingOffset, tabOffsets } from './tab-window';

const AGE_TICK_MS = 60_000; // Ages tick once a minute (v2).
const STALE_AFTER_MS = 60 * 60_000; // A sale parked for an hour is one somebody forgot (v2).
// Below either number the window is a phone (v2 packages/components/src/lib/device.ts:15-24), as catalogue.tsx.
const WIDE_MIN_WIDTH = 768;
const WIDE_MIN_HEIGHT = 480;
const SCROLL_IDLE_MS = 150; // Our own scroll is over 150 ms after its last tick: RN-web emits its final tick after 100 ms (v2 cart/tabs.tsx).

type ScrollState = { active?: string | null; dragged: boolean; ours: boolean; settled: boolean; idle?: ReturnType<typeof setTimeout> };
/** Our own scroll is in flight from scrollTo until SCROLL_IDLE_MS after its last tick (v2). */
function holdOurs(state: ScrollState) {
  clearTimeout(state.idle);
  state.ours = true;
  state.idle = setTimeout(() => { state.ours = false; }, SCROLL_IDLE_MS);
}

function useNowMs(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function staleAge(parkedAt: string | undefined, nowMs: number, t: ReturnType<typeof useT>): string | null {
  if (!parkedAt) return null;
  const parsed = Date.parse(parkedAt);
  if (Number.isNaN(parsed) || nowMs - parsed < STALE_AFTER_MS) return null;
  return t('pos_cart.stale_hours', { hours: Math.round((nowMs - parsed) / 3_600_000) });
}

/** Pass `openSales(sale.order, useParkedSales(drafts).parked)`; `onSelect` and `onNew` call `sale.switchSale(id)` and `sale.switchSale(null)`. */
export interface OpenSaleTabsProps {
  sales: OpenSale[];
  currency: string;
  onSelect: (id: string) => void;
  onNew: () => void;
  /** Called when + is pressed on the blank cart, where `onNew` is not called (+ is already the blank cart's place).
   * v2's + closes the open-sales list on every press, so a host that opens a list from `onShowAll` closes it here
   * as well as in `onNew`. */
  onNewWhenBlank?: () => void;
  /** Called with `true` when the tabs no longer fit the strip and must scroll, and with `false` when they fit again;
   * once both widths are measured, and then only on a change. v2 lets the host change its layout when the strip overflows. */
  onOverflowChange?: (overflowing: boolean) => void;
  /** Called when the count cell is pressed. With it, the strip starts with v2's count cell while its tabs overflow:
   * the number of open sales and a chevron, ruled off from the tabs. Open or close a list of every open sale from it. */
  onShowAll?: () => void;
  /** Whether that list is open: the cell reads expanded, sits on the muted fill and its chevron points down. Default `false`. */
  showingAll?: boolean;
  /** Merged onto the bar's root, after its own classes, so an app can restyle it (for example `border-t-0 border-b` at the top). */
  className?: string;
}

/** v2 cart/tab-who.ts reads the billing name first, for a customer's sale too. Then we use the customer name, then the cart contents. */
function who(sale: OpenSale, t: ReturnType<typeof useT>): string {
  if (sale.billingName) return sale.billingName;
  if (sale.customerName) return sale.customerName;
  if (sale.itemCount === 0) return t('common.guest');
  const items = sale.itemCount === 1 && sale.firstItem ? sale.firstItem : t('pos_cart.items_count', { count: sale.itemCount });
  return t('pos_cart.guest_with', { what: items });
}

/**
 * The open sales as cart tabs (v2 cart/tabs.tsx): who, then the awaiting store or Partly paid status, or else the total. The open sale's
 * tab is underlined even when it is the only one; a blank cart has no tab, the + cell is its tab and reads "New".
 */
export function OpenSaleTabs({ sales, currency, onSelect, onNew, onNewWhenBlank, onOverflowChange, onShowAll, showingAll = false, className }: OpenSaleTabsProps): JSX.Element {
  const t = useT();
  const formatMoney = useFormatMoney();
  const now = useNowMs(AGE_TICK_MS);
  const widths = useRef<{ viewport?: number; content?: number; last?: boolean }>({});
  const [overflowing, setOverflowing] = useState(false);
  const overflowCallback = useRef(onOverflowChange);
  overflowCallback.current = onOverflowChange;
  function report() {
    const { viewport, content } = widths.current;
    if (viewport === undefined || content === undefined) return;
    const next = content > viewport + 1;
    if (next !== widths.current.last) {
      widths.current.last = next;
      setOverflowing(next);
      overflowCallback.current?.(next);
    }
  }
  const blank = !sales.some((sale) => sale.current);
  // v2 cart/tabs.tsx: on a blank cart the active position is the + cell, just past the last sale; no wrap.
  const activeIndex = blank ? sales.length : sales.findIndex((sale) => sale.current);
  const focusPending = useRef(false);
  const reduced = useReducedMotion() !== false; // Reduced or unknown motion jumps, as cart-line-strip.tsx.
  const width = useRef(new Animated.Value(blank ? NEW_TAB_WIDTH : PLUS_WIDTH)).current;
  const fade = useRef(new Animated.Value(blank ? 1 : 0)).current;
  const [label, setLabel] = useState(blank); // "New" stays mounted through its fade out (v2 FadeOut).
  const was = useRef(blank);
  useEffect(() => {
    if (was.current === blank) return; // The values start at their target: nothing animates on mount.
    was.current = blank;
    if (blank) setLabel(true);
    const go = (value: Animated.Value, toValue: number, done = () => {}) => {
      if (reduced) { value.setValue(toValue); done(); return; }
      Animated.timing(value, { toValue, duration: CROSSFADE, easing: EASE, useNativeDriver: false }).start(({ finished }) => { if (finished) done(); });
    };
    go(width, blank ? NEW_TAB_WIDTH : PLUS_WIDTH); // v2 cart/tabs.tsx: the + cell widens to "+ New" on the blank cart.
    go(fade, blank ? 1 : 0, () => { if (!was.current) setLabel(false); });
  }, [blank, reduced, width, fade]);
  const step = (delta: number, focus = true) => {
    const at = activeIndex + delta;
    if (at < 0 || at > sales.length) return;
    if (focus) focusPending.current = true;
    if (at === sales.length) onNew(); else onSelect(sales[at].id);
  };
  useShortcut('cart.new', onNew, { enabled: !blank });
  useShortcut('cart.prev', () => step(-1, false), { enabled: activeIndex > 0 });
  useShortcut('cart.next', () => step(1, false), { enabled: activeIndex < sales.length });
  // Once a key step's tab renders active, it takes focus; a press leaves focus where it is (v2).
  const follow = (active: boolean) => (node: View | null) => {
    if (node && active && focusPending.current) { focusPending.current = false; node.focus?.(); }
  };
  // v2 cart/tabs.tsx keeps the current tab in view while the strip overflows: the blank cart shows the end of the row, a phone
  // leads with the tab before the current one when both fit (else the current one), a wide window centres it.
  const window = useWindowDimensions();
  const phone = window.width < WIDE_MIN_WIDTH || window.height < WIDE_MIN_HEIGHT;
  const [rowWidth, setRowWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [tabWidths, setTabWidths] = useState<ReadonlyMap<string, number>>(() => new Map());
  const ids = sales.map((sale) => sale.id);
  const measureTab = (id: string, tabWidth: number) => setTabWidths((previous) => previous.get(id) === tabWidth ? previous
    : new Map([...[...previous].filter(([key]) => ids.includes(key)), [id, tabWidth]]));
  const positions = tabOffsets(ids, tabWidths);
  const currentAt = sales.findIndex((sale) => sale.current);
  const currentId = currentAt < 0 ? null : sales[currentAt].id;
  const at = currentId === null ? undefined : positions.get(currentId);
  const offset = currentId === null ? Math.max(0, contentWidth - rowWidth) : at && (phone ? leadingOffset : centredOffset)({
    rowWidth, contentWidth, tabX: at.x, tabWidth: at.width, previousX: currentAt > 0 ? positions.get(sales[currentAt - 1].id)?.x : undefined });
  const scrollRef = useRef<ScrollView>(null);
  // A cashier's drag holds the row until the current sale changes; on the web, whose ScrollView has no drag callbacks,
  // a scroll tick that is not ours is the drag (v2).
  const scroll = useRef<ScrollState>({ dragged: false, ours: false, settled: false });
  useEffect(() => {
    const state = scroll.current;
    if (state.active !== currentId) { state.active = currentId; state.dragged = false; }
    if (state.dragged || !overflowing || rowWidth <= 0 || offset === undefined) return;
    holdOurs(state);
    // v2: the first scroll is the strip finding its place on mount, not a move the cashier made: it lands without a slide.
    scrollRef.current?.scrollTo({ x: offset, animated: state.settled && !reduced });
    state.settled = true;
  }, [currentId, offset, contentWidth, rowWidth, overflowing, reduced]);
  useEffect(() => { const state = scroll.current; return () => clearTimeout(state.idle); }, []);
  const onScroll = Platform.OS === 'web' ? () => { if (scroll.current.ours) holdOurs(scroll.current); else scroll.current.dragged = true; } : undefined;
  // The arrow keys step from any tab, + included: the strip is their one ancestor (v2, web only).
  const onKeyDown = Platform.OS === 'web' ? (event: { nativeEvent: KeyboardEvent; target: unknown; defaultPrevented: boolean; preventDefault: () => void }) => {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
    if (altKey || ctrlKey || metaKey || shiftKey) return;
    const from = (event.target as { getAttribute?: (n: string) => string | null })?.getAttribute?.('role');
    if (from === 'tab' && (key === 'ArrowLeft' || key === 'ArrowRight') && !event.defaultPrevented) {
      event.preventDefault();
      step(key === 'ArrowLeft' ? -1 : 1);
    }
  } : undefined;
  // v2 cart/tabs.tsx: on the blank cart + is a place, not an action, but v2 still closes its list there.
  const pressNew = () => { if (blank) onNewWhenBlank?.(); else onNew(); };
  const awaitingElsewhere = sales.some((sale) => !sale.current && sale.awaitingStore === true);
  const countLabel = [
    t('pos_cart.open_orders_count', { count: sales.length }),
    ...(awaitingElsewhere ? [t('pos_checkout.awaiting_store')] : []),
  ].join(', ');
  return (
    // v2 cart/tabs.tsx uses a 52 px strip.
    <View testID="open-sale-tabs" className={cn('h-13 flex-row items-stretch border-t border-border bg-card', className)}
      {...{ onKeyDown } /* RN's View types lack onKeyDown; react-native-web passes it to the div. */}>
      {/* v2 cart/tabs.tsx: the count cell shows only while the strip overflows. */}
      {onShowAll && overflowing && (
        <Pressable testID="open-sales-count" accessibilityRole="button" aria-expanded={showingAll}
          accessibilityState={{ expanded: showingAll }} accessibilityLabel={countLabel}
          onPress={onShowAll} {...spacePressProps(onShowAll)}
          className={cn('web:hover:bg-accent active:bg-accent h-full min-w-14 flex-row items-center justify-center gap-1 border-r border-border px-2.5', showingAll && 'bg-muted')}>
          <View testID="open-sales-count-pill" className="min-w-5 items-center rounded-full bg-muted px-1.5 py-0.5">
            <Text className="text-xs font-semibold text-muted-foreground tabular-nums">{sales.length}</Text>
          </View>
          {awaitingElsewhere && <View testID="open-sales-awaiting" aria-hidden className="h-2 w-2 rounded-full bg-warning" />}
          {showingAll ? <ChevronDownIcon size={16} className="text-muted-foreground" /> : <ChevronUpIcon size={16} className="text-muted-foreground" />}
        </Pressable>
      )}
      <ScrollView ref={scrollRef} horizontal accessibilityRole="tablist" showsHorizontalScrollIndicator={false} className="min-w-0 flex-1"
        onLayout={(event) => { widths.current.viewport = event.nativeEvent.layout.width; report(); setRowWidth(event.nativeEvent.layout.width); }}
        onContentSizeChange={(content) => { widths.current.content = content; report(); setContentWidth(content); }}
        scrollEventThrottle={16} onScroll={onScroll} onScrollBeginDrag={() => { scroll.current.dragged = true; }}
        onMomentumScrollEnd={() => { clearTimeout(scroll.current.idle); scroll.current.ours = false; }}>
        {sales.map((sale) => {
          const awaiting = sale.awaitingStore === true;
          const partly = isPartlyPaid(sale);
          const age = staleAge(sale.parkedAt, now, t);
          const status = awaiting && sale.balanceDueMinor <= 0 ? t('pos_checkout.chip_paid_awaiting_store')
            : t(awaiting ? 'pos_checkout.chip_awaiting_store_due' : 'pos_checkout.chip_partly_paid', { due: formatMoney({ amount: sale.balanceDueMinor, currency }) });
          const select = () => onSelect(sale.id);
          return (
            // v2 cart/tabs.tsx fills tabs on hover or press. The open tab has only an underline at rest.
            <Pressable key={sale.id} testID={`open-sale-tab-${sale.id}`} ref={follow(sale.current)} accessibilityRole="tab"
              accessibilityState={{ selected: sale.current }} aria-selected={sale.current} onPress={select}
              onLayout={(event) => measureTab(sale.id, event.nativeEvent.layout.width)}
              className={`h-full min-w-0 justify-center border-b-2 px-3 web:hover:bg-accent active:bg-accent ${sale.current ? 'border-primary' : 'border-transparent'}`}
              {...spacePressProps(select)}>
              {/* v2 tabs.tsx caps the name at max-w-52; RN-web's one-line Text sets maxWidth 100% above the class, so the 208 px also goes inline. */}
              <Text testID={`open-sale-tab-${sale.id}-who`} numberOfLines={1} style={{ maxWidth: 208 }}
                className={sale.current ? 'max-w-52 font-semibold text-foreground' : 'max-w-52 font-medium text-muted-foreground'}>{who(sale, t)}</Text>
              {(awaiting || partly) && !sale.current ? (
                // v2 cart/tab-chip.tsx uses a warning tone while awaiting the store; the open tab keeps only the muted words.
                <View testID={`open-sale-chip-${sale.id}`} className={cn('flex-row items-center gap-1 self-start rounded-sm px-1.5 py-0.5', awaiting ? 'bg-warning/15' : 'bg-info/15')}>
                  <View className={cn('h-1.5 w-1.5 rounded-full', awaiting ? 'bg-warning' : 'bg-info')} />
                  <Text className="text-xs font-semibold text-foreground">{status}</Text>
                </View>
              ) : awaiting || partly ? (
                <Text testID={`open-sale-status-${sale.id}`} className="text-xs text-muted-foreground">{status}</Text>
              ) : (
                <Text testID={`open-sale-tab-${sale.id}-amount`} className="text-sm text-muted-foreground tabular-nums">
                  {formatMoney({ amount: sale.totalMinor, currency })}
                  {age !== null && <>{t('common.detail_separator')}<Text testID={`open-sale-tab-${sale.id}-age`} className="text-sm font-semibold text-warning-text">{age}</Text></>}
                </Text>
              )}
            </Pressable>
          );
        })}
      </ScrollView>
      <Animated.View className="h-full overflow-hidden" style={{ width }}>
      <Pressable testID="new-sale-tab" ref={follow(blank)} accessibilityRole="tab" accessibilityLabel={t('pos_cart.new_order')} accessibilityState={{ selected: blank }} aria-selected={blank}
        onPress={pressNew} {...spacePressProps(pressNew)}
        className={`web:hover:bg-accent active:bg-accent h-full w-full flex-row items-center justify-center gap-1.5 px-3 ${blank ? 'border-b-2 border-primary' : ''}`}>
        <PlusIcon size={18} strokeWidth={1.5} className={blank ? 'text-primary' : undefined} />
        {(blank || (!reduced && label)) && <Animated.View style={{ opacity: fade, flexShrink: 0 }}><Text testID="new-sale-tab-label" className="font-semibold">{t('pos_cart.new_cart_tab')}</Text></Animated.View>}
      </Pressable>
      </Animated.View>
    </View>
  );
}
