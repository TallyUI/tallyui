import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useControllableState } from '@tallyui/primitives';
import { useT } from '../../i18n';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '../../ui/dialog';
import { Text } from '../../ui/text';
import type { BuiltInShortcutId, ShortcutId } from './chords';
import { chordKeycaps, isMacPlatform } from './format-chord';
import { useRunShortcut, useShortcut, useShortcuts } from './shortcut-provider';

const LABEL_KEY: Record<BuiltInShortcutId, string> = {
  'sale.search': 'shortcut_help.label_sale_search',
  'sale.checkout': 'shortcut_help.label_sale_checkout',
  'cart.new': 'shortcut_help.label_cart_new',
  'cart.prev': 'shortcut_help.label_cart_prev',
  'cart.next': 'shortcut_help.label_cart_next',
  'cart.discount': 'shortcut_help.label_cart_discount',
  'cart.void': 'shortcut_help.label_cart_void',
  'shortcuts.help': 'shortcut_help.label_shortcuts_help',
};

export interface ShortcutHelpSheetProps {
  /** Controls whether the sheet is open; omit for internal state. */
  open?: boolean;
  /** Called when the sheet requests a change in visibility. */
  onOpenChange?: (open: boolean) => void;
  /** Dialog heading; defaults to Keyboard shortcuts. */
  title?: string;
  /** Use Mac modifier symbols; defaults to platform detection. */
  mac?: boolean;
  /** Dialog test ID and row ID prefix; defaults to shortcut-help-sheet. */
  testID?: string;
}

/** WCPOS v2's keyboard-shortcuts help sheet, opened with Alt+/ (`shortcuts.help`); renders nothing on native. */
export function ShortcutHelpSheet(props: ShortcutHelpSheetProps) {
  return Platform.OS === 'web' ? <WebShortcutHelpSheet {...props} /> : null;
}

function WebShortcutHelpSheet({ open: prop, onOpenChange, title, mac = isMacPlatform(), testID = 'shortcut-help-sheet' }: ShortcutHelpSheetProps) {
  const t = useT();
  const [open = false, setOpen] = useControllableState({ prop, defaultProp: false, onChange: onOpenChange });
  useShortcut('shortcuts.help', () => setOpen(true));
  const live = useShortcuts();
  // The sheet's own DialogContent blocks every chord, so the rows keep the listing from the render in which it opened.
  const [rows, setRows] = useState(live);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setRows(live);
  }
  const run = useRunShortcut();
  const [pending, setPending] = useState<{ id: ShortcutId; closed: boolean } | null>(null);
  // After the close commit the sheet's block is released, but PortalHost drops the portaled sheet one commit later,
  // so wait that commit too. run() still refuses while another overlay blocks.
  // A pending action survives only when the close lands in the same commit as the press; a refused close drops it.
  useEffect(() => {
    if (open && pending !== null) return setPending(null);
    if (open || pending === null) return;
    if (!pending.closed) return setPending({ id: pending.id, closed: true });
    run(pending.id);
    setPending(null);
  }, [open, pending, run]);

  if (!open) return null;
  const keyNames = {
    Alt: t('shortcut_help.key_alt'), Ctrl: t('shortcut_help.key_ctrl'),
    Shift: t('shortcut_help.key_shift'), Meta: t('shortcut_help.key_meta'),
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent testID={testID}>
        <DialogHeader><DialogTitle>{title ?? t('shortcut_help.title')}</DialogTitle></DialogHeader>
        <DialogBody testID={`${testID}-body`}>{rows.map(({ id, label, chord, available }) => {
          if (chord === null) return null;
          const disabled = !available || id === 'shortcuts.help';
          const tone = disabled ? 'text-muted-foreground' : 'text-foreground';
          return (
            <Pressable key={id} role="button" testID={`${testID}-${id}`} disabled={disabled} aria-disabled={disabled}
              className="flex-row items-center justify-between gap-4 py-1" onPress={() => { setPending({ id, closed: false }); setOpen(false); }}>
              <Text className={tone}>{Object.hasOwn(LABEL_KEY, id) ? t(LABEL_KEY[id as BuiltInShortcutId]) : label}</Text>
              <View className="flex-row gap-1">{chordKeycaps(chord, mac, keyNames).map((key, index) => (
                <Text key={index} className={`rounded border border-border px-1.5 text-xs ${tone}`}>{key}</Text>
              ))}</View>
            </Pressable>
          );
        })}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}
