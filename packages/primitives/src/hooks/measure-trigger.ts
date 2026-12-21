import * as React from 'react';
import { Dimensions, Platform, type View } from 'react-native';
import type { LayoutPosition } from './use-relative-position';

// On web, react-native-web's `measure()` sums offsetLeft/offsetTop along the
// offsetParent chain, which leave out CSS transforms (a centred Dialog's -50%
// translate), while `measureInWindow()` uses getBoundingClientRect
// (react-native-web/dist/exports/UIManager/index.js).
export function measureTrigger(node: View | null, onMeasure: (position: LayoutPosition) => void): void {
  if (Platform.OS === 'web') {
    node?.measureInWindow?.((x, y, width, height) => onMeasure({ pageX: x, pageY: y, width, height }));
    return;
  }
  node?.measure?.((_x, _y, width, height, pageX, pageY) => onMeasure({ pageX, pageY, width, height }));
}

// Measure in a layout effect because a breakpoint re-render can move the trigger in the same commit.
export function useRemeasureOnResize(
  open: boolean,
  getNode: () => View | null,
  onMeasure: (position: LayoutPosition) => void
): void {
  const [count, setCount] = React.useState(0);
  const latest = React.useRef({ open, getNode, onMeasure });
  latest.current = { open, getNode, onMeasure };

  React.useEffect(() => {
    if (!open) return;
    const subscription = Dimensions.addEventListener('change', () => setCount((n) => n + 1));
    return () => subscription.remove();
  }, [open]);

  React.useLayoutEffect(() => {
    const { open, getNode, onMeasure } = latest.current;
    // A trigger the resize hid or detached measures 0 by 0: keep the last position instead of the page corner.
    if (count > 0 && open) {
      measureTrigger(getNode(), (box) => {
        if (box.width || box.height) onMeasure(box);
      });
    }
  }, [count]);
}
