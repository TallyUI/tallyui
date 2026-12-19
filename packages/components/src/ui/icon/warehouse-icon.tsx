import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler building-warehouse (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `warehouse` (the product filter In Stock pill).
export const WarehouseIcon = createSvgIcon('WarehouseIcon', () => (
  <Path d="M3 21V8l9-4l9 4v13M13 13h4v8H7v-6h6M13 21v-9a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v3" />
), 'warehouse');
