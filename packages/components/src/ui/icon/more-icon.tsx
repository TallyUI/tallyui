import { Circle } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Vertical dots, as WCPOS v2's `more` glyph (Tabler dots-vertical, MIT).
export const MoreIcon = createSvgIcon('MoreIcon', () => (
  <>
    <Circle cx="12" cy="5" r="1" />
    <Circle cx="12" cy="12" r="1" />
    <Circle cx="12" cy="19" r="1" />
  </>
), 'more');
