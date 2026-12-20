import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler arrow-up (MIT), as WCPOS v2's tabler `arrowUp` glyph.
export const ArrowUpIcon = createSvgIcon('ArrowUpIcon', () => <Path d="M12 5v14m6-8-6-6m-6 6 6-6" />, 'arrowUp');
