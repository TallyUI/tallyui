import { Platform, Pressable } from 'react-native';
import { cn } from '@tallyui/theme';
import { Text } from '../ui/text';

/** WCPOS v2's Chip (packages/components/src/chip/index.tsx) as used in variations-popover/buttons.tsx.
 * Dimming changes only opacity so the label stays readable. The disabled state carries the reason.
 */
export function OptionChip({ label, on, dimmed = false, disabled = false, onPress, testID }: {
  label: string; on: boolean; dimmed?: boolean; disabled?: boolean; onPress: () => void; testID: string;
}) {
  // As v2's Chip: a button's toggle state on the web is aria-pressed (aria-selected is not allowed on a button); native announces it as selected.
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: on, disabled }}
      {...(Platform.OS === 'web' ? { 'aria-pressed': on } : { 'aria-selected': on })}
      disabled={disabled} onPress={onPress}
      className={cn('h-ctl max-w-full flex-row items-center self-start rounded-full border px-3',
        on ? 'border-selected bg-selected' : 'border-border bg-card', (dimmed || disabled) && 'opacity-45')}>
      <Text numberOfLines={1} className={cn('shrink text-base font-normal',
        on ? 'text-selected-foreground' : 'text-foreground')}>{label}</Text>
    </Pressable>
  );
}
