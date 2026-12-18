import { useRef, useState } from 'react';
import { View, type TextInput, type TextInputProps } from 'react-native';
import { FontTextInput } from '../ui/input/font-text-input';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { SearchIcon, HStack, IconButton, XIcon } from '../ui';

/** The field's accessible name is `aria-label`, else `accessibilityLabel`, else the placeholder. */
export interface SearchInputProps extends Omit<TextInputProps, 'value' | 'onChangeText'> {
  value: string;
  onChangeText: (text: string) => void;
  className?: string;
}

export function SearchInput({ value, onChangeText, className, placeholder = 'Search...', style, onFocus, onBlur, accessibilityLabel, 'aria-label': ariaLabel, testID, editable, ...props }: SearchInputProps) {
  const t = useT();
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);

  return (
    <HStack space="sm" className={cn(
      'h-11 items-center rounded-lg bg-card',
      focused ? 'border-2 border-primary px-[11px]' : 'border border-border px-3',
      className,
    )}>
      <View aria-hidden className="text-muted-foreground">
        <SearchIcon size={16} className="text-muted-foreground" />
      </View>
      <FontTextInput
        ref={inputRef}
        testID={testID}
        editable={editable}
        role="searchbox"
        aria-label={ariaLabel ?? accessibilityLabel ?? placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColorClassName="accent-muted-foreground"
        className="flex-1 text-base text-foreground"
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
      {value !== '' && editable !== false && (
        <IconButton
          size="sm"
          className="-mr-1.5 rounded-full web:hover:bg-accent"
          aria-label={t('search_input.clear')}
          testID={testID ? `${testID}-clear` : undefined}
          onPress={() => {
            onChangeText('');
            inputRef.current?.focus();
          }}
        >
          <View className="text-muted-foreground">
            <XIcon size={16} className="text-muted-foreground" />
          </View>
        </IconButton>
      )}
    </HStack>
  );
}
