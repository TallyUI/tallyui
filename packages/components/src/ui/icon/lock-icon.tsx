import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler lock (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `lock` (its closed-register notice).
export const LockIcon = createSvgIcon('LockIcon', () => (
  <>
    <Path d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z" />
    <Path d="M11 16a1 1 0 1 0 2 0a1 1 0 0 0-2 0m-3-5V7a4 4 0 1 1 8 0v4" />
  </>
), 'lock');
