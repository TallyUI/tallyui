import { View } from 'react-native';
import { Button } from '../ui/button';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Slider } from '../ui/slider';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import type { BarcodeSoundProps, BarcodeSoundTheme } from './barcode-scanning-settings';
import { SettingsGroup } from './settings-group';
import { SettingsRow } from './settings-row';

// Range from v2 scan-sound-themes.ts:13-15; step from its settings slider.
const MIN_VOLUME = 0.05;
const MAX_VOLUME = 0.4;
const VOLUME_STEP = 0.05;

const THEMES = [
  ['classic', 'Classic', 'Bright rising blip / low buzz'],
  ['checkout', 'Checkout', 'Supermarket-style flat beep / double low tone'],
  ['soft', 'Soft', 'Gentle chime / muted knock — for quiet shops'],
] as const;

export function BarcodeSoundSection({ values, onChange, onTest }: BarcodeSoundProps) {
  return (
    <SettingsGroup title="Sound" testID="barcode-sound">
      <SettingsRow label="Play a sound on scan" action={
        <Switch testID="barcode-sound-enabled" accessibilityLabel="Play a sound on scan" checked={values.enabled}
          onCheckedChange={(enabled) => onChange({ enabled })} />
      } />
      {values.enabled && (
        <View testID="barcode-sound-options">
          <Text className="px-4 pt-3 text-sm font-medium text-foreground">Sound theme</Text>
          <RadioGroup className="gap-0" aria-label="Sound theme" value={values.theme}
            onValueChange={(theme) => onChange({ theme: theme as BarcodeSoundTheme })}>
            {THEMES.map(([theme, label, description]) => (
              <View key={theme} className="flex-row items-center gap-3 px-4 py-3">
                <RadioGroupItem value={theme} testID={`barcode-sound-theme-${theme}`} aria-label={label} />
                <View className="flex-1 gap-0.5">
                  <Text className="text-sm font-medium text-foreground" onPress={() => {
                    if (theme !== values.theme) onChange({ theme });
                  }}>{label}</Text>
                  <Text className="text-xs text-muted-foreground">{description}</Text>
                </View>
                <Button variant="outline" size="sm" testID={`barcode-sound-preview-success-${theme}`}
                  aria-label="Preview success sound" onPress={() => onTest(theme, 'success')}><Text>▶</Text></Button>
                <Button variant="outline" size="sm" testID={`barcode-sound-preview-failure-${theme}`}
                  aria-label="Preview failure sound" onPress={() => onTest(theme, 'failure')}><Text>▶✕</Text></Button>
              </View>
            ))}
          </RadioGroup>
          <View className="flex-row items-center gap-3 px-4 py-3">
            <Text className="text-sm font-medium text-foreground">Volume</Text>
            <View className="flex-1">
              <Slider testID="barcode-sound-volume" aria-label="Volume" value={values.volume}
                min={MIN_VOLUME} max={MAX_VOLUME} step={VOLUME_STEP} onValueChange={(volume) => onChange({ volume })} />
            </View>
            <Button variant="outline" size="sm" testID="barcode-sound-preview-volume" aria-label="Preview success sound"
              onPress={() => onTest(values.theme, 'success')}><Text>▶</Text></Button>
          </View>
          <SettingsRow label="Success sound" action={
            <Switch testID="barcode-sound-success" accessibilityLabel="Success sound" checked={values.success}
              onCheckedChange={(success) => onChange({ success })} />
          } />
          <SettingsRow label="Failure sound" action={
            <Switch testID="barcode-sound-failure" accessibilityLabel="Failure sound" checked={values.failure}
              onCheckedChange={(failure) => onChange({ failure })} />
          } />
          {values.haptic !== undefined && <SettingsRow label="Failure vibration" action={
            <Switch testID="barcode-sound-haptic" accessibilityLabel="Failure vibration" checked={values.haptic}
              onCheckedChange={(haptic) => onChange({ haptic })} />
          } />}
        </View>
      )}
    </SettingsGroup>
  );
}
