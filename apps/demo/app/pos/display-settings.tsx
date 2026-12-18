import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { DisplaySettings, SettingsLayout, Text, type DisplaySettingsProps } from '@tallyui/components';
import { DEFAULT_APP_SETTINGS } from '@tallyui/pos';
import { cn } from '@tallyui/theme';

// v2's Settings section list; the demo shows Theme and links the sections that have their own demo page.
const sections: { id: string; label: string; href?: Href }[] = [
  { id: 'general', label: 'General' },
  { id: 'tax', label: 'Tax' },
  { id: 'printing', label: 'Printing', href: '/pos/printing-settings' },
  { id: 'card-readers', label: 'Card readers' },
  { id: 'customer-display', label: 'Customer Display' },
  { id: 'barcode-scanning', label: 'Barcode Scanning', href: '/pos/barcode-scanning-settings' },
  { id: 'theme', label: 'Theme' },
];

// The app passes `useAppSettings(db.app_settings)`; the demo keeps the values in state.
export default function DisplaySettingsScreen() {
  const router = useRouter();
  // `?variant=card` shows the default card variant (the e2e fit check covers both).
  const { variant } = useLocalSearchParams<{ variant?: string }>();
  const [settings, setSettings] = useState<DisplaySettingsProps['settings']>(DEFAULT_APP_SETTINGS);
  const setSetting: DisplaySettingsProps['setSetting'] = (key, value) => {
    setSettings((current) => ({ ...current, [key]: value }));
    return Promise.resolve();
  };

  return (
    <>
      <Stack.Screen options={{ title: 'DisplaySettings' }} />
      <SettingsLayout
        navSlot={({ closeNav }) => (
          <View testID="settings-nav" className="flex-1 gap-1 bg-muted p-3">
            {sections.map(({ id, label, href }) => id === 'theme' || href ? (
              <Pressable
                key={id}
                testID={`settings-nav-${id}`}
                role="button"
                aria-current={id === 'theme' ? 'page' : undefined}
                onPress={() => {
                  closeNav();
                  if (href) router.push(href);
                }}
                className={cn(
                  'rounded-lg px-3 py-2.5',
                  id === 'theme' ? 'bg-card shadow-sm' : 'web:hover:bg-card/60',
                )}
              >
                <Text className="text-sm text-foreground">{label}</Text>
              </Pressable>
            ) : (
              <View key={id} testID={`settings-nav-${id}`} className="rounded-lg px-3 py-2.5">
                <Text className="text-sm text-foreground">{label}</Text>
              </View>
            ))}
          </View>
        )}
        contentSlot={
          <ScrollView className="flex-1 bg-background" contentContainerClassName="p-3">
            <View testID="settings-card" className="w-full max-w-4xl self-center rounded-lg border border-border bg-card">
              <View className="border-b border-border px-4 py-3">
                <Text role="heading" className="text-lg font-semibold text-foreground">Theme</Text>
              </View>
              <View className="p-4">
                <DisplaySettings settings={settings} setSetting={setSetting} variant={variant === 'card' ? 'card' : 'flat'} />
              </View>
            </View>
          </ScrollView>
        }
      />
    </>
  );
}
