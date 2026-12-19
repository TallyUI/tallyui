/**
 * Settings › Display: appearance (theme), scale, icons and fonts, device-local through `useAppSettings`.
 * Port of WCPOS v2 `packages/core/src/screens/main/settings/theme.tsx` (`ThemeSettingsContent`,
 * `ScaleSection`, `IconsSection`, `FontsSection`); the labels are v2's English strings from
 * `core/contexts/translations/locales/en/core.json`.
 */
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { useId, useState } from 'react';
import type { JSX } from 'react';
import { UI_SCALES, UI_THEMES, type AppSettingKey, type AppSettings, type UiScale, type UiTheme, type useAppSettings } from '@tallyui/pos';
import { RadioGroup as RadioGroupPrimitive } from '@tallyui/primitives';
import { FONT_SETTINGS, cn, fontFamilyStyle } from '@tallyui/theme';
import { FontProvider, useFontType } from '../fonts';
import { useT } from '../i18n';
import { CheckIcon } from '../ui/icon/check-icon';
import { DesktopIcon } from '../ui/icon/desktop-icon';
import { IconSetProvider } from '../ui/icon/icon-set';
import { ICON_SETS, ICON_SETTINGS, resolveIconSet } from '../ui/icon/icon-sets';
import { MoonIcon } from '../ui/icon/moon-icon';
import { SearchIcon } from '../ui/icon/search-icon';
import { SettingsIcon } from '../ui/icon/settings-icon';
import { ShoppingCartIcon } from '../ui/icon/shopping-cart-icon';
import { SunIcon } from '../ui/icon/sun-icon';
import { ViewGridIcon } from '../ui/icon/view-grid-icon';
import { ViewListIcon } from '../ui/icon/view-list-icon';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Text } from '../ui/text';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import { SettingsGroup } from './settings-group';

type FontSetting = (typeof FONT_SETTINGS)[number];

export interface DisplaySettingsProps {
  /** The hook's settings: `<DisplaySettings {...useAppSettings(db.app_settings)} />`. */
  settings: Pick<AppSettings, 'ui.theme' | 'ui.scale' | 'ui.font' | 'ui.icons'>;
  setSetting: ReturnType<typeof useAppSettings>['setSetting'];
  className?: string;
  /** `card` (default) boxes each section in its own bordered card. `flat` draws v2's page: no box around a section, a rule between sections, and the controls start at the section title's left edge. Use it when the host already draws the page card. */
  variant?: 'card' | 'flat';
}

const THEME_OPTIONS: Record<UiTheme, { label: string; description: string }> = {
  system: { label: 'display_settings.theme_system', description: 'display_settings.theme_system_description' },
  light: { label: 'display_settings.theme_light', description: 'display_settings.theme_light_description' },
  dark: { label: 'display_settings.theme_dark', description: 'display_settings.theme_dark_description' },
};

const THEME_GLYPHS: Record<UiTheme, typeof DesktopIcon> = { system: DesktopIcon, light: SunIcon, dark: MoonIcon };

// v2 theme.tsx MIN_TILE_WIDTH: a theme tile is never narrower than this.
const MIN_TILE_WIDTH = 128;
// v2 theme.tsx TILE_GAP: the gap-2 between tiles and between rows.
const TILE_GAP = 8;
// v2 theme.tsx MIN_COLUMNS: two tiles a row however narrow the grid.
const MIN_COLUMNS = 2;
// v2 theme.tsx MAX_COLUMNS: five tiles a row however wide the grid.
const MAX_COLUMNS = 5;

// v2 theme.tsx themeColumns: as many columns as fit tiles of MIN_TILE_WIDTH, clamped to MIN_COLUMNS..MAX_COLUMNS.
function themeColumns(width: number): number {
  return Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.floor((width + TILE_GAP) / (MIN_TILE_WIDTH + TILE_GAP))));
}

const SCALE_LABELS: Record<UiScale, string> = {
  auto: 'common.auto', compact: 'display_settings.scale_compact', regular: 'display_settings.scale_regular', spacious: 'display_settings.scale_spacious',
};

const FONT_KEYS = { auto: 'display_settings.match_theme', system: 'display_settings.font_system' };
const FONT_NAMES: Record<Exclude<FontSetting, 'auto' | 'system'>, string> = {
  instrument: 'DM Sans · Instrument Serif',
  grotesk: 'Space Grotesk',
  fraunces: 'DM Sans · Fraunces',
  manrope: 'Manrope',
};

function fontLabel(id: FontSetting, t: ReturnType<typeof useT>): string {
  return id === 'auto' || id === 'system' ? t(FONT_KEYS[id]) : FONT_NAMES[id];
}

type IconSetting = (typeof ICON_SETTINGS)[number];
const ICON_NAMES: Record<Exclude<IconSetting, 'auto'>, string> = {
  tabler: 'Tabler 1.5', hugeicons: 'Hugeicons', phosphor: 'Phosphor',
};

function iconLabel(id: IconSetting, t: ReturnType<typeof useT>): string {
  return id === 'auto' ? t('display_settings.match_theme') : ICON_NAMES[id];
}

interface OptionRowProps {
  id: string;
  testID: string;
  flat: boolean;
  label: string;
  selected: boolean;
  onSelect: () => void;
  right?: JSX.Element;
}

// The radio takes its name from the visible label, as v2's RadioGroupOption does, so the label is not read twice.
// Flat rows use py-2 like RadioGroupOption in v2's theme settings, so the Icons rows pitch 36 px.
function OptionRow({ id, testID, flat, label, selected, onSelect, right }: OptionRowProps): JSX.Element {
  const labelID = `display-settings-option-${useId().replace(/:/g, '')}`;
  return (
    <View testID={`${testID}-row`} className={flat ? 'flex-row items-center gap-3 py-2' : 'flex-row items-center gap-3 px-4 py-3'}>
      <RadioGroupItem value={id} testID={testID} aria-labelledby={labelID} />
      <View className="flex-1 gap-0.5">
        <Text nativeID={labelID} className="text-sm font-medium text-muted-foreground" onPress={onSelect}>{label}</Text>
      </View>
      {/* v2's RadioGroupOption makes the trailing slot part of the option's press target, not a second accessible control. */}
      {right && (
        <Pressable accessible={false} tabIndex={-1} testID={`${testID}-right`} onPress={() => { if (!selected) onSelect(); }}>
          {right}
        </Pressable>
      )}
    </View>
  );
}

// The specimens follow v2's FontsSection (body, tabular numbers, display face). font-semibold stands in for v2's font-strong.
function FontSamples({ testID }: { testID: string }): JSX.Element {
  const { type } = useFontType();
  const isWeb = Platform.OS === 'web';
  const t = useT();
  return (
    <View className="flex-row gap-3" testID={`${testID}-samples`}>
      <Text className="text-lg text-foreground">Aa</Text>
      <Text className="text-lg text-foreground tabular-nums">12.50</Text>
      <Text className={cn('text-lg font-semibold text-foreground', type.displayItalic && 'italic')} style={fontFamilyStyle(type.display, isWeb)}>
        {t('common.total')}
      </Text>
    </View>
  );
}

export function DisplaySettings({ settings, setSetting, className, variant = 'card' }: DisplaySettingsProps): JSX.Element {
  const t = useT();
  const save = <K extends AppSettingKey>(key: K, value: AppSettings[K]) => {
    setSetting(key, value).catch((error: unknown) => console.error('Failed to save display setting', error));
  };
  const theme = settings['ui.theme'];
  const scale = settings['ui.scale'];
  // A retired or unknown set shows Auto, as `resolveTypeSet` falls back.
  const font = FONT_SETTINGS.find((id) => id === settings['ui.font']) ?? 'auto';
  const icons = ICON_SETTINGS.find((id) => id === settings['ui.icons']) ?? 'auto';
  const flat = variant === 'flat';
  // Before the grid's first layout the window decides the columns, as v2; then the grid's measured width does.
  const { width: windowWidth } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState<number | undefined>();
  const columns = themeColumns(gridWidth ?? windowWidth);
  // v2 puts the theme grid in a pt-2 wrapper below a stacked PropertyRow. Its empty value (gap-1 + py-1)
  // and the wrapper put the cards 12 px lower than the Scale control in its section.
  // The SettingsSection rule sits 16 px below the last row, so Scale leaves 4 px (py-1) + 16 px.
  const divider = flat ? 'border-t border-border pt-4' : undefined;

  return (
    <View className={cn(flat ? 'gap-4' : 'gap-6', className)}>
      <SettingsGroup
        variant={variant}
        testID="display-settings-theme"
        title={t('display_settings.appearance')}
        description={t('display_settings.theme_description')}
        status={theme === 'system'
          ? t('display_settings.following_system_theme')
          : t('display_settings.current_theme', { theme: t(THEME_OPTIONS[theme].label) })}
      >
        <RadioGroupPrimitive.Root
          value={theme} onValueChange={(value) => save('ui.theme', value as UiTheme)} aria-label={t('display_settings.theme')}
          className={flat ? 'w-full gap-2 pt-8' : 'w-full gap-2 p-3'}
        >
          {/* v2's TileGrid: rows of equal min-w-0 flex-1 cells, a short last row padded with empty cells. Measured inside the Root's padding. */}
          <View
            testID="settings-theme-grid" className="w-full gap-2"
            onLayout={(e) => { const next = Math.round(e.nativeEvent.layout.width); setGridWidth((prev) => (prev === next ? prev : next)); }}
          >
            {Array.from({ length: Math.ceil(UI_THEMES.length / columns) }, (_, row) => (
              <View key={row} testID={`settings-theme-row-${row}`} className="flex-row gap-2">
                {Array.from({ length: columns }, (_, column) => {
                  const id = UI_THEMES[row * columns + column];
                  if (!id) return <View key={column} className="min-w-0 flex-1" />;
                  const Glyph = THEME_GLYPHS[id];
                  const label = t(THEME_OPTIONS[id].label);
                  const description = t(THEME_OPTIONS[id].description);
                  // The card fills its cell's height and centres its content, so a row's cards match as v2's tiles do.
                  return (
                    <View key={id} className="min-w-0 flex-1">
                      <RadioGroupPrimitive.Item
                        value={id} testID={`settings-theme-${id}`} aria-label={label}
                        className={cn(
                          'flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-3 web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring',
                          theme === id ? 'border-primary bg-selected' : 'border-border bg-card web:hover:bg-accent',
                        )}
                      >
                        <Glyph size={18} className="text-foreground" />
                        <Text className="text-center text-sm font-semibold text-foreground">{label}</Text>
                        <Text className="text-center text-xs text-muted-foreground">{description}</Text>
                      </RadioGroupPrimitive.Item>
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        </RadioGroupPrimitive.Root>
      </SettingsGroup>

      <SettingsGroup
        variant={variant}
        testID="display-settings-scale"
        className={divider}
        title={t('display_settings.scale')}
        description={t('display_settings.scale_description')}
        status={t('display_settings.current_scale', { scale: t(SCALE_LABELS[scale]) })}
      >
        <View testID="settings-scale-box" className={flat ? 'items-start pt-5 pb-1' : 'items-start p-3'}>
          <ToggleGroup
            type="single" attached value={scale} aria-label={t('display_settings.scale')} className="max-w-full"
            onValueChange={(value) => { if (value) save('ui.scale', value as UiScale); }}
          >
            {/* Below sm the four steps size to their labels (px-2); from sm up they share equal px-3 cells as in v2. Equal px-3 cells also keep every label on one line at 360 px (#2880 review: about 4 px spare in the card, 7 flat; v2 about 7), so the phone sizing is a layout choice, not a fit fix. */}
            {UI_SCALES.map((id) => (
              <ToggleGroupItem key={id} value={id} testID={`settings-scale-${id}`} className="min-w-0 flex-auto px-2 sm:flex-1 sm:px-3">
                <Text>{t(SCALE_LABELS[id])}</Text>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </View>
      </SettingsGroup>

      <SettingsGroup
        variant={variant}
        testID="display-settings-icons"
        className={divider}
        title={t('display_settings.icons')}
        description={t('display_settings.icons_description')}
        status={t('display_settings.current_icons', { icons: iconLabel(icons, t) })}
      >
        <RadioGroup value={icons} onValueChange={(value) => save('ui.icons', value)} aria-label={t('display_settings.icons')} className={flat ? 'gap-0 pt-2' : 'gap-0'}>
          {ICON_SETTINGS.map((id) => (
            <OptionRow
              key={id} id={id} testID={`settings-icons-${id}`} label={iconLabel(id, t)}
              flat={flat}
              selected={icons === id}
              onSelect={() => save('ui.icons', id)}
              right={(
                <IconSetProvider set={ICON_SETS[resolveIconSet(id)]}>
                  <View className="flex-row gap-2" testID={`settings-icons-${id}-samples`}>
                    <ShoppingCartIcon size={20} className="text-foreground" />
                    <SearchIcon size={20} className="text-foreground" />
                    <ViewGridIcon size={20} className="text-foreground" />
                    <ViewListIcon size={20} className="text-foreground" />
                    <SettingsIcon size={20} className="text-foreground" />
                    {/* v2's sixth sample is 'confirmed', which ICON_NAMES lacks; check is its nearest glyph. */}
                    <CheckIcon size={20} className="text-foreground" />
                  </View>
                </IconSetProvider>
              )}
            />
          ))}
        </RadioGroup>
      </SettingsGroup>

      <SettingsGroup
        variant={variant}
        testID="display-settings-fonts"
        className={divider}
        title={t('display_settings.fonts')}
        description={t('display_settings.fonts_description')}
        status={t('display_settings.current_fonts', { fonts: fontLabel(font, t) })}
      >
        <RadioGroup value={font} onValueChange={(value) => save('ui.font', value)} aria-label={t('display_settings.fonts')} className={flat ? 'gap-0 pt-2' : 'gap-0'}>
          {FONT_SETTINGS.map((id) => (
            <OptionRow
              key={id} id={id} testID={`settings-fonts-${id}`} label={fontLabel(id, t)}
              flat={flat}
              selected={font === id}
              onSelect={() => save('ui.font', id)}
              right={id === 'auto'
                ? <FontSamples testID={`settings-fonts-${id}`} />
                : <FontProvider font={id}><FontSamples testID={`settings-fonts-${id}`} /></FontProvider>}
            />
          ))}
        </RadioGroup>
      </SettingsGroup>
    </View>
  );
}
