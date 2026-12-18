import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler user-plus (MIT), tabler-icons 1.2.42; WCPOS v2's `addCustomer` (the Customers screen's add button).
export const UserPlusIcon = createSvgIcon('UserPlusIcon', () => (
  <Path d="M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0m8 12h6m-3-3v6M6 21v-2a4 4 0 0 1 4-4h4" />
), 'addCustomer');
