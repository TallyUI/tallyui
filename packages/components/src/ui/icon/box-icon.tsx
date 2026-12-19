import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler box (MIT), tabler-icons via Iconify; WCPOS v2's `product` (its cart menu's Add Miscellaneous Product row).
export const BoxIcon = createSvgIcon('BoxIcon', () => (
  <Path d="m12 3l8 4.5v9L12 21l-8-4.5v-9zm0 9l8-4.5M12 12v9m0-9L4 7.5" />
), 'product');
