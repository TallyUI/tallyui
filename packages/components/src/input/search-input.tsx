import { useState } from 'react';
import { View, type TextInputProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { cn } from '@tallyui/theme';
import { SearchIcon, HStack } from '../ui';

/** The field's accessible name is `aria-label`, else `accessibilityLabel`, else the placeholder. */
export interface SearchInputProps extends Omit<TextInputProps, 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  className?: string;
}

export function SearchInput({ value, onChangeText, className, placeholder = 'Search...', style, onFocus, onBlur, accessibilityLabel, 'aria-label': ariaLabel, ...props }: SearchInputProps) {
  const [focused, setFocused] = useState(false);

  return (
    <HStack space="sm" className={cn(
      'h-11 items-center rounded-lg border bg-card px-3',
      focused ? 'border-ring' : 'border-border',
      className,
    )}>
      <View aria-hidden className="text-muted-foreground">
        <SearchIcon size={16} className="text-muted-foreground" />
      </View>
      <FontTextInput
        role="searchbox"
        aria-label={ariaLabel ?? accessibilityLabel ?? placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColorClassName="accent-muted-foreground"
        className="flex-1 text-sm text-foreground"
        style={[{ outlineStyle: 'none' } as any, style]}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        {...props}
      />
    </HStack>
  );
}
