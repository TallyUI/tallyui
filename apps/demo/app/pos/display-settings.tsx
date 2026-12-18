import { useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { DisplaySettings, type DisplaySettingsProps } from '@tallyui/components';
import { DEFAULT_APP_SETTINGS } from '@tallyui/pos';
import { SettingsFrame } from '../../lib/settings-frame';

// The app passes `useAppSettings(db.app_settings)`; the demo keeps the values in state.
export default function DisplaySettingsScreen() {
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
      <SettingsFrame active="theme" title="Theme">
        <DisplaySettings settings={settings} setSetting={setSetting} variant={variant === 'card' ? 'card' : 'flat'} />
      </SettingsFrame>
    </>
  );
}
