import { useRef, type JSX, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { draws } from '../lib/draws';
import { VStack, type VStackProps } from '../ui';
import { MotionRows } from './cart-row-motion';

export interface CartPanelProps<T> extends Omit<VStackProps, 'children'> {
  /** Cart line items to render */
  items: T[];
  /** Render function for each cart line */
  renderItem: (item: T, index: number) => ReactNode;
  /** Row key per item; defaults to the item's string/number `id`, else its index. Override for items without `id`, or to key by something else. */
  keyExtractor?: (item: T, index: number) => string;
  /** Header slot (e.g. customer info) */
  header?: ReactNode;
  /** Content after the lines, inside the scrolling region (e.g. discount chips); shown even with no lines, so it isn't hidden by an empty cart */
  afterItems?: ReactNode;
  /** Called when the person scrolls the lines' region vertically (e.g. to put away an open line strip); not when shorter content or a taller region pulls the offset back to the bottom edge, or to the top once the lines fit */
  onLinesScroll?: () => void;
  /** Footer slot (e.g. totals, checkout button) */
  footer?: ReactNode;
  /** Classes for the footer's wrapper (default `border-t border-border px-3 py-2`). */
  footerClassName?: string;
  /** Content shown when items is empty */
  emptyState?: ReactNode;
  /** A value per row whose change pulses it (e.g. the quantity); with it, rows pulse when added and tint and collapse when removed, as in WCPOS v2. Without it, nothing animates. */
  pulseKey?: (item: T) => string | number;
  /** What the rows belong to (e.g. the order id): a change rebaselines without a pulse. */
  identity?: string;
  className?: string;
}

/**
 * A scrollable cart panel with header/footer slots.
 *
 * Composes CartLine (or custom renderItem) into a scrollable list with an
 * optional header. The footer stays pinned at the bottom at every height;
 * afterItems renders inside the scrolling region, after the lines.
 *
 * ```tsx
 * <CartPanel
 *   items={cartItems}
 *   renderItem={(item) => <CartLine {...item} />}
 *   keyExtractor={(line) => line.id}
 *   header={<CustomerCard doc={customer} />}
 *   afterItems={<DiscountChips discounts={discounts} />}
 *   footer={<CartTotal subtotal={subtotal} total={total} />}
 * />
 * ```
 */
function defaultKey(item: unknown, index: number): string {
  const id = (item as { id?: unknown } | null)?.id;
  return typeof id === 'string' || typeof id === 'number' ? String(id) : String(index);
}

export function CartPanel<T>({
  items,
  renderItem,
  keyExtractor,
  header,
  afterItems,
  onLinesScroll,
  footer,
  footerClassName,
  emptyState,
  pulseKey,
  identity,
  className,
  ...props
}: CartPanelProps<T>): JSX.Element {
  const hasItems = items.length > 0;
  const lastY = useRef(0);

  return (
    <VStack space="none" className={cn('flex-1 min-h-0', className)} {...props}>
      {draws(header) ? <View className="border-b border-border px-3 py-2">{header}</View> : null}

      <ScrollView className="flex-1 min-h-0" contentContainerClassName="flex-grow" scrollEventThrottle={onLinesScroll && 16}
        onScroll={onLinesScroll && (({ nativeEvent: { contentOffset: { y }, contentSize: { height }, layoutMeasurement: { height: viewHeight } } }) => {
          if (y !== lastY.current) {
            // Shorter content or a taller region pulls the offset back to the bottom edge (to 0 once the lines fit);
            // that is not the person scrolling (#2402). jsdom has no layout (0 sizes).
            const clamped = viewHeight > 0 && y < lastY.current && y >= height - viewHeight - 1;
            lastY.current = y;
            if (!clamped) onLinesScroll();
          }
        })}>
        {pulseKey ? <MotionRows items={items} keyOf={keyExtractor ?? defaultKey} pulseKey={pulseKey} identity={identity}
          renderItem={renderItem} empty={draws(emptyState) ? emptyState : null} /> : hasItems
          ? items.map((item, index) => (
              <View key={keyExtractor ? keyExtractor(item, index) : defaultKey(item, index)}>
                {renderItem(item, index)}
              </View>
            ))
          : (draws(emptyState) ? emptyState : null)}
        {draws(afterItems) ? afterItems : null}
      </ScrollView>

      {draws(footer) ? <View className={cn('border-t border-border px-3 py-2', footerClassName)}>{footer}</View> : null}
    </VStack>
  );
}
