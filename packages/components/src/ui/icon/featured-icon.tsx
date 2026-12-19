import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler star (MIT), tabler-icons 1.2.42 via Iconify; WCPOS v2's `featured` (the product filter Featured pill).
export const FeaturedIcon = createSvgIcon('FeaturedIcon', () => (
  <Path d="m12 17.75l-6.172 3.245l1.179-6.873l-5-4.867l6.9-1l3.086-6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z" />
), 'featured');
