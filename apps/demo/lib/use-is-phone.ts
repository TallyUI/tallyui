import { Platform, useWindowDimensions } from 'react-native';

const WIDE_MIN_WIDTH = 768; // v2's device.ts
const WIDE_MIN_HEIGHT = 480; // v2's device.ts

// Mirrors packages/components/src/lib/use-is-phone.ts (v2's device.ts) because @tallyui/components does not export it.
export function useIsPhone(): boolean {
  const { width, height: windowHeight } = useWindowDimensions();
  const web = Platform.OS === 'web' && typeof window !== 'undefined';
  const height = web ? window.innerHeight : windowHeight;
  return width < WIDE_MIN_WIDTH || height < WIDE_MIN_HEIGHT;
}
