import { Path } from 'react-native-svg';
import { createSvgIcon } from './svg-icon';

// Tabler file-invoice (MIT), tabler-icons via Iconify; WCPOS v2's `invoice` (its cart menu's Add Fee row).
export const FileInvoiceIcon = createSvgIcon('FileInvoiceIcon', () => (
  <>
    <Path d="M14 3v4a1 1 0 0 0 1 1h4" />
    <Path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2M9 7h1m-1 6h6m-2 4h2" />
  </>
), 'invoice');
