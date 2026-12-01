import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

/** Two tiles with lines: the table view (v2 tabler view-list). */
export const ViewListIcon = createSvgIcon('ViewListIcon', () => (
  <Path d="M13 5h8m-8 4h5m-5 6h8m-8 4h5M3 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 10a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
), 'viewList');
