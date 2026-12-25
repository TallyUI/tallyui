import * as React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import type { PrinterProfile } from '@tallyui/pos';
import { PrinterForm, type PrinterFormProps } from '../settings';

vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const withClass = (Base: React.ElementType) =>
    React.forwardRef((props: { className?: string }, ref) => <Base ref={ref} {...props} dataSet={{ class: props.className }} />);
  return { ...rn, Pressable: withClass(rn.Pressable), View: withClass(rn.View), Text: withClass(rn.Text) };
});

afterEach(cleanup);

const printer: PrinterProfile = { id: 'p1', name: 'Bar', connectionType: 'network', address: '10.0.0.5' };
const setup = (props: Partial<PrinterFormProps> = {}) => {
  const onSave = vi.fn<PrinterFormProps['onSave']>(() => null);
  const onCancel = vi.fn();
  const form = (next: Partial<PrinterFormProps>) => (
    <><PrinterForm onSave={onSave} onCancel={onCancel} {...props} {...next} /><PortalHost /></>
  );
  const { rerender } = render(form({}));
  if (!props.printer) {
    fireEvent.change(screen.getByTestId('printer-form-name'), { target: { value: printer.name } });
    fireEvent.change(screen.getByTestId('printer-form-address'), { target: { value: printer.address } });
  }
  const save = () => {
    press('save');
    expect(onSave).toHaveBeenCalledTimes(1);
    return onSave.mock.calls[0]![0];
  };
  return { save, update: (next: Partial<PrinterFormProps>) => rerender(form(next)) };
};
const press = (button: string) => fireEvent.click(screen.getByTestId(`printer-form-${button}`));
const imageSwitch = () => screen.getByTestId('printer-form-receipt-image');

describe('PrinterForm receipt image', () => {
  it('F1: without the prop a new printer has no switch or draft key', () => {
    const { save } = setup();
    expect(screen.queryByTestId('printer-form-receipt-image')).toBeNull();
    expect(save()).not.toHaveProperty('receiptAsImage');
  });

  it('F2: the last switch starts off with help and leaves the untouched key out', () => {
    const { save } = setup({ receiptAsImage: true });
    const title = 'Print receipts as an image';
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByRole('switch', { name: title, checked: false })).toBe(imageSwitch());
    expect(screen.getAllByRole('switch').at(-1)).toBe(imageSwitch());
    const help = screen.getByTestId('printer-form-receipt-image-help');
    expect(help.textContent).toBe('For scripts the printer cannot render (Arabic, Hebrew, Thai). Slower and larger than text.');
    expect(help.dataset.class).toContain('text-muted-foreground text-xs');
    expect(help.parentElement?.dataset.class).toBe('min-w-0 flex-1');
    expect(save()).not.toHaveProperty('receiptAsImage');
  });

  it('F3: turning on saves true', () => {
    const { save } = setup({ receiptAsImage: true });
    press('receipt-image');
    expect(save().receiptAsImage).toBe(true);
  });

  it('F4: turning on then off saves explicit false', () => {
    const { save } = setup({ receiptAsImage: true });
    press('receipt-image');
    press('receipt-image');
    expect(save().receiptAsImage).toBe(false);
  });

  it('F5: without the prop a saved true can be turned off and the row stays', () => {
    const { save } = setup({ printer: { ...printer, receiptAsImage: true } });
    expect(imageSwitch().getAttribute('aria-checked')).toBe('true');
    press('receipt-image');
    expect(imageSwitch().getAttribute('aria-checked')).toBe('false');
    expect(save().receiptAsImage).toBe(false);
  });

  it('F6: without the prop a saved false stays false with no switch', () => {
    const { save } = setup({ printer: { ...printer, receiptAsImage: false } });
    expect(screen.queryByTestId('printer-form-receipt-image')).toBeNull();
    expect(save().receiptAsImage).toBe(false);
  });

  it('F7: Print Dialog hides the row and Network restores its value', () => {
    setup({ receiptAsImage: true });
    press('receipt-image');
    press('connection-system');
    expect(screen.queryByTestId('printer-form-receipt-image')).toBeNull();
    press('connection-network');
    expect(imageSwitch().getAttribute('aria-checked')).toBe('true');
  });

  it('F10: saving Print Dialog keeps the value for a later connection', () => {
    const { save } = setup({ printer: { ...printer, receiptAsImage: true } });
    press('connection-system');
    expect(save()).toMatchObject({ connectionType: 'system', receiptAsImage: true });
  });

  it('F11: without the prop the row stays after the host returns the saved false', async () => {
    const onAutosave = vi.fn(() => null);
    const { update } = setup({ printer: { ...printer, receiptAsImage: true }, onAutosave });
    await act(async () => { press('receipt-image'); });
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ receiptAsImage: false }));
    update({ printer: { ...printer, receiptAsImage: false } });
    expect(imageSwitch().getAttribute('aria-checked')).toBe('false');
    await act(async () => { press('receipt-image'); });
    expect(onAutosave).toHaveBeenNthCalledWith(2, expect.objectContaining({ receiptAsImage: true }));
  });

  it('F8: turning on autosaves immediately without waiting 300 ms', async () => {
    const onAutosave = vi.fn(() => null);
    setup({ printer, receiptAsImage: true, onAutosave });
    press('receipt-image');
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ receiptAsImage: true }));
    await act(async () => {});
  });

  it('F9: turning off after the host returns the saved printer autosaves false', async () => {
    const onAutosave = vi.fn(() => null);
    const { update } = setup({ printer, receiptAsImage: true, onAutosave });
    await act(async () => { press('receipt-image'); });
    expect(onAutosave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ receiptAsImage: true }));
    update({ printer: { ...printer, receiptAsImage: true } });
    await act(async () => { press('receipt-image'); });
    expect(onAutosave).toHaveBeenCalledTimes(2);
    expect(onAutosave).toHaveBeenNthCalledWith(2, expect.objectContaining({ receiptAsImage: false }));
  });
});
