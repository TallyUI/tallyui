import * as React from 'react';
import { TextInput, type TextInputProps } from 'react-native';
import { useFontStyle } from '../text/font-text';

/** #1581: react-native's TextInput drawing the active type set's face, as Text does. Every text input in this package renders this. */
export const FontTextInput = React.forwardRef<TextInput, TextInputProps>(function FontTextInput({ className, style, ...props }, ref) {
  return <TextInput ref={ref} className={className} style={useFontStyle(className, style)} {...props} />;
});
FontTextInput.displayName = 'FontTextInput';
