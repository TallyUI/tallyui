import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useControllableState } from '@tallyui/primitives';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../ui/dialog';
import { Text } from '../../ui/text';
import type { ShortcutId } from './chords';
import { chordKeycaps, isMacPlatform } from './format-chord';
import { useRunShortcut, useShortcut, useShortcuts } from './shortcut-provider';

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

export function ShortcutHelpSheet(props: ShortcutHelpSheetProps) {
  return Platform.OS === 'web' ? <WebShortcutHelpSheet {...props} /> : null;
}

function WebShortcutHelpSheet({ open: prop, onOpenChange, title = 'Keyboard shortcuts', mac = isMacPlatform(), testID = 'shortcut-help-sheet' }: ShortcutHelpSheetProps) {
  const [open = false, setOpen] = useControllableState({ prop, defaultProp: false, onChange: onOpenChange });
  useShortcut('shortcuts.help', () => setOpen(true));
  const rows = useShortcuts();
  const run = useRunShortcut();
  const [pendingId, setPendingId] = useState<ShortcutId | null>(null);
  useEffect(() => {
    if (!open && pendingId !== null) {
      run(pendingId);
      setPendingId(null);
    }
  }, [open, pendingId, run]);

  if (!open) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent testID={testID}>
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {rows.map(({ id, label, chord, available }) => {
          if (chord === null) return null;
          const disabled = !available || id === 'shortcuts.help';
          const tone = disabled ? 'text-muted-foreground' : 'text-foreground';
          return (
            <Pressable key={id} role="button" testID={`${testID}-${id}`} disabled={disabled} aria-disabled={disabled || undefined}
              className="flex-row items-center justify-between" onPress={() => { setPendingId(id); setOpen(false); }}>
              <Text className={tone}>{label}</Text>
              <View className="flex-row gap-1">{chordKeycaps(chord, mac).map(key => (
                <Text key={key} className={`rounded border border-border px-1.5 text-xs ${tone}`}>{key}</Text>
              ))}</View>
            </Pressable>
          );
        })}
      </DialogContent>
    </Dialog>
  );
}
