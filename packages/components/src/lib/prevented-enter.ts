import { useRef } from 'react';
import { Platform } from 'react-native';

type EnterKeyEvent = { key: string; nativeEvent: { defaultPrevented: boolean } };

/**
 * For a table row that is a Pressable with role "row": react-native-web starts its press on the Enter keydown and calls
 * `onPress` from the keyup, and looks at `defaultPrevented` in neither place. An app's own barcode listener that prevents
 * the scanner's Enter would still select the row that has the focus. Call it once per table, spread `rowProps` on each
 * row, and return early from `onPress` when `isPrevented(event)` is true.
 */
export function usePreventedEnter() {
  // The native event itself, looked at again on the press: a listener that runs after React's can still prevent it.
  const lastEnter = useRef<EnterKeyEvent['nativeEvent'] | null>(null);
  const web = Platform.OS === 'web';
  return {
    // RN's Pressable types lack onKeyDownCapture; react-native-web passes it to the div.
    rowProps: web ? { onKeyDownCapture: (event: EnterKeyEvent) => {
      if (event.key === 'Enter') lastEnter.current = event.nativeEvent;
    } } : {},
    /** Only a press that came from a keyup: a mouse click after a prevented Enter still counts. */
    isPrevented: (press: { type: string }) => web && press.type === 'keyup' && lastEnter.current?.defaultPrevented === true,
  };
}
