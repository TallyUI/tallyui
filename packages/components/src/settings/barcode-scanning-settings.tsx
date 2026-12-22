/**
 * Settings › Barcode scanning › Scanning: the four values the scanner engine takes
 * (`@tallyui/pos` `UseBarcodeScannerOptions`: threshold, minChars, prefix, suffix).
 * Port of WCPOS v2 `packages/core/src/screens/main/settings/barcode-scanning/settings.tsx`, its first section;
 * the labels are v2's English strings from core.json. Props-only: the app passes the values and saves each patch,
 * as v2 saves every change at once (there is no Save button).
 * As in v2's `SettingsSection`, the sections are flat with a rule between them.
 *
 * The optional `sound` prop draws v2's Sound section while the app plays the sounds and stores the values.
 * Left out, each a later row: Android registration, manual Bluetooth UUID entry, the Electron device chooser, Bluetooth LE connections,
 * toasts, and the test panel's key capture. The app captures
 * keys and runs `analyzeScanTrace`; the optional test prop draws its verdict and applies suggestions through onChange.
 */
import { useState } from 'react';
import { View } from 'react-native';
import type { DeviceScanControls, ScannerProfile, TraceAnalysis } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { usePointer } from '../scale/use-pointer';
import { AlertCircleIcon } from '../ui/icon/alert-circle-icon';
import { CheckIcon } from '../ui/icon/check-icon';
import { ExternalLinkIcon } from '../ui/icon/external-link-icon';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Notice } from '../ui/notice';
import { Text } from '../ui/text';
import { BarcodeInputSources } from './barcode-input-sources';
import { BARCODE_LABEL_COLUMN as LABEL_COLUMN, BARCODE_LABEL as LABEL, BARCODE_SECTION_DIVIDER } from './barcode-row-classes';
import { BarcodeSoundSection } from './barcode-sound-section';
import { BarcodeTestHistory, BarcodeTimingChart } from './barcode-test-history';
import { SettingsGroup } from './settings-group';
import { SettingsRow } from './settings-row';

export interface BarcodeScanningValues {
  /** Average gap between keys, in ms, below which a burst is a scan (v2 default 24). */
  threshold: number;
  /** Shortest code accepted as a scan (v2 default 8). */
  minChars: number;
  prefix: string;
  suffix: string;
}

export type BarcodeSoundTheme = 'classic' | 'checkout' | 'soft';

export interface BarcodeSoundValues {
  /** v2 "Play a sound on scan" (default false). Off: only this switch is shown. */
  enabled: boolean;
  theme: BarcodeSoundTheme;
  /** 0.05 to 0.4, step 0.05 (v2 default 0.15). */
  volume: number;
  /** v2 "Success sound" (default true). */
  success: boolean;
  /** v2 "Failure sound" (default true). */
  failure: boolean;
  /** v2 "Failure vibration" (default true). Absent: no row; v2 hides it on web, so apps leave it out there. */
  haptic?: boolean;
}

export interface BarcodeSoundProps {
  values: BarcodeSoundValues;
  /** Called with only the field that changed. */
  onChange: (patch: Partial<BarcodeSoundValues>) => void;
  /** A preview button was pressed: the app plays that theme's success or failure sound at its current volume, without vibrating (as v2's previews). */
  onTest: (theme: BarcodeSoundTheme, kind: 'success' | 'failure') => void;
}

export interface BarcodeScanningSettingsProps {
  values: BarcodeScanningValues;
  /** Called with only the field that changed, as soon as it holds a valid value. */
  onChange: (patch: Partial<BarcodeScanningValues>) => void;
  /** As in v2, the host sets this after accepting or refusing a change, clears a saved mark after about 1.2 s,
   *  and keeps a failed mark until the next change. */
  fieldMark?: { field: keyof BarcodeScanningValues; outcome: 'saved' | 'failed' } | null;
  className?: string;
  /** v2's Sound section: drawn only when given. The app plays the sounds and saves the values. */
  sound?: BarcodeSoundProps;
  /** v2's Scanner section (input sources): drawn only when given. `controls` is the app's useDeviceScanControls(). */
  inputSources?: {
    profiles: readonly ScannerProfile[];
    controls: DeviceScanControls;
    /** Remove was pressed in a saved scanner's menu; the app deletes the profile (removeScannerProfile). */
    onRemove: (profile: ScannerProfile) => void;
    /** v2's "Scanner setup guide" link; pressing it calls this. Absent: no link. */
    onOpenGuide?: () => void;
    /** v2's "My scanner isn't in the list" field: drawn in the Direct connection sheet only when given and serial is
     *  available. Called with a stub bluetooth-spp profile for a valid, new UUID; the app saves it (saveScannerProfile). */
    onAddProfile?: (profile: ScannerProfile) => void | Promise<void>;
  };
  /** v2's Barcode Scanning Test: drawn only when given. The app captures the keys and runs `analyzeScanTrace` with the
   *  current values; `analysis` is null before the first test scan. `capture` is the app's own capture field, drawn first. */
  test?: {
    analysis: TraceAnalysis | null;
    capture?: React.ReactNode;
    /** Each trace entry's `key`, in the order `analyzeScanTrace` saw them: `keys[i]` labels `analysis.gaps[i]` (the first gap is 0). Draws the timing chart. */
    keys?: readonly string[];
    /** Analyses of the recent attempts, newest first: draws "Recent attempts". Empty or absent: no list. */
    history?: readonly TraceAnalysis[];
    /** v2's "Troubleshooting guide" link at the foot of the test; pressing it calls this. Absent: no link. */
    onOpenTroubleshooting?: () => void;
  };
}

const FIELD = 'h-11 w-28 lg:w-80';

/**
 * A whole number ≥ 0, as v2's `z.coerce.number().int().min(0)` count field: digits only. While the text is empty it
 * reports nothing; on blur it shows the current value again (v2's form restores the stored value the same way).
 */
function CountField({ testID, label, value, onValue }: {
  testID: string; label: string; value: number; onValue: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  // The draft follows a new value from the app (saved, reset or applied elsewhere), adjusted during render.
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(String(value));
  }
  return (
    <Input className={FIELD}>
      <Input.Field
        testID={testID}
        accessibilityLabel={label}
        keyboardType="number-pad"
        value={draft}
        onChangeText={(text) => {
          const digits = text.replace(/\D/g, '');
          setDraft(digits);
          if (digits !== '') onValue(Number(digits));
        }}
        onBlur={() => { if (draft === '') setDraft(String(value)); }}
      />
    </Input>
  );
}

/** Plain controlled text, reported as typed: no trimming, since a scanner's prefix may be a space. */
function TextField({ testID, label, value, onValue }: {
  testID: string; label: string; value: string; onValue: (value: string) => void;
}) {
  return (
    <Input className={FIELD}>
      <Input.Field testID={testID} accessibilityLabel={label} value={value} onChangeText={onValue} />
    </Input>
  );
}

const THRESHOLD = 'barcode_scanning.threshold';
const MIN_CHARS = 'barcode_scanning.min_chars';
const PREFIX = 'barcode_scanning.prefix';
const SUFFIX = 'barcode_scanning.suffix';

export function BarcodeScanningSettings({ values, onChange, fieldMark, className, sound, inputSources, test }: BarcodeScanningSettingsProps) {
  const t = useT();
  // v2's DocsLink is text height (h-auto py-0); under a coarse pointer the link keeps a 44 px box.
  const coarse = usePointer() === 'coarse';
  const analysis = test?.analysis;
  const avg = analysis ? Math.round(analysis.avgGapMs) : 0;
  const saved = fieldMark?.outcome === 'saved';
  const MarkIcon = saved ? CheckIcon : AlertCircleIcon;
  const colour = saved ? 'text-success' : 'text-destructive';
  const mark = fieldMark ? (
    <View className="h-5 flex-row items-center gap-1"
      testID={`settings-barcode-${fieldMark.field === 'minChars' ? 'min-chars' : fieldMark.field}-${fieldMark.outcome}`}>
      <MarkIcon size={14} className={colour} />
      <Text className={cn('text-xs', colour)} numberOfLines={1}>{t(saved ? 'settings.saved' : 'settings.not_saved')}</Text>
    </View>
  ) : null;
  return (<>
    <SettingsGroup title={t('barcode_scanning.scanning')} variant="flat" className={className}>
      <SettingsRow label={t(THRESHOLD)} labelMark={fieldMark?.field === 'threshold' && mark} labelColumnClassName={LABEL_COLUMN} labelClassName={LABEL} action={(
        <CountField testID="settings-barcode-threshold" label={t(THRESHOLD)} value={values.threshold}
          onValue={(threshold) => onChange({ threshold })} />
      )} />
      <SettingsRow label={t(MIN_CHARS)} labelMark={fieldMark?.field === 'minChars' && mark} labelColumnClassName={LABEL_COLUMN} labelClassName={LABEL} action={(
        <CountField testID="settings-barcode-min-chars" label={t(MIN_CHARS)} value={values.minChars}
          onValue={(minChars) => onChange({ minChars })} />
      )} />
      <SettingsRow label={t(PREFIX)} labelMark={fieldMark?.field === 'prefix' && mark} labelColumnClassName={LABEL_COLUMN} labelClassName={LABEL} action={(
        <TextField testID="settings-barcode-prefix" label={t(PREFIX)} value={values.prefix}
          onValue={(prefix) => onChange({ prefix })} />
      )} />
      <SettingsRow label={t(SUFFIX)} labelMark={fieldMark?.field === 'suffix' && mark} labelColumnClassName={LABEL_COLUMN} labelClassName={LABEL} action={(
        <TextField testID="settings-barcode-suffix" label={t(SUFFIX)} value={values.suffix}
          onValue={(suffix) => onChange({ suffix })} />
      )} />
    </SettingsGroup>
    {sound && <BarcodeSoundSection {...sound} />}
    {inputSources && <BarcodeInputSources {...inputSources} />}
    {test && (
      <SettingsGroup title={t('barcode_scanning.test_title')} variant="flat" className={BARCODE_SECTION_DIVIDER} testID="barcode-test">
        {test.capture}
        {analysis && test.keys && <BarcodeTimingChart analysis={analysis} keys={test.keys} threshold={values.threshold} />}
        {analysis && (
          <View testID="barcode-test-verdict" className="gap-3 py-4">
            {analysis.detectedAsScan ? (
              <>
                <View className="min-h-9 flex-row items-center gap-2">
                  <CheckIcon size={18} className="shrink-0 text-success" />
                  <Text testID="barcode-test-headline" className="min-w-0 flex-1 wrap-anywhere text-base font-medium text-foreground">{t('barcode_scanning.detected', { code: analysis.code })}</Text>
                </View>
                <Text testID="barcode-test-detail" className="text-xs text-muted-foreground">
                  {t('barcode_scanning.detected_detail', { avg, threshold: values.threshold })}
                </Text>
              </>
            ) : analysis.nearMiss ? (
              <Notice tone="warning" testID="barcode-test-headline"
                title={t('barcode_scanning.near_miss', { avg, threshold: values.threshold })} />
            ) : !Number.isFinite(analysis.avgGapMs) ? (
              <Text testID="barcode-test-headline" className="text-sm text-muted-foreground">
                {t('barcode_scanning.single_key')}
              </Text>
            ) : (
              <Text testID="barcode-test-headline" className="text-sm text-muted-foreground">
                {t('barcode_scanning.ignored', { avg })}
              </Text>
            )}
            {analysis.suggestions.map((s) => (
              <Notice key={s.kind} tone="info" testID={`barcode-test-suggestion-${s.kind}`}
                title={s.kind === 'raise-threshold'
                  ? t('barcode_scanning.raise_threshold', { value: s.value, avg })
                  : s.kind === 'lower-min-chars'
                    ? t('barcode_scanning.lower_min_chars', { count: s.value })
                    : t('barcode_scanning.set_prefix', { value: s.value })}
                actions={[{ label: t('common.apply'), onPress: () => onChange(s.settings), testID: `barcode-test-apply-${s.kind}` }]} />
            ))}
            {analysis.shiftMangled && (
              <Notice tone="warning" testID="barcode-test-shift" title={t('barcode_scanning.shift_title')}>
                <Text>{t('barcode_scanning.shift_body')}</Text>
              </Notice>
            )}
            {analysis.trailingEnter && (
              <Text testID="barcode-test-trailing-enter" className="text-sm text-muted-foreground">
                {t('barcode_scanning.trailing_enter')}
              </Text>
            )}
          </View>
        )}
        {test.history && test.history.length > 0 && <BarcodeTestHistory history={test.history} />}
        {test.onOpenTroubleshooting && (
          <View className={cn('pb-4', coarse ? undefined : 'pt-3')}>
            <Button testID="barcode-test-troubleshooting-link" variant="link" size="sm" role="link"
              className={cn('self-start gap-1 px-0', coarse ? 'h-11' : 'h-auto py-0')}
              onPress={test.onOpenTroubleshooting}>
              <Text>{t('barcode_scanning.troubleshooting')}</Text>
              <View aria-hidden className="text-primary"><ExternalLinkIcon size={12} className="text-primary" /></View>
            </Button>
          </View>
        )}
      </SettingsGroup>
    )}
  </>);
}
