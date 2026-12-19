import { Platform, useWindowDimensions } from 'react-native';

const WIDE_MIN_WIDTH = 768; // v2's device.ts
const WIDE_MIN_HEIGHT = 480; // v2's device.ts

/** v2's useIsPhone (monorepo 22547bb05 lib/device.ts, v2 #3275). An on-screen keyboard shrinks RN-web's visual viewport height while the layout viewport stays the same. */
export function useIsPhone(): boolean {
  const { width, height: windowHeight } = useWindowDimensions();
  const web = Platform.OS === 'web' && typeof window !== 'undefined';
  const height = web ? window.innerHeight : windowHeight;
  return width < WIDE_MIN_WIDTH || height < WIDE_MIN_HEIGHT;
}
