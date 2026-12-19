import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler tag (MIT), tabler-icons via Iconify; WCPOS v2's `tag` (its cart menu's Add Discount row).
export const TagIcon = createSvgIcon('TagIcon', () => (
  <>
    <Path d="M6.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0" />
    <Path d="M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592-5.592a2.41 2.41 0 0 0 0-3.408l-7.71-7.71A2 2 0 0 0 11.172 3H6a3 3 0 0 0-3 3" />
  </>
), 'tag');
