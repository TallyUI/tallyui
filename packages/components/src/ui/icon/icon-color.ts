import { TextClassContext } from '@tallyui/primitives';
import { useContext } from 'react';
import { Platform } from 'react-native';
import { useCSSVariable, useResolveClassNames } from 'uniwind';

function useWebIconColor(color: string | undefined, _className?: string): string | undefined {
  return color;
}

// #1686: Resolve the icon's own class after the context class so it wins on native.
function useNativeIconColor(color: string | undefined, className?: string): string | undefined {
  const textClass = useContext(TextClassContext);
  const { color: textColor } = useResolveClassNames(`${textClass ?? ''} ${className ?? ''}`.trim());
  const foreground = useCSSVariable('--color-foreground');
  if (color !== undefined) return color;
  if (typeof textColor === 'string' && textColor.length > 0) return textColor;
  return typeof foreground === 'string' && foreground.length > 0 ? foreground : undefined;
}

export const useIconColor = Platform.OS === 'web' ? useWebIconColor : useNativeIconColor;
