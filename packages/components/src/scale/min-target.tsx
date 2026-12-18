/**
 * Port of WCPOS v2 `packages/components/src/lib/min-target.tsx`: a transparent band the control token tall,
 * centred over a control drawn under it and overflowing it, out of layout, so the finger still gets the full
 * target while the control keeps its drawn size. Render it as the LAST child of the press target, so a touch on
 * it is the control's own.
 *
 * From v2: not `hitSlop`, because iOS (Fabric) hit-tests nothing outside a parent that no child overflows, and
 * React Native Web ignores `hitSlop` altogether; a real overflowing child is hit-tested on iOS and Android and is
 * part of the control's DOM on the web.
 * Also from v2: tall only by default, because sideways growth would take a neighbour's touches in a dense
 * strip; `square` grows it to the full target both ways, for a lone icon control with no neighbour within reach.
 *
 * Clear space: the band extends above and below its control by half the difference in their heights. On the web
 * every View is its own stacking layer (React Native Web draws each View `position: relative; z-index: 0`), so a
 * later sibling within reach paints over the band and takes those touches. A `zIndex` on the band stays inside
 * its host. Keep that much clear space around the control, or lift the host's outermost wrapper (the element
 * that sits beside the later sibling) with `z-10`. The band then takes only the overlap from that sibling.
 *
 * TallyUI differences: it renders nothing unless the pointer is coarse, and its size is a style number (the
 * `--spacing-ctl` token, floored at the coarse pointer floor) rather than the `min-h-ctl` class, because
 * `scale.css` is opt-in.
 */
import { View } from 'react-native';
import { POINTER_FLOORS } from '@tallyui/theme';
import { usePointer } from './use-pointer';
import { useScale } from './scale-provider';

/** The band's size under a coarse pointer: 44 at Compact and Regular, 52 at Spacious. */
export function useMinTarget(): number {
  return Math.max(useScale().variables['--spacing-ctl'], POINTER_FLOORS.coarse);
}

export interface MinTargetBandProps {
  /** Apply the minimum size to the width as well as the height, for a lone icon control. Default false. */
  square?: boolean;
}

export function MinTargetBand({ square = false }: MinTargetBandProps) {
  const pointer = usePointer();
  const size = useMinTarget();
  if (pointer !== 'coarse') return null;
  return (
    <View testID="min-target-band" style={{ pointerEvents: 'box-none' }} className="absolute inset-0 items-center justify-center">
      <View className={square ? undefined : 'w-full'} style={square ? { minHeight: size, minWidth: size } : { minHeight: size }} />
    </View>
  );
}
