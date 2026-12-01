import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler activity-heartbeat (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `health` nav icon.
export const ActivityHeartbeatIcon = createSvgIcon('ActivityHeartbeatIcon', () => (
  <Path d="M3 12h4.5L9 6l4 12l2-9l1.5 3H21" />
), 'health');
