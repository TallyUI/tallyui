// WCPOS v2's "pos" storefront glyph, from packages/components/src/icon/components/tabler/wcpos.tsx (MIT, WCPOS).
// v2 draws the same glyph in every icon set, so PosIcon never consults useIconSet(). It is filled, not stroked: the
// letters are cut out of the storefront by a mask, so they show the row or card behind in light and dark themes.
import * as React from 'react';
import Svg, { Defs, G, Mask, Path, Rect } from 'react-native-svg';
import { useIconColor } from './icon-color';
import type { SvgIconProps } from './svg-icon';

const BODY = 'M0 360c45 45 135 45 180 0 45 45 135 45 180 0 45 45 135 45 180 0 45 45 135 45 180 0 45 45 135 45 180 0 45 45 135 45 180 0 45 45 135 45 180 0v540q0 90-90 90H360L0 1260zM90 0h1080v90H90z';
const AWNING = 'M0 90Q0 0 90 0h90v270a90 90 0 1 1-180 0ZM360 0h180v270a90 90 0 1 1-180 0ZM720 0h180v270a90 90 0 1 1-180 0ZM1080 0h90q90 0 90 90v180a90 90 0 1 1-180 0Z';
const LETTERS = 'M130 923.5V532m0 130.5a130.5 130.5 0 1 0 261 0 130.5 130.5 0 1 0-261 0M499 662a131 131 0 1 0 262 0 131 131 0 1 0-262 0M1131 565.8c-21.75-13.05-65.25-34.8-130.5-34.8Q870 531 870 596.25t130.5 65.25 130.5 65.25T1000.5 792c-65.25 0-108.75-21.75-130.5-34.8';

export function PosIcon({ size = 16, color, strokeWidth: _strokeWidth, accessibilityLabel, ...props }: SvgIconProps) {
  const { color: drawn, className } = useIconColor(color, (props as { className?: string }).className);
  // One mask per instance, so many rows never share an id; useId's colons are not valid in url(#…).
  const maskId = 'tallyui-pos-' + React.useId().replace(/[^A-Za-z0-9_-]/g, '');
  const fill = drawn ?? 'currentColor';
  return (
    <Svg
      {...props}
      className={className}
      viewBox="0 0 1260 1260"
      width={size}
      height={size}
      color={drawn}
      aria-hidden={accessibilityLabel === undefined}
      role={accessibilityLabel === undefined ? undefined : 'img'}
      aria-label={accessibilityLabel}
    >
      <Defs>
        <Mask id={maskId} maskUnits="userSpaceOnUse" x={0} y={0} width={1260} height={1260}>
          <Rect x={0} y={0} width={1260} height={1260} fill="white" />
          <Path d={LETTERS} fill="none" stroke="black" strokeWidth={70} strokeLinecap="round" />
        </Mask>
      </Defs>
      <G mask={`url(#${maskId})`}>
        <Path d={BODY} fill={fill} />
        <Path d={AWNING} fill={fill} />
      </G>
    </Svg>
  );
}

PosIcon.displayName = 'PosIcon';
