// Port of WCPOS v2 `packages/components/src/keypad/index.tsx` (monorepo main), MIT, WCPOS.
import type { ComponentType } from 'react';
import { Pressable, Text, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { useIsPhone } from '../lib/use-is-phone';
import { useScale } from '../scale/scale-provider';
import type { SvgIconProps } from '../ui/icon/svg-icon';

// The panel's overflow-hidden clips an outset ring, so compact cells draw it inset.
const insetFocus = 'web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring';

export interface KeypadKey {
  /** What a press reports: a digit, `decimal`, `backspace`, or the caller's own key. */
  name: string;
  /** The accessible name: the digit, or the caller's own ("Delete last digit"). */
  label: string;
  /** The key's text when it is not its label (`C`, named "Clear amount"). */
  text?: string;
  /** Drawn in place of the text (v2's `icon` key, e.g. backspace); `label` stays its accessible name. */
  icon?: ComponentType<SvgIconProps>;
  /** The cells the key takes in its row (default 1). */
  span?: number;
  /** A key that is on or off: drawn lit and announced as pressed while true. Absent: a plain key. */
  selected?: boolean;
}

export interface KeypadProps {
  rows: readonly (readonly KeypadKey[])[];
  onPress: (name: string) => void;
  /** A key is `<testID>-key-<name>`. */
  testID?: string;
  className?: string;
  /** `key` (default) is a filled key for a page surface; `cell` is unfilled, lit under the pointer, for a keypad inside a panel (v2's two faces). */
  face?: 'key' | 'cell';
  /** `tile` (default) draws each filled key at the scale's tile height (44 px on a phone).
   * `shrink` starts at 44 px and grows into the column's free height up to the tile height. `cell` and `flush` keypads ignore it. */
  fit?: 'tile' | 'shrink';
  /** Cells sit edge to edge: no gap between rows or keys, each key 48 px tall with no padding (v2's compact quantity keypad). */
  flush?: boolean;
}

/** v2's DIGIT_ROWS: 123 / 456 / 789; the caller adds its own last row. */
export const DIGIT_ROWS: KeypadKey[][] = ['123', '456', '789'].map((row) => [...row].map((digit) => ({ name: digit, label: digit })));

/** Rows of keys with no display or value, as v2's Keypad: the caller owns the entry. */
export function Keypad({ rows, onPress, testID, className, face = 'key', fit = 'tile', flush }: KeypadProps) {
  const phone = useIsPhone();
  const { variables } = useScale();
  const cell = face === 'cell';
  const shrink = fit === 'shrink' && !cell && !flush;
  // Use numeric sizes because scale.css is opt-in.
  const tile = variables['--spacing-tile'];
  const gap = 2 * variables['--spacing'];
  const height = flush || cell || phone || shrink ? undefined : tile;
  const ink = cell ? 'text-popover-foreground' : 'text-foreground';
  return <View testID={testID} className={cn(flush ? 'gap-0' : 'gap-2', shrink && 'grow', className)}
    style={shrink ? { maxHeight: rows.length * tile + (rows.length - 1) * gap } : undefined}>
    {/* With maxHeight, Yoga measures flex-1 rows (basis 0) as zero height, so the next control overlaps the keys. */}
    {rows.map((row, index) => <View key={index} className={cn(flush ? 'flex-row' : 'flex-row gap-2', shrink && 'min-h-11 grow')}>
      {row.map(({ name, label, text, icon: Icon, span, selected }) => <Pressable key={name} testID={testID && `${testID}-key-${name}`} accessibilityRole="button"
        accessibilityLabel={label} onPress={() => onPress(name)}
        // react-native-web does not render accessibilityState.selected.
        accessibilityState={selected === undefined ? undefined : { selected }} aria-pressed={selected}
        style={height === undefined ? { flex: span ?? 1 } : { flex: span ?? 1, height }}
        className={cn(flush ? 'h-12 items-center justify-center' : 'min-h-11 items-center justify-center px-4 py-2',
          cell ? 'rounded-md web:hover:bg-accent active:bg-accent' : 'rounded-lg bg-muted active:opacity-70',
          selected && 'bg-primary web:hover:bg-primary active:bg-primary', flush && insetFocus)}>
        {Icon ? <Icon size={18} className={ink} />
          : <Text className={cn(cell ? 'text-lg font-semibold text-popover-foreground' : 'text-xl font-semibold text-foreground', selected && 'text-primary-foreground')}>{text ?? label}</Text>}
      </Pressable>)}
    </View>)}
  </View>;
}
