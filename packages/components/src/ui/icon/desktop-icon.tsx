import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

/** Monitor for the System theme (v2 tabler device-desktop). */
export const DesktopIcon = createSvgIcon('DesktopIcon', () => (
  <Path d="M3 5a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm4 15h10m-8-4v4m6-4v4" />
), 'desktop');
