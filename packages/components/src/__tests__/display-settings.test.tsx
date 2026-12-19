import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRxDatabase } from 'rxdb';
import { getRxStorageMemory } from 'rxdb/plugins/storage-memory';
import { wrappedValidateAjvStorage } from 'rxdb/plugins/validate-ajv';
import { appSettingCollection, readAppSettings, useAppSettings, type AppSettingCollection } from '@tallyui/pos';
import { FontProvider } from '../fonts';
import { DisplaySettings, type DisplaySettingsProps } from '../settings';
import { ICON_SET_IDS, ICON_SETS, IconSetProvider, ShoppingCartIcon } from '../ui';
import { SunIcon } from '../ui/icon/sun-icon';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Text: withClass(rn.Text) };
});

const defaults: DisplaySettingsProps['settings'] = { 'ui.theme': 'system', 'ui.scale': 'auto', 'ui.font': 'auto', 'ui.icons': 'auto' };

function setup(settings: Partial<DisplaySettingsProps['settings']> = {}) {
  const setSetting = vi.fn<DisplaySettingsProps['setSetting']>(() => Promise.resolve());
  render(<DisplaySettings settings={{ ...defaults, ...settings }} setSetting={setSetting} />);
  return setSetting;
}

const checked = (testID: string) => screen.getByTestId(testID).getAttribute('aria-checked');
const pressed = (testID: string) => screen.getByTestId(testID).getAttribute('aria-pressed');

afterEach(cleanup);

describe('DisplaySettings', () => {
  it('renders every choice in each section', () => {
    setup();
    for (const label of ['Appearance', 'Scale', 'Fonts', 'System', 'Light', 'Dark', 'Follow your device settings']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    for (const label of ['Auto', 'Compact', 'Regular', 'Spacious']) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getAllByText('Match theme')).toHaveLength(2);
    for (const label of ['DM Sans · Instrument Serif', 'Space Grotesk', 'DM Sans · Fraunces', 'Manrope', 'Icons', 'Tabler 1.5', 'Hugeicons', 'Phosphor']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getAllByRole('radio')).toHaveLength(13);
  });

  it('names each font and icon radio by its visible label, once', () => {
    setup();
    for (const [id, text] of [
      ['settings-fonts-auto', 'Match theme'],
      ['settings-fonts-manrope', 'Manrope'],
      ['settings-icons-auto', 'Match theme'],
      ['settings-icons-phosphor', 'Phosphor'],
    ] as const) {
      const radio = screen.getByTestId(id);
      expect(radio.getAttribute('aria-label')).toBeNull();
      const labelID = radio.getAttribute('aria-labelledby');
      expect(labelID).not.toBeNull();
      const label = document.getElementById(labelID!);
      expect(label).not.toBeNull();
      expect(screen.getByTestId(`${id}-row`).contains(label)).toBe(true);
      expect(label!.textContent).toBe(text);
    }
    expect(screen.getByRole('radio', { name: 'Manrope' })).toBe(screen.getByTestId('settings-fonts-manrope'));
    expect(screen.getByTestId('settings-fonts-auto').getAttribute('aria-labelledby'))
      .not.toBe(screen.getByTestId('settings-icons-auto').getAttribute('aria-labelledby'));
  });

  it('describes the theme and shows the default display values', () => {
    setup();
    expect(screen.getByText('Choose a theme for the app. Custom themes provide different color schemes.')).toBeTruthy();
    expect(screen.getByText('Following system theme')).toBeTruthy();
    expect(screen.getByText('Current scale: Auto')).toBeTruthy();
    expect(screen.getByText('Current fonts: Match theme')).toBeTruthy();
    expect(screen.getByText('Current icons: Match theme')).toBeTruthy();
  });

  it('shows the current labels for explicit display choices', () => {
    setup({ 'ui.theme': 'dark', 'ui.scale': 'compact', 'ui.font': 'grotesk', 'ui.icons': 'hugeicons' });
    expect(screen.getByText('Current theme: Dark')).toBeTruthy();
    expect(screen.getByText('Current scale: Compact')).toBeTruthy();
    expect(screen.getByText('Current fonts: Space Grotesk')).toBeTruthy();
    expect(screen.getByText('Current icons: Hugeicons')).toBeTruthy();
    expect(screen.queryByText('Following system theme')).toBeNull();
  });

  it('shows the current values as selected', () => {
    setup({ 'ui.theme': 'dark', 'ui.scale': 'compact', 'ui.font': 'grotesk', 'ui.icons': 'hugeicons' });
    expect(checked('settings-theme-dark')).toBe('true');
    expect(checked('settings-theme-system')).toBe('false');
    expect(pressed('settings-scale-compact')).toBe('true');
    expect(pressed('settings-scale-auto')).toBe('false');
    expect(checked('settings-fonts-grotesk')).toBe('true');
    expect(checked('settings-fonts-auto')).toBe('false');
    expect(checked('settings-icons-hugeicons')).toBe('true');
    expect(checked('settings-icons-auto')).toBe('false');
  });

  it('draws a different glyph on each theme card', () => {
    setup();
    const glyphs = ['system', 'light', 'dark'].map((id) => {
      const icons = screen.getByTestId(`settings-theme-${id}`).querySelectorAll('svg');
      expect(icons).toHaveLength(1);
      return icons[0]!.outerHTML;
    });
    expect(new Set(glyphs).size).toBe(3);
  });

  it('draws the theme glyphs in the chosen icon family', () => {
    render(
      <IconSetProvider set={ICON_SETS.phosphor}>
        <DisplaySettings settings={defaults} setSetting={vi.fn<DisplaySettingsProps['setSetting']>()} />
      </IconSetProvider>,
    );
    const light = screen.getByTestId('settings-theme-light').querySelector('svg')!.outerHTML;
    const sun = <SunIcon size={18} className="text-foreground" />;
    const { container } = render(<IconSetProvider set={ICON_SETS.phosphor}>{sun}</IconSetProvider>);
    expect(light).toBe(container.querySelector('svg')!.outerHTML);
    expect(light).not.toBe(render(sun).container.querySelector('svg')!.outerHTML);
  });

  it('shows Auto for a font that is not offered', () => {
    setup({ 'ui.font': 'retired' });
    expect(checked('settings-fonts-auto')).toBe('true');
    expect(screen.getByText('Current fonts: Match theme')).toBeTruthy();
  });

  it('draws Aa, tabular 12.50 and Total in each font row', () => {
    setup();
    for (const id of ['auto', 'system', 'instrument', 'grotesk', 'fraunces', 'manrope']) {
      const samples = screen.getByTestId(`settings-fonts-${id}-samples`).children;
      expect(Array.from(samples, (sample) => sample.textContent)).toEqual(['Aa', '12.50', 'Total']);
      expect(samples[1]!.getAttribute('data-class')?.split(' ')).toContain('tabular-nums');
    }
  });

  it("draws each set's Total in its display face, italic where the set is", () => {
    setup();
    for (const [id, family, italic] of [
      ['instrument', 'Instrument Serif', true],
      ['fraunces', 'Fraunces', true],
      ['grotesk', 'Space Grotesk', false],
      ['manrope', 'Manrope', false],
      ['system', '', false],
    ] as const) {
      const samples = screen.getByTestId(`settings-fonts-${id}-samples`).children;
      const total = samples[2] as HTMLElement;
      expect(total.getAttribute('data-class')?.split(' ').includes('italic')).toBe(italic);
      if (id === 'system') {
        expect(total.style.fontFamily).toBe('');
        expect((samples[0] as HTMLElement).style.fontFamily).toBe('');
      } else {
        expect(total.style.fontFamily).toContain(family);
      }
      if (id === 'manrope') expect((samples[0] as HTMLElement).style.fontFamily).toContain('Manrope');
      if (id === 'instrument') expect((samples[1] as HTMLElement).style.fontFamily).toContain('JetBrains Mono');
    }
  });

  it("draws Match theme's samples in the app's active set, under the screen's FontProvider, and each other row in its own", () => {
    render(
      <FontProvider font="auto" autoTypeSet="fraunces">
        <DisplaySettings settings={defaults} setSetting={vi.fn(() => Promise.resolve())} />
      </FontProvider>,
    );
    const auto = screen.getByTestId('settings-fonts-auto-samples').children[2] as HTMLElement;
    const system = screen.getByTestId('settings-fonts-system-samples').children[2] as HTMLElement;
    const grotesk = screen.getByTestId('settings-fonts-grotesk-samples').children[2] as HTMLElement;
    expect(auto.style.fontFamily).toContain('Fraunces');
    expect(auto.getAttribute('data-class')?.split(' ').includes('italic')).toBe(true);
    expect(system.style.fontFamily).toBe('');
    expect(system.getAttribute('data-class')?.split(' ').includes('italic')).toBe(false);
    expect(grotesk.style.fontFamily).toContain('Space Grotesk');
  });

  it("selects a font or icon set from its row's trailing slot, as v2's RadioGroupOption", () => {
    const setSetting = setup();
    fireEvent.click(screen.getByTestId('settings-fonts-manrope-right'));
    fireEvent.click(screen.getByTestId('settings-icons-phosphor-right'));
    expect(setSetting.mock.calls).toEqual([['ui.font', 'manrope'], ['ui.icons', 'phosphor']]);
    fireEvent.click(screen.getByTestId('settings-fonts-auto-right'));
    expect(setSetting).toHaveBeenCalledTimes(2);
  });

  it('writes each choice under its key', () => {
    const setSetting = setup();
    fireEvent.click(screen.getByTestId('settings-theme-light'));
    fireEvent.click(screen.getByTestId('settings-scale-spacious'));
    fireEvent.click(screen.getByTestId('settings-fonts-manrope'));
    fireEvent.click(screen.getByTestId('settings-icons-phosphor'));
    fireEvent.click(screen.getByText('Dark'));
    expect(setSetting.mock.calls).toEqual([
      ['ui.theme', 'light'], ['ui.scale', 'spacious'], ['ui.font', 'manrope'], ['ui.icons', 'phosphor'], ['ui.theme', 'dark'],
    ]);
  });

  it('shows Match theme for an icon set that is not offered', () => {
    setup({ 'ui.icons': 'retired' });
    expect(checked('settings-icons-auto')).toBe('true');
    expect(screen.getByText('Current icons: Match theme')).toBeTruthy();
  });

  it("draws each row's samples in its own family and Match theme as Tabler", () => {
    setup();
    const firstGlyph = (id: string) => screen.getByTestId(`settings-icons-${id}-samples`).querySelector('svg')!.outerHTML;
    const cart = <ShoppingCartIcon size={20} className="text-foreground" />;
    for (const id of ICON_SET_IDS) {
      const { container } = render(<IconSetProvider set={ICON_SETS[id]}>{cart}</IconSetProvider>);
      expect(firstGlyph(id)).toBe(container.querySelector('svg')!.outerHTML);
    }
    const builtIn = render(cart).container.querySelector('svg')!.outerHTML;
    expect(new Set([...ICON_SET_IDS.map(firstGlyph), builtIn]).size).toBe(4);
    expect(firstGlyph('auto')).toBe(firstGlyph('tabler'));
  });

  it('ignores a second press on the selected scale', () => {
    const setSetting = setup({ 'ui.scale': 'regular' });
    fireEvent.click(screen.getByTestId('settings-scale-regular'));
    expect(setSetting).not.toHaveBeenCalled();
  });

  it('logs a failed write', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const setSetting = setup();
    setSetting.mockRejectedValueOnce(new Error('no collection'));
    fireEvent.click(screen.getByTestId('settings-theme-dark'));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Failed to save display setting', expect.any(Error)));
    error.mockRestore();
  });

  it('stores the choice through useAppSettings', async () => {
    const db = await createRxDatabase<{ app_settings: AppSettingCollection }>({
      name: `displaysettings${Math.random().toString(36).slice(2)}`,
      storage: wrappedValidateAjvStorage({ storage: getRxStorageMemory() }),
      multiInstance: false,
    });
    try {
      await db.addCollections({ app_settings: appSettingCollection() });
      function Wired() {
        return <DisplaySettings {...useAppSettings(db.app_settings)} />;
      }
      render(<Wired />);
      fireEvent.click(screen.getByTestId('settings-scale-compact'));
      await waitFor(() => expect(pressed('settings-scale-compact')).toBe('true'));
      expect((await readAppSettings(db.app_settings))['ui.scale']).toBe('compact');
    } finally {
      cleanup();
      await db.remove();
    }
  });
});
