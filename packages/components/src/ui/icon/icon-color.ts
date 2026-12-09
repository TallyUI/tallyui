import { TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useContext } from 'react';
import { Platform } from 'react-native';
import { useCSSVariable, useResolveClassNames } from 'uniwind';

/** The colour an icon is drawn with, and the class its SVG carries. */
export type IconPaint = { color: string | undefined; className: string | undefined };

// #1882: on web no ancestor sets a CSS colour, so a colourless icon's currentColor was the page's default black.
// Give the SVG the context's and its own text class, else text-foreground: native's order, and CSS follows a theme switch.
// On web the svg carries the whole context class string, not only its colour.
function useWebIconColor(color: string | undefined, className?: string): IconPaint {
  const textClass = useContext(TextClassContext);
  return { color, className: color === undefined ? cn('text-foreground', textClass, className) : className };
}

// #1686: Resolve the icon's own class after the context class so it wins on native.
function useNativeIconColor(color: string | undefined, className?: string): IconPaint {
  const textClass = useContext(TextClassContext);
  const { color: textColor } = useResolveClassNames(`${textClass ?? ''} ${className ?? ''}`.trim());
  const foreground = useCSSVariable('--color-foreground');
  if (color !== undefined) return { color, className };
  if (typeof textColor === 'string' && textColor.length > 0) return { color: textColor, className };
  return { color: typeof foreground === 'string' && foreground.length > 0 ? foreground : undefined, className };
}

export const useIconColor = Platform.OS === 'web' ? useWebIconColor : useNativeIconColor;
