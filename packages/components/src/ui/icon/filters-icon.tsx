import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler adjustments-horizontal (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `filters` (its cart and screen settings trigger).
export const FiltersIcon = createSvgIcon('FiltersIcon', () => (
  <Path d="M12 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 6h8m4 0h4M6 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0m-2 0h2m4 0h10m-5 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 18h11m4 0h1" />
), 'filters');
