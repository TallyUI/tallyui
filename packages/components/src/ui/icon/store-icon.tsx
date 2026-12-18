import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler building-store (MIT), tabler-icons 1.2.42; WCPOS v2's `store` (the Orders store pill).
export const StoreIcon = createSvgIcon('StoreIcon', () => (
  <Path d="M3 21h18M3 7v1a3 3 0 0 0 6 0V7m0 1a3 3 0 0 0 6 0V7m0 1a3 3 0 0 0 6 0V7H3l2-4h14l2 4M5 21V10.85M19 21V10.85M9 21v-4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v4" />
), 'store');
