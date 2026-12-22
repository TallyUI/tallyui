import { Platform } from 'react-native';

type EnterKeyEvent = { key: string; repeat: boolean; preventDefault: () => void };

// Web buttons click on each Enter keydown. A held key must not count as a second confirmation.
export function ignoreHeldEnterProps(): { onKeyDown?: (event: EnterKeyEvent) => void } {
  if (Platform.OS !== 'web') return {};
  return {
    onKeyDown: (event) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
    },
  };
}
