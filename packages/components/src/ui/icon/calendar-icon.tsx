import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

export const CalendarIcon = createSvgIcon('CalendarIcon', () => (
  <>
    <Path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    <Path d="M16 3v4" />
    <Path d="M8 3v4" />
    <Path d="M4 11h16" />
  </>
), 'calendar');
