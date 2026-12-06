import { useId, useState } from 'react';
import { View, type TextInputProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { Label } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { SearchIcon, HStack } from '../ui';

export interface SearchInputProps extends Omit<TextInputProps, 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  className?: string;
}

export function SearchInput({ value, onChangeText, className, placeholder = 'Search...', style, onFocus, onBlur, ...props }: SearchInputProps) {
  const labelId = useId();
  const [focused, setFocused] = useState(false);

  return (
    <HStack space="sm" className={cn(
      'h-11 items-center rounded-lg border bg-card px-3',
      focused ? 'border-ring' : 'border-border',
      className,
    )}>
      <Label.Root nativeID={labelId} asChild>
        <View aria-hidden className="text-muted-foreground">
          <SearchIcon size={16} className="text-muted-foreground" />
        </View>
      </Label.Root>
      <FontTextInput
        role="searchbox"
        aria-labelledby={labelId}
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
