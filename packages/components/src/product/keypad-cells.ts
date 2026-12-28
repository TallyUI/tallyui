import { Platform } from 'react-native';

/** True on the web, where product cells use keypads. In a native app, `ProductsScreen` keeps text fields. */
export const KEYPAD_CELLS = Platform.OS === 'web';
