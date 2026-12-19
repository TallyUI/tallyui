import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler help-circle (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's tabler `help` glyph.
export const HelpIcon = createSvgIcon('HelpIcon', () => (
  <>
    <Path d="M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0m9 4v.01" />
    <Path d="M12 13a2 2 0 0 0 .914-3.782 1.98 1.98 0 0 0-2.414.483" />
  </>
), 'help');
