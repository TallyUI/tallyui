import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler refresh (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `refresh` (its SyncButton).
export const RefreshIcon = createSvgIcon('RefreshIcon', () => (
  <Path d="M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4m-4 4a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4" />
), 'refresh');
