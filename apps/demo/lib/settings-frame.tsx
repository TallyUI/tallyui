import type { JSX, ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { SettingsLayout, Text } from '@tallyui/components';
import { cn } from '@tallyui/theme';
import { DemoShell } from './demo-shell';

// The frame sits in the demo's rail shell with Settings current, as v2's settings area sits beside its drawer rail.
// Settings is a drawer screen in v2's apps/main/app/(app)/(drawer)/_layout.tsx.
const SECTIONS: { id: string; label: string; href?: Href }[] = [
  { id: 'general', label: 'General' },
  { id: 'tax', label: 'Tax' },
  { id: 'printing', label: 'Printing', href: '/pos/printing-settings' },
  { id: 'card-readers', label: 'Card readers' },
  { id: 'customer-display', label: 'Customer Display' },
  { id: 'barcode-scanning', label: 'Barcode Scanning', href: '/pos/barcode-scanning-settings' },
  { id: 'theme', label: 'Theme', href: '/pos/display-settings' },
];

export function SettingsFrame(props: {
  /** The section this screen shows: its nav row is raised and marked aria-current="page". */
  active: 'theme' | 'barcode-scanning' | 'printing';
  /** The settings card's header. */
  title: string;
  children: ReactNode;
}): JSX.Element {
  const { active, title, children } = props;
  const router = useRouter();

  const layout = (
    <SettingsLayout
      navSlot={({ closeNav }) => (
        <View testID="settings-nav" className="flex-1 gap-1 bg-muted p-3">
          {SECTIONS.map(({ id, label, href }) => href ? (
            <Pressable
              key={id}
              testID={`settings-nav-${id}`}
              role="button"
              aria-current={id === active ? 'page' : undefined}
              onPress={() => {
                closeNav();
                if (id !== active) router.push(href);
              }}
              className={cn(
                'rounded-lg px-3 py-2.5',
                id === active ? 'bg-card shadow-sm' : 'web:hover:bg-card/60',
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
              <Text role="heading" aria-level={1} className="text-lg font-semibold text-foreground">{title}</Text>
            </View>
            <View className="gap-3 p-4">{children}</View>
          </View>
        </ScrollView>
      }
    />
  );
  return <DemoShell active="settings">{layout}</DemoShell>;
}
