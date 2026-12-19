import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler world (MIT), tabler-icons 1.2.42, WCPOS v2's `globe`.
export const GlobeIcon = createSvgIcon('GlobeIcon', () => (
  <>
    <Path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m.6-3h16.8M3.6 15h16.8" />
    <Path d="M11.5 3a17 17 0 0 0 0 18m1-18a17 17 0 0 1 0 18" />
  </>
), 'globe');
