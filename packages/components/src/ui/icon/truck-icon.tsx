import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler truck (MIT), tabler-icons via Iconify; WCPOS v2's `shipping` (its cart menu's Add Shipping row).
export const TruckIcon = createSvgIcon('TruckIcon', () => (
  <>
    <Path d="M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0m10 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0" />
    <Path d="M5 17H3V6a1 1 0 0 1 1-1h9v12m-4 0h6m4 0h2v-6h-8m0-5h5l3 5" />
  </>
), 'shipping');
