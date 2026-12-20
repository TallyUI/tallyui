// Port of WCPOS v2 `packages/core/src/screens/main/pos/cart/foot.tsx` and `cart/buttons/pay.tsx`
// (the ⋮ beside a full-width "Checkout {order_total}"), MIT, WCPOS.
import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useFormatMoney, type Money } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { spacePressProps } from '../lib/space-press';
import { useShortcut, type ShortcutId } from '../shell/shortcuts';
import { MoreIcon } from '../ui/icon/more-icon';
import { CartNoteRow } from './cart-note-row';

export interface CartFootAction {
  label: string;
  onPress: () => void;
  /** Shown in the destructive colour, e.g. a Void. */
  destructive?: boolean;
  /** Registers this action for that shortcut id while the foot is mounted, e.g. `'cart.void'` on a Void action. */
  shortcut?: ShortcutId;
}

export interface CartFootProps {
  total: Money;
  onCheckout: () => void;
  /** v2's ⋮ target, e.g. an 'Order details' that opens the app's sheet. With no `actions`, the ⋮ calls it directly: no menu, the ⋮ is named by its label and has `aria-haspopup="dialog"`. With `actions`, it is the menu's first item. */
  more?: CartFootAction;
  /** The ⋮ menu's other items; the ⋮ is left out when neither more nor actions are supplied. */
  actions?: readonly CartFootAction[];
  /** v2's note row above the buttons: hidden when the text is empty; pressing it calls onPress (the app opens its note editor). */
  note?: { text: string; onPress: () => void };
  /** Disables Checkout only; the menu stays usable. */
  disabled?: boolean;
  locale?: string;
  className?: string;
}

function ActionShortcut({ shortcut, run }: { shortcut: ShortcutId; run: () => void }) {
  useShortcut(shortcut, run);
  return null;
}

/**
 * The cart's foot: a ⋮ menu of the host's actions beside one "Checkout {total}" button, as in WCPOS v2.
 * The ⋮ opens `more` directly when it is alone, or lists it first in the menu with the host's actions.
 *
 * ```tsx
 * <CartFoot total={total} onCheckout={startCheckout} actions={[{ label: 'Void', onPress: voidSale, destructive: true }]} />
 * ```
 */
export function CartFoot({ total, onCheckout, more, actions = [], note, disabled = false, locale, className }: CartFootProps) {
  const t = useT();
  const items = more ? [more, ...actions] : actions;
  const direct = more !== undefined && actions.length === 0;
  const formatMoney = useFormatMoney();
  const [open, setOpen] = React.useState(false);
  const menuOpen = open && !direct;
  const trigger = React.useRef<View>(null);
  const menu = React.useRef<View>(null);
  useShortcut('sale.checkout', onCheckout, { enabled: !disabled });

  React.useEffect(() => { if (direct) setOpen(false); }, [direct]);

  // Web keyboard: focus moves to the first item on open; Escape closes and hands focus back to the ⋮.
  React.useEffect(() => {
    if (!menuOpen || Platform.OS !== 'web' || typeof document === 'undefined') return;
    (menu.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      (trigger.current as unknown as HTMLElement | null)?.focus?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <View className={cn('gap-2', className)}>
      {items.map((action, index) => action.shortcut ? <ActionShortcut key={index} shortcut={action.shortcut}
        run={() => { setOpen(false); action.onPress(); }} /> : null)}
      {note ? <CartNoteRow text={note.text} onPress={note.onPress} /> : null}
      {menuOpen && items.length > 0 ? (
        <View ref={menu} role="menu" aria-label={t('pos_cart.more_actions')} testID="cart-foot-menu"
          className="rounded-md border border-border bg-card p-1">
          {items.map((action, index) => {
            const run = () => { setOpen(false); action.onPress(); };
            return <Pressable key={index} role="menuitem" className="min-h-11 justify-center rounded-sm px-3 py-2"
              onPress={run} {...spacePressProps(run)}>
              <Text className={action.destructive ? 'text-destructive' : 'text-foreground'}>{action.label}</Text>
            </Pressable>;
          })}
        </View>
      ) : null}
      {/* v2's ⋮ and Checkout sit 8 px apart. */}
      <View className="flex-row gap-2">
        {/* v2's IconButton name="more" variant="outline": an 18 px glyph on the rounded-lg control box. */}
        {items.length > 0 ? (
          <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel={direct ? more.label : t('pos_cart.more_actions')}
            aria-haspopup={direct ? 'dialog' : 'menu'} aria-expanded={direct ? undefined : menuOpen} testID="cart-foot-more"
            onPress={() => direct ? more.onPress() : setOpen((value) => !value)}
            className="h-11 w-11 self-center items-center justify-center rounded-lg border border-border bg-card">
            <MoreIcon size={18} className="text-foreground" />
          </Pressable>
        ) : null}
        {/* v2's commit button (Button size lg): the commit radius, px-6 and a text-lg label at weight 600. */}
        <Pressable accessibilityRole="button" testID="cart-checkout" disabled={disabled} onPress={onCheckout}
          className={cn('min-h-14 flex-1 justify-center rounded-lg bg-primary px-6 py-3', disabled && 'opacity-50')}>
          <Text className="text-center text-lg font-semibold text-primary-foreground">{t('pos_cart.checkout', { order_total: formatMoney(total, locale) ?? '—' })}</Text>
        </Pressable>
      </View>
    </View>
  );
}
