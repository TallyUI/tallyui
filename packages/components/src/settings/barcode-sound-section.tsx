import { View } from 'react-native';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Slider } from '../ui/slider';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { BARCODE_LABEL_COLUMN, BARCODE_LABEL, BARCODE_SECTION_DIVIDER } from './barcode-row-classes';
import type { BarcodeSoundProps, BarcodeSoundTheme } from './barcode-scanning-settings';
import { SettingsGroup } from './settings-group';
import { SettingsRow } from './settings-row';

// Range from v2 scan-sound-themes.ts:13-15; step from its settings slider.
const MIN_VOLUME = 0.05;
const MAX_VOLUME = 0.4;
const VOLUME_STEP = 0.05;

const THEMES = [
  { theme: 'classic', labelKey: 'barcode_sound.theme_classic', descriptionKey: 'barcode_sound.theme_classic_description' },
  { theme: 'checkout', labelKey: 'barcode_sound.theme_checkout', descriptionKey: 'barcode_sound.theme_checkout_description' },
  { theme: 'soft', labelKey: 'barcode_sound.theme_soft', descriptionKey: 'barcode_sound.theme_soft_description' },
] as const;

export function BarcodeSoundSection({ values, onChange, onTest }: BarcodeSoundProps) {
  const t = useT();
  return (
    <SettingsGroup title={t('barcode_sound.title')} variant="flat" className={BARCODE_SECTION_DIVIDER} testID="barcode-sound">
      <SettingsRow label={t('barcode_sound.play_on_scan')} labelColumnClassName={BARCODE_LABEL_COLUMN} labelClassName={BARCODE_LABEL} action={
        <Switch testID="barcode-sound-enabled" accessibilityLabel={t('barcode_sound.play_on_scan')} checked={values.enabled}
          onCheckedChange={(enabled) => onChange({ enabled })} />
      } />
      {values.enabled && (
        <View testID="barcode-sound-options">
          <Text className={`pl-4 pt-3 text-sm ${BARCODE_LABEL}`}>{t('barcode_sound.theme')}</Text>
          <RadioGroup className="gap-0" aria-label={t('barcode_sound.theme')} value={values.theme}
            onValueChange={(theme) => onChange({ theme: theme as BarcodeSoundTheme })}>
            {THEMES.map(({ theme, labelKey, descriptionKey }) => (
              // v2 barcode-scanning/settings.tsx draws each theme as one min-h-row (44 px) line, the description inline beside the label (flex-1, wrapping in its own column on a phone), so the sm previews keep a 44 px parent.
              // At lg and wider, 336 px includes v2's 320 px value column plus the row's 16 px indent (pl-4).
              <View key={theme} testID={`barcode-sound-theme-${theme}-row`} className="min-h-11 flex-row items-center gap-2 pl-4 lg:max-w-[336px]">
                <RadioGroupItem value={theme} testID={`barcode-sound-theme-${theme}`} aria-label={t(labelKey)} />
                <Text className="text-sm font-medium text-muted-foreground" onPress={() => {
                  if (theme !== values.theme) onChange({ theme });
                }}>{t(labelKey)}</Text>
                <Text testID={`barcode-sound-theme-${theme}-description`} className="flex-1 text-xs text-muted-foreground">
                  {t(descriptionKey)}
                </Text>
                <Button variant="outline" size="sm" testID={`barcode-sound-preview-success-${theme}`}
                  aria-label={t('barcode_sound.preview_success')} onPress={() => onTest(theme, 'success')}><Text>▶</Text></Button>
                <Button variant="outline" size="sm" testID={`barcode-sound-preview-failure-${theme}`}
                  aria-label={t('barcode_sound.preview_failure')} onPress={() => onTest(theme, 'failure')}><Text>▶✕</Text></Button>
              </View>
            ))}
          </RadioGroup>
          <SettingsRow label={t('barcode_sound.volume')} labelColumnClassName={`flex-none pl-4 sm:flex-1 ${BARCODE_LABEL_COLUMN}`} labelClassName={BARCODE_LABEL}
            actionClassName="flex-1 flex-row items-center gap-3" action={
              <>
                <View className="flex-1 lg:max-w-80">
                  <Slider testID="barcode-sound-volume" aria-label={t('barcode_sound.volume')} value={values.volume}
                    min={MIN_VOLUME} max={MAX_VOLUME} step={VOLUME_STEP} onValueChange={(volume) => onChange({ volume })} />
                </View>
                <Button variant="outline" size="sm" testID="barcode-sound-preview-volume" aria-label={t('barcode_sound.preview_success')}
                  onPress={() => onTest(values.theme, 'success')}><Text>▶</Text></Button>
              </>
            } />
          <SettingsRow label={t('barcode_sound.success')} labelColumnClassName={`pl-4 ${BARCODE_LABEL_COLUMN}`} labelClassName={BARCODE_LABEL} action={
            <Switch testID="barcode-sound-success" accessibilityLabel={t('barcode_sound.success')} checked={values.success}
              onCheckedChange={(success) => onChange({ success })} />
          } />
          <SettingsRow label={t('barcode_sound.failure')} labelColumnClassName={`pl-4 ${BARCODE_LABEL_COLUMN}`} labelClassName={BARCODE_LABEL} action={
            <Switch testID="barcode-sound-failure" accessibilityLabel={t('barcode_sound.failure')} checked={values.failure}
              onCheckedChange={(failure) => onChange({ failure })} />
          } />
          {values.haptic !== undefined && <SettingsRow label={t('barcode_sound.failure_vibration')} labelColumnClassName={`pl-4 ${BARCODE_LABEL_COLUMN}`} labelClassName={BARCODE_LABEL} action={
            <Switch testID="barcode-sound-haptic" accessibilityLabel={t('barcode_sound.failure_vibration')} checked={values.haptic}
              onCheckedChange={(haptic) => onChange({ haptic })} />
          } />}
        </View>
      )}
    </SettingsGroup>
  );
}
