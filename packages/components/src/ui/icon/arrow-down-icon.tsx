import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler arrow-down (MIT), as WCPOS v2's tabler `arrowDown` glyph.
export const ArrowDownIcon = createSvgIcon('ArrowDownIcon', () => <Path d="M12 5v14m6-6-6 6m-6-6 6 6" />, 'arrowDown');
