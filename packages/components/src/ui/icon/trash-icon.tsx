import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Lucide trash-2 (ISC)
export const TrashIcon = createSvgIcon('TrashIcon', () => (
  <>
    <Path d="M3 6h18" />
    <Path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
    <Path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    <Path d="M10 11v6" />
    <Path d="M14 11v6" />
  </>
), 'trash');
