// Ported from WCPOS v2 packages/core/src/screens/main/pos/cart/cells/line-strip.tsx (press to open, Remove sweeps the strip over the row; the Total peeks on hover; drag to open or fling off by v2's release rule (line-strip.geometry.ts); no remove-point haptic or Edit swallow) and cells/edit-cart-item-button.tsx; MIT, WCPOS.
import { createContext, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Animated, PanResponder, Platform, Pressable, View, type PanResponderInstance } from 'react-native';
import { Button, Text } from '../ui';
import { XIcon } from '../ui/icon/x-icon';
import { ARM, EASE_EXIT, PANEL_SLIDE_OUT, PEEK, PEEK_SPRING } from '../lib/motion';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { usePointer } from '../scale/use-pointer';
import { RowExit } from './cart-row-motion';
import { releaseOutcome } from './line-strip-geometry';
import { useT } from '../i18n';
// A release this long after the last move is not a flick: PanResponder's vx is the last move's speed and survives a pause (react-native-web PanResponder index.js:234-235).
const STILL_MS = 50;

// The strip open in a group, as the function that closes it: v2's cart shows one line's buttons at a time (line-items.mdx:134).
const OpenStrip = createContext<{ current: ((reason?: 'scroll') => void) | null } | null>(null);

/** Groups strips so only one opens at a time. A function child receives a stable callback that closes the open strip unless keyboard focus is inside its buttons. */
export function CartLineStripGroup({ children }: { children: ReactNode | ((closeOpen: () => void) => ReactNode) }): JSX.Element {
  const open = useRef<((reason?: 'scroll') => void) | null>(null);
  const closeOpen = useRef(() => open.current?.('scroll')).current;
  return <OpenStrip.Provider value={open}>{typeof children === 'function' ? children(closeOpen) : children}</OpenStrip.Provider>;
}

export type CartLineStripProps = {
  /** The line's name, read in the Total, Edit and Remove buttons' accessible labels. */
  name: string;
  /** The line's total as the row shows it, read in the Total button's accessible label after the name. */
  amount?: string;
  /** Shows Edit beside Remove; pressing it closes the strip and calls this. */
  onEdit?: () => void;
  /** Called on Remove press or drag release, before the sweep. A returned string closes the strip and keeps the row. */
  onRemove: () => string | null | void;
  /** Renders the row; wrap the Total cell's content with `wrapTotal` to make it the strip's press target. */
  children: (wrapTotal: (content: ReactNode) => ReactNode) => ReactNode;
};

/** A cart row with v2's hidden strip: pressing the row's Total slides a solid Remove in from the right over the price and total (the quantity and name stay in view), with Edit beside it when `onEdit` is given and, on web with a mouse, Close (on web, Escape and a press outside the buttons close it too). */
export function CartLineStrip({ name, amount, onEdit, onRemove, children }: CartLineStripProps): JSX.Element {
  const group = useContext(OpenStrip);
  const exit = useContext(RowExit);
  const t = useT();
  // v2 line-items.mdx:130, Close "shows with a mouse"; usePointer is v2's device check.
  const mouse = usePointer() === 'fine';
  const reduced = useReducedMotion() !== false;
  const offset = useRef(new Animated.Value(0)).current;
  // The press or drag release calls onRemove. The sweep only shows the removal and never decides it.
  const leaving = useRef(false);
  const [open, setOpen] = useState(false);
  const row = useRef<View>(null);
  const total = useRef<View>(null);
  const edit = useRef<View>(null);
  const remove = useRef<View>(null);
  const actions = useRef<View>(null);
  const bodyPress = useRef<number | null>(null);
  const focusOnOpen = useRef(false);
  // `open` at event time: react-native-web binds a Pressable's hover-out listener at hover-in and keeps that closure (modules/useHover).
  const opened = useRef(false);
  const [rowWidth, setRowWidth] = useState<number>();
  const [stripWidth, setStripWidth] = useState(0);
  const settle = (next: boolean) => {
    if (leaving.current) return;
    if (next && group) {
      if (group.current && group.current !== closeSelf) group.current();
      group.current = closeSelf;
    } else if (group?.current === closeSelf) group.current = null;
    setOpen(next);
    opened.current = next;
    const target = next ? -stripWidth : 0;
    if (reduced) offset.setValue(target);
    else Animated.spring(offset, { toValue: target, overshootClamping: true, useNativeDriver: Platform.OS !== 'web' }).start();
  };
  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    const sweeps = !reduced && !!rowWidth;
    if (exit) exit.sweep.current = sweeps ? ARM + PANEL_SLIDE_OUT : 0;
    if (typeof onRemove() === 'string') {
      if (exit) exit.sweep.current = 0;
      leaving.current = false;
      settle(false);
      return;
    }
    if (sweeps) Animated.timing(offset, { toValue: -rowWidth, duration: PANEL_SLIDE_OUT, delay: ARM, easing: EASE_EXIT,
      useNativeDriver: Platform.OS !== 'web' }).start();
  };
  // The pan handlers are created once: they read the widths, the drag's base and the latest settle and leave through this ref.
  const drag = useRef({ row: 0, strip: 0, base: 0, claimed: 0, settle, leave });
  Object.assign(drag.current, { row: rowWidth ?? 0, strip: stripWidth, settle, leave });
  const wasLeaving = useRef(exit?.leaving);
  useEffect(() => {
    if (wasLeaving.current && exit?.leaving === false && leaving.current) {
      leaving.current = false;
      drag.current.settle(false);
    }
    wasLeaving.current = exit?.leaving;
  }, [exit?.leaving]);
  const closeSelf = useRef((reason?: 'scroll') => { if (reason === 'scroll' && Platform.OS === 'web' && typeof document !== 'undefined' && (actions.current as unknown as HTMLElement | null)?.contains(document.activeElement)) return; drag.current.settle(false); }).current;
  useEffect(() => () => { if (group?.current === closeSelf) group.current = null; }, [group, closeSelf]);
  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (focusOnOpen.current) {
      focusOnOpen.current = false;
      // The strip still sits past the row's right edge here. On web, overflow: clip keeps the row from being a scroll container, so focus scrolls only the Cart's lines vertically to bring the row into view.
      if (!leaving.current) (edit.current ?? remove.current)?.focus();
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !leaving.current) {
        if ((actions.current as unknown as HTMLElement | null)?.contains(document.activeElement)) total.current?.focus();
        drag.current.settle(false);
      }
    };
    document.addEventListener('keydown', keyDown);
    // v2 (line-items.mdx:134), "anywhere outside the buttons": a press on the row's own body counts too, once released without a drag.
    // The press is keyed by pointerId, and reset by every pointerdown, so a lost pointerup or a second finger cannot close it later.
    const pointerDown = (event: PointerEvent) => {
      if (leaving.current) return;
      bodyPress.current = null;
      const target = event.target as Node;
      if (!(row.current as unknown as HTMLElement | null)?.contains(target)) drag.current.settle(false);
      else if (!(actions.current as unknown as HTMLElement | null)?.contains(target) && !(total.current as unknown as HTMLElement | null)?.contains(target)) bodyPress.current = event.pointerId;
    };
    const pointerUp = (event: PointerEvent) => {
      if (bodyPress.current === null || event.pointerId !== bodyPress.current) return;
      bodyPress.current = null;
      if (!leaving.current) drag.current.settle(false);
    };
    const pointerCancel = (event: PointerEvent) => { if (event.pointerId === bodyPress.current) bodyPress.current = null; };
    document.addEventListener('pointerdown', pointerDown, true);
    document.addEventListener('pointerup', pointerUp, true);
    document.addEventListener('pointercancel', pointerCancel, true);
    return () => {
      document.removeEventListener('keydown', keyDown);
      document.removeEventListener('pointerdown', pointerDown, true);
      document.removeEventListener('pointerup', pointerUp, true);
      document.removeEventListener('pointercancel', pointerCancel, true);
      bodyPress.current = null;
    };
  }, [open]);
  const clamp = (x: number) => Math.min(0, Math.max(-drag.current.row, x));
  // Web only, after v2's strip (line-strip.tsx:150-187, 500-512): while it drags, the body holds the pointer's capture, which keeps Chromium from
  // stretching the mouse-down's selection over the catalogue (#1650, e2e E6), and is select-none (a Text sets select-text itself and stays selectable).
  const [dragging, setDragging] = useState(false);
  const body = useRef<View>(null);
  const web = useRef({ pointer: -1, holding: false });
  useEffect(() => {
    const node = body.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !node?.addEventListener) return;
    const down = (event: PointerEvent) => { web.current.pointer = event.pointerId; };
    const lost = (event: Event) => { if (event.target === node) web.current.holding = false; };
    node.addEventListener('pointerdown', down, true);
    node.addEventListener('lostpointercapture', lost, true);
    return () => { node.removeEventListener('pointerdown', down, true); node.removeEventListener('lostpointercapture', lost, true); };
  }, []);
  // The pan handlers below are created once; these read only refs and the state setter.
  const startDrag = () => {
    const node = body.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !node?.setPointerCapture) return;
    setDragging(true);
    if (web.current.pointer < 0) return;
    // A throw means the pointer is no longer down: nothing to take.
    try { web.current.holding = true; node.setPointerCapture(web.current.pointer); } catch { web.current.holding = false; }
  };
  const endDrag = () => {
    const node = body.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !node?.releasePointerCapture) return;
    setDragging(false);
    if (web.current.holding && node.hasPointerCapture(web.current.pointer)) node.releasePointerCapture(web.current.pointer);
    web.current.holding = false;
  };
  // A strip opened before its buttons' first layout opened by 0 px: once they are measured (or their width changes, as on a locale switch), an open strip
  // moves to their width the way settle does. A drag holds it; at the drag's end the release's own settle has already sent an open strip there.
  useEffect(() => {
    if (!opened.current || leaving.current || dragging) return;
    if (reduced) offset.setValue(-stripWidth);
    else Animated.spring(offset, { toValue: -stripWidth, overshootClamping: true, useNativeDriver: Platform.OS !== 'web' }).start();
  }, [stripWidth, reduced, dragging, offset]);
  // The body stays put under a drag, so the pointer crosses the row's own select-text Text and Chromium stretches the mouse-down's selection
  // over it: a claimed drag clears it on every move (#1650, e2e E6). A press that never claims keeps its selection (e2e E7's triple-click).
  const unselect = () => { if (Platform.OS === 'web' && typeof window !== 'undefined') window.getSelection?.()?.removeAllRanges(); };
  // Created once; its handlers read drag.current, so they never hold a stale render's row width.
  const pan = useRef<PanResponderInstance | null>(null);
  pan.current ??= PanResponder.create({
    onMoveShouldSetPanResponder: (_, { dx, dy }) => !leaving.current && drag.current.row > 0
      && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) && (drag.current.claimed = dx, true),
    onPanResponderGrant: () => {
      bodyPress.current = null;
      unselect();
      startDrag();
      const { claimed } = drag.current;
      // PanResponder zeroes dx at grant (react-native Libraries/Interaction/PanResponder.js onResponderGrant; react-native-web vendor PanResponder index.js:330), so the claimed distance joins the base.
      drag.current.base = (opened.current ? -drag.current.strip : 0) + claimed;
      drag.current.claimed = 0;
      // The strip's real place: the callback is synchronous on the JS driver (web). On the native driver it can land after the first moves, so a strip
      // grabbed mid-spring can jump once by the distance between the spring's target and its real place; the immediate base above is where it starts until then.
      offset.stopAnimation((value) => { drag.current.base = value + claimed; });
    },
    onPanResponderMove: (_, { dx }) => { unselect(); offset.setValue(clamp(drag.current.base + dx)); },
    onPanResponderRelease: (event, { dx, vx, _accountsForMovesUpTo }) => {
      endDrag();
      drag.current.claimed = 0;
      const { row, strip, base } = drag.current;
      // gestureState.vx is px per ms, dx over DOM timeStamp ms (react-native-web dist/vendor/react-native/PanResponder/index.js:235); v2's rule takes px/s.
      // react-native's GestureResponderEvent type leaves out touchHistory, which PanResponder itself reads (react-native-web PanResponder index.js:306).
      const still = (event as unknown as { touchHistory: { mostRecentTimeStamp: number } }).touchHistory.mostRecentTimeStamp - _accountsForMovesUpTo > STILL_MS;
      const outcome = releaseOutcome({ revealed: -clamp(base + dx), velocityX: still ? 0 : vx * 1000, rowWidth: row, stripWidth: strip });
      if (outcome === 'remove') drag.current.leave();
      else drag.current.settle(outcome === 'open');
    },
    // Once the row has the drag, a text selection, a scroll parent or a neighbour cannot take it (react-native-web ends a responder on selectionchange).
    onPanResponderTerminationRequest: () => false,
    onPanResponderTerminate: () => { endDrag(); drag.current.claimed = 0; drag.current.settle(opened.current); },
  });
  // v2's peek: only a closed, staying row, and only with reduced motion known to be off.
  const peek = (on: boolean) => {
    if (opened.current || leaving.current || reduced) return;
    if (on) Animated.spring(offset, { ...PEEK_SPRING, toValue: -PEEK, useNativeDriver: Platform.OS !== 'web' }).start();
    else settle(false);
  };
  // A peek retargeted mid-close keeps the spring's velocity: the strip is never right of rest, so no gap opens at the row's right edge.
  const shown = useRef(offset.interpolate({ inputRange: [-1, 0], outputRange: [-1, 0], extrapolateRight: 'clamp' })).current;
  const wrapTotal = (content: ReactNode) => <Pressable ref={total} testID="cart-line-total" accessibilityRole="button"
    accessibilityLabel={amount ? t('pos_cart.total_actions_amount', { name, amount }) : t('pos_cart.total_actions', { name })}
    accessibilityState={{ expanded: open }} aria-expanded={open} className="justify-center"
    {...(Platform.OS === 'web' && { onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.target !== event.currentTarget || event.repeat || leaving.current) return;
      event.preventDefault();
      focusOnOpen.current = !open;
      settle(!open);
    } }) /* RN's Pressable types lack onKeyDown; react-native-web passes it to the host button. */}
    onPress={() => settle(!open)} onAccessibilityTap={() => settle(!open)} /* VoiceOver's double-tap: an open strip covers the Total's activation point. */ onHoverIn={() => peek(true)} onHoverOut={() => peek(false)}>{content}</Pressable>;
  const block = 'h-auto min-w-16 rounded-none px-5';
  const closedProps = open ? {} : { tabIndex: -1, focusable: false } as const;
  return <View testID="cart-line-row" ref={row} className="relative overflow-hidden web:overflow-clip" onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}>
    <Animated.View testID="cart-line-strip" className="absolute inset-y-0 flex-row items-stretch justify-start bg-destructive"
      style={{ left: '100%', zIndex: 1, transform: [{ translateX: shown }], width: rowWidth }} pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} aria-hidden={!open}>
      <View ref={actions} testID="cart-line-strip-actions" className="flex-row items-stretch" onLayout={(event) => setStripWidth(event.nativeEvent.layout.width)}>
        {onEdit ? <Button ref={edit} {...closedProps} variant="default" testID="cart-line-edit" accessibilityLabel={t('common.edit_2', { name })} className={block}
          onPress={() => { if (leaving.current) return; total.current?.focus(); settle(false); onEdit(); }}><Text>{t('pos_cart.edit_line')}</Text></Button> : null}
        <Button ref={remove} {...closedProps} variant="destructive" testID="cart-line-remove" accessibilityLabel={t('common.remove_2', { name })} className={block}
          onPress={leave}><Text>{t('pos_cart.remove_line')}</Text></Button>
        {Platform.OS === 'web' && mouse ? <Button {...closedProps} variant="secondary" testID="cart-line-close" accessibilityLabel={t('pos_cart.close_actions_of', { name })} className="h-auto min-w-11 rounded-none px-3"
          onPress={() => { if (leaving.current) return; total.current?.focus(); settle(false); }}><XIcon size={16} /></Button> : null}
      </View>
    </Animated.View>
    <Animated.View ref={body} {...pan.current.panHandlers} testID="cart-line-body" className={dragging ? 'web:select-none bg-card' : 'bg-card'}>{children(wrapTotal)}</Animated.View>
  </View>;
}
