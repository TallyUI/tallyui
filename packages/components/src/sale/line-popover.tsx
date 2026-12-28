// Port of WCPOS v2 (monorepo main) packages/components/src/quantity-keypad/ and price-keypad/ (index.tsx and
// reducer.ts), lib/decimal-entry.ts and keypad/index.tsx's decimalRow, as the cart cells open them
// (packages/core/src/screens/main/pos/cart/cells/quantity-keypad.tsx and cells/price.tsx); MIT, WCPOS.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Animated, Dimensions, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatQuantity, minorUnitDigits, QUANTITY_PLACES, useFormatMoney, useMoneyFormat } from '@tallyui/core';
import { createWedgeDetector, wedgeKeyTime, wedgeRule, WEDGE_END_OF_SCAN_MS } from '@tallyui/pos';
import { Popover } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { decimalRows, typeDecimal } from '../input/decimal-entry';
import { Keypad } from '../input/keypad';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { useShortcutBlock } from '../shell/shortcuts';
import { Button } from '../ui/button';
import { SHEET_OVERLAY_PROPS, SHEET_PANEL_CLASS, SheetPanel, SheetScrim, useSheet } from '../ui/sheet';
import { Text as ButtonText } from '../ui/text';
import { POPOVER_MOTION, useOverlayMotion } from '../ui/dialog/motion';
import { CheckIcon } from '../ui/icon/check-icon';
import { MinusIcon } from '../ui/icon/minus-icon';
import { PlusIcon } from '../ui/icon/plus-icon';
import { TrashIcon } from '../ui/icon/trash-icon';
import { limitPrice, MAX_COUNT, MAX_QUANTITY, NUMBER_TOO_LARGE, READ_AS_SCAN } from './entry-limits';
import { lessPercent, parsePrice, QuickDiscountKeys, quickKeys } from './price-form';
import { growFrame } from './grow-frame';
import type { QuantityKeypadProps } from './quantity-keypad';
import { saleErrorText } from './sale-error-text';

const button = 'min-h-11 flex-1 items-center justify-center rounded-md border border-border px-3 py-2';
// The panel's overflow-hidden clips an outset ring, so compact cells draw it inset.
const insetFocus = 'web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring';
// v2's flat keypad cell for the stepper row.
const stepCell = `h-12 flex-1 items-center justify-center px-0 web:hover:bg-accent active:bg-accent ${insetFocus}`;
// In v2's quantity-keypad/index.tsx, sizeFor steps down after five characters.
const qtySize = (display: string) => (display.length <= 5 ? 'text-base' : 'text-xs');
// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer, as the menus' overlay (dropdown-menu): without it the
// overlay stacks under an open Dialog, which then takes the press.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

let closeOpenPopover: (() => void) | null = null;

export function takeKeypad(close: () => void) {
  if (closeOpenPopover !== close) closeOpenPopover?.();
  closeOpenPopover = close;
  return () => { if (closeOpenPopover === close) closeOpenPopover = null; };
}

/** Closes the open keypad as opening another does, with its write or its refusal. Answers whether one was open. */
export function closeOpenKeypad(): boolean {
  const close = closeOpenPopover;
  if (!close) return false;
  // Forgotten first: a keypad that never appeared does not close, and must not answer again.
  closeOpenPopover = null;
  close();
  return true;
}

export interface LinePopoverProps {
  /** `quantity` takes whole numbers only, with no decimal key (decimal quantities need an ADR first, TallyUI#486). */
  kind: 'quantity' | 'price';
  lineName: string;
  /** The order's currency: the price's format and its decimal places. */
  currency: string;
  /** The stored quantity, or the unit price in integer minor units. */
  value: number;
  /** Writes the new value; returns a refusal to show, or null once applied. */
  onApply: (value: number) => string | null;
  /** Price only: v2's quick-discount keys, the first three valid percentages (as PriceForm's). */
  quickDiscounts?: readonly number[];
  /** The trigger's text classes (the cell's alignment and tone). */
  textClassName?: string;
  /** For prices, the regular unit price in minor units appears struck through in the panel when above `value`, except with
   * `commit="close"`, when the host's cell shows it (CartLine draws it above the trigger). */
  regularValue?: number;
  /** Buttons drawn in the open panel above Apply / Cancel, e.g. the cart line's Discount and Remove. Pressing one closes
   * the popover, then calls its `onPress`. `destructive` draws it in the destructive colour. */
  actions?: ReadonlyArray<{ id: string; label: string; onPress: () => void; destructive?: boolean }>;
  /** `apply` (default): today's Apply / Cancel. `close`: v2's grow keypad. There is no Apply or Cancel, and a full-width
   * Done writes what was typed. Escape closes without writing, and any other close (a press outside, the overlay) writes
   * it; a refusal on that path goes to `onCloseRefused`, as the popover is already closing. A quantity also gets v2's − / +
   * steppers, which write at once. */
  commit?: 'apply' | 'close';
  /** Called after a scan closes the keypad in either mode, and in `commit="close"` when a write on a close other than Done is refused. The host shows the message. */
  onCloseRefused?: (message: string) => void;
  /** Quantity with `commit="close"` only: − becomes Remove at a shown quantity of 1 or less, closes without writing and calls this. */
  onRemove?: () => void;
}

/**
 * A cart line's quantity or price that opens v2's keypad: the cashier types (or picks a quick discount),
 * Apply writes through `onApply`, and Cancel, Escape or a press outside close without writing (`commit="close"` differs).
 */
export function LinePopover(props: LinePopoverProps) {
  return <LinePopoverBody {...props} />;
}

export function LinePopoverBody(props: LinePopoverProps | (QuantityKeypadProps & { kind: 'count' })) {
  const { kind, value } = props;
  const count = props.kind === 'count' ? props : undefined;
  const { lineName, quickDiscounts, textClassName, regularValue,
    actions, commit, onRemove, onCloseRefused } =
    props.kind === 'count' ? { lineName: props.name, commit: 'close' } : props;
  const formatMoney = useFormatMoney();
  const t = useT();
  const [open, setOpen] = useState(false);
  useShortcutBlock(open);
  const sheet = useSheet(open);
  const { phone } = sheet;
  const { mounted: anchored, panel } = useOverlayMotion(open && !phone, true, POPOVER_MOTION);
  // Only the look that was open can leave, even after a turn mid-animation.
  const lastPhone = useRef(phone);
  useLayoutEffect(() => { if (open) lastPhone.current = phone; }, [open, phone]);
  const mounted = open || (phone === lastPhone.current && (phone ? sheet.mounted : anchored));
  // v2's entry: the typed buffer (`.` as its separator), or the lit quick key, a percentage off `value`.
  const [entry, setEntry] = useState<{ buffer: string; percent?: number }>({ buffer: '' });
  const [error, setError] = useState<string | null>(null);
  const price = props.kind === 'price' ? props : undefined;
  const decimalCount = count?.allowDecimal === true;
  const places = price ? minorUnitDigits(price.currency) : decimalCount ? QUANTITY_PLACES : 0;
  // A count shows the store's separator; the buffer always holds `.`.
  const storeSeparator = useMoneyFormat()?.decimalSeparator || '.';
  const separator = decimalCount ? storeSeparator : '.';
  const format = (amount: number) => price ? formatMoney({ amount, currency: price.currency }) ?? '—'
    : decimalCount ? formatQuantity(amount, separator) : String(amount);
  const keys = price ? quickKeys(quickDiscounts) : [];
  const regular = price && regularValue !== undefined && regularValue > value ? format(regularValue) : null;
  const { buffer, percent } = entry;
  // A lone `0.` is not typing (v2's draftPrice). Only a stock count accepts a typed 0 quantity.
  const typed = buffer === '0.' ? '' : buffer.replace(/\.$/, '');
  const minimum = count ? 0 : 1;
  const whole = decimalCount ? Number.parseFloat(typed) : Number.parseInt(typed, 10);
  const draft = !price ? (whole > (count ? MAX_COUNT : MAX_QUANTITY) ? NUMBER_TOO_LARGE
    : (typed.split('.')[1]?.length ?? 0) > places ? `Use at most ${places} decimal places.` : whole >= minimum ? whole : undefined)
    : percent !== undefined ? lessPercent(value, percent)
      : typed ? limitPrice(parsePrice(typed, price.currency), typed, price.currency, value) : undefined;
  const title = price ? t('pos_cart.price_for', { name: lineName }) : t('pos_cart.quantity_for', { name: lineName });
  const rows = decimalRows(t, places, separator);
  const close = commit === 'close';
  const compact = close;
  const steppers = compact && !price;
  // Each opening owns its steps. A stored value arriving mid-step can belong to an earlier write.
  const session = useRef<{ pending: number; latest: number } | null>(null);
  const [stepped, setStepped] = useState<number>();
  // This opening's one close has been taken: the focus leaving, the overlay's press and Done can arrive before the next render.
  // Also set while the tree is hidden (Activity), so the focus moving to what is shown instead is not a close.
  const closed = useRef(false);
  useLayoutEffect(() => {
    closed.current = false;
    return () => { closed.current = true; session.current = null; };
  }, []);
  useLayoutEffect(() => {
    if (session.current?.pending === 0) setStepped(undefined);
  }, [value]);
  const shown = typeof draft === 'number' ? draft : stepped ?? value;
  const downDisabled = shown <= minimum;
  const text = buffer.replace('.', () => separator) || format(shown);
  // A part quantity steps to a clean decimal (2.3 − 1 is 1.3), and − stops at 0.
  const up = decimalCount ? Number((shown + 1).toFixed(QUANTITY_PLACES)) : shown + 1;
  const down = decimalCount ? Math.max(0, Number((shown - 1).toFixed(QUANTITY_PLACES))) : shown - 1;
  // v2's trash: at 1 or less, − removes the line when the host can; without onRemove it stops at 1.
  const trash = shown <= 1 && onRemove !== undefined;
  // Set by Escape and Remove: the close that follows writes nothing.
  const discard = useRef(false);
  const panelRef = useRef<View>(null);
  const overlayRef = useRef<View>(null);
  const shut = () => { closed.current = true; setOpen(false); };

  async function writeCount(stock: QuantityKeypadProps, to: number, onRefusal?: (message: string) => void) {
    const owner = session.current;
    const stepNumber = owner ? ++owner.latest : 0;
    if (owner) {
      owner.pending++;
      setStepped(to);
      setError(null);
    }
    let refused: string | null;
    try {
      const result = stock.onCommit(to);
      refused = result === null || typeof result === 'string' ? result : await result;
    } catch { refused = t('product_edit.notice_refused'); }
    if (owner) owner.pending--;
    if (refused === null) return;
    onRefusal?.(refused);
    if (!owner || session.current !== owner) stock.onRefused?.(saleErrorText(t, refused));
    else if (owner.latest === stepNumber) {
      setStepped(undefined);
      setError(refused);
    }
  }

  const openChange = (next: boolean) => {
    if (next) {
      takeKeypad(closeForAnother);
      if (count) {
        session.current = { pending: 0, latest: 0 };
        setStepped(undefined);
      }
      setEntry({ buffer: '' }); setError(null); discard.current = false; closed.current = false;
      setOpen(true);
      return;
    }
    if (closed.current) return;
    shut();
    if (props.kind === 'count') {
      session.current = null;
      if (!discard.current && typeof draft === 'string') props.onRefused?.(saleErrorText(t, draft));
      if (!discard.current && typeof draft === 'number' && draft !== (stepped ?? value)) void writeCount(props, draft);
    } else if (close && !discard.current && typeof draft === 'string') {
      onCloseRefused?.(draft);
    } else if (close && !discard.current && typeof draft === 'number' && draft !== value) {
      const refused = props.onApply(draft);
      if (refused) onCloseRefused?.(refused);
    }
  };
  const latestOpenChange = useRef(openChange);
  latestOpenChange.current = openChange;
  const closeForAnother = useRef(() => latestOpenChange.current(false)).current;
  // Again when a hidden tree is shown with its keypad still open: the cleanup below ran as it was hidden.
  useLayoutEffect(() => { if (open) closeOpenPopover = closeForAnother; }, [open, closeForAnother]);
  useEffect(() => {
    if (!open) return;
    return () => {
      if (closeOpenPopover === closeForAnother) closeOpenPopover = null;
    };
  }, [open, closeForAnother]);
  // A line gone in the render of its press never commits `open`, so the cleanup above does not run for it.
  useEffect(() => () => {
    if (closeOpenPopover === closeForAnother) closeOpenPopover = null;
  }, [closeForAnother]);
  // Each press gives the focus back to the panel, so the next Enter is Done and not the key just pressed.
  const press = (name: string) => {
    focusPanel(panelRef);
    // Backspace edits the number a refused step kept; a digit starts a new one.
    // Decimals past the currency's or the quantity's places are kept, so the whole number is refused: dropped, a barcode after 12.5 would be 12.59.
    setEntry((now) => ({ buffer: typeDecimal(now.percent === undefined || name === 'backspace' ? now.buffer : '', name, places ? Infinity : 0) }));
    setError(null);
  };
  const quick = (key: number) => {
    focusPanel(panelRef);
    setEntry((now) => (now.percent === key ? { buffer: '' } : { buffer: '', percent: key }));
    setError(null);
  };
  // The typed digits go too, so the next digit starts a new number.
  const refuse = (message: string) => { focusPanel(panelRef); setEntry({ buffer: '' }); setError(message); };
  function apply() {
    if (typeof draft === 'string') {
      if (!closed.current) refuse(draft);
      return;
    }
    if (props.kind === 'count') return openChange(false);
    if (closed.current) return;
    if (draft === undefined || draft === value) return shut();
    let refused: string | null;
    closed.current = true;
    try {
      refused = props.onApply(draft);
    } finally { closed.current = false; }
    setError(refused);
    if (refused === null) shut();
    else focusPanel(panelRef);
  }
  // A cart step follows `value` immediately. A stock step holds its number while the store catches up.
  const step = (to: number) => {
    if (closed.current) return;
    if (typeof draft === 'string') return refuse(draft);
    focusPanel(panelRef);
    // Refused at once (a promise's refusal comes after this step has ended): + leaves the typed number and − takes one off it, still unsaved.
    // `percent` makes the next digit start a new number, as after a quick key.
    let refused: string | null = null;
    if (props.kind === 'count') void writeCount(props, to, (message) => { refused = message; });
    else setError(refused = props.onApply(to));
    setEntry(refused !== null && typeof draft === 'number' ? { buffer: String(Math.min(draft, to)), percent: 0 } : { buffer: '' });
  };
  const remove = () => {
    if (closed.current) return;
    discard.current = true;
    shut();
    onRemove?.();
  };
  const onKey = (key: string) => {
    if (key === 'Escape') { discard.current = true; session.current = null; shut(); }
    else if (count && key === 'ArrowUp') step(up);
    else if (count && key === 'ArrowDown' && !downDisabled) step(down);
    else if (/^[0-9]$/.test(key)) press(key);
    else if (key === 'Backspace') press('backspace');
    else if ((key === '.' || key === ',') && places) press('decimal');
  };
  const onScan = () => {
    if (closed.current) return;
    onKey('Escape');
    if (count) count.onRefused?.(saleErrorText(t, READ_AS_SCAN));
    else onCloseRefused?.(READ_AS_SCAN);
  };

  // Growing up, the stepper row comes last and still lands on the trigger (v2's GrowKeypad), its hairline above it.
  const cell = phone ? `h-12 w-14 items-center justify-center web:hover:bg-accent active:bg-accent ${insetFocus}` : stepCell;
  const box = 'overflow-hidden rounded-lg border border-border';
  const stepRow = (last: boolean) => steppers ? <View testID={`${kind}-popover-steppers`} className={phone ? `flex-row items-center ${box}` : cn('flex-row items-center border-border', last ? 'border-t' : 'border-b')}>
    {trash ? <Pressable testID="quantity-popover-remove" accessibilityRole="button" accessibilityLabel={t('pos_cart.remove_line')}
      onPress={remove} className={cell}><TrashIcon size={20} className="text-destructive" /></Pressable>
      : <Pressable testID={`${kind}-popover-step-down`} accessibilityRole="button" accessibilityLabel={t('pos_cart.quantity_decrease')}
        disabled={downDisabled} accessibilityState={{ disabled: downDisabled }} onPress={() => { if (!downDisabled) step(down); }}
        className={cn(cell, downDisabled && 'opacity-50')}><MinusIcon size={20} className="text-popover-foreground" /></Pressable>}
    {/* The quantity shows only between − and + (v2 line-quantity.jpg has no value line). */}
    <View testID={`${kind}-popover-qty`} className="h-12 min-w-0 flex-1 items-center justify-center overflow-hidden px-0">
      <Text testID={`${kind}-popover-qty-value`} numberOfLines={1}
        className={cn('max-w-full font-semibold tabular-nums text-popover-foreground', qtySize(text))}>{text}</Text>
    </View>
    <Pressable testID={`${kind}-popover-step-up`} accessibilityRole="button" accessibilityLabel={t('pos_cart.quantity_increase')}
      onPress={() => step(up)} className={cell}><PlusIcon size={20} className="text-popover-foreground" /></Pressable>
  </View> : null;
  // The price's value row lands the same way (v2's price keypad: the display row over the price's text).
  const valueRow = (last: boolean) => compact && price ? <View testID="price-popover-value-row"
    className={phone ? `min-h-11 items-end justify-center px-3 ${box}` : cn('h-12 items-end justify-center border-border px-1', last ? 'border-t' : 'border-b')}>
    <Text testID="price-popover-value" numberOfLines={1}
      className={`max-w-full ${phone ? 'text-xl' : 'text-base'} font-semibold tabular-nums text-popover-foreground`}>{text}</Text>
  </View> : null;

  const dialog = {
    'aria-label': title, 'aria-labelledby': undefined, 'aria-describedby': undefined,
    onEscapeKeyDown: () => { discard.current = true; },
  };
  const content = (grow?: string) =>
    <Panel testID={phone ? `${kind}-popover-panel` : undefined} panel={panelRef} overlay={overlayRef} onKey={onKey} onEnter={apply} onLeave={() => openChange(false)} active={open}
      onScan={onScan} grow={grow} className={compact ? (phone ? 'gap-2' : 'gap-0') : undefined}>
      {!compact ? <View className="items-end">
        {regular ? <Text accessibilityLabel={t('pos_cart.regular_price_amount', { amount: regular })} style={{ textDecorationLine: 'line-through' }}
          className="text-sm tabular-nums text-muted-foreground line-through">{regular}</Text> : null}
        {percent !== undefined ? <Text className="text-sm text-muted-foreground">{`${format(value)} −${percent}%`}</Text> : null}
        <Text testID={`${kind}-popover-value`} numberOfLines={1} className="max-w-full text-2xl font-semibold tabular-nums text-popover-foreground">
          {text}</Text>
      </View> : null}
      {grow === 'up' ? null : stepRow(false)}
      {grow === 'up' ? null : valueRow(false)}
      {keys.length ? <QuickDiscountKeys keys={keys} percent={percent} onPress={quick} flush={compact && !phone} sheet={compact && phone} /> : null}
      <Keypad testID={`${kind}-popover-keypad`} face={phone ? 'key' : 'cell'} flush={compact && !phone} rows={rows} onPress={press} />
      {error ? <Text accessibilityRole="alert" className={cn('text-destructive', compact && 'px-2 py-1')}>{saleErrorText(t, error)}</Text> : null}
      {actions?.length ? <View className={cn('flex-row flex-wrap gap-2', compact && 'p-2')}>
        {actions.map((action) => <Pressable key={action.id} testID={`${kind}-popover-action-${action.id}`}
          accessibilityRole="button" accessibilityLabel={t('pos_cart.line_action', { action: action.label, name: lineName })}
          onPress={() => { if (closed.current) return; shut(); action.onPress(); }} className={`${button} bg-card`}>
          <Text className={action.destructive ? 'text-destructive' : 'text-foreground'}>{action.label}</Text>
        </Pressable>)}
      </View> : null}
      {close && phone ? <Button testID={`${kind}-popover-done`} className="w-full" onPress={apply}>
        <ButtonText>{t('common.done')}</ButtonText>
      </Button> : close ? <View className="flex-row">
        <Pressable testID={`${kind}-popover-done`} accessibilityRole="button" accessibilityLabel={t('common.done')}
          onPress={apply} className={compact ? stepCell
            : 'min-h-11 flex-1 items-center justify-center rounded-md px-3 py-2 web:hover:bg-accent active:bg-accent'}>
          <CheckIcon size={20} className="text-primary" /></Pressable>
      </View> : <View className="flex-row gap-2">
        <Pressable testID={`${kind}-popover-apply`} accessibilityRole="button" onPress={apply} className={`${button} bg-primary`}>
          <Text className="font-semibold text-primary-foreground">{t('common.apply')}</Text></Pressable>
        <Pressable testID={`${kind}-popover-cancel`} accessibilityRole="button" onPress={shut} className={`${button} bg-card`}>
          <Text className="text-foreground">{t('common.cancel')}</Text></Pressable>
      </View>}
      {grow === 'up' ? stepRow(true) : null}
      {grow === 'up' ? valueRow(true) : null}
    </Panel>;

  return <Popover.Root open={open} onOpenChange={openChange}>
    {/* The price rests borderless as v2's quiet price cell and the quantity rests in v2's field box. */}
    {/* The Price cell grows to fit the price (minimum 64 px). The trigger's 4 px bleed reaches each edge of the cell. */}
    <Popover.Trigger testID={`${kind}-popover-trigger`} accessibilityLabel={kind === 'price' ? t('pos_cart.edit_price_of', { name: lineName }) : t('pos_cart.edit_quantity_of', { name: lineName })}
      disabled={count?.disabled} {...ignoreHeldEnterProps()}
      className={count ? cn('h-11 min-w-10 max-w-full items-start justify-center rounded-lg border border-border bg-card px-3 web:transition-colors web:hover:bg-accent active:bg-accent',
        count.disabled && 'opacity-50', count.className) : cn(price
        ? 'min-h-11 justify-center rounded-md px-1 web:transition-colors web:hover:bg-accent active:bg-accent -mx-1 self-stretch items-end'
        : 'h-11 min-w-9 max-w-11 items-center justify-center rounded-lg border border-border bg-card px-0 web:transition-colors web:hover:bg-accent active:bg-accent')}>
      <Text testID={`${kind}-popover-trigger-value`} numberOfLines={1}
        className={price
          ? cn('text-sm tabular-nums text-foreground', textClassName, 'max-w-full')
          : cn('tabular-nums text-foreground font-semibold text-center', qtySize(format(value)), textClassName, 'max-w-full')}>{format(value)}</Text>
    </Popover.Trigger>
    {mounted && phone ? <Popover.Portal forceMount>
      <SheetScrim sheet={sheet}>
        <Popover.Overlay {...SHEET_OVERLAY_PROPS} ref={overlayRef} testID={`${kind}-popover-overlay`} />
      </SheetScrim>
      <Popover.Content forceMount asChild disablePositioningStyle className={SHEET_PANEL_CLASS} testID={`${kind}-popover`} {...dialog}>
        <SheetPanel sheet={sheet} content="scroll">{content()}</SheetPanel>
      </Popover.Content>
    </Popover.Portal> : mounted ? <Popover.Portal forceMount>
      {/* Hidden from keyboard and screen readers as the menu overlays (#2178): RN-web drops accessibilityElementsHidden, so aria-hidden; focusable={false} for Android. */}
      <Popover.Overlay ref={overlayRef} testID={`${kind}-popover-overlay`} style={overlayStyle}
        tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
      {/* commit="close": v2's GrowKeypad, its first row landing on the trigger; the quantity centred on it, the price right-aligned. */}
      <GrowFrame active={compact}>{(frame) =>
      <Popover.Content forceMount testID={`${kind}-popover`} align={frame ? (price ? 'end' : 'center') : price ? 'end' : 'start'}
        side={frame?.grow === 'up' ? 'top' : 'bottom'} sideOffset={frame?.offset ?? 4} avoidCollisions={!frame}
        {...dialog}
        pointerEvents={open ? 'auto' : 'none'} className="z-50">
        <Animated.View testID={`${kind}-popover-panel`}
          className={compact ? cn('overflow-hidden rounded-lg border border-border bg-popover', price ? 'w-[194px]' : 'w-[146px]')
            : 'w-64 rounded-lg border border-border bg-popover p-4'}
          style={{ opacity: panel, transform: Platform.OS === 'web' ? [{ translateY: panel.interpolate({ inputRange: [0, 1], outputRange: [frame?.grow === 'up' ? 6 : -6, 0] }) }] : undefined }}
          pointerEvents={open ? 'auto' : 'none'}>
          {content(frame?.grow)}
        </Animated.View>
      </Popover.Content>}</GrowFrame>
    </Popover.Portal> : null}
  </Popover.Root>;
}

type Frame = ReturnType<typeof growFrame>;

/** v2's grow frame while `active`, else null (the popover's own placement), fixed by the first render of an open with trigger
 * and panel measured (the content is hidden before that); a panel resize (an error line) never moves it. */
export function GrowFrame({ active, children }: { active: boolean; children: (frame: Frame | null) => ReactNode }) {
  const { open, triggerPosition, contentLayout } = Popover.useRootContext();
  const [held, setHeld] = useState<{ trigger: object; frame: Frame } | null>(null);
  // Keyed on the trigger's measurement: a close by Done keeps the last one, so the press's fresh one refixes it.
  if (active && open && triggerPosition && contentLayout && held?.trigger !== triggerPosition) {
    const size = Dimensions.get(Platform.OS === 'web' ? 'window' : 'screen'); // as the popover primitive reads it
    setHeld({ trigger: triggerPosition, frame: growFrame({ top: triggerPosition.pageY, height: triggerPosition.height }, contentLayout.height, size.height) });
  }
  return <>{children(active ? held?.frame ?? growFrame(undefined, 0, 0) : null)}</>;
}

/** Web: the panel itself holds the focus, not a key, so Enter is Done (v2's GrowKeypad). */
function focusPanel(panel: RefObject<View | null>) {
  if (Platform.OS === 'web') (panel.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
}

interface PanelKeys {
  panel: RefObject<View | null>;
  overlay: RefObject<View | null>;
  active: boolean;
  grow?: string;
  /** Tab closes this keypad and commits its draft. */
  closesOnTab?: boolean;
  onKey: (key: string) => void;
  onScan: () => void;
  /** Enter with the focus on the panel or on nothing. */
  onEnter: () => void;
  /** The focus went to something outside the popover. */
  onLeave: () => void;
}

/** The open panel. Web: it takes the focus and gives it back on close, unless the focus left by itself; keys go to `onKey`. */
export function Panel({ testID, className, children, ...keys }: PanelKeys & { testID?: string; className?: string; children: ReactNode }) {
  useKeys(keys);
  return <View testID={testID} ref={keys.panel} tabIndex={-1} className={cn('gap-3 web:outline-none', className)}>{children}</View>;
}

let endBurst = () => {};
/** Keeps the rest of a scanner's burst from the trigger the focus went back to, until no key came for the settle time or a keypad opens. */
function swallowBurst(ofBurst: (event: KeyboardEvent) => boolean = () => true) {
  // In a test the timer can outlive the page, and `window` with it.
  const end = () => { clearTimeout(timer); if (typeof window !== 'undefined') window.removeEventListener('keydown', onBurstKey, true); };
  let timer = setTimeout(end, WEDGE_END_OF_SCAN_MS);
  function onBurstKey(event: KeyboardEvent) {
    clearTimeout(timer);
    timer = setTimeout(end, WEDGE_END_OF_SCAN_MS);
    if (!ofBurst(event)) return;
    event.preventDefault();
    event.stopPropagation();
  }
  window.addEventListener('keydown', onBurstKey, true);
  endBurst = end;
}

// Scanner keys average under the threshold. Half as much again allows one late key and uneven Bluetooth scanners.
// Eight keys in 252 ms is out of reach for fingers.
const SCAN_PACE = 1.5;

function useKeys({ panel, overlay, active, grow, ...handlers }: PanelKeys) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!active || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const owner = closeOpenPopover;
    const previous = document.activeElement as HTMLElement | null;
    const element = panel.current as unknown as HTMLElement | null;
    const content = element?.closest('[role="dialog"]');
    let left = false;
    focusPanel(panel);
    const takesKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return false;
      if ((event.ctrlKey || event.metaKey || event.altKey) && [...event.key].length === 1 && !event.getModifierState?.('AltGraph')) return false;
      // A focused control keeps its own Space and Enter.
      if ((event.key === ' ' || event.key === 'Enter') && ![element, document.body, document].includes(event.target as HTMLElement)) return false;
      // A held Enter (the one that opened the keypad) is no second press.
      return event.key !== 'Enter' || !event.repeat;
    };
    const queued = new Set<KeyboardEvent>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waiting = new Set<KeyboardEvent>();
    let keyTimer: ReturnType<typeof setTimeout> | undefined;
    const runKey = (key: string) => key === 'Enter' ? latest.current.onEnter() : latest.current.onKey(key);
    // Give React a task to render the late digit and each subsequent key before the next reads the draft.
    const nextKey = () => {
      const [event] = waiting;
      waiting.delete(event);
      if (waiting.size) keyTimer = setTimeout(nextKey, 0);
      if (!queued.delete(event) || event.defaultPrevented) runKey(event.key);
    };
    const defer = (event: KeyboardEvent) => {
      if (!waiting.size) keyTimer = setTimeout(nextKey, 0);
      waiting.add(event);
    };
    // Keep this set until close: a later digit can render before the late one.
    let late = false;
    const handOver = (source?: Event | 'timer') => {
      clearTimeout(timer);
      for (const event of queued) {
        if (event.key === 'Enter') continue;
        queued.delete(event);
        if (!event.defaultPrevented) continue;
        if (source === 'timer') late = true;
        if (waiting.size) defer(event);
        else runKey(event.key);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      queued.delete(event);
      if (waiting.delete(event) && !waiting.size) clearTimeout(keyTimer);
      if (!takesKey(event)) return;
      const { key } = event;
      const tab = key === 'Tab' && latest.current.closesOnTab;
      const readsDraft = key === 'Enter' || key === 'ArrowUp' || key === 'ArrowDown' || tab;
      const wait = key !== 'Escape' && (waiting.size || (late && readsDraft));
      // The focus goes back to the trigger with the key still down, and the browser would press it.
      if (key === 'Enter' || (tab && wait)) event.preventDefault();
      if (wait) defer(event);
      else runKey(key);
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Node;
      // The overlay closes by its own press.
      left = !content?.contains(target) && !(overlay.current as unknown as Node | null)?.contains(target);
      if (left) latest.current.onLeave();
    };
    // Listen on window so we also see the keys useBarcodeScanner stops there.
    endBurst();
    // Look up Date.now on each key in case a test replaced it after the keypad opened.
    const detector = createWedgeDetector({ getSettings: () => ({ ...wedgeRule(), prefix: '', suffix: '' }), onScan: () => {}, now: () => Date.now() });
    let marked = 0;
    const run: number[] = [];
    let typedAt = 0; // 0 after a key that types nothing
    const stop = () => {
      clearTimeout(timer);
      clearTimeout(keyTimer);
      waiting.clear();
      queued.clear();
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onScanKey, true);
      window.removeEventListener('pointerdown', handOver, true);
      detector.dispose();
    };
    const onScanKey = (event: KeyboardEvent) => {
      typedAt = event.key.length === 1 ? Date.now() : 0;
      const time = wedgeKeyTime(event);
      marked = detector.handleKey(event.key, time) ? marked + 1 : 0;
      if (!marked) run.length = 0;
      run.push(time);
      const { minChars, threshold } = wedgeRule();
      const n = minChars - 1, pace = SCAN_PACE * threshold;
      // Only the last n gaps count, so a scan can follow typing in the same run.
      const gaps = Math.min(marked, n);
      const elapsed = time - run[marked - gaps];
      if (marked >= n && elapsed < n * pace) {
        typedAt = 0;
        event.preventDefault();
        event.stopPropagation();
        stop();
        swallowBurst();
        latest.current.onScan();
        return;
      }
      const typed = marked > 0 && elapsed >= gaps * pace;
      if (!marked || typed) handOver();
      if ((!marked && !event.defaultPrevented) || !takesKey(event)) return;
      if (event.key === 'Enter' && typed) {
        queued.add(event);
        defer(event);
      } else if ([...event.key].length === 1) {
        queued.add(event);
        clearTimeout(timer);
        timer = setTimeout(() => handOver('timer'), typed ? 0 : WEDGE_END_OF_SCAN_MS);
      }
    };
    window.addEventListener('keydown', onScanKey, true);
    window.addEventListener('pointerdown', handOver, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      stop();
      if (left || (closeOpenPopover && closeOpenPopover !== owner)) return;
      if (Date.now() - typedAt < WEDGE_END_OF_SCAN_MS) swallowBurst((event) => detector.handleKey(event.key, wedgeKeyTime(event))); // closed by a scan's first keys, e.g. a refused digit
      previous?.focus?.();
    };
  }, [panel, overlay, active]);
  // Settling to grow up remounts the stepper row, which drops the focus of a key in it.
  useEffect(() => {
    if (!active || Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (!(panel.current as unknown as HTMLElement | null)?.contains(document.activeElement)) focusPanel(panel);
  }, [panel, active, grow]);
}
