import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler backspace (MIT), tabler-icons 1.2.42; WCPOS v2's `backspace` (the keypad delete key).
export const BackspaceIcon = createSvgIcon('BackspaceIcon', () => (
  <Path d="M20 6a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5-5a1.5 1.5 0 0 1 0-2l5-5zm-8 4l4 4m0-4l-4 4" />
), 'backspace');
