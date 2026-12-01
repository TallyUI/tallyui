import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Lucide pencil (ISC)
export const PencilIcon = createSvgIcon('PencilIcon', () => (
  <>
    <Path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
    <Path d="m15 5 4 4" />
  </>
), 'edit');
