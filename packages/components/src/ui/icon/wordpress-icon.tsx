import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler brand-wordpress (MIT), tabler-icons 1.2.42, WCPOS v2's `wordpress`.
export const WordpressIcon = createSvgIcon('WordpressIcon', () => (
  <>
    <Path d="M9.5 9h3M4 9h2.5M11 9l3 11l4-9M5.5 9L9 20l3-7m6-2c.177-.528 1-1.364 1-2.5c0-1.78-.776-2.5-1.875-2.5C16.227 6 16 6.812 16 7.429c0 1.83 2 2.058 2 3.571" />
    <Path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0" />
  </>
), 'wordpress');
