import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PrinterProfile } from '@tallyui/pos';
import { PrinterForm, type PrinterFormProps } from '../settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const printer: PrinterProfile = { id: 'p1', name: 'Bar', connectionType: 'network', vendor: 'generic', address: '10.0.0.5' };
const draft = {
  name: 'Bar', connectionType: 'network', vendor: 'generic', address: '10.0.0.5', port: 9100,
  language: 'esc-pos', columns: 42, autoCut: true, autoOpenDrawer: false, drawerConnector: 'pin2', isDefault: false,
};
const secondDraft = {
  name: 'Kitchen', connectionType: 'network', vendor: 'epson', address: '10.0.0.9', port: 9101,
  language: 'esc-pos', codePage: 'cp866', columns: 37, autoCut: false, autoOpenDrawer: true, drawerConnector: 'pin5', isDefault: true,
} as const;
const secondPrinter = { id: 'p2', ...secondDraft };
const setup = (props: Partial<PrinterFormProps> = {}) => {
  const onAutosave = vi.fn<NonNullable<PrinterFormProps['onAutosave']>>(() => null);
  const onSave = vi.fn(() => null);
  const onCancel = vi.fn();
  const form = (next: Partial<PrinterFormProps>, mode: 'visible' | 'hidden' = 'visible') => (
    <React.Activity mode={mode}>
      <PrinterForm printer={printer} onAutosave={onAutosave} onSave={onSave} onCancel={onCancel} {...props} {...next} />
      <PortalHost />
    </React.Activity>
  );
  const { rerender, unmount } = render(form({}));
  return { onAutosave, onSave, onCancel, unmount, update: (next: Partial<PrinterFormProps>, mode?: 'visible' | 'hidden') => rerender(form(next, mode)) };
};
const type = (field: string, value: string) => fireEvent.change(screen.getByTestId(`printer-form-${field}`), { target: { value } });
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));
const choose = (id: string, value: string) => { press(id); press(`${id}-${value}`); };
const error = () => screen.getByTestId('printer-form-error').textContent;
const tick = async (ms = 0) => { await act(async () => { vi.advanceTimersByTime(ms); }); };
const deferred = <T = string | null,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
};

describe('PrinterForm autosave', () => {
  it('A1: does not save on mount', async () => {
    const { onAutosave } = setup();
    await tick(1000);
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it('A2: sends the whole draft after 300 ms', async () => {
    const { onAutosave, onSave } = setup();
    type('name', 'Front');
    await tick(299);
    expect(onAutosave).not.toHaveBeenCalled();
    await tick(1);
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('A3: counts from the last keystroke', async () => {
    const { onAutosave } = setup();
    type('name', 'T');
    await tick(100);
    type('name', 'Ti');
    await tick(100);
    type('name', 'Till');
    await tick(299);
    expect(onAutosave).not.toHaveBeenCalled();
    await tick(1);
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Till' });
  });

  it('A4: saves switches, selects and toggles immediately', async () => {
    const { onAutosave } = setup();
    press('auto-cut');
    await tick();
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, autoCut: false });
    choose('paper', '32');
    await tick();
    expect(onAutosave).toHaveBeenNthCalledWith(2, { ...draft, autoCut: false, columns: 32 });
    press('vendor-epson');
    await tick();
    expect(onAutosave).toHaveBeenNthCalledWith(3, { ...draft, autoCut: false, columns: 32, vendor: 'epson' });
  });

  it('A4: Custom alone changes nothing and typed columns wait like address and port', async () => {
    const { onAutosave } = setup();
    choose('paper', 'custom');
    await tick(300);
    expect(onAutosave).not.toHaveBeenCalled();
    type('address', '10.0.0.7');
    await tick(299);
    expect(onAutosave).not.toHaveBeenCalled();
    await tick(1);
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, address: '10.0.0.7' });
    type('port', '9101');
    await tick(299);
    expect(onAutosave).toHaveBeenCalledOnce();
    await tick(1);
    expect(onAutosave).toHaveBeenNthCalledWith(2, { ...draft, address: '10.0.0.7', port: 9101 });
    type('columns', '37');
    await tick(299);
    expect(onAutosave).toHaveBeenCalledTimes(2);
    await tick(1);
    expect(onAutosave).toHaveBeenCalledTimes(3);
    expect(onAutosave).toHaveBeenNthCalledWith(3, { ...draft, address: '10.0.0.7', port: 9101, columns: 37 });
  });

  it('A5: includes pending text in a switch write and cancels the timer', async () => {
    const { onAutosave } = setup();
    type('name', 'Front');
    await tick(100);
    press('default');
    await tick();
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front', isDefault: true });
    await tick(300);
    expect(onAutosave).toHaveBeenCalledOnce();
  });

  it('A6: drops a reverted edit', async () => {
    const { onAutosave } = setup();
    type('name', 'Front');
    await tick(100);
    type('name', 'Bar');
    await tick(300);
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it('A7: refuses an empty name and saves the correction', async () => {
    const { onAutosave } = setup();
    type('name', '');
    await tick(300);
    expect(onAutosave).not.toHaveBeenCalled();
    expect(error()).toBe('Name is required');
    type('name', 'Bar');
    await tick(300);
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith(draft);
    expect(screen.queryByTestId('printer-form-error')).toBeNull();
  });

  it('A8: waits for the first write to settle before starting the second', async () => {
    const { onAutosave } = setup();
    const first = deferred();
    onAutosave.mockReturnValueOnce(first.promise);
    press('default');
    await tick();
    press('auto-cut');
    await tick(1000);
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, isDefault: true });
    await act(async () => { first.resolve(null); });
    expect(onAutosave).toHaveBeenNthCalledWith(2, { ...draft, isDefault: true, autoCut: false });
  });

  it.each(['rejects', 'refuses'])('A9: runs the next write when the first %s', async (kind) => {
    const { onAutosave } = setup();
    const first = deferred();
    onAutosave.mockReturnValueOnce(first.promise);
    press('default');
    press('auto-cut');
    await tick();
    expect(onAutosave).toHaveBeenCalledOnce();
    await act(async () => {
      if (kind === 'rejects') first.reject(new Error('offline'));
      else first.resolve('Busy');
    });
    expect(onAutosave).toHaveBeenNthCalledWith(2, { ...draft, isDefault: true, autoCut: false });
  });

  it('A10, A12: shows a refusal through validation until a write succeeds', async () => {
    const { onAutosave } = setup({ onTest: vi.fn() });
    onAutosave.mockReturnValueOnce('Name taken');
    press('default');
    await tick();
    expect(error()).toBe('Name taken');
    press('test');
    expect(error()).toBe('Name taken');
    const second = deferred();
    onAutosave.mockReturnValueOnce(second.promise);
    press('auto-cut');
    await tick();
    expect(onAutosave).toHaveBeenCalledTimes(2);
    expect(error()).toBe('Name taken');
    await act(async () => { second.resolve(null); });
    expect(screen.queryByTestId('printer-form-error')).toBeNull();
  });

  it.each(['rejects', 'throws'])('A11: shows Not saved when the callback %s', async (kind) => {
    const { onAutosave } = setup();
    if (kind === 'rejects') onAutosave.mockRejectedValueOnce(new Error('offline'));
    else onAutosave.mockImplementationOnce(() => { throw new Error('offline'); });
    press('default');
    await tick();
    expect(error()).toBe('Not saved');
  });

  it('A13: finishing a write leaves a later validation error visible', async () => {
    const { onAutosave } = setup();
    const first = deferred();
    onAutosave.mockReturnValueOnce(first.promise);
    press('default');
    type('name', '');
    await tick(300);
    expect(error()).toBe('Name is required');
    await act(async () => { first.resolve(null); });
    expect(error()).toBe('Name is required');
    expect(onAutosave).toHaveBeenCalledOnce();
  });

  it('A14: closes immediately when idle', () => {
    const { onAutosave, onCancel } = setup();
    press('close');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it('A15: Close flushes once and stays busy until success', async () => {
    const { onAutosave, onCancel } = setup();
    const write = deferred();
    onAutosave.mockReturnValueOnce(write.promise);
    type('name', 'Front');
    press('close');
    await tick();
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
    const close = screen.getByTestId('printer-form-close');
    expect(close.getAttribute('aria-disabled')).toBe('true');
    expect(within(close).getByRole('progressbar')).toBeTruthy();
    press('close');
    await tick(300);
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => { write.resolve(null); });
    expect(onAutosave).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it.each(['Busy', 'Not saved'])('A16: Close stays open on %s and a second Close leaves', async (message) => {
    const { onAutosave, onCancel } = setup();
    const write = deferred();
    onAutosave.mockReturnValueOnce(write.promise);
    type('name', 'Front');
    press('close');
    await tick();
    expect(onAutosave).toHaveBeenCalledOnce();
    await act(async () => {
      if (message === 'Busy') write.resolve(message);
      else write.reject(new Error('offline'));
    });
    expect(error()).toBe(message);
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByTestId('printer-form-close').getAttribute('aria-disabled')).not.toBe('true');
    press('close');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onAutosave).toHaveBeenCalledOnce();
  });

  it('A17: Close discards invalid text', async () => {
    const { onAutosave, onCancel } = setup();
    type('name', '');
    press('close');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(error()).toBe('Name is required');
    await tick(300);
    expect(error()).toBe('Name is required');
    expect(onAutosave).not.toHaveBeenCalled();
  });

  it('A18: unmount flushes the pending edit exactly once', async () => {
    const { onAutosave, unmount } = setup();
    type('name', 'Front');
    await tick(100);
    expect(onAutosave).not.toHaveBeenCalled();
    unmount();
    await tick();
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
    await tick(300);
    expect(onAutosave).toHaveBeenCalledOnce();
  });

  it('A19: Close cannot call onCancel after unmount', async () => {
    const { onAutosave, onCancel, unmount } = setup();
    const write = deferred();
    onAutosave.mockReturnValueOnce(write.promise);
    press('default');
    await tick();
    expect(onAutosave).toHaveBeenCalledOnce();
    press('close');
    expect(screen.getByTestId('printer-form-close').getAttribute('aria-disabled')).toBe('true');
    unmount();
    await act(async () => { write.resolve(null); });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('A20: replaces Cancel and Save with Close and keeps both device actions', () => {
    const onOpenDrawer = vi.fn(), onTest = vi.fn();
    setup({ onOpenDrawer, onTest });
    expect(screen.queryByTestId('printer-form-save')).toBeNull();
    expect(screen.queryByTestId('printer-form-cancel')).toBeNull();
    expect(screen.getByTestId('printer-form-close').textContent).toBe('Close');
    press('drawer-kick');
    press('test');
    expect(onOpenDrawer).toHaveBeenCalledExactlyOnceWith(draft);
    expect(onTest).toHaveBeenCalledExactlyOnceWith(draft);
  });

  it.each([['A21', { printer: undefined }], ['A22', { onAutosave: undefined }]] as const)(
    '%s: keeps Cancel and Save without both props', async (_, props) => {
      const { onAutosave, onSave, onCancel } = setup(props);
      type('name', 'Front');
      type('address', '10.0.0.5');
      await tick(300);
      expect(screen.queryByTestId('printer-form-close')).toBeNull();
      expect(onSave).not.toHaveBeenCalled();
      press('save');
      press('cancel');
      expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
      expect(onCancel).toHaveBeenCalledOnce();
      expect(onAutosave).not.toHaveBeenCalled();
    });

  it('A23: keeps the displayed fields when the host returns the saved printer', async () => {
    const { onAutosave, update } = setup();
    type('name', ' Front ');
    await tick(300);
    update({ printer: { ...printer, name: 'Front' } });
    await tick(1000);
    expect((screen.getByTestId('printer-form-name') as HTMLInputElement).value).toBe(' Front ');
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
  });

  it('A24: a new callback halfway through the pause does not restart it', async () => {
    const { onAutosave, update } = setup();
    type('name', 'Front');
    await tick(150);
    update({ onAutosave: (value) => onAutosave(value) });
    await tick(149);
    expect(onAutosave).not.toHaveBeenCalled();
    await tick(1);
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
    await tick(300);
    expect(onAutosave).toHaveBeenCalledOnce();
  });

  it.each([['L1', null], ['L2', 'Busy']] as const)('%s: Close recovers when the write settles while hidden', async (_, result) => {
    const { onAutosave, onCancel, update } = setup();
    const write = deferred();
    onAutosave.mockReturnValueOnce(write.promise);
    press('default');
    expect(onAutosave).toHaveBeenCalledOnce();
    press('close');
    expect(screen.getByTestId('printer-form-close').getAttribute('aria-disabled')).toBe('true');
    update({}, 'hidden');
    await act(async () => { write.resolve(result); });
    expect(onCancel).not.toHaveBeenCalled();
    update({}, 'visible');
    expect(screen.getByTestId('printer-form-close').getAttribute('aria-disabled')).not.toBe('true');
    if (result !== null) expect(error()).toBe('Busy');
    press('close');
    await waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
  });

  it('L3: shows results and enables Find Printers after a search settles while hidden', async () => {
    const found = [{ name: 'Kitchen', address: '10.0.0.9' }];
    const search = deferred<typeof found>();
    const { update } = setup({ onDiscover: () => search.promise });
    press('discover');
    expect(screen.getByTestId('printer-form-discover').getAttribute('aria-disabled')).toBe('true');
    update({}, 'hidden');
    await act(async () => { search.resolve(found); });
    update({}, 'visible');
    expect(screen.getByTestId('printer-form-discover').getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByTestId('printer-form-found-0').getAttribute('aria-label')).toBe('Kitchen, 10.0.0.9');
  });

  it('L4: displays every field of a printer with a different id', () => {
    const { update } = setup({ printer: { ...printer, connectionType: 'system', language: 'star-prnt' } });
    update({ printer: secondPrinter });
    expect((screen.getByTestId('printer-form-name') as HTMLInputElement).value).toBe('Kitchen');
    expect(screen.getByTestId('printer-form-connection-network').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('printer-form-vendor-epson').getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByTestId('printer-form-address') as HTMLInputElement).value).toBe('10.0.0.9');
    expect((screen.getByTestId('printer-form-port') as HTMLInputElement).value).toBe('9101');
    expect(screen.getByTestId('printer-form-language').textContent).toBe('ESC/POS');
    expect(screen.getByTestId('printer-form-code-page').textContent).toBe('Cyrillic');
    expect(screen.getByTestId('printer-form-paper').textContent).toBe('Custom');
    expect((screen.getByTestId('printer-form-columns') as HTMLInputElement).value).toBe('37');
    expect(screen.getByTestId('printer-form-auto-cut').getAttribute('aria-checked')).toBe('false');
    expect(screen.getByTestId('printer-form-open-drawer').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('printer-form-drawer-connector').textContent).toBe('Pin 5 / Drawer 2');
    expect(screen.getByTestId('printer-form-default').getAttribute('aria-checked')).toBe('true');
  });

  it('L5: flushes an edit only to the original callback when the printer changes', async () => {
    const { onAutosave, update } = setup();
    const saveSecond = vi.fn(() => null);
    type('name', 'Front');
    await tick(100);
    expect(onAutosave).not.toHaveBeenCalled();
    update({ printer: secondPrinter, onAutosave: saveSecond });
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
    await tick(300);
    expect(onAutosave).toHaveBeenCalledOnce();
    expect(saveSecond).not.toHaveBeenCalled();
  });

  it('L6: sends a switch change with the new printer’s fields to its callback', async () => {
    const { onAutosave, update } = setup();
    const saveSecond = vi.fn(() => null);
    type('name', 'Front');
    await tick(100);
    update({ printer: secondPrinter, onAutosave: saveSecond });
    press('auto-cut');
    await tick();
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith({ ...draft, name: 'Front' });
    expect(saveSecond).toHaveBeenCalledExactlyOnceWith({ ...secondDraft, autoCut: true });
  });
});
