import * as React from 'react';
import Svg, { type SvgProps } from 'react-native-svg';
import { useIconColor } from './icon-color';
import { useIconSet, type IconName } from './icon-set';

export type SvgIconProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
  accessibilityLabel?: string;
} & Omit<SvgProps, 'width' | 'height' | 'color'>;

export function createSvgIcon(
  name: string,
  render: (props: { strokeWidth: number }) => React.ReactNode,
  /** The generic name an IconSetProvider set redraws this glyph with; absent: never redrawn. */
  glyph?: IconName,
) {
  function SvgIcon({ size = 16, color, strokeWidth, accessibilityLabel, ...props }: SvgIconProps) {
    const set = useIconSet();
    const { color: drawn, className } = useIconColor(color, (props as { className?: string }).className);
    const Glyph = glyph !== undefined && set !== null ? set[glyph] : undefined;
    if (Glyph !== undefined) {
      return (
        <Glyph {...props} className={className} width={size} height={size} {...(drawn !== undefined ? { color: drawn } : {})} {...(strokeWidth !== undefined ? { strokeWidth } : {})}
          aria-hidden={accessibilityLabel === undefined} role={accessibilityLabel === undefined ? undefined : 'img'}
          aria-label={accessibilityLabel} />
      );
    }
    const width = strokeWidth ?? 2;
    return (
      <Svg
        {...props}
        className={className}
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke={drawn ?? 'currentColor'}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
        color={drawn}
        aria-hidden={accessibilityLabel === undefined}
        role={accessibilityLabel === undefined ? undefined : 'img'}
        aria-label={accessibilityLabel}
      >
        {render({ strokeWidth: width })}
      </Svg>
    );
  }

  SvgIcon.displayName = name;
  return SvgIcon;
}
