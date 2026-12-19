import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler coin (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `currency` (the product filter On Sale pill).
export const CurrencyIcon = createSvgIcon('CurrencyIcon', () => (
  <Path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M14.8 9A2 2 0 0 0 13 8h-2a2 2 0 1 0 0 4h2a2 2 0 1 1 0 4h-2a2 2 0 0 1-1.8-1M12 7v10" />
), 'currency');
