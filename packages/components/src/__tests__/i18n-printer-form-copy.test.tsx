import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { PrinterForm, type PrinterFormProps } from '../settings';

afterEach(cleanup);

const fr = { fr: {
  'common.name': 'Nom', 'common.cancel': 'Annuler', 'common.save': 'Enregistrer',
  'common.close': 'Fermer',
  'printer_form.not_saved': 'Non enregistré',
  'printer_form.connection': 'Connexion',
  'printer_form.connection_network': 'Réseau',
  'printer_form.connection_system': 'Boîte de dialogue d’impression',
  'printer_form.connection_bluetooth': 'Bluetooth (fr)',
  'printer_form.connection_usb': 'USB (fr)',
  'printer_form.vendor': 'Fournisseur',
  'printer_form.vendor_generic': 'Générique',
  'printer_form.address': 'Adresse',
  'printer_form.find_printers': 'Rechercher des imprimantes',
  'printer_form.no_printers_found': 'Aucune imprimante trouvée',
  'printer_form.found_label': '{name} – {address}',
  'printer_form.found_label_with_endpoint': '{name} – {address} ({endpoint})',
  'printer_form.web_endpoint': 'Point de terminaison pour l’impression web',
  'printer_form.web_endpoint_will_use': 'L’impression web utilisera {url}',
  'printer_form.port': 'Port (fr)',
  'printer_form.printer_language': 'Langage de l’imprimante',
  'printer_form.receipt_language': 'Langue du reçu',
  'printer_form.automatic': 'Automatique',
  'printer_form.code_page_cp437': 'Anglais',
  'printer_form.code_page_cp858': 'Europe occidentale',
  'printer_form.code_page_cp866': 'Cyrillique',
  'printer_form.code_page_cp737': 'Grec',
  'printer_form.paper_width': 'Largeur du papier',
  'printer_form.width_32': '32 — papier de 58 mm',
  'printer_form.width_42': '42 — 80 mm, anciennes imprimantes',
  'printer_form.width_48': '48 — 80 mm, la plupart des Epson et Star',
  'printer_form.width_64': '64 — 80 mm, petits caractères',
  'printer_form.width_custom': 'Personnalisée',
  'printer_form.select_language': 'Sélectionner le langage de l’imprimante',
  'printer_form.select_receipt_language': 'Sélectionner la langue du reçu',
  'printer_form.select_paper_width': 'Sélectionner la largeur du texte imprimé',
  'printer_form.select_drawer_connector': 'Sélectionner le connecteur du tiroir',
  'printer_form.characters_per_line': 'Caractères par ligne',
  'printer_form.drawer_warning': 'L’ouverture du tiroir-caisse dépend du langage d’émulation de l’imprimante. Si le tiroir ne s’ouvre pas, choisissez le langage correspondant au mode d’émulation de l’imprimante.',
  'printer_form.auto_cut': 'Coupe automatique',
  'printer_form.open_cash_drawer': 'Ouvrir le tiroir-caisse',
  'printer_form.drawer_connector': 'Connecteur du tiroir',
  'printer_form.drawer_pin2': 'Broche 2 / Tiroir 1',
  'printer_form.drawer_pin5': 'Broche 5 / Tiroir 2',
  'printer_form.set_as_default': 'Définir par défaut',
  'printer_form.test_print': 'Impression test',
  'printer_form.name_required': 'Le nom est requis',
  'printer_form.address_required': 'L’adresse est requise',
  'printer_form.port_range': 'Le port doit être entre 1 et 65535',
  'printer_form.columns_min': 'Au moins 1 caractère par ligne',
  'printer_form.discover_failed': 'Impossible de rechercher des imprimantes',
} };

const setup = (props: Partial<PrinterFormProps> = {}) => {
  const onSave = props.onSave ?? vi.fn(() => null);
  const onCancel = props.onCancel ?? vi.fn();
  const form = <><PrinterForm onSave={onSave} onCancel={onCancel} {...props} /><PortalHost /></>;
  const { rerender } = render(<I18nProvider locale="fr" resources={fr}>{form}</I18nProvider>);
  return { onSave, onCancel, setLocale: (locale: string) => rerender(<I18nProvider locale={locale} resources={fr}>{form}</I18nProvider>) };
};
const type = (field: string, value: string) => fireEvent.change(screen.getByTestId(`printer-form-${field}`), { target: { value } });
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));
const validFields = () => { type('name', '  Bar  '); type('address', ' 10.0.0.5 '); };
const error = () => screen.getByTestId('printer-form-error').textContent;

describe('PrinterForm catalogue copy', () => {
  it('translates row text, accessible names, choices and buttons', { timeout: 20_000 }, () => {
    setup({ connections: ['network', 'system', 'bluetooth', 'usb'], onTest: vi.fn(), onDiscover: vi.fn() });
    for (const [field, name] of Object.entries({ name: 'Nom', address: 'Adresse', port: 'Port (fr)' })) {
      expect(screen.getByText(name)).toBeTruthy();
      expect(screen.getByTestId(`printer-form-${field}`).getAttribute('aria-label')).toBe(name);
    }
    for (const name of ['Coupe automatique', 'Ouvrir le tiroir-caisse', 'Définir par défaut']) {
      expect(screen.getByText(name)).toBeTruthy();
      expect(screen.getByRole('switch', { name })).toBeTruthy();
    }
    press('open-drawer');
    for (const [name, items] of Object.entries({
      'Connexion': ['Réseau', 'Boîte de dialogue d’impression', 'Bluetooth (fr)', 'USB (fr)'],
      'Fournisseur': ['Epson', 'Star', 'Générique'],
    })) {
      expect(screen.getByText(name)).toBeTruthy();
      const group = screen.getByRole('group', { name });
      expect(within(group).getAllByRole('button').map((item) => item.textContent)).toEqual(items);
    }
    for (const [name, items] of Object.entries({
      'Langage de l’imprimante': ['ESC/POS', 'StarPRNT', 'Star Line'],
      'Langue du reçu': ['Automatique', 'Anglais', 'Europe occidentale', 'Cyrillique', 'Grec'],
      'Largeur du papier': ['32 — papier de 58 mm', '42 — 80 mm, anciennes imprimantes',
        '48 — 80 mm, la plupart des Epson et Star', '64 — 80 mm, petits caractères', 'Personnalisée'],
      'Connecteur du tiroir': ['Broche 2 / Tiroir 1', 'Broche 5 / Tiroir 2'],
    })) {
      expect(screen.getByText(name)).toBeTruthy();
      const trigger = screen.getByRole('combobox', { name });
      fireEvent.click(trigger);
      expect(screen.getAllByRole('option').map((item) => item.textContent)).toEqual(items);
      if (name === 'Largeur du papier') press('paper-custom');
      else fireEvent.click(trigger);
    }
    expect(screen.getByText('Caractères par ligne')).toBeTruthy();
    expect(screen.getByTestId('printer-form-columns').getAttribute('aria-label')).toBe('Caractères par ligne');
    for (const name of ['Annuler', 'Enregistrer', 'Impression test', 'Rechercher des imprimantes']) {
      expect(screen.getByRole('button', { name }).textContent).toBe(name);
    }
  });

  it('translates Close and a failed autosave in the current locale', async () => {
    const { setLocale } = setup({
      printer: { id: 'p1', name: 'Bar', connectionType: 'network', vendor: 'generic', address: '10.0.0.5' },
      onAutosave: vi.fn().mockRejectedValue(new Error('offline')),
    });
    expect(screen.getByRole('button', { name: 'Fermer' }).textContent).toBe('Fermer');
    press('auto-cut');
    await waitFor(() => expect(error()).toBe('Non enregistré'));
    setLocale('en');
    expect(screen.getByRole('button', { name: 'Close' }).textContent).toBe('Close');
    expect(error()).toBe('Not saved');
  });

  it('translates the drawer warning when vendor and language do not match', () => {
    setup();
    press('vendor-star');
    expect(screen.getByTestId('printer-form-drawer-warning').textContent).toBe(fr.fr['printer_form.drawer_warning']);
  });

  it('translates each validation error', () => {
    const { onSave } = setup();
    type('address', '10.0.0.5');
    type('name', '   ');
    press('save');
    expect(error()).toBe('Le nom est requis');
    type('name', 'Bar');
    type('address', '');
    press('save');
    expect(error()).toBe('L’adresse est requise');
    validFields();
    type('port', '0');
    press('save');
    expect(error()).toBe('Le port doit être entre 1 et 65535');
    type('port', '9100');
    press('paper');
    press('paper-custom');
    type('columns', '0');
    press('save');
    expect(error()).toBe('Au moins 1 caractère par ligne');
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ['Printer name taken', vi.fn(() => 'Printer name taken')],
    ['Async refusal', vi.fn(async () => 'Async refusal')],
    ['common.save', vi.fn(() => 'common.save')],
    ['common.cancel', vi.fn(async () => 'common.cancel')],
  ] as const)('shows the host refusal %s verbatim', async (text, onSave) => {
    setup({ onSave });
    validFields();
    press('save');
    await waitFor(() => expect(error()).toBe(text));
  });

  it('translates the found printer row name', async () => {
    setup({ onDiscover: vi.fn(async () => [{ name: 'Front', address: '10.0.0.7' }]) });
    press('discover');
    const row = await screen.findByTestId('printer-form-found-0');
    expect(row.getAttribute('aria-label')).toBe('Front – 10.0.0.7');
  });

  it('translates the web endpoint title, found printer line and accessible name', async () => {
    setup({
      onDiscover: async () => [{ name: 'Front', address: '10.0.0.7' }],
      webEndpoint: ({ address }) => ({ url: `https://${address}`, explanation: 'HTTPS requis' }),
    });
    validFields();
    expect(screen.getByText('Point de terminaison pour l’impression web')).toBeTruthy();
    expect(screen.getByTestId('printer-form-endpoint-explanation').textContent).toBe('HTTPS requis');
    press('discover');
    const row = await screen.findByTestId('printer-form-found-0');
    expect(within(row).getByText('L’impression web utilisera https://10.0.0.7')).toBeTruthy();
    expect(row.getAttribute('aria-label')).toBe('Front – 10.0.0.7 (L’impression web utilisera https://10.0.0.7)');
  });

  it('translates discovery failures and clears them on a new search', async () => {
    const onDiscover = vi.fn().mockRejectedValueOnce(new Error('denied')).mockResolvedValue([]);
    const { setLocale } = setup({ onDiscover });
    press('discover');
    await waitFor(() => expect(error()).toBe('Impossible de rechercher des imprimantes'));
    setLocale('en');
    expect(error()).toBe('Could not search for printers');
    setLocale('fr');
    press('discover');
    expect(await screen.findByText('Aucune imprimante trouvée')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the validation error through discovery and renders it in the current locale', async () => {
    const { setLocale } = setup({ onDiscover: vi.fn().mockResolvedValue([]) });
    press('save');
    expect(error()).toBe('Le nom est requis');
    press('discover');
    expect(await screen.findByText('Aucune imprimante trouvée')).toBeTruthy();
    expect(error()).toBe('Le nom est requis');
    setLocale('en');
    expect(error()).toBe('Name is required');
  });
});
