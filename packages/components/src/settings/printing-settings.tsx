/**
 * Settings › Printing, the Printers section and template routing: ported from WCPOS v2
 * `packages/core/src/screens/main/settings/printing/` (`index.tsx`, `printer-row.tsx`, `template-row.tsx`). Props only;
 * the app passes the printers and wires every callback, and opens its own add/edit dialog from `onAdd` / `onEdit` and
 * shows the result of `onTest`. The setup report and docs link are optional (`onCopySetupReport`, `onOpenHelp`);
 * the app does the copying, the toast and opening the docs. Left out (a later row): the test-print toast.
 * `variant="flat"` draws v2's ruled sections.
 */
import { useState, type JSX } from 'react';
import { View } from 'react-native';
import { Circle } from 'react-native-svg';
import type { ReceiptTemplate } from '@tallyui/core';
import { resolvePrinter, type PrinterProfile } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { MinTargetBand } from '../scale/min-target';
import { usePointer } from '../scale/use-pointer';
import { Button } from '../ui/button';
import { ConfirmDialog } from '../ui/confirm-dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { ExternalLinkIcon } from '../ui/icon/external-link-icon';
import { PlusIcon } from '../ui/icon/plus-icon';
import { PrinterIcon } from '../ui/icon/printer-icon';
import { createSvgIcon } from '../ui/icon/svg-icon';
import { IconButton } from '../ui/icon-button';
import { Loader } from '../ui/loader';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Text } from '../ui/text';
import { SettingsGroup } from './settings-group';

type RoutedTemplate = Pick<ReceiptTemplate, 'id' | 'kind' | 'title' | 'engine' | 'paper'>;

export interface PrintingSettingsProps {
  printers: readonly PrinterProfile[];
  /** v2's isLoading: the section shows its title only. Default false. */
  loading?: boolean;
  /** Ids of printers whose test print is running; their Test Print button shows its loading state. */
  testingIds?: ReadonlySet<string>;
  onTest: (printer: PrinterProfile) => void;
  onEdit: (printer: PrinterProfile) => void;
  onSetDefault: (id: string) => void;
  /** Called after the cashier confirms the delete dialog. */
  onDelete: (id: string) => void;
  onAdd: () => void;
  /** The store's templates, in its order. When absent, no routing sections are drawn. */
  templates?: readonly RoutedTemplate[];
  /** Template id -> printer profile id: this device's overrides. Default `{}`. */
  routing?: Readonly<Record<string, string>>;
  /** A template's printer was chosen; `null` means Auto (clear the override). */
  onRoutingChange?: (templateId: string, printerId: string | null) => void;
  /** v2's "Copy setup report": adds that item, first in each printer row's menu, and makes the menu show for every row. The app builds
   * and copies the report (clipboard or share sheet) and shows any toast; the component only calls this. */
  onCopySetupReport?: (printer: PrinterProfile) => void;
  /** Adds "Having trouble?" under the printer list and "Open the printer guide" under the empty-state hint. Either link calls this to open the app's printer docs. */
  onOpenHelp?: () => void;
  /** `card` (default) boxes each section in its own bordered card. `flat` draws v2's page: no box around a section, a rule between sections, and the rows start at the section title's left edge. Use it when the host already draws the page card. */
  variant?: 'card' | 'flat';
  className?: string;
}

// Lucide ellipsis (ISC). TallyUI's settings rows have no row icon and there is no printer icon, so this is the only one.
const MoreIcon = createSvgIcon('MoreIcon', () => (
  <>
    <Circle cx="12" cy="12" r="1" />
    <Circle cx="19" cy="12" r="1" />
    <Circle cx="5" cy="12" r="1" />
  </>
), 'more');

const NO_TESTS: ReadonlySet<string> = new Set();

// v2's usesSystemPrintDialog also checks a `winspool` address (a Windows queue); TallyUI has no Windows queue lane,
// so every `system` printer is the Print Dialog.
const isPrintDialog = (printer: PrinterProfile) => printer.connectionType === 'system';

function connectionLabel(printer: PrinterProfile, t: ReturnType<typeof useT>): string {
  if (isPrintDialog(printer)) return t('printing_settings.print_dialog_builtin');
  const host = printer.address || '?';
  const base = printer.port ? `${host}:${printer.port}` : host;
  if (printer.vendor === 'epson') return `${base}${t('common.detail_separator')}Epson`;
  if (printer.vendor === 'star') return `${base}${t('common.detail_separator')}Star`;
  return base;
}

interface PrinterRowProps extends Pick<PrintingSettingsProps, 'onTest' | 'onEdit' | 'onSetDefault' | 'onCopySetupReport'> {
  printer: PrinterProfile;
  first: boolean;
  flat: boolean;
  testing: boolean;
  onDelete: (printer: PrinterProfile) => void;
}

function PrinterRow({ printer, first, flat, testing, onTest, onEdit, onSetDefault, onDelete, onCopySetupReport }: PrinterRowProps): JSX.Element {
  const t = useT();
  const { id, name, isDefault, isBuiltIn } = printer;
  const canSetDefault = !isDefault && !isBuiltIn;
  const canDelete = !isBuiltIn;
  return (
    <View testID={`printer-row-${id}`} className={cn('gap-3 py-3 sm:flex-row sm:items-center', !flat && 'px-4', !first && 'border-t border-border')}>
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="text-sm font-medium text-foreground">{name}</Text>
          {isDefault && (
            <Text testID={`printer-row-${id}-default`} className="rounded border border-border px-1.5 text-xs text-muted-foreground">
              {t('printing_settings.default')}
            </Text>
          )}
        </View>
        <Text testID={`printer-row-${id}-connection`} className="text-xs text-muted-foreground">{connectionLabel(printer, t)}</Text>
      </View>
      <View className="flex-row items-center gap-2">
        <Button testID={`printer-row-${id}-test`} variant="outline" size="sm" disabled={testing} aria-busy={testing} onPress={() => onTest(printer)}>
          {testing ? <Loader size="sm" /> : null}
          <Text>{t('printing_settings.test_print')}</Text>
        </Button>
        {!isBuiltIn && (
          <Button testID={`printer-row-${id}-edit`} variant="outline" size="sm" onPress={() => onEdit(printer)}>
            <Text>{t('common.edit')}</Text>
          </Button>
        )}
        {/* Without onCopySetupReport a built-in printer's menu would be empty, so the menu shows only with an item. */}
        {(canSetDefault || canDelete || onCopySetupReport) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton testID={`printer-row-${id}-menu`} size="sm" accessibilityLabel={t('printing_settings.more_actions')}>
                <View className="text-foreground"><MoreIcon className="text-foreground" /></View>
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onCopySetupReport && (
                <DropdownMenuItem testID={`printer-row-${id}-copy-report`} onPress={() => onCopySetupReport(printer)}>
                  <Text>{t('printing_settings.copy_setup_report')}</Text>
                </DropdownMenuItem>
              )}
              {canSetDefault && (
                <DropdownMenuItem testID={`printer-row-${id}-set-default`} onPress={() => onSetDefault(id)}>
                  <Text>{t('printing_settings.set_default')}</Text>
                </DropdownMenuItem>
              )}
              {canDelete && (canSetDefault || onCopySetupReport) && <DropdownMenuSeparator />}
              {canDelete && (
                <DropdownMenuItem testID={`printer-row-${id}-delete`} onPress={() => onDelete(printer)}>
                  <Text className="text-destructive">{t('printing_settings.delete')}</Text>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </View>
    </View>
  );
}

// v2's AUTO_VALUE: the Select value that means "no override".
const AUTO = '__auto__';
const NO_ROUTING: Readonly<Record<string, string>> = {};
const SECTIONS = [
  { kind: 'receipt', titleKey: 'printing_settings.receipt_templates' },
  { kind: 'report', titleKey: 'printing_settings.report_templates' },
  { kind: 'closure', titleKey: 'printing_settings.closure_templates' },
] as const;

interface TemplateRowProps extends Pick<PrintingSettingsProps, 'printers' | 'onRoutingChange'> {
  template: RoutedTemplate;
  first: boolean;
  flat: boolean;
  overrideId: string | undefined;
}

function TemplateRow({ template, first, flat, printers, overrideId, onRoutingChange }: TemplateRowProps): JSX.Element {
  const t = useT();
  const { id, title, engine, paper } = template;
  const autoLabel = t('printing_settings.auto_printer', {
    printer: resolvePrinter({ template, profiles: printers })?.name ?? t('printing_settings.print_dialog'),
  });
  const override = overrideId ? printers.find((printer) => printer.id === overrideId) : undefined;
  const missing = overrideId !== undefined && !override;
  const selected = override
    ? { value: override.id, label: override.name }
    : missing ? { value: overrideId, label: t('printing_settings.unavailable_printer') } : { value: AUTO, label: autoLabel };
  // v2 shows a bare "Thermal"; an unset paper is 80mm because resolvePrinter/templateColumns and renderReceiptHtml treat it so.
  const typeLabel = engine === 'thermal' ? t('printing_settings.thermal', { paper: paper ?? '80mm' }) : 'HTML';
  return (
    <View testID={`template-row-${id}`} className={cn('gap-3 py-3 sm:flex-row sm:items-center', !flat && 'px-4', !first && 'border-t border-border')}>
      <View className="flex-1 flex-row items-center gap-2">
        <Text className="min-w-0 flex-1 text-sm font-medium text-foreground">{title}</Text>
        <View testID={`template-row-${id}-type`} className="h-5 shrink-0 justify-center rounded bg-muted px-1.5">
          <Text className="text-xs font-semibold text-muted-foreground">{typeLabel}</Text>
        </View>
      </View>
      <Select value={selected}
        onValueChange={(option) => { if (option) onRoutingChange?.(id, option.value === AUTO ? null : option.value); }}>
        <SelectTrigger testID={`template-row-${id}-printer-select`} accessibilityLabel={t('printing_settings.printer_for', { title })} className="h-11 w-64">
          <SelectValue placeholder={autoLabel} className="shrink text-sm text-foreground" numberOfLines={1} />
        </SelectTrigger>
        <SelectContent className="w-64">
          <SelectItem value={AUTO} label={autoLabel}><Text className="text-sm">{autoLabel}</Text></SelectItem>
          {missing && (
            <SelectItem value={overrideId} label={t('printing_settings.unavailable_printer')}>
              <Text className="text-sm">{t('printing_settings.unavailable_printer')}</Text>
            </SelectItem>
          )}
          {printers.map((printer) => (
            <SelectItem key={printer.id} value={printer.id} label={printer.name}><Text className="text-sm">{printer.name}</Text></SelectItem>
          ))}
        </SelectContent>
      </Select>
    </View>
  );
}

export function PrintingSettings({
  printers, loading = false, testingIds = NO_TESTS, onTest, onEdit, onSetDefault, onDelete, onAdd,
  templates, routing = NO_ROUTING, onRoutingChange, onCopySetupReport, onOpenHelp, className,
  variant = 'card',
}: PrintingSettingsProps): JSX.Element {
  const t = useT();
  // The dialog is open while `pending` is set; `target` outlives it so the title keeps the name while it closes.
  const [pending, setPending] = useState<PrinterProfile>();
  const [target, setTarget] = useState<PrinterProfile>();
  const hasHardware = printers.some((printer) => !isPrintDialog(printer));
  const coarse = usePointer() === 'coarse';
  // v2 uses gap-1 for SettingsSection, py-3 for DeviceRow and py-2 for inline EmptyState.
  // The help links are drawn at text height, as v2's DocsLink (h-auto py-0). Under a coarse pointer the guide link keeps its 44 px touch target with MinTargetBand;
  // Having trouble? is h-11 instead, because Add Printer's bottom edge sits 10 px from its centre and would cover any band on it.
  const flat = variant === 'flat';
  const iconClass = hasHardware ? 'text-foreground' : 'text-primary-foreground';
  const askDelete = (printer: PrinterProfile) => {
    setTarget(printer);
    setPending(printer);
  };

  return (
    <View className={cn(flat ? 'gap-4' : 'gap-6', className)}>
      <SettingsGroup variant={variant} testID="printing-printers" title={t('printing_settings.printers')} description={t('printing_settings.printers_description')}>
        {loading ? null : (
          <>
            {hasHardware ? printers.map((printer, index) => (
              <PrinterRow
                key={printer.id} printer={printer} first={index === 0} testing={testingIds.has(printer.id)}
                flat={flat}
                onTest={onTest} onEdit={onEdit} onSetDefault={onSetDefault} onDelete={askDelete}
                onCopySetupReport={onCopySetupReport}
              />
            )) : (
              <View testID="printers-empty-state" className={flat ? 'gap-1 py-6' : 'gap-1 px-4 py-6'}>
                <View testID="printers-empty-icon" aria-hidden className="items-center pb-1 text-muted-foreground">
                  <PrinterIcon size={28} className="text-muted-foreground" />
                </View>
                <Text className="text-center text-sm font-medium text-foreground">{t('printing_settings.no_printers')}</Text>
                <Text className="text-center text-sm text-muted-foreground">
                  {t('printing_settings.no_printers_hint')}
                </Text>
                {onOpenHelp && (
                  <View className="mt-1 items-center">
                    <Button testID="printers-empty-guide-link" variant="link" size="sm" role="link" className="h-auto gap-1 px-0 py-0" onPress={onOpenHelp}>
                      <Text className="text-xs">{t('printing_settings.open_printer_guide')}</Text>
                      <View aria-hidden className="text-primary"><ExternalLinkIcon size={12} className="text-primary" /></View>
                      <MinTargetBand />
                    </Button>
                  </View>
                )}
              </View>
            )}
            {/* z-10 on the wrapper, not the Button: Add Printer stays above the Having trouble? touch band, so a tap on the button is the button's. */}
            <View className={cn('z-10', flat ? 'pt-1' : 'p-4')}>
              {/* Primary until a hardware printer exists, as in v2. */}
              <Button testID="printing-add-printer-button" variant={hasHardware ? 'outline' : 'default'} size="sm" className="self-start" onPress={onAdd}>
                <View testID="printing-add-printer-icon" aria-hidden className={iconClass}>
                  <PlusIcon size={16} className={iconClass} />
                </View>
                <Text>{t('printing_settings.add_printer')}</Text>
              </Button>
            </View>
            {onOpenHelp ? (
              <View className={flat ? 'pt-0.5' : 'px-4 pb-4'}>
                <Button testID="printing-having-trouble" variant="link" size="sm" role="link" className={cn('self-start gap-1 px-0', coarse ? 'h-11' : 'h-auto py-0')}
                  onPress={onOpenHelp}>
                  <Text className="text-xs">{t('printing_settings.having_trouble')}</Text>
                  <View aria-hidden className="text-primary"><ExternalLinkIcon size={12} className="text-primary" /></View>
                </Button>
              </View>
            ) : null}
          </>
        )}
      </SettingsGroup>
      {templates && !loading && SECTIONS.map(({ kind, titleKey }) => {
        const rows = templates.filter((template) => template.kind === kind);
        return (
          <SettingsGroup key={kind} title={t(titleKey)} description={t('printing_settings.templates_description')}
            variant={variant} testID={`printing-templates-${kind}`} className={flat ? 'border-t border-border pt-4' : undefined}>
            {rows.length > 0 ? rows.map((template, index) => (
              <TemplateRow key={template.id} template={template} first={index === 0} printers={printers}
                flat={flat}
                overrideId={routing[template.id]} onRoutingChange={onRoutingChange} />
            )) : (
              <Text testID={`templates-empty-${kind}`} className={flat ? 'py-2 text-sm text-muted-foreground' : 'px-4 py-3 text-sm text-muted-foreground'}>
                {t('printing_settings.no_templates')}
              </Text>
            )}
          </SettingsGroup>
        );
      })}
      {/* v2's description, shown only with routing: without `templates` no template is routed to a printer. */}
      <ConfirmDialog
        testID={`printer-row-${target?.id}-delete-dialog`}
        cancelTestID={`printer-row-${target?.id}-delete-cancel`} confirmTestID={`printer-row-${target?.id}-delete-confirm`}
        title={t('printing_settings.delete_title', { name: target?.name ?? '' })} confirmLabel={t('printing_settings.delete')}
        cancelLabel={t('common.cancel')}
        description={templates ? t('printing_settings.delete_routed') : undefined}
        open={pending !== undefined} onOpenChange={(open) => { if (!open) setPending(undefined); }}
        onConfirm={() => { if (pending) onDelete(pending.id); }}
      />
    </View>
  );
}
