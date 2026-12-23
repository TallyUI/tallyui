import * as React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PrinterProfile } from '@tallyui/pos';
import { PrintingSettings, type PrintingSettingsProps } from '../settings';

// react-native-web atomizes className into hashed classes, so copy it to a data attribute (as switch-confirm.test.tsx).
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return {
    ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text),
    useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
  };
});

afterEach(cleanup);

const dialog: PrinterProfile = { id: 'dialog', name: 'Print Dialog', connectionType: 'system', isBuiltIn: true, isDefault: true };
const epson: PrinterProfile = { id: 'epson', name: 'Front counter', connectionType: 'network', address: '192.168.1.40', port: 9100, vendor: 'epson' };
const bluetooth: PrinterProfile = { id: 'bt', name: 'Kitchen', connectionType: 'bluetooth', address: 'AA:BB' };
const usb: PrinterProfile = { id: 'usb', name: 'Back office', connectionType: 'usb' };

const show = (props: Partial<PrintingSettingsProps> = {}) => {
  const handlers = { onTest: vi.fn(), onEdit: vi.fn(), onSetDefault: vi.fn(), onDelete: vi.fn(), onAdd: vi.fn() };
  render(<><PrintingSettings printers={[dialog, epson, bluetooth, usb]} {...handlers} {...props} /><PortalHost /></>);
  return handlers;
};
const text = (id: string) => screen.getByTestId(id).textContent;
const variantClass = (id: string) => screen.getByTestId(id).getAttribute('data-class') ?? '';
const openMenu = (id: string) => fireEvent.click(screen.getByTestId(`printer-row-${id}-menu`));

describe('PrintingSettings', () => {
  it('lists every printer with its connection line', () => {
    show();
    expect(screen.getByText('Printers')).toBeTruthy();
    expect(screen.getByText('Devices receipts can be sent to.')).toBeTruthy();
    expect(text('printer-row-dialog-connection')).toBe('Print Dialog · built-in');
    expect(text('printer-row-epson-connection')).toBe('192.168.1.40:9100 · Epson');
    expect(text('printer-row-bt-connection')).toBe('AA:BB');
    expect(text('printer-row-usb-connection')).toBe('?');
    expect(text('printer-row-epson')).toContain('Front counter');
  });

  it('a hairline runs between printer rows, never above the first', () => {
    show();
    expect(variantClass('printer-row-dialog')).not.toContain('border-t');
    for (const id of ['epson', 'bt', 'usb']) {
      const classes = variantClass(`printer-row-${id}`);
      expect(classes).toContain('border-t');
      expect(classes).toContain('border-border');
    }
  });

  it('tags only the default printer', () => {
    show({ printers: [{ ...dialog, isDefault: false }, { ...epson, isDefault: true }, bluetooth] });
    expect(text('printer-row-epson-default')).toBe('Default');
    expect(screen.queryByTestId('printer-row-dialog-default')).toBeNull();
    expect(screen.queryByTestId('printer-row-bt-default')).toBeNull();
    expect(screen.getAllByText('Default')).toHaveLength(1);
  });

  it('a built-in printer has no Edit and no Delete, and the default printer has no Set Default', () => {
    show({ printers: [{ ...dialog, isDefault: false }, { ...epson, isDefault: true }, bluetooth] });
    expect(screen.queryByTestId('printer-row-dialog-edit')).toBeNull();
    expect(screen.getByTestId('printer-row-epson-edit')).toBeTruthy();
    // A built-in printer offers neither Set Default nor Delete, so its row has no menu to open at all.
    expect(screen.queryByTestId('printer-row-dialog-menu')).toBeNull();
    expect(screen.queryByTestId('printer-row-dialog-delete')).toBeNull();
    expect(screen.queryByTestId('printer-row-dialog-set-default')).toBeNull();

    openMenu('epson');
    expect(screen.getByTestId('printer-row-epson-delete')).toBeTruthy();
    expect(screen.queryByTestId('printer-row-epson-set-default')).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    cleanup();

    const { onSetDefault } = show({ printers: [dialog, epson, bluetooth] });
    openMenu('bt');
    expect(screen.getByTestId('printer-row-bt-delete')).toBeTruthy();
    fireEvent.click(screen.getByTestId('printer-row-bt-set-default'));
    expect(onSetDefault).toHaveBeenCalledWith('bt');
  });

  it('Test Print calls onTest with the printer and shows loading for the ids in testingIds', () => {
    const { onTest } = show({ testingIds: new Set(['epson']) });
    expect(screen.getByTestId('printer-row-epson-test').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('printer-row-epson-test').querySelector('[role="progressbar"]')).not.toBeNull();
    expect(screen.getByTestId('printer-row-bt-test').getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByTestId('printer-row-bt-test').querySelector('[role="progressbar"]')).toBeNull();
    fireEvent.click(screen.getByTestId('printer-row-bt-test'));
    expect(onTest).toHaveBeenCalledTimes(1);
    expect(onTest).toHaveBeenCalledWith(bluetooth);
  });

  it('Delete asks first and calls onDelete only on confirm', () => {
    const { onDelete } = show();
    openMenu('epson');
    fireEvent.click(screen.getByTestId('printer-row-epson-delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Delete Front counter?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('printer-row-epson-delete-cancel'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByText('Delete Front counter?')).toBeNull();

    openMenu('bt');
    fireEvent.click(screen.getByTestId('printer-row-bt-delete'));
    expect(screen.getByText('Delete Kitchen?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('printer-row-bt-delete-confirm'));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith('bt');
    expect(screen.queryByText('Delete Kitchen?')).toBeNull();
  });

  // The variant is read from the Button's class copied to `data-class` (mock above): default `bg-primary`, outline `border-input`.
  it('with only the Print Dialog, shows the empty state and a primary Add printer', () => {
    const { onAdd } = show({ printers: [dialog] });
    expect(text('printers-empty-state')).toContain('No printers configured');
    const emptyIcon = screen.getByTestId('printers-empty-icon');
    expect(screen.getByTestId('printers-empty-state').contains(emptyIcon)).toBe(true);
    expect(emptyIcon.compareDocumentPosition(screen.getByText('No printers configured')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/You can always use the Print Dialog without one\./)).toBeTruthy();
    expect(screen.queryByTestId('printer-row-dialog')).toBeNull();
    expect(variantClass('printing-add-printer-button')).toContain('bg-primary');
    expect(variantClass('printing-add-printer-button')).not.toContain('border-input');
    const addButton = screen.getByTestId('printing-add-printer-button');
    const addIcon = screen.getByTestId('printing-add-printer-icon');
    expect(addButton.contains(addIcon)).toBe(true);
    expect(addIcon.compareDocumentPosition(screen.getByText('Add printer')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(variantClass('printing-add-printer-icon')).toContain('text-primary-foreground');
    fireEvent.click(addButton);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('with a hardware printer, Add printer is outline', () => {
    show({ printers: [dialog, bluetooth] });
    expect(screen.queryByTestId('printers-empty-state')).toBeNull();
    expect(screen.queryByTestId('printers-empty-icon')).toBeNull();
    expect(variantClass('printing-add-printer-icon')).toContain('text-foreground');
    expect(variantClass('printing-add-printer-icon')).not.toContain('text-primary-foreground');
    expect(screen.getByTestId('printer-row-dialog')).toBeTruthy();
    expect(variantClass('printing-add-printer-button')).toContain('border-input');
    expect(variantClass('printing-add-printer-button')).not.toContain('bg-primary');
  });

  it('while loading, shows only the section title', () => {
    show({ loading: true });
    expect(screen.getByText('Printers')).toBeTruthy();
    expect(screen.queryByTestId('printer-row-epson')).toBeNull();
    expect(screen.queryByTestId('printers-empty-state')).toBeNull();
    expect(screen.queryByTestId('printing-add-printer-button')).toBeNull();
    expect(document.querySelector('[data-class~="border-border"]')).toBeNull(); // no empty card
  });
});

describe('PrintingSettings report and help link', () => {
  it('BC7 uses text-sm for the Having trouble? link label', () => {
    show({ onOpenHelp: vi.fn() });
    const label = within(screen.getByTestId('printing-having-trouble')).getByText('Having trouble?');
    const classes = label.getAttribute('data-class')?.split(/\s+/);
    expect(classes).toContain('text-sm');
    expect(classes).not.toContain('text-xs');
  });

  it('P1: report and help link are off by default', () => {
    show();
    expect(screen.queryByTestId('printer-row-dialog-menu')).toBeNull();
    openMenu('bt');
    expect(screen.queryByTestId('printer-row-bt-copy-report')).toBeNull();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByTestId('printing-having-trouble')).toBeNull();
  });

  it('P2: the copy item is first and passes the printer', () => {
    const onCopySetupReport = vi.fn();
    show({ onCopySetupReport });
    openMenu('bt');
    const items = Array.from(document.querySelectorAll('[data-testid^="printer-row-bt-"]'))
      .map((node) => node.getAttribute('data-testid'))
      .filter((id) => /-(copy-report|set-default|delete)$/.test(id ?? ''));
    expect(items).toEqual(['printer-row-bt-copy-report', 'printer-row-bt-set-default', 'printer-row-bt-delete']);
    expect(screen.getByText('Copy setup report')).toBeTruthy();
    fireEvent.click(screen.getByTestId('printer-row-bt-copy-report'));
    expect(onCopySetupReport).toHaveBeenCalledTimes(1);
    expect(onCopySetupReport).toHaveBeenCalledWith(bluetooth);
  });

  it('P3: a built-in printer gets a menu with only the copy item', () => {
    const onCopySetupReport = vi.fn();
    show({ onCopySetupReport });
    expect(screen.getByTestId('printer-row-dialog-menu')).toBeTruthy();
    openMenu('dialog');
    expect(screen.getByTestId('printer-row-dialog-copy-report')).toBeTruthy();
    expect(screen.queryByTestId('printer-row-dialog-set-default')).toBeNull();
    expect(screen.queryByTestId('printer-row-dialog-delete')).toBeNull();
    fireEvent.click(screen.getByTestId('printer-row-dialog-copy-report'));
    expect(onCopySetupReport).toHaveBeenCalledTimes(1);
    expect(onCopySetupReport).toHaveBeenCalledWith(dialog);
  });

  it('P3b: a press outside the open row menu closes it (#2038)', () => {
    show({ onCopySetupReport: vi.fn() });
    openMenu('bt');
    // The PortalHost here is a bare fragment, so the menu content's host is the render container: walk up from an item
    // to the container's direct child that also holds the printer rows; the overlay is the node just before it.
    const row = screen.getByTestId('printer-row-bt');
    let content: Element = screen.getByTestId('printer-row-bt-copy-report');
    while (!content.parentElement?.contains(row)) content = content.parentElement as Element;
    const overlay = content.previousElementSibling as Element;
    expect(overlay.contains(row)).toBe(false); // not the settings tree itself
    fireEvent.click(overlay);
    expect(screen.queryByTestId('printer-row-bt-copy-report')).toBeNull();
    expect(screen.queryByTestId('printer-row-bt-delete')).toBeNull();
    expect(screen.getByTestId('printer-row-bt')).toBeTruthy();
  });

  it('P4: the help link calls onOpenHelp', () => {
    const onOpenHelp = vi.fn();
    show({ onOpenHelp });
    const link = screen.getByRole('link', { name: 'Having trouble?' });
    expect(link).toBeTruthy();
    expect(onOpenHelp).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(onOpenHelp).toHaveBeenCalledTimes(1);
  });

  it('P5: the link shows in the empty state and hides while loading', () => {
    const onOpenHelp = vi.fn();
    show({ printers: [dialog], onOpenHelp });
    expect(screen.getByRole('link', { name: 'Having trouble?' })).toBeTruthy();
    cleanup();
    show({ loading: true, onOpenHelp });
    expect(screen.queryByTestId('printing-having-trouble')).toBeNull();
  });

  it('P6: the link comes after the Add printer button', () => {
    show({ onOpenHelp: vi.fn() });
    const add = screen.getByTestId('printing-add-printer-button');
    const help = screen.getByTestId('printing-having-trouble');
    expect(add.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('P7: the empty state shows the printer guide link with onOpenHelp', () => {
    const onOpenHelp = vi.fn();
    show({ printers: [dialog], onOpenHelp });
    const guide = screen.getByRole('link', { name: 'Open the printer guide' });
    expect(guide).toBe(screen.getByTestId('printers-empty-guide-link'));
    expect(screen.getByTestId('printers-empty-state').contains(guide)).toBe(true);
    fireEvent.click(guide);
    expect(onOpenHelp).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Having trouble?' })).toBeTruthy();
  });

  it('P8: no guide link without onOpenHelp, with hardware printers, or while loading', () => {
    show({ printers: [dialog] });
    expect(screen.queryByTestId('printers-empty-guide-link')).toBeNull();
    cleanup();
    show({ onOpenHelp: vi.fn() });
    expect(screen.queryByTestId('printers-empty-guide-link')).toBeNull();
    cleanup();
    show({ printers: [dialog], loading: true, onOpenHelp: vi.fn() });
    expect(screen.queryByTestId('printers-empty-guide-link')).toBeNull();
  });

  it('P9: the Having trouble? link draws the external-link glyph, hidden, after its words', () => {
    show({ onOpenHelp: vi.fn() });
    const link = screen.getByTestId('printing-having-trouble');
    expect(screen.getByRole('link', { name: 'Having trouble?' })).toBe(link);
    const svg = link.querySelector('svg');
    expect(svg).not.toBeNull();
    const hidden = svg?.parentElement?.closest('[aria-hidden="true"]') ?? null;
    expect(hidden).not.toBeNull();
    expect(link.contains(hidden)).toBe(true);
    expect(svg?.compareDocumentPosition(within(link).getByText('Having trouble?'))).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });
});

type TemplateProp = NonNullable<PrintingSettingsProps['templates']>[number];

describe('PrintingSettings template routing', () => {
  const thermal80: TemplateProp = { id: 't80', kind: 'receipt', title: 'Thermal receipt', engine: 'thermal' };
  const html: TemplateProp = { id: 'html', kind: 'receipt', title: 'Standard receipt', engine: 'html' };
  const report: TemplateProp = { id: 'z', kind: 'report', title: 'Z report', engine: 'thermal', paper: '58mm' };
  const templates = [thermal80, html, report];
  const optionTexts = () => screen.getAllByRole('option').map((option) => option.textContent);
  const openSelect = (id: string) => fireEvent.click(screen.getByTestId(`template-row-${id}-printer-select`));
  const openDelete = () => {
    openMenu('epson');
    fireEvent.click(screen.getByTestId('printer-row-epson-delete'));
  };

  it('P1: without templates draws no routing and no delete description', () => {
    show();
    expect(document.querySelector('[data-testid^="template-row-"]')).toBeNull();
    expect(screen.queryByText('Receipt templates')).toBeNull();
    openDelete();
    expect(screen.getByText('Delete Front counter?')).toBeTruthy();
    expect(screen.queryByText(/Receipts routed/)).toBeNull();
  });

  it('P2: sections run receipt, report, closure, rows in the given order, an empty kind says so', () => {
    show({ templates: [html, report, thermal80] });
    const titles = ['Printers', 'Receipt templates', 'Report templates', 'Closure templates'];
    const nodes = titles.map((title) => screen.getByText(title));
    for (let i = 1; i < nodes.length; i++) {
      expect(nodes[i - 1].compareDocumentPosition(nodes[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getAllByText('Choose which printer each template prints to.')).toHaveLength(3);
    const rows = Array.from(document.querySelectorAll('[data-testid^="template-row-"][data-testid$="-type"]'))
      .map((node) => node.getAttribute('data-testid'));
    expect(rows).toEqual(['template-row-html-type', 'template-row-t80-type', 'template-row-z-type']);
    expect(text('templates-empty-closure')).toBe('No active templates found.');
    expect(screen.queryByTestId('templates-empty-receipt')).toBeNull();
    expect(screen.queryByTestId('templates-empty-report')).toBeNull();
  });

  it('P3: the type chip reads Thermal <paper>, unset paper as 80mm, and HTML', () => {
    show({ templates });
    expect(text('template-row-z-type')).toBe('Thermal 58mm');
    expect(text('template-row-t80-type')).toBe('Thermal 80mm');
    expect(text('template-row-html-type')).toBe('HTML');
  });

  it('P4: with no routing the trigger reads the Auto label resolvePrinter picks', () => {
    show({ templates });
    // epson is network with no columns, so it counts as 42 and fits 80mm.
    expect(text('template-row-t80-printer-select')).toBe('Auto — Front counter');
    expect(text('template-row-html-printer-select')).toBe('Auto — Print Dialog');
    expect(text('template-row-z-printer-select')).toBe('Auto — Print Dialog');
    cleanup();
    show({ templates, printers: [epson] });
    expect(text('template-row-html-printer-select')).toBe('Auto — Print Dialog');
  });

  it('P5: an override to a known printer shows its name and no Unavailable item', () => {
    show({ templates, routing: { t80: 'bt' } });
    expect(text('template-row-t80-printer-select')).toBe('Kitchen');
    openSelect('t80');
    expect(optionTexts()).toEqual(['Auto — Front counter', 'Print Dialog', 'Front counter', 'Kitchen', 'Back office']);
    expect(screen.queryByText('Unavailable printer')).toBeNull();
  });

  it('P6: an override to a missing printer reads Unavailable printer and lists it after Auto', () => {
    show({ templates, routing: { t80: 'gone' } });
    expect(text('template-row-t80-printer-select')).toBe('Unavailable printer');
    openSelect('t80');
    expect(optionTexts()).toEqual(['Auto — Front counter', 'Unavailable printer', 'Print Dialog', 'Front counter', 'Kitchen', 'Back office']);
  });

  it('P7: choosing Auto clears the override and choosing a printer sets it', () => {
    const onRoutingChange = vi.fn();
    show({ templates, routing: { t80: 'usb' }, onRoutingChange });
    openSelect('t80');
    fireEvent.click(screen.getByRole('option', { name: 'Auto — Front counter' }));
    expect(onRoutingChange).toHaveBeenLastCalledWith('t80', null);
    openSelect('t80');
    fireEvent.click(screen.getByRole('option', { name: 'Kitchen' }));
    expect(onRoutingChange).toHaveBeenLastCalledWith('t80', 'bt');
    expect(onRoutingChange).toHaveBeenCalledTimes(2);
  });

  it('P8: with templates the delete dialog says routed receipts fall back to Auto', () => {
    show({ templates });
    openDelete();
    expect(screen.getByText('Receipts routed to it print with Auto instead.')).toBeTruthy();
  });

  it('P9: the type chip is a filled muted chip with no border, at the right end of the title', () => {
    show({ templates });
    for (const id of ['template-row-t80-type', 'template-row-html-type', 'template-row-z-type']) {
      const classes = variantClass(id);
      expect(classes).toContain('bg-muted');
      expect(classes).toContain('shrink-0');
      expect(classes).not.toMatch(/\bborder\b/);
    }
    const title = screen.getByText('Thermal receipt');
    const chip = screen.getByTestId('template-row-t80-type');
    const select = screen.getByTestId('template-row-t80-printer-select');
    expect(title.getAttribute('data-class')).toContain('flex-1');
    expect(title.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(chip.parentElement).toBe(title.parentElement);
  });

  it('P10: a hairline runs between template rows, never above the first of a section', () => {
    show({ templates });
    expect(variantClass('template-row-t80')).not.toContain('border-t');
    expect(variantClass('template-row-html')).toContain('border-t');
    expect(variantClass('template-row-html')).toContain('border-border');
    expect(variantClass('template-row-z')).not.toContain('border-t');
  });

  it('P11: each template printer select is 44 px (h-11), not h-9', () => {
    show({ templates });
    for (const id of ['t80', 'html', 'z']) {
      const classes = variantClass(`template-row-${id}-printer-select`);
      expect(classes).toContain('h-11');
      expect(classes).not.toMatch(/\bh-9\b/);
    }
  });
});

describe('PrintingSettings help link spacing', () => {
  function finePointer() {
    window.matchMedia = vi.fn((media: string) => ({
      media, matches: media === '(pointer: fine)' || media === '(hover: hover)',
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }) as unknown as MediaQueryList);
  }

  it('LS1: under a fine pointer both help links draw at text height, not h-11, in both variants', () => {
    const matchMedia = window.matchMedia;
    try {
      finePointer();
      for (const variant of [undefined, 'flat'] as const) {
        show({ printers: [dialog], onOpenHelp: vi.fn(), variant });
        for (const id of ['printers-empty-guide-link', 'printing-having-trouble']) {
          const classes = variantClass(id);
          expect(classes).toContain('h-auto');
          expect(classes).toContain('py-0');
          expect(classes).not.toMatch(/\bh-11\b/);
        }
        cleanup();
      }
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it('LS2: under a coarse pointer the guide link carries a 44 px band as its last child, Having trouble? none', () => {
    show({ printers: [dialog], onOpenHelp: vi.fn(), variant: 'flat' });
    const guide = screen.getByTestId('printers-empty-guide-link');
    const band = within(guide).getByTestId('min-target-band');
    expect(guide.lastElementChild).toBe(band);
    expect((band.firstElementChild as HTMLElement).style.minHeight).toBe('44px');
    const link = screen.getByTestId('printing-having-trouble');
    expect(within(link).queryByTestId('min-target-band')).toBeNull();
  });

  it('LS3: under a fine pointer the help links carry no band', () => {
    const matchMedia = window.matchMedia;
    try {
      finePointer();
      show({ printers: [dialog], onOpenHelp: vi.fn(), variant: 'flat' });
      expect(screen.queryAllByTestId('min-target-band')).toHaveLength(0);
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it('LS4: Add printer and its wrapper carry no z-index, as Having trouble? draws no band under it, in both variants', () => {
    for (const variant of [undefined, 'flat'] as const) {
      show({ printers: [dialog], onOpenHelp: vi.fn(), variant });
      const add = screen.getByTestId('printing-add-printer-button');
      expect(add.parentElement?.getAttribute('data-class') ?? '').not.toMatch(/\bz-\d+\b/);
      expect(variantClass('printing-add-printer-button')).not.toMatch(/\bz-\d+\b/);
      cleanup();
    }
  });

  it('LS5: flat spacing: the guide link sits mt-1 under the hint and Having trouble? pt-0.5 under Add printer', () => {
    show({ printers: [dialog], onOpenHelp: vi.fn(), variant: 'flat' });
    expect(screen.getByTestId('printers-empty-guide-link').parentElement?.getAttribute('data-class')).toContain('mt-1');
    expect(screen.getByTestId('printing-having-trouble').parentElement?.getAttribute('data-class')).toContain('pt-0.5');
  });

  it('LS6: under a coarse pointer Having trouble? is h-11 and the guide link stays at text height, in both variants', () => {
    for (const variant of [undefined, 'flat'] as const) {
      show({ printers: [dialog], onOpenHelp: vi.fn(), variant });
      expect(variantClass('printing-having-trouble')).toMatch(/\bh-11\b/);
      expect(variantClass('printing-having-trouble')).not.toContain('h-auto');
      expect(variantClass('printing-having-trouble')).not.toMatch(/\bpy-0\b/);
      expect(variantClass('printers-empty-guide-link')).toContain('h-auto');
      expect(variantClass('printers-empty-guide-link')).toContain('py-0');
      expect(variantClass('printers-empty-guide-link')).not.toMatch(/\bh-11\b/);
      cleanup();
    }
  });
});
