import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PrinterProfile } from '@tallyui/pos';
import { PrinterForm, type DiscoveredPrinter, type PrinterFormProps } from '../settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);

const setup = (props: Partial<PrinterFormProps> = {}) => {
  const onSave = props.onSave ?? vi.fn(() => null);
  const onCancel = props.onCancel ?? vi.fn();
  render(<><PrinterForm onSave={onSave} onCancel={onCancel} {...props} /><PortalHost /></>);
  return { onSave, onCancel };
};
const type = (field: string, value: string) => fireEvent.change(screen.getByTestId(`printer-form-${field}`), { target: { value } });
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));
const choose = (id: string, value: string) => { press(id); press(`${id}-${value}`); };
const validFields = () => { type('name', '  Bar  '); type('address', ' 10.0.0.5 '); };
const error = () => screen.getByTestId('printer-form-error').textContent;
const expectedDraft = {
  name: 'Bar', connectionType: 'network', vendor: 'generic', address: '10.0.0.5', port: 9100,
  language: 'esc-pos', columns: 42, autoCut: true, autoOpenDrawer: false, drawerConnector: 'pin2', isDefault: false,
};

describe('PrinterForm', () => {
  const printer: PrinterProfile = { id: 'p1', name: 'Bar', connectionType: 'network', vendor: 'generic', address: '10.0.0.5' };

  it('P1: defaults to 42 characters and saves the existing draft', () => {
    const { onSave } = setup();
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('42 — 80 mm, older printers');
    expect(screen.queryByTestId('printer-form-columns')).toBeNull();
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it('P2: choosing 58 mm sets and saves 32 characters', () => {
    const { onSave } = setup();
    choose('paper', '32');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('32 — 58 mm paper');
    expect(screen.queryByTestId('printer-form-columns')).toBeNull();
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 32 });
  });

  it('P3: switching back to 42 sets and saves 42 characters', () => {
    const { onSave } = setup();
    choose('paper', '32');
    choose('paper', '42');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('42 — 80 mm, older printers');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it('P4: shows a 32-character profile as 58 mm', () => {
    const { onSave } = setup({ printer: { ...printer, columns: 32 } });
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('32 — 58 mm paper');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 32 });
  });

  it('P5: shows a 48-character profile as 80 mm without rewriting columns', () => {
    const { onSave } = setup({ printer: { ...printer, columns: 48 } });
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('48 — 80 mm, most Epson & Star');
    expect(screen.queryByTestId('printer-form-columns')).toBeNull();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 48 });
  });

  it('P6: shows a profile without columns as 80 mm and 42 characters', () => {
    setup({ printer });
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('42 — 80 mm, older printers');
    expect(screen.queryByTestId('printer-form-columns')).toBeNull();
  });

  it('P7: typing 32 keeps Custom selected', () => {
    setup();
    choose('paper', 'custom');
    type('columns', '32');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('Custom');
  });

  it('P8: switching from 58 mm to Custom and typing 30 saves 30', () => {
    const { onSave } = setup();
    choose('paper', '32');
    choose('paper', 'custom');
    type('columns', '30');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('Custom');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 30 });
  });

  it('P9: shows Paper Width for Print Dialog', () => {
    setup();
    press('connection-system');
    expect(screen.getByRole('combobox', { name: 'Paper Width' })).toBeTruthy();
  });

  it('P10: shows Custom for a 40-character profile and saves 40', () => {
    const { onSave } = setup({ printer: { ...printer, columns: 40 } });
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('Custom');
    expect((screen.getByTestId('printer-form-columns') as HTMLInputElement).value).toBe('40');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 40 });
  });

  it('P11: choosing 32 twice keeps it selected and saves 32', () => {
    const { onSave } = setup({ printer });
    choose('paper', '32');
    choose('paper', '32');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('32 — 58 mm paper');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 32 });
  });

  it('P12: choosing 42 after typing 30 selects it and saves 42', () => {
    const { onSave } = setup({ printer });
    choose('paper', 'custom');
    type('columns', '30');
    choose('paper', '42');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('42 — 80 mm, older printers');
    expect(screen.queryByTestId('printer-form-columns')).toBeNull();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it.each([
    [undefined, '42 — 80 mm, older printers'], [32, '32 — 58 mm paper'], [42, '42 — 80 mm, older printers'],
    [48, '48 — 80 mm, most Epson & Star'], [64, '64 — 80 mm, small font'], [40, 'Custom'],
  ] as const)('W1: displays and saves stored columns %s untouched', (columns, label) => {
    const { onSave } = setup({ printer: columns === undefined ? printer : { ...printer, columns } });
    expect(screen.getByTestId('printer-form-paper').textContent).toBe(label);
    if (label === 'Custom') expect((screen.getByTestId('printer-form-columns') as HTMLInputElement).value).toBe(String(columns));
    else expect(screen.queryByTestId('printer-form-columns')).toBeNull();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: columns ?? 42 });
  });

  it.each([32, 42, 48, 64])('W2: choosing %i hides the field and saves the preset', (columns) => {
    const { onSave } = setup({ printer: { ...printer, columns: 40 } });
    choose('paper', String(columns));
    expect(screen.queryByTestId('printer-form-columns')).toBeNull();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns });
  });

  it('W3: Custom keeps 48 in the field and draft', () => {
    const { onSave } = setup({ printer: { ...printer, columns: 48 } });
    choose('paper', 'custom');
    expect((screen.getByTestId('printer-form-columns') as HTMLInputElement).value).toBe('48');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 48 });
  });

  it('W4: typing 32 in Custom keeps the field visible and saves 32', () => {
    const { onSave } = setup({ printer });
    choose('paper', 'custom');
    type('columns', '32');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('Custom');
    expect((screen.getByTestId('printer-form-columns') as HTMLInputElement).value).toBe('32');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 32 });
  });

  it('W5: rejects an empty Custom width then saves the chosen preset', () => {
    const { onSave } = setup({ printer });
    choose('paper', 'custom');
    type('columns', '');
    press('save');
    expect(error()).toBe('Characters per line must be 1 or more');
    expect(onSave).not.toHaveBeenCalled();
    choose('paper', '48');
    press('save');
    expect(screen.queryByTestId('printer-form-error')).toBeNull();
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, columns: 48 });
  });

  it('W6: shows an indented connector row only while Open Cash Drawer is on', () => {
    setup();
    expect(screen.queryByTestId('printer-form-row-drawer-connector')).toBeNull();
    press('open-drawer');
    expect(screen.getByTestId('printer-form-row-drawer-connector').getAttribute('data-class')?.split(/\s+/)).toContain('pl-4');
    press('open-drawer');
    expect(screen.queryByTestId('printer-form-row-drawer-connector')).toBeNull();
  });

  it('W7: StarPRNT hides Receipt Language and ESC/POS restores the chosen page', () => {
    setup();
    choose('code-page', 'cp866');
    choose('language', 'star-prnt');
    expect(screen.queryByTestId('printer-form-row-code-page')).toBeNull();
    choose('language', 'esc-pos');
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('Cyrillic');
  });

  it('F1: refuses a blank name', () => {
    const { onSave } = setup();
    type('address', '10.0.0.5');
    type('name', '   ');
    press('save');
    expect(onSave).not.toHaveBeenCalled();
    expect(error()).toBe('Name is required');
  });

  it('F2: requires a port from 1 to 65535', () => {
    const { onSave } = setup();
    validFields();
    for (const port of ['0', '70000']) {
      type('port', port);
      press('save');
      expect(onSave).not.toHaveBeenCalled();
      expect(error()).toBe('Port must be 1 to 65535');
    }
    type('port', '65535');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, port: 65535 });
  });

  it('F3: passes exactly the trimmed draft', () => {
    const { onSave } = setup();
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it('F4: pre-fills an edit and preserves fields without controls', () => {
    const printer: PrinterProfile = {
      id: 'p1', name: 'Front', connectionType: 'network', vendor: 'epson', address: '192.168.1.40',
      port: 9101, columns: 48, codePage: 'cp437', autoOpenDrawer: true, drawerConnector: 'pin5',
    };
    const { onSave } = setup({ printer });
    expect((screen.getByTestId('printer-form-name') as HTMLInputElement).value).toBe('Front');
    expect((screen.getByTestId('printer-form-port') as HTMLInputElement).value).toBe('9101');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      name: 'Front', connectionType: 'network', vendor: 'epson', address: '192.168.1.40', port: 9101,
      columns: 48, codePage: 'cp437', autoOpenDrawer: true, drawerConnector: 'pin5',
      language: 'esc-pos', autoCut: true, isDefault: false,
    });
  });

  it('F5: hides and omits Address and Port for Print Dialog', () => {
    const { onSave } = setup();
    press('connection-system');
    expect(screen.queryByTestId('printer-form-address')).toBeNull();
    expect(screen.queryByTestId('printer-form-port')).toBeNull();
    type('name', 'Desk');
    press('save');
    expect(onSave).toHaveBeenCalledOnce();
    const draft = vi.mocked(onSave).mock.calls[0][0];
    expect(draft.connectionType).toBe('system');
    expect(draft).not.toHaveProperty('address');
    expect(draft).not.toHaveProperty('port');
  });

  it('F6: requires a network address', () => {
    const { onSave } = setup();
    type('name', 'Bar');
    press('save');
    expect(onSave).not.toHaveBeenCalled();
    expect(error()).toBe('Address is required');
  });

  it('F7: requires at least one character per line', () => {
    const { onSave } = setup();
    validFields();
    choose('paper', 'custom');
    type('columns', '0');
    press('save');
    expect(onSave).not.toHaveBeenCalled();
    expect(error()).toBe('Characters per line must be 1 or more');
  });

  it('F8: shows a refusal and clears it on success', () => {
    const onSave = vi.fn<PrinterFormProps['onSave']>().mockReturnValueOnce('Name taken').mockReturnValue(null);
    setup({ onSave });
    validFields();
    press('save');
    expect(error()).toBe('Name taken');
    press('save');
    expect(screen.queryByTestId('printer-form-error')).toBeNull();
  });

  it('F9: offers Test Print only with onTest and validates the same draft as Save', () => {
    setup();
    expect(screen.queryByTestId('printer-form-test')).toBeNull();
    cleanup();
    const onTest = vi.fn();
    const { onSave } = setup({ onTest });
    press('test');
    expect(error()).toBe('Name is required');
    expect(onTest).not.toHaveBeenCalled();
    validFields();
    press('test');
    expect(onTest).toHaveBeenCalledExactlyOnceWith(expectedDraft);
    expect(onSave).not.toHaveBeenCalled();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it('F9b: offers Open drawer only with onOpenDrawer and passes the validated draft without saving or printing', () => {
    setup();
    expect(screen.queryByTestId('printer-form-drawer-kick')).toBeNull();
    cleanup();
    const onOpenDrawer = vi.fn();
    const onTest = vi.fn();
    const { onSave } = setup({ onOpenDrawer, onTest });
    expect(screen.getByTestId('printer-form-drawer-kick').nextElementSibling).toBe(screen.getByTestId('printer-form-test'));
    press('drawer-kick');
    expect(error()).toBe('Name is required');
    expect(onOpenDrawer).not.toHaveBeenCalled();
    validFields();
    press('drawer-kick');
    expect(onOpenDrawer).toHaveBeenCalledExactlyOnceWith(expectedDraft);
    expect(onSave).not.toHaveBeenCalled();
    expect(onTest).not.toHaveBeenCalled();
    expect(screen.getByTestId('printer-form-drawer-kick').textContent).toBe('Open drawer');
    press('connection-system');
    expect(screen.queryByTestId('printer-form-drawer-kick')).toBeNull();
    expect(screen.getByTestId('printer-form-test')).toBeTruthy();
    press('connection-network');
    expect(screen.getByTestId('printer-form-drawer-kick').textContent).toBe('Open drawer');
  });

  it('F10: shows Drawer Connector only with Open Cash Drawer on', () => {
    setup();
    expect(screen.queryByTestId('printer-form-drawer-connector')).toBeNull();
    press('open-drawer');
    expect(screen.getByTestId('printer-form-drawer-connector')).toBeTruthy();
    press('open-drawer');
    expect(screen.queryByTestId('printer-form-drawer-connector')).toBeNull();
  });

  it('CP1: offers four receipt languages for ESC/POS with Automatic selected', () => {
    const { onSave } = setup();
    press('code-page');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Automatic', 'English', 'Western European', 'Cyrillic', 'Greek',
    ]);
    expect(screen.getByTestId('printer-form-code-page-auto').getAttribute('aria-selected')).toBe('true');
    press('code-page');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
    expect(vi.mocked(onSave).mock.calls[0][0]).not.toHaveProperty('codePage');
  });

  it('CP2: choosing Western European saves codePage cp858', () => {
    const { onSave } = setup();
    choose('code-page', 'cp858');
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('Western European');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, codePage: 'cp858' });
  });

  it('CP3: choosing Automatic on a cp437 printer saves no codePage', () => {
    const { onSave } = setup({ printer: { ...printer, codePage: 'cp437' } });
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('English');
    choose('code-page', 'auto');
    press('save');
    expect(vi.mocked(onSave).mock.calls[0][0]).not.toHaveProperty('codePage');
  });

  it('CP4: hides Receipt Language for StarPRNT and keeps a stored page', () => {
    const { onSave } = setup({ printer: { ...printer, codePage: 'cp858' } });
    choose('language', 'star-prnt');
    expect(screen.queryByTestId('printer-form-code-page')).toBeNull();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, language: 'star-prnt', codePage: 'cp858' });
  });

  it('CP5: keeps an unknown stored page with no choice selected', () => {
    const { onSave } = setup({ printer: { ...printer, codePage: 'windows1252' } });
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('Select receipt language');
    press('code-page');
    for (const value of ['auto', 'cp437', 'cp858', 'cp866', 'cp737']) {
      expect(screen.getByTestId(`printer-form-code-page-${value}`).getAttribute('aria-selected')).not.toBe('true');
    }
    press('code-page');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, codePage: 'windows1252' });
  });

  it('CP6: choosing English on a new printer saves cp437', () => {
    const { onSave } = setup();
    choose('code-page', 'cp437');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, codePage: 'cp437' });
  });

  it('CP7: keeps cp858 selected after switching to StarPRNT and back', () => {
    setup({ printer: { ...printer, codePage: 'cp858' } });
    choose('language', 'star-prnt');
    expect(screen.queryByTestId('printer-form-code-page')).toBeNull();
    choose('language', 'esc-pos');
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('Western European');
  });

  it('CP8: Test Print passes the selected cp858 in the draft', () => {
    const onTest = vi.fn();
    setup({ onTest });
    choose('code-page', 'cp858');
    validFields();
    press('test');
    expect(onTest).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, codePage: 'cp858' });
  });

  it('CP9: choosing Greek saves codePage cp737', () => {
    const { onSave } = setup();
    choose('code-page', 'cp737');
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('Greek');
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, codePage: 'cp737' });
  });

  it('disables Save and shows a loader until an asynchronous refusal settles', async () => {
    let resolve!: (value: string | null) => void;
    const onSave = vi.fn(() => new Promise<string | null>((done) => { resolve = done; }));
    setup({ onSave });
    validFields();
    press('save');
    const save = screen.getByTestId('printer-form-save');
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(save.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    press('save');
    expect(onSave).toHaveBeenCalledOnce();
    await act(async () => { resolve('Name taken'); });
    expect(error()).toBe('Name taken');
    expect(save.getAttribute('aria-disabled')).not.toBe('true');
    expect(save.getAttribute('aria-busy')).not.toBe('true');
    expect(screen.queryByRole('progressbar')).toBeNull();
    press('save');
    await act(async () => { resolve(null); });
    expect(screen.queryByTestId('printer-form-error')).toBeNull();
  });

  it.each(['bluetooth', 'usb'] as const)('keeps an existing %s connection and isBuiltIn', (connectionType) => {
    const { onSave } = setup({ printer: { id: 'p1', name: 'Bar', connectionType, address: ' device ', isBuiltIn: false } });
    expect(screen.getByTestId(`printer-form-connection-${connectionType}`)).toBeTruthy();
    expect(screen.queryByTestId('printer-form-port')).toBeNull();
    press('save');
    const draft = vi.mocked(onSave).mock.calls[0][0];
    expect(draft).toMatchObject({ connectionType, address: 'device', isBuiltIn: false });
    expect(draft).not.toHaveProperty('port');
    expect(draft).not.toHaveProperty('id');
  });

  it('calls onCancel without saving and offers no new Bluetooth or USB connection', () => {
    const { onSave, onCancel } = setup();
    expect(screen.queryByTestId('printer-form-connection-bluetooth')).toBeNull();
    expect(screen.queryByTestId('printer-form-connection-usb')).toBeNull();
    press('cancel');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('PrinterForm connections and discovery', () => {
  const connectionIds = () => Array.from(screen.getByRole('group', { name: 'Connection' })
    .querySelectorAll('[data-testid^="printer-form-connection-"]')).map((item) => item.getAttribute('data-testid'));
  const pressed = (button: string) => screen.getByTestId(`printer-form-${button}`).getAttribute('aria-pressed');
  const value = (field: string) => (screen.getByTestId(`printer-form-${field}`) as HTMLInputElement).value;
  const found: DiscoveredPrinter[] = [
    { name: 'Front', address: '10.0.0.7' },
    { name: 'Kitchen', address: '10.0.0.9', vendor: 'star', port: 9101 },
  ];

  it('C1: offers only Network and Print Dialog without connections', () => {
    setup();
    expect(connectionIds()).toEqual(['printer-form-connection-network', 'printer-form-connection-system']);
    expect(screen.queryByTestId('printer-form-connection-bluetooth')).toBeNull();
    expect(screen.queryByTestId('printer-form-connection-usb')).toBeNull();
  });

  it.each(['bluetooth', 'usb'] as const)('C2: draws connections in fixed order and saves a new %s printer', (kind) => {
    const { onSave } = setup({ connections: ['usb', 'network', 'bluetooth'] });
    expect(connectionIds()).toEqual([
      'printer-form-connection-network', 'printer-form-connection-bluetooth', 'printer-form-connection-usb',
    ]);
    expect(screen.getByTestId('printer-form-connection-network').textContent).toBe('Network');
    expect(screen.getByTestId('printer-form-connection-bluetooth').textContent).toBe('Bluetooth');
    expect(screen.getByTestId('printer-form-connection-usb').textContent).toBe('USB');
    expect(pressed('connection-network')).toBe('true');
    press(`connection-${kind}`);
    type('name', 'Bar');
    press('save');
    expect(onSave).toHaveBeenCalledOnce();
    const draft = vi.mocked(onSave).mock.calls[0][0];
    expect(draft).toMatchObject({ connectionType: kind, address: '' });
    expect(draft).not.toHaveProperty('port');
  });

  it('C3: starts a new printer on the first offered connection', () => {
    const { onSave } = setup({ connections: ['bluetooth'] });
    expect(screen.queryByTestId('printer-form-row-connection')).toBeNull();
    type('name', 'Bar');
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ connectionType: 'bluetooth' }));
  });

  it("C4: offers an edited printer's own connection when connections is absent", () => {
    setup({ printer: { id: 'p1', name: 'Bar', connectionType: 'usb', address: 'device' } });
    expect(connectionIds()).toEqual([
      'printer-form-connection-network', 'printer-form-connection-system', 'printer-form-connection-usb',
    ]);
    expect(pressed('connection-usb')).toBe('true');
  });

  it('BC3 keeps the Find Printers label at text-sm', () => {
    setup({ onDiscover: vi.fn(async () => found) });
    const label = within(screen.getByTestId('printer-form-discover')).getByText('Find Printers');
    const classes = label.getAttribute('data-class')?.split(/\s+/);
    expect(classes).toContain('text-sm');
    expect(classes).not.toContain('text-base');
  });

  it('C5: shows Find Printers only with onDiscover and not for Print Dialog', () => {
    setup();
    expect(screen.queryByTestId('printer-form-discover')).toBeNull();
    cleanup();
    setup({ onDiscover: vi.fn(async () => found) });
    expect(screen.getByTestId('printer-form-discover').textContent).toBe('Find Printers');
    press('connection-system');
    expect(screen.queryByTestId('printer-form-discover')).toBeNull();
  });

  it('C6: choosing a found printer fills Address, Port, Vendor and an empty Name, then hides the list', async () => {
    const onDiscover = vi.fn(async () => found);
    setup({ onDiscover });
    press('discover');
    expect(onDiscover).toHaveBeenCalledExactlyOnceWith('network', expect.anything());
    expect(await screen.findByTestId('printer-form-found')).toBeTruthy();
    expect(screen.getByTestId('printer-form-found-0').getAttribute('aria-label')).toBe('Front, 10.0.0.7');
    expect(screen.getByRole('button', { name: 'Kitchen, 10.0.0.9' })).toBe(screen.getByTestId('printer-form-found-1'));
    press('found-1');
    expect(value('address')).toBe('10.0.0.9');
    expect(value('port')).toBe('9101');
    expect(pressed('vendor-star')).toBe('true');
    expect(value('name')).toBe('Kitchen');
    expect(screen.queryByTestId('printer-form-found')).toBeNull();
    expect(onDiscover).toHaveBeenCalledOnce();
  });

  it('C6: choosing a found printer keeps a Name already typed', async () => {
    setup({ onDiscover: vi.fn(async () => found) });
    type('name', 'Bar');
    press('discover');
    await screen.findByTestId('printer-form-found');
    press('found-1');
    expect(value('name')).toBe('Bar');
    expect(value('address')).toBe('10.0.0.9');
  });

  it('C7: says when no printers are found and when the search fails', async () => {
    setup({ onDiscover: vi.fn(async () => []) });
    press('discover');
    expect((await screen.findByTestId('printer-form-found-empty')).textContent).toBe('No printers found');
    expect(screen.queryByTestId('printer-form-found')).toBeNull();
    cleanup();
    setup({ onDiscover: vi.fn(async () => { throw new Error('denied'); }) });
    press('discover');
    expect((await screen.findByRole('alert')).textContent).toBe('Could not search for printers');
    expect(error()).toBe('Could not search for printers');
  });

  it('C8: holds Find Printers while searching and drops a result for a connection no longer chosen', async () => {
    let resolve!: (printers: readonly DiscoveredPrinter[]) => void;
    const onDiscover = vi.fn(() => new Promise<readonly DiscoveredPrinter[]>((done) => { resolve = done; }));
    setup({ connections: ['network', 'bluetooth'], onDiscover });
    press('discover');
    const discover = screen.getByTestId('printer-form-discover');
    expect(discover.getAttribute('aria-disabled')).toBe('true');
    expect(discover.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    press('discover');
    expect(onDiscover).toHaveBeenCalledOnce();
    press('connection-bluetooth');
    await act(async () => { resolve(found); });
    expect(screen.queryByTestId('printer-form-found')).toBeNull();
    expect(screen.queryByTestId('printer-form-found-0')).toBeNull();
    expect(screen.getByTestId('printer-form-discover').getAttribute('aria-disabled')).not.toBe('true');
  });

  const busy = () => {
    const discover = screen.getByTestId('printer-form-discover');
    return [discover.getAttribute('aria-disabled') === 'true', discover.getAttribute('aria-busy') === 'true'];
  };
  const pending = () => {
    const settle: { resolve?: (printers: readonly DiscoveredPrinter[]) => void; reject?: (reason: unknown) => void } = {};
    const onDiscover = vi.fn(() => new Promise<readonly DiscoveredPrinter[]>((resolve, reject) => { Object.assign(settle, { resolve, reject }); }));
    return { onDiscover, settle };
  };

  it('T1: changing the connection clears the found list, and switching back does not bring it back', async () => {
    setup({ connections: ['network', 'bluetooth'], onDiscover: vi.fn(async () => found) });
    press('discover');
    expect(await screen.findByTestId('printer-form-found')).toBeTruthy();
    expect(screen.getByTestId('printer-form-found-1')).toBeTruthy();
    press('connection-bluetooth');
    expect(screen.queryByTestId('printer-form-found')).toBeNull();
    press('connection-network');
    expect(screen.queryByTestId('printer-form-found')).toBeNull();
    expect(screen.queryByTestId('printer-form-found-0')).toBeNull();
  });

  it('T2: a synchronous throw from onDiscover shows the failure and frees Find Printers', async () => {
    const onDiscover = vi.fn((): Promise<readonly DiscoveredPrinter[]> => { throw new Error('no bluetooth'); });
    setup({ onDiscover });
    press('discover');
    expect((await screen.findByTestId('printer-form-error')).textContent).toBe('Could not search for printers');
    expect(busy()).toEqual([false, false]);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(onDiscover).toHaveBeenCalledExactlyOnceWith('network', expect.anything());
  });

  it('T3: drops a failure for a connection no longer chosen', async () => {
    const { onDiscover, settle } = pending();
    setup({ connections: ['network', 'bluetooth'], onDiscover });
    press('discover');
    press('connection-bluetooth');
    await act(async () => { settle.reject?.(new Error('scan failed')); });
    expect(screen.queryByTestId('printer-form-error')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('T4: a port on a non-network result does not change Port', async () => {
    setup({ connections: ['network', 'bluetooth'], onDiscover: vi.fn(async () => [{ name: 'Mobile', address: 'AA:BB', port: 9101 }]) });
    expect(value('port')).toBe('9100');
    press('connection-bluetooth');
    press('discover');
    await screen.findByTestId('printer-form-found');
    press('found-0');
    expect(value('address')).toBe('AA:BB');
    press('connection-network');
    expect(value('port')).toBe('9100');
  });

  it('T5: Find Printers is busy only on the connection being searched', async () => {
    const { onDiscover, settle } = pending();
    setup({ connections: ['network', 'bluetooth'], onDiscover });
    press('discover');
    expect(busy()).toEqual([true, true]);
    press('connection-bluetooth');
    expect(busy()).toEqual([false, false]);
    expect(screen.queryByRole('progressbar')).toBeNull();
    press('connection-network');
    expect(busy()).toEqual([true, true]);
    expect(screen.getByRole('progressbar')).toBeTruthy();
    await act(async () => { settle.resolve?.(found); });
    expect(busy()).toEqual([false, false]);
    expect(screen.getByTestId('printer-form-found')).toBeTruthy();
  });

  it('T5b: an earlier search settling does not free a later search on another connection', async () => {
    const searches: Array<(printers: readonly DiscoveredPrinter[]) => void> = [];
    const onDiscover = vi.fn(() => new Promise<readonly DiscoveredPrinter[]>((resolve) => { searches.push(resolve); }));
    setup({ connections: ['network', 'bluetooth'], onDiscover });
    press('discover');
    press('connection-bluetooth');
    press('discover');
    expect(onDiscover.mock.calls.map(([kind]: unknown[]) => kind)).toEqual(['network', 'bluetooth']);
    await act(async () => { searches[0](found); });
    expect(busy()).toEqual([true, true]);
    await act(async () => { searches[1](found); });
    expect(busy()).toEqual([false, false]);
  });

  it('T6: announces No printers found politely', async () => {
    setup({ onDiscover: vi.fn(async () => []) });
    press('discover');
    expect((await screen.findByTestId('printer-form-found-empty')).getAttribute('aria-live')).toBe('polite');
  });
});

describe('PrinterForm layout', () => {
  it('P1: keeps fields and the unbordered action row directly in the form by default', () => {
    setup();
    const form = screen.getByTestId('printer-form');
    expect(form.getAttribute('data-class')).toBe('gap-3');
    expect(screen.queryByTestId('printer-form-body')).toBeNull();
    expect(screen.queryByTestId('printer-form-footer')).toBeNull();
    expect(form.firstElementChild).toBe(screen.getByTestId('printer-form-row-name'));
    expect(form.lastElementChild).toBe(screen.getByTestId('printer-form-save').parentElement);
    expect(form.lastElementChild?.getAttribute('data-class')).toBe('flex-row justify-end gap-2');
  });

  it('P2: scrolls every field separately from the four dialog actions', () => {
    setup({ layout: 'dialog', onTest: vi.fn(), onOpenDrawer: vi.fn() });
    choose('paper', 'custom');
    press('open-drawer');
    const body = screen.getByTestId('printer-form-body');
    const footer = screen.getByTestId('printer-form-footer');
    expect(body.contains(footer)).toBe(false);
    expect(footer.getAttribute('data-class')?.split(/\s+/)).toEqual(expect.arrayContaining(['border-t', 'flex-row', 'flex-wrap', 'justify-end']));
    for (const id of ['name', 'connection', 'vendor', 'address', 'language', 'code-page', 'paper', 'columns', 'drawer-connector']) {
      expect(within(body).getByTestId(`printer-form-row-${id}`)).toBeTruthy();
    }
    for (const id of ['port', 'auto-cut', 'open-drawer', 'default']) {
      expect(within(body).getByTestId(`printer-form-${id}`)).toBeTruthy();
    }
    for (const id of ['cancel', 'drawer-kick', 'test', 'save']) {
      expect(within(footer).getByTestId(`printer-form-${id}`)).toBeTruthy();
    }
  });

  it('P3: shows a missing name between the scroll body and the footer', () => {
    setup({ layout: 'dialog' });
    press('save');
    const refusal = screen.getByTestId('printer-form-error');
    expect(refusal.textContent).toBe('Name is required');
    expect(refusal.previousElementSibling).toBe(screen.getByTestId('printer-form-body'));
    expect(refusal.nextElementSibling).toBe(screen.getByTestId('printer-form-footer'));
  });

  it('P4: saves the same draft as the inline form', () => {
    const { onSave } = setup({ layout: 'dialog' });
    validFields();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it('P5: hides Open drawer for Print Dialog', () => {
    setup({ layout: 'dialog', onOpenDrawer: vi.fn() });
    press('connection-system');
    expect(screen.queryByTestId('printer-form-drawer-kick')).toBeNull();
  });
});

describe('PrinterForm rows', () => {
  const row = (id: string) => screen.getByTestId(`printer-form-row-${id}`);
  const classes = (el: Element | null) => el?.getAttribute('data-class') ?? '';
  const hasClass = (el: Element | null | undefined, name: string) => classes(el ?? null).split(/\s+/).includes(name);
  it.each([['name', 'Name'], ['address', 'Address'],
    ['language', 'Printer Language'], ['code-page', 'Receipt Language'], ['paper', 'Paper Width'], ['columns', 'Characters per Line'],
    ['drawer-connector', 'Drawer Connector']])('R1: %s stacks its key above its value below sm and sits beside it from sm', (id, label) => {
    setup();
    if (id === 'drawer-connector') press('open-drawer');
    if (id === 'columns') choose('paper', 'custom');
    const field = row(id);
    expect(hasClass(field, 'sm:flex-row')).toBe(true);
    expect(hasClass(field, 'flex-row')).toBe(false);
    expect(field.firstElementChild?.textContent).toBe(label);
    expect(hasClass(field.firstElementChild, 'sm:w-32')).toBe(true);
    expect(hasClass(field.firstElementChild, 'shrink-0')).toBe(true);
    expect(hasClass(field.firstElementChild, 'w-32')).toBe(false);
    expect(hasClass(field.lastElementChild, 'sm:flex-1')).toBe(true);
    expect(hasClass(field.lastElementChild, 'min-w-0')).toBe(true);
    expect(hasClass(field.lastElementChild, 'flex-1')).toBe(false);
  });
  it('R2: each control lives in its row', () => {
    setup();
    choose('paper', 'custom');
    for (const [id, control] of [['name', 'name'], ['address', 'address'], ['address', 'port'], ['columns', 'columns'], ['paper', 'paper'], ['code-page', 'code-page'], ['language', 'language']]) {
      expect(within(row(id)).getByTestId(`printer-form-${control}`)).toBeTruthy();
    }
  });
  it('R3: Find Printers lives in the address value column', () => {
    setup({ onDiscover: vi.fn(async () => []) });
    expect(within(row('address').lastElementChild as HTMLElement).getByTestId('printer-form-discover')).toBeTruthy();
  });
  it('R4: enabling Open Cash Drawer shows the Drawer Connector row', () => {
    setup();
    expect(screen.queryByTestId('printer-form-row-drawer-connector')).toBeNull();
    press('open-drawer');
    expect(row('drawer-connector').firstElementChild?.textContent).toBe('Drawer Connector');
    expect(within(row('drawer-connector')).getByTestId('printer-form-drawer-connector')).toBeTruthy();
  });
  it.each(['name', 'columns', 'language', 'code-page', 'paper', 'drawer-connector'])('R6: %s keeps its label centered', (id) => {
    setup();
    if (id === 'drawer-connector') press('open-drawer');
    if (id === 'columns') choose('paper', 'custom');
    const field = row(id);
    expect(hasClass(field.firstElementChild, 'sm:pt-2')).toBe(false);
    expect(hasClass(field.firstElementChild, 'pt-2')).toBe(false);
    expect(hasClass(field, 'sm:items-center')).toBe(true);
    expect(hasClass(field, 'items-center')).toBe(false);
    expect(hasClass(field, 'items-start')).toBe(false);
    expect(hasClass(field, 'sm:items-start')).toBe(false);
  });
  it('R7: connection and vendor are attached groups whose label stacks below sm', () => {
    setup();
    for (const [id, label] of [['connection', 'Connection'], ['vendor', 'Vendor']] as const) {
      const group = classes(screen.getByLabelText(label, { selector: '[role="group"]' })).split(/\s+/);
      expect(group).toEqual(expect.arrayContaining(['rounded-lg', 'border', 'min-h-ctl']));
      expect(group).not.toContain('flex-wrap');
      expect(group).not.toContain('justify-start');
      const field = row(id);
      expect(hasClass(field, 'sm:flex-row')).toBe(true);
      expect(hasClass(field, 'sm:items-center')).toBe(true);
      expect(hasClass(field, 'flex-row')).toBe(false);
      expect(field.firstElementChild?.textContent).toBe(label);
      expect(hasClass(field.firstElementChild, 'sm:w-32')).toBe(true);
      expect(hasClass(field.firstElementChild, 'shrink-0')).toBe(true);
      expect(hasClass(field.firstElementChild, 'w-32')).toBe(false);
      expect(hasClass(field.firstElementChild, 'pt-2')).toBe(false);
      expect(hasClass(field.lastElementChild, 'sm:flex-1')).toBe(true);
      expect(hasClass(field.lastElementChild, 'min-w-0')).toBe(true);
    }
    for (const item of ['connection-network', 'connection-system', 'vendor-epson', 'vendor-star', 'vendor-generic']) {
      expect(hasClass(screen.getByTestId(`printer-form-${item}`), 'flex-1')).toBe(true);
    }
  });
  it('R8: every keyed row uses gap-1 below sm and gap-2 from sm', () => {
    setup();
    choose('paper', 'custom');
    press('open-drawer');
    for (const id of ['name', 'connection', 'vendor', 'address', 'language', 'code-page', 'paper', 'columns', 'drawer-connector']) {
      const field = row(id);
      expect(hasClass(field, 'gap-1')).toBe(true);
      expect(hasClass(field, 'sm:gap-2')).toBe(true);
      expect(hasClass(field, 'gap-2')).toBe(false);
    }
  });
});

describe('PrinterForm as v2', () => {
  const printer: PrinterProfile = {
    id: 'p1', name: 'Bar', connectionType: 'network', address: '10.0.0.5', vendor: 'star', language: 'esc-pos',
  };

  it('V1: testLoading disables only Test Print', () => {
    const onTest = vi.fn();
    setup({ printer, onTest, onOpenDrawer: vi.fn(), testLoading: true });
    const test = screen.getByTestId('printer-form-test');
    expect(test.getAttribute('aria-disabled')).toBe('true');
    expect(test.getAttribute('aria-busy')).toBe('true');
    expect(within(test).getByRole('progressbar')).toBeTruthy();
    press('test');
    expect(onTest).not.toHaveBeenCalled();
    for (const id of ['drawer-kick', 'save']) {
      const button = screen.getByTestId(`printer-form-${id}`);
      expect(button.getAttribute('aria-disabled')).not.toBe('true');
      expect(button.getAttribute('aria-busy')).toBe('false');
    }
  });

  it('V2: drawerLoading disables only Open drawer', () => {
    const onOpenDrawer = vi.fn();
    setup({ printer, onTest: vi.fn(), onOpenDrawer, drawerLoading: true });
    const drawer = screen.getByTestId('printer-form-drawer-kick');
    expect(drawer.getAttribute('aria-disabled')).toBe('true');
    expect(drawer.getAttribute('aria-busy')).toBe('true');
    expect(within(drawer).getByRole('progressbar')).toBeTruthy();
    press('drawer-kick');
    expect(onOpenDrawer).not.toHaveBeenCalled();
    for (const id of ['test', 'save']) {
      const button = screen.getByTestId(`printer-form-${id}`);
      expect(button.getAttribute('aria-disabled')).not.toBe('true');
      expect(button.getAttribute('aria-busy')).toBe('false');
    }
  });

  it('V3: both actions are idle and call the host by default', () => {
    const onTest = vi.fn();
    const onOpenDrawer = vi.fn();
    setup({ onTest, onOpenDrawer });
    validFields();
    for (const id of ['test', 'drawer-kick']) {
      const button = screen.getByTestId(`printer-form-${id}`);
      expect(button.getAttribute('aria-disabled')).not.toBe('true');
      expect(button.getAttribute('aria-busy')).toBe('false');
      expect(within(button).queryByRole('progressbar')).toBeNull();
      press(id);
    }
    expect(onTest).toHaveBeenCalledExactlyOnceWith(expectedDraft);
    expect(onOpenDrawer).toHaveBeenCalledExactlyOnceWith(expectedDraft);
  });

  it('V4: Network puts Address and Port on one line above Find Printers', () => {
    setup({ onDiscover: vi.fn() });
    const row = screen.getByTestId('printer-form-row-address');
    const line = within(row).getByTestId('printer-form-network-line');
    expect(within(line).getByTestId('printer-form-address')).toBeTruthy();
    expect(line.getAttribute('data-class')?.split(/\s+/)).toContain('flex-row');
    const port = within(line).getByTestId('printer-form-port-field');
    expect(port.lastElementChild?.getAttribute('data-class')?.split(/\s+/)).toContain('w-20');
    expect(within(port).getByTestId('printer-form-port')).toBeTruthy();
    expect(within(row).getByTestId('printer-form-discover')).toBeTruthy();
    expect(within(line).queryByTestId('printer-form-discover')).toBeNull();
    expect(screen.queryByTestId('printer-form-row-port')).toBeNull();
  });

  it('V5: Bluetooth, USB and back to Network keep the address input; only Network has Port', () => {
    setup({ connections: ['network', 'bluetooth', 'usb'] });
    const address = screen.getByTestId('printer-form-address');
    for (const kind of ['bluetooth', 'usb']) {
      press(`connection-${kind}`);
      expect(screen.queryByTestId('printer-form-port')).toBeNull();
      expect(screen.getByTestId('printer-form-address')).toBe(address);
    }
    press('connection-network');
    expect(screen.getByTestId('printer-form-port')).toBeTruthy();
    expect(screen.getByTestId('printer-form-address')).toBe(address);
  });

  it.each([
    ['epson', 'esc-pos', false], ['epson', 'star-prnt', true], ['epson', 'star-line', true],
    ['star', 'esc-pos', true], ['star', 'star-prnt', false], ['star', 'star-line', false],
    ['generic', 'esc-pos', false], ['generic', 'star-prnt', true], ['generic', 'star-line', true],
  ] as const)('V6: %s with %s shows a drawer warning: %s', (vendor, language, warns) => {
    setup({ printer: { ...printer, vendor, language } });
    expect(screen.queryByTestId('printer-form-drawer-warning') !== null).toBe(warns);
  });

  it('V7: Print Dialog hides the warning until switching back to Network', () => {
    setup({ printer });
    press('connection-system');
    expect(screen.queryByTestId('printer-form-drawer-warning')).toBeNull();
    press('connection-network');
    expect(screen.getByTestId('printer-form-drawer-warning')).toBeTruthy();
  });

  it('V8: warns between Paper Width and Auto Cut with Open Cash Drawer off', () => {
    setup({ printer });
    expect(screen.getByTestId('printer-form-open-drawer').getAttribute('aria-checked')).toBe('false');
    const paper = screen.getByTestId('printer-form-row-paper');
    const warning = screen.getByTestId('printer-form-drawer-warning');
    const autoCut = screen.getByTestId('printer-form-auto-cut');
    expect(paper.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    choose('paper', 'custom');
    const columns = screen.getByTestId('printer-form-columns');
    expect(columns.compareDocumentPosition(screen.getByTestId('printer-form-drawer-warning')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warning.compareDocumentPosition(autoCut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warning.textContent).toBe('Cash drawer kicks depend on printer language/emulation. If the drawer does not open, match this language to the printer emulation mode.');
  });

  it('V9: saves a mismatched printer without changing its values', () => {
    const { onSave } = setup({ printer });
    expect(screen.getByTestId('printer-form-drawer-warning')).toBeTruthy();
    press('save');
    expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...expectedDraft, vendor: 'star' });
  });

  it('V10: names the drawer for each connector', () => {
    setup();
    press('open-drawer');
    press('drawer-connector');
    expect(screen.getByTestId('printer-form-drawer-connector-pin2').textContent).toBe('Pin 2 / Drawer 1');
    expect(screen.getByTestId('printer-form-drawer-connector-pin5').textContent).toBe('Pin 5 / Drawer 2');
  });
});
