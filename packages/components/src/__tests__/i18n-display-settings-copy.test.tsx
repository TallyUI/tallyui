import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { DisplaySettings, type DisplaySettingsProps } from '../settings';

const fr = { fr: {
  'display_settings.appearance': 'Apparence',
  'display_settings.theme': 'Thème',
  'display_settings.theme_description': 'Choisissez un thème pour l’app.',
  'display_settings.following_system_theme': 'Suit le thème du système',
  'display_settings.current_theme': 'Thème actuel : {theme}',
  'display_settings.theme_system': 'Système',
  'display_settings.theme_system_description': 'Suivre les réglages de l’appareil',
  'display_settings.theme_light': 'Clair',
  'display_settings.theme_light_description': 'Net et lumineux',
  'display_settings.theme_dark': 'Sombre',
  'display_settings.theme_dark_description': 'Reposant pour les yeux',
  'display_settings.scale': 'Échelle',
  'display_settings.scale_description': 'Automatique suit la taille de la fenêtre.',
  'display_settings.current_scale': 'Échelle actuelle : {scale}',
  'common.auto': 'Automatique',
  'display_settings.scale_compact': 'Compacte',
  'display_settings.scale_regular': 'Normale',
  'display_settings.scale_spacious': 'Spacieuse',
  'display_settings.fonts': 'Polices',
  'display_settings.fonts_description': 'La police du texte sur cet appareil. « Comme le thème » suit le thème choisi.',
  'display_settings.current_fonts': 'Polices actuelles : {fonts}',
  'display_settings.font_system': 'Police du système',
  'display_settings.match_theme': 'Comme le thème',
  'display_settings.icons': 'Icônes',
  'display_settings.icons_description': 'La famille d’icônes sur cet appareil. « Comme le thème » suit le thème choisi.',
  'display_settings.current_icons': 'Icônes actuelles : {icons}',
} };

const defaults: DisplaySettingsProps['settings'] = { 'ui.theme': 'system', 'ui.scale': 'auto', 'ui.font': 'auto', 'ui.icons': 'auto' };

function setup(settings: Partial<DisplaySettingsProps['settings']> = {}) {
  const setSetting = vi.fn<DisplaySettingsProps['setSetting']>(() => Promise.resolve());
  const { container } = render(
    <I18nProvider locale="fr" resources={fr}>
      <DisplaySettings settings={{ ...defaults, ...settings }} setSetting={setSetting} />
    </I18nProvider>,
  );
  return { container, setSetting };
}

afterEach(cleanup);

it('uses French for visible and accessible group titles and descriptions', () => {
  const { container } = setup();
  expect(screen.getByText('Choisissez un thème pour l’app.')).toBeTruthy();
  expect(screen.getByText('Suit le thème du système')).toBeTruthy();
  expect(screen.getByText('Échelle actuelle : Automatique')).toBeTruthy();
  expect(screen.getByText('Polices actuelles : Comme le thème')).toBeTruthy();
  expect(screen.getByText('Icônes actuelles : Comme le thème')).toBeTruthy();
  // The theme section's visible title is Apparence; its radiogroup keeps the name Thème.
  for (const [title, name, control] of [
    ['Apparence', 'Thème', 'settings-theme-light'], ['Échelle', 'Échelle', 'settings-scale-auto'],
    ['Polices', 'Polices', 'settings-fonts-system'], ['Icônes', 'Icônes', 'settings-icons-auto'],
  ] as const) {
    expect(screen.getByText(title)).toBeTruthy();
    expect(container.querySelector(`[aria-label="${name}"]`)?.contains(screen.getByTestId(control))).toBe(true);
  }
  expect(screen.queryByText('Thème')).toBeNull();
  for (const description of [fr.fr['display_settings.scale_description'], fr.fr['display_settings.fonts_description'], fr.fr['display_settings.icons_description']]) {
    expect(screen.getByText(description)).toBeTruthy();
  }
  const allowedLabels = [...Object.values(fr.fr), 'DM Sans · Instrument Serif', 'Space Grotesk', 'DM Sans · Fraunces', 'Manrope', 'Tabler 1.5', 'Hugeicons', 'Phosphor'];
  container.querySelectorAll('[aria-label]').forEach((element) => expect(allowedLabels).toContain(element.getAttribute('aria-label')));
});

it('translates theme and scale choices without changing the saved theme', () => {
  const { setSetting } = setup();
  for (const text of ['Système', 'Suivre les réglages de l’appareil', 'Clair', 'Net et lumineux', 'Sombre', 'Reposant pour les yeux']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.getByTestId('settings-theme-light').getAttribute('aria-label')).toBe('Clair');
  for (const [id, label] of [['auto', 'Automatique'], ['compact', 'Compacte'], ['regular', 'Normale'], ['spacious', 'Spacieuse']] as const) {
    expect(screen.getByTestId(`settings-scale-${id}`).textContent).toBe(label);
  }
  fireEvent.click(screen.getByTestId('settings-theme-dark'));
  expect(setSetting).toHaveBeenCalledWith('ui.theme', 'dark');
});

it('translates font and icon choices but keeps family names literal', () => {
  setup();
  for (const [id, label] of [
    ['settings-fonts-auto', 'Comme le thème'], ['settings-fonts-system', 'Police du système'],
    ['settings-fonts-grotesk', 'Space Grotesk'], ['settings-fonts-instrument', 'DM Sans · Instrument Serif'],
    ['settings-icons-auto', 'Comme le thème'], ['settings-icons-tabler', 'Tabler 1.5'], ['settings-icons-phosphor', 'Phosphor'],
  ] as const) {
    const labelID = screen.getByTestId(id).getAttribute('aria-labelledby');
    expect(labelID).not.toBeNull();
    expect(document.getElementById(labelID!)?.textContent).toBe(label);
  }
  expect(screen.getAllByText('Comme le thème')).toHaveLength(2);
});
