import { Circle, Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

export const UserStarIcon = createSvgIcon('UserStarIcon', () => (
  <>
    <Circle cx={10} cy={8} r={4} />
    <Path d="M3 21a7 7 0 0 1 9.5-6.6" />
    <Path d="M17.5 13.9l.88 2.39 2.54.1-1.99 1.57.69 2.45-2.12-1.41-2.12 1.41.69-2.45-1.99-1.57 2.54-.1z" />
  </>
), 'cashier');
