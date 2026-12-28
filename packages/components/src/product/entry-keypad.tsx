import { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Popover } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { decimalRows, typeDecimal } from '../input/decimal-entry';
import { Keypad } from '../input/keypad';
import { ignoreHeldEnterProps } from '../lib/held-enter';
import { GrowFrame, Panel, takeKeypad } from '../sale/line-popover';
import { useShortcutBlock } from '../shell/shortcuts';
import { Button } from '../ui/button';
import { POPOVER_MOTION, useOverlayMotion } from '../ui/dialog/motion';
import { CheckIcon } from '../ui/icon/check-icon';
import { MinusIcon } from '../ui/icon/minus-icon';
import { PlusIcon } from '../ui/icon/plus-icon';
import { SHEET_OVERLAY_PROPS, SHEET_PANEL_CLASS, SheetPanel, SheetScrim, useSheet } from '../ui/sheet';
import { Text as ButtonText } from '../ui/text';

export interface EntryKeypadProps {
  /** A price shows the text alone, while a count adds − and + steps. */
  kind: 'count' | 'price';
  /** Test ID of the trigger and prefix for the keypad's test IDs. */
  testID: string;
  /** Field name for the accessible labels of the trigger and dialog. */
  label: string;
  /** The host owns the typed text. Replacing it during entry, e.g. after a store read, starts a new number on the next digit. */
  text: string;
  /** What the cell shows when closed. */
  rest: string;
  /** Number of decimal places. Use 0 for no decimal key. */
  places: number;
  /** Decimal separator in `text`, defaulting to a point (`.`). */
  separator?: string;
  /** Disable − and + while the stored count is unknown. Typing still works. */
  busy: boolean;
  /** Runs before the keypad opens so the host can start reading the product. */
  onOpen: () => void;
  /** Accept each new text by returning true. Returning false closes the keypad and discards the edit. */
  onText: (next: string) => boolean;
  /** Write the text now if false. If true, discard it after Escape, a refused key or a scan. */
  onClose: (discard: boolean) => void;
  /** Runs after `onClose(true)` for a barcode scan so the host can tell the cashier. */
  onScan?: () => void;
  /** Classes for the cell trigger. */
  className?: string;
  /** Classes for the text in the closed cell. */
  textClassName?: string;
}

const insetFocus = 'web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring';
const stepCell = `h-12 flex-1 items-center justify-center px-0 web:hover:bg-accent active:bg-accent ${insetFocus}`;
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

function countOf(text: string) {
  return text === '' || (/^-?\d+$/.test(text) && Number.isSafeInteger(Number(text))) ? Number(text) : undefined;
}

/** The cell owns the text, including any store answer that arrives while this keypad is open. */
export function EntryKeypad({ kind, testID, label, text, rest, places, separator = '.', busy,
  onOpen, onText, onClose, onScan, className, textClassName }: EntryKeypadProps) {
  const t = useT();
  const price = kind === 'price';
  const [open, setOpen] = useState(false);
  useShortcutBlock(open);
  const sheet = useSheet(open);
  const { phone } = sheet;
  const { mounted: anchored, panel } = useOverlayMotion(open && !phone, true, POPOVER_MOTION);
  const lastPhone = useRef(phone);
  useLayoutEffect(() => { if (open) lastPhone.current = phone; }, [open, phone]);
  const mounted = open || (phone === lastPhone.current && (phone ? sheet.mounted : anchored));
  const panelRef = useRef<View>(null);
  const overlayRef = useRef<View>(null);
  const closed = useRef(true);
  const latest = useRef(text);
  // '' starts a new number with the next key. null continues the text.
  const prefix = useRef<string | null>('');
  useLayoutEffect(() => {
    if (text !== latest.current) {
      latest.current = text;
      prefix.current = '';
    }
  }, [text]);

  function close(discard = false) {
    if (closed.current) return;
    closed.current = true;
    setOpen(false);
    onClose(discard);
  }
  const latestClose = useRef(close);
  latestClose.current = close;
  const closeForAnother = useRef(() => latestClose.current()).current;
  const release = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    if (open) {
      closed.current = false;
      release.current = takeKeypad(closeForAnother);
    }
    return () => { closed.current = true; release.current?.(); };
  }, [open, closeForAnother]);
  function openChange(next: boolean) {
    if (!next) return close();
    release.current = takeKeypad(closeForAnother);
    latest.current = text;
    prefix.current = '';
    closed.current = false;
    onOpen();
    setOpen(true);
  }

  function enter(next: string, start: string | null) {
    if (closed.current) return;
    (panelRef.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    if (!onText(next)) return close(true);
    latest.current = next;
    prefix.current = start;
  }
  function press(key: string) {
    const buffer = key === 'backspace' ? latest.current : prefix.current ?? latest.current;
    // typeDecimal would start an empty entry with '0.', a price of zero the cashier never typed.
    enter(key === 'decimal' && !buffer ? separator : typeDecimal(buffer, key, key === 'decimal' ? places : Infinity, separator), null);
  }
  function step(delta: number) {
    const count = countOf(latest.current);
    if (busy || count === undefined || (delta < 0 && count <= 0)) return;
    enter(String(count + delta), '');
  }
  function onKey(key: string) {
    const fresh = prefix.current !== null;
    const buffer = prefix.current ?? latest.current;
    if (key === 'Escape') close(true);
    // Closing gives the focus back to the trigger, and the browser's own Tab moves on from there.
    else if (key === 'Tab') close();
    else if (!price && key === 'ArrowUp') step(1);
    else if (!price && key === 'ArrowDown') step(-1);
    else if (key === 'Backspace') press('backspace');
    else if (key === ' ' && (fresh || !buffer)) return;
    else if ([...key].length === 1) enter(buffer === '0' && /^[0-9]$/.test(key) ? key : buffer + key, null);
  }

  const count = countOf(text);
  const upDisabled = busy || count === undefined;
  const downDisabled = upDisabled || count <= 0;
  const cell = phone ? `h-12 w-14 items-center justify-center web:hover:bg-accent active:bg-accent ${insetFocus}` : stepCell;
  const box = 'overflow-hidden rounded-lg border border-border';
  const row = (last: boolean) => price ? <View
    className={phone ? `min-h-11 items-end justify-center px-3 ${box}` : cn('h-12 items-end justify-center border-border px-1', last ? 'border-t' : 'border-b')}>
    <Text testID={`${testID}-value`} numberOfLines={1}
      className={`max-w-full ${phone ? 'text-xl' : 'text-base'} font-semibold tabular-nums text-popover-foreground`}>{text}</Text>
  </View> : <View className={phone ? `flex-row items-center ${box}` : cn('flex-row items-center border-border', last ? 'border-t' : 'border-b')}>
    <Pressable testID={`${testID}-step-down`} accessibilityRole="button" accessibilityLabel={t('pos_cart.quantity_decrease')}
      disabled={downDisabled} accessibilityState={{ disabled: downDisabled }} onPress={() => step(-1)}
      className={cn(cell, downDisabled && 'opacity-50')}><MinusIcon size={20} className="text-popover-foreground" /></Pressable>
    <View className="h-12 min-w-0 flex-1 items-center justify-center overflow-hidden px-0">
      <Text testID={`${testID}-value`} numberOfLines={1}
        className={cn('max-w-full font-semibold tabular-nums text-popover-foreground', text.length <= 5 ? 'text-base' : 'text-xs')}>{text}</Text>
    </View>
    <Pressable testID={`${testID}-step-up`} accessibilityRole="button" accessibilityLabel={t('pos_cart.quantity_increase')}
      disabled={upDisabled} accessibilityState={{ disabled: upDisabled }} onPress={() => step(1)}
      className={cn(cell, upDisabled && 'opacity-50')}><PlusIcon size={20} className="text-popover-foreground" /></Pressable>
  </View>;
  const dialog = {
    'aria-label': label, 'aria-labelledby': undefined, 'aria-describedby': undefined,
    onEscapeKeyDown: () => close(true),
  };
  const content = (grow?: string) =>
    <Panel testID={phone ? `${testID}-panel` : undefined} panel={panelRef} overlay={overlayRef} onKey={onKey}
      onScan={() => { if (!closed.current) { close(true); onScan?.(); } }}
      onEnter={close} onLeave={close} active={open} grow={grow} className={phone ? 'gap-2' : 'gap-0'}>
      {grow === 'up' ? null : row(false)}
      <Keypad testID={`${testID}-keypad`} face={phone ? 'key' : 'cell'} flush={!phone} rows={decimalRows(t, places, separator)} onPress={press} />
      {phone ? <Button testID={`${testID}-done`} className="w-full" onPress={() => close()}>
        <ButtonText>{t('common.done')}</ButtonText>
      </Button> : <View className="flex-row">
        <Pressable testID={`${testID}-done`} accessibilityRole="button" accessibilityLabel={t('common.done')}
          onPress={() => close()} className={stepCell}><CheckIcon size={20} className="text-primary" /></Pressable>
      </View>}
      {grow === 'up' ? row(true) : null}
    </Panel>;

  return <Popover.Root open={open} onOpenChange={openChange}>
    <Popover.Trigger testID={testID} accessibilityLabel={t('product_edit.keypad_trigger', { field: label, value: rest })}
      {...ignoreHeldEnterProps()} className={cn(price
        ? 'min-h-11 justify-center rounded-md px-1 web:transition-colors web:hover:bg-accent active:bg-accent -mx-1 self-stretch items-end'
        : 'h-11 min-w-10 max-w-full items-start justify-center rounded-lg border border-border bg-card px-3 web:transition-colors web:hover:bg-accent active:bg-accent',
        className)}>
      <Text numberOfLines={1} className={cn('tabular-nums text-foreground max-w-full', price ? 'text-sm' : 'font-semibold text-center',
        !price && (rest.length <= 5 ? 'text-base' : 'text-xs'), textClassName)}>{rest}</Text>
    </Popover.Trigger>
    {mounted && phone ? <Popover.Portal forceMount>
      <SheetScrim sheet={sheet}>
        <Popover.Overlay {...SHEET_OVERLAY_PROPS} ref={overlayRef} testID={`${testID}-overlay`} />
      </SheetScrim>
      <Popover.Content forceMount asChild disablePositioningStyle className={SHEET_PANEL_CLASS} testID={`${testID}-dialog`} {...dialog}>
        <SheetPanel sheet={sheet} content="scroll">{content()}</SheetPanel>
      </Popover.Content>
    </Popover.Portal> : mounted ? <Popover.Portal forceMount>
      <Popover.Overlay ref={overlayRef} testID={`${testID}-overlay`} style={overlayStyle}
        tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
      <GrowFrame active>{(frame) =>
        <Popover.Content forceMount testID={`${testID}-dialog`} align={price ? 'end' : 'center'}
          side={frame?.grow === 'up' ? 'top' : 'bottom'} sideOffset={frame?.offset ?? 4} avoidCollisions={!frame}
          {...dialog} pointerEvents={open ? 'auto' : 'none'} className="z-50">
          <Animated.View testID={`${testID}-panel`}
            className={cn('overflow-hidden rounded-lg border border-border bg-popover', price ? 'w-[194px]' : 'w-[146px]')}
            style={{ opacity: panel, transform: [{ translateY: panel.interpolate({ inputRange: [0, 1], outputRange: [frame?.grow === 'up' ? 6 : -6, 0] }) }] }}
            pointerEvents={open ? 'auto' : 'none'}>
            {content(frame?.grow)}
          </Animated.View>
        </Popover.Content>}</GrowFrame>
    </Popover.Portal> : null}
  </Popover.Root>;
}
