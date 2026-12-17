import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrinterProfile } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { PrintingSettings, type PrintingSettingsProps } from '../settings';

const fr = { fr: {
  'common.detail_separator': ' – ',
  'printing_settings.printers': 'Imprimantes',
  'printing_settings.printers_description': 'Périphériques pouvant recevoir les reçus.',
  'printing_settings.print_dialog': 'Boîte de dialogue d’impression',
  'printing_settings.print_dialog_builtin': 'Boîte de dialogue d’impression · intégrée',
  'printing_settings.default': 'Par défaut',
  'printing_settings.test_print': 'Impression test',
  'printing_settings.more_actions': 'Plus d’actions',
  'printing_settings.copy_setup_report': 'Copier le rapport de configuration',
  'printing_settings.set_default': 'Définir par défaut',
  'printing_settings.delete': 'Supprimer',
  'printing_settings.no_printers': 'Aucune imprimante configurée',
  'printing_settings.no_printers_hint': 'Ajoutez une imprimante pour y envoyer directement les reçus. Sans imprimante, la boîte de dialogue d’impression reste disponible.',
  'printing_settings.open_printer_guide': 'Ouvrir le guide des imprimantes',
  'printing_settings.add_printer': 'Ajouter une imprimante',
  'printing_settings.having_trouble': 'Un problème ?',
  'printing_settings.receipt_templates': 'Modèles de reçu',
  'printing_settings.report_templates': 'Modèles de rapport',
  'printing_settings.closure_templates': 'Modèles de clôture',
  'printing_settings.templates_description': 'Choisissez l’imprimante à utiliser pour chaque modèle.',
  'printing_settings.no_templates': 'Aucun modèle actif trouvé.',
  'printing_settings.auto_printer': 'Auto (fr) — {printer}',
  'printing_settings.unavailable_printer': 'Imprimante indisponible',
  'printing_settings.thermal': 'Thermique {paper}',
  'printing_settings.printer_for': 'Imprimante pour {title}',
  'printing_settings.delete_title': 'Supprimer {name} ?',
  'printing_settings.delete_routed': 'Les reçus destinés à cette imprimante seront imprimés en mode automatique.',
  'common.edit': 'Modifier',
  'common.cancel': 'Annuler',
} };

const dialog: PrinterProfile = { id: 'dialog', name: 'Print Dialog', connectionType: 'system', isBuiltIn: true, isDefault: true };
const epson: PrinterProfile = { id: 'epson', name: 'Front counter', connectionType: 'network', address: '192.168.1.40', port: 9100, vendor: 'epson' };
const bluetooth: PrinterProfile = { id: 'bt', name: 'Kitchen', connectionType: 'bluetooth', address: 'AA:BB' };
const usb: PrinterProfile = { id: 'usb', name: 'Back office', connectionType: 'usb' };
const star: PrinterProfile = { id: 'star', name: 'Bar', connectionType: 'network', address: '10.0.0.7', port: 9100, vendor: 'star' };

type TemplateProp = NonNullable<PrintingSettingsProps['templates']>[number];
const thermal80: TemplateProp = { id: 't80', kind: 'receipt', title: 'Thermal receipt', engine: 'thermal' };
const html: TemplateProp = { id: 'html', kind: 'receipt', title: 'Standard receipt', engine: 'html' };
const report: TemplateProp = { id: 'z', kind: 'report', title: 'Z report', engine: 'thermal', paper: '58mm' };

const show = (props: Partial<PrintingSettingsProps> = {}) => {
  const handlers = { onTest: vi.fn(), onEdit: vi.fn(), onSetDefault: vi.fn(), onDelete: vi.fn(), onAdd: vi.fn() };
  render(
    <I18nProvider locale="fr" resources={fr}>
      <PrintingSettings printers={[dialog, epson, bluetooth, usb]} {...handlers} {...props} />
      <PortalHost />
    </I18nProvider>,
  );
};
const text = (id: string) => screen.getByTestId(id).textContent;
const openMenu = (id: string) => fireEvent.click(screen.getByTestId(`printer-row-${id}-menu`));
const openSelect = (id: string) => fireEvent.click(screen.getByTestId(`template-row-${id}-printer-select`));
const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent);

afterEach(cleanup);

describe('PrintingSettings in French', () => {
  it('translates the printers group, built-in connection and row actions', () => {
    show();
    expect(screen.getByText('Imprimantes')).toBeTruthy();
    expect(screen.getByText('Périphériques pouvant recevoir les reçus.')).toBeTruthy();
    expect(text('printer-row-dialog-connection')).toBe('Boîte de dialogue d’impression · intégrée');
    expect(text('printer-row-epson-connection')).toBe('192.168.1.40:9100 – Epson');
    expect(text('printer-row-dialog-default')).toBe('Par défaut');
    expect(text('printer-row-epson-test')).toBe('Impression test');
    expect(text('printer-row-epson-edit')).toBe('Modifier');
    expect(screen.getByTestId('printer-row-epson-menu').getAttribute('aria-label')).toBe('Plus d’actions');
  });

  it('joins a Star printer address and vendor with the catalogue separator', () => {
    show({ printers: [star] });
    expect(text('printer-row-star-connection')).toBe('10.0.0.7:9100 – Star');
  });

  it('joins a portless vendor printer to its vendor with the catalogue separator', () => {
    show({ printers: [
      { id: 'bt-epson', name: 'Mobile', connectionType: 'bluetooth', address: 'AA:BB', vendor: 'epson' },
      { id: 'usb-star', name: 'Back', connectionType: 'usb', vendor: 'star' },
    ] });
    expect(text('printer-row-bt-epson-connection')).toBe('AA:BB – Epson');
    expect(text('printer-row-usb-star-connection')).toBe('? – Star');
  });

  it('translates the menu of a non-default printer', () => {
    show({ onCopySetupReport: vi.fn() });
    openMenu('epson');
    expect(text('printer-row-epson-copy-report')).toBe('Copier le rapport de configuration');
    expect(text('printer-row-epson-set-default')).toBe('Définir par défaut');
    expect(text('printer-row-epson-delete')).toBe('Supprimer');
  });

  it('translates the empty state, add button and help link', () => {
    show({ printers: [dialog], onOpenHelp: vi.fn() });
    expect(screen.getByText('Aucune imprimante configurée')).toBeTruthy();
    expect(screen.getByText(fr.fr['printing_settings.no_printers_hint'])).toBeTruthy();
    expect(text('printing-add-printer-button')).toBe('Ajouter une imprimante');
    expect(screen.getByRole('link', { name: 'Ouvrir le guide des imprimantes' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Un problème ?' })).toBeTruthy();
  });

  it('translates the delete confirmation and its routing description', () => {
    show({ templates: [thermal80] });
    openMenu('epson');
    fireEvent.click(screen.getByTestId('printer-row-epson-delete'));
    expect(screen.getByText('Supprimer Front counter ?')).toBeTruthy();
    expect(text('printer-row-epson-delete-confirm')).toBe('Supprimer');
    expect(text('printer-row-epson-delete-cancel')).toBe('Annuler');
    expect(screen.getByText(fr.fr['printing_settings.delete_routed'])).toBeTruthy();
  });

  it('translates the template sections, thermal types and routing trigger', () => {
    show({ templates: [html, report, thermal80] });
    expect(screen.getByText('Modèles de reçu')).toBeTruthy();
    expect(screen.getByText('Modèles de rapport')).toBeTruthy();
    expect(screen.getByText('Modèles de clôture')).toBeTruthy();
    expect(screen.getAllByText('Choisissez l’imprimante à utiliser pour chaque modèle.')).toHaveLength(3);
    expect(text('templates-empty-closure')).toBe('Aucun modèle actif trouvé.');
    expect(text('template-row-z-type')).toBe('Thermique 58mm');
    expect(text('template-row-t80-type')).toBe('Thermique 80mm');
    expect(text('template-row-html-type')).toBe('HTML');
    expect(text('template-row-t80-printer-select')).toBe('Auto (fr) — Front counter');
    expect(screen.getByTestId('template-row-t80-printer-select').getAttribute('aria-label')).toBe('Imprimante pour Thermal receipt');
  });

  it('translates the Auto fallback when there is no suitable printer', () => {
    show({ printers: [epson], templates: [html] });
    expect(text('template-row-html-printer-select')).toBe('Auto (fr) — Boîte de dialogue d’impression');
  });

  it('translates the missing override on the trigger and in the option list', () => {
    show({ templates: [thermal80], routing: { t80: 'gone' } });
    expect(text('template-row-t80-printer-select')).toBe('Imprimante indisponible');
    openSelect('t80');
    expect(optionTexts().slice(0, 2)).toEqual(['Auto (fr) — Front counter', 'Imprimante indisponible']);
  });
});
