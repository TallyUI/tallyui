import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

/** Crescent moon for the Dark theme (v2 tabler moon). */
export const MoonIcon = createSvgIcon('MoonIcon', () => (
  <Path d="M12 3h.393a7.5 7.5 0 0 0 7.92 12.446A9 9 0 1 1 12 2.992z" />
), 'moon');
