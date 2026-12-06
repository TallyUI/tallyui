import * as React from 'react';
import { Platform, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { fontFamilyStyle } from '@tallyui/theme';
import { useFontType } from '../../fonts';

const wrappers = new Map<React.ElementType, React.ComponentType<TextProps>>();

/** #1581: the style a text-drawing element takes from the active type set (body; num for tabular-nums; none for an explicit
 *  font-mono/sans/serif class), with the caller's style last. Shared by withFont and FontTextInput. */
export function useFontStyle(className: string | undefined, style: StyleProp<TextStyle>): StyleProp<TextStyle> {
  const { type } = useFontType();
  const family = /(^|\s)font-(mono|sans|serif)(\s|$)/.test(className ?? '')
    ? undefined
    : /(^|\s)tabular-nums(\s|$)/.test(className ?? '') ? type.num ?? type.body : type.body;
  return family ? [fontFamilyStyle(family, Platform.OS === 'web'), style] : style;
}

/** Wraps a text component (RN Text or Slot) so it draws the active type set's face. Cached: the same Base always returns the same wrapper. */
export function withFont<C extends React.ElementType>(Base: C): C {
  let Wrapper = wrappers.get(Base);
  if (!Wrapper) {
    Wrapper = function FontText({ className, style, ...props }: TextProps) {
      return React.createElement(Base, {
        ...props, className,
        style: useFontStyle(className, style),
      });
    };
    wrappers.set(Base, Wrapper);
  }
  return Wrapper as unknown as C;
}
