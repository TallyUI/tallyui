// WAI-ARIA radiogroup keys as in v2's SegmentedControl (monorepo packages/components/src/segmented-control/index.tsx),
// first used by the Sales hero chart toggle (#2626).
// Roving tabIndex applies only on web with the key handler. On native each radio keeps its own focus stop (VIEW-TOGGLE-NATIVE-KEYS).
import type { RefObject } from 'react';
import { Platform, type View } from 'react-native';
import { spacePressProps } from './space-press';

export function radioRovingProps<T extends string>(args: {
  options: readonly T[];
  option: T;
  selected: T;
  choose: (next: T) => void;
  refs: Record<T, RefObject<View | null>>;
}): { tabIndex?: 0 | -1; onKeyDown?: (event: KeyboardEvent) => void } {
  if (Platform.OS !== 'web') return {};
  const { options, option, selected, choose, refs } = args;
  const tabIndex = option === selected ? 0 : -1;
  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(key)) {
      return spacePressProps(() => choose(option)).onKeyDown?.(event);
    }
    event.preventDefault();
    const i = options.indexOf(option);
    const n = options.length;
    const index = key === 'Home' ? 0 : key === 'End' ? n - 1
      : key === 'ArrowRight' || key === 'ArrowDown' ? (i + 1) % n : (i - 1 + n) % n;
    const target = options[index];
    choose(target);
    refs[target].current?.focus();
  };
  return { tabIndex, onKeyDown };
}
