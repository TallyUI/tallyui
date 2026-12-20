import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { PortalHost } from '@tallyui/primitives';
import { ReceiptSheet, type ReceiptSheetProps } from '../sale';
import { I18nProvider } from '../i18n';

afterEach(cleanup);

const TEMPLATES = [
  { id: 'receipt', title: 'Receipt' },
  { id: 'gift', title: 'Gift receipt' },
  { id: 'kitchen', title: 'Kitchen ticket', disabled: true },
];

function setup(props: Partial<ReceiptSheetProps> = {}) {
  const onOpenChange = vi.fn();
  const onPrint = vi.fn();
  render(
    <>
      <ReceiptSheet open onOpenChange={onOpenChange} templates={TEMPLATES} templateId="receipt" onPrint={onPrint} {...props}>
        <Text testID="preview">The preview</Text>
      </ReceiptSheet>
      <PortalHost />
    </>,
  );
  return { onOpenChange, onPrint };
}
const print = () => screen.getByTestId('receipt-print-button');
const openForm = () => fireEvent.click(screen.getByTestId('receipt-email-button'));
const address = () => screen.getByTestId('receipt-email-address') as HTMLInputElement;
const send = () => screen.getByTestId('receipt-email-send');
const typeAddress = (value: string) => fireEvent.change(address(), { target: { value } });

describe('ReceiptSheet', () => {
  it('shows the title, the preview, Template and Printer rows, and Close and Print receipt', () => {
    setup();
    expect(screen.getByTestId('receipt-dialog')).toBeTruthy();
    expect(screen.getAllByText('Receipt').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('preview').textContent).toBe('The preview');
    expect(screen.getByTestId('print-sheet-template').textContent).toContain('Template');
    expect(screen.getByTestId('receipt-template-select').textContent).toContain('Receipt');
    expect(screen.getByTestId('print-sheet-printer').textContent).toBe('PrinterBrowser print dialog');
    expect(screen.getByTestId('receipt-close-button').textContent).toBe('Close');
    expect(print().textContent).toBe('Print receipt');
    expect(screen.queryByTestId('receipt-email-button')).toBeNull();
  });

  it('takes the title and printer label it is given', () => {
    setup({ title: 'Refund receipt', printerLabel: 'Front counter' });
    expect(screen.getByText('Refund receipt')).toBeTruthy();
    expect(screen.getByTestId('print-sheet-printer').textContent).toBe('PrinterFront counter');
  });

  it('with one template, shows its title instead of a picker; and with none, no Template row', () => {
    setup({ templates: [{ id: 'gift', title: 'Gift receipt' }], templateId: 'gift' });
    expect(screen.getByTestId('print-sheet-template').textContent).toBe('TemplateGift receipt');
    expect(screen.queryByTestId('receipt-template-select')).toBeNull();
    cleanup();
    setup({ templates: [] });
    expect(screen.queryByTestId('print-sheet-template')).toBeNull();
    expect(screen.getByTestId('print-sheet-printer')).toBeTruthy();
  });

  it('shows the placeholder when no template is chosen', () => {
    setup({ templateId: undefined });
    expect(screen.getByTestId('receipt-template-select').textContent).toContain('Select template');
  });

  it('choosing a template calls onTemplateChange with its id, and a disabled template cannot be chosen', () => {
    const onTemplateChange = vi.fn();
    setup({ onTemplateChange });
    fireEvent.click(screen.getByTestId('receipt-template-select'));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Receipt', 'Gift receipt', 'Kitchen ticket']);
    expect(screen.getByTestId('receipt-template-kitchen').getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByTestId('receipt-template-kitchen'));
    expect(onTemplateChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('receipt-template-gift'));
    expect(onTemplateChange).toHaveBeenCalledExactlyOnceWith('gift');
  });

  it('Print calls onPrint; while printing it is disabled; once printed it reads Print again', () => {
    const { onPrint } = setup();
    fireEvent.click(print());
    expect(onPrint).toHaveBeenCalledTimes(1);
    cleanup();
    const busy = setup({ printing: true });
    expect(print().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('progressbar')).toBeTruthy();
    fireEvent.click(print());
    expect(busy.onPrint).not.toHaveBeenCalled();
    cleanup();
    setup({ printed: true });
    expect(print().textContent).toBe('Print again');
    expect(print().getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('Email Receipt is drawn only with onEmail and calls it', () => {
    const onEmail = vi.fn();
    setup({ onEmail });
    const email = screen.getByTestId('receipt-email-button');
    expect(email.textContent).toBe('Email Receipt');
    fireEvent.click(email);
    expect(onEmail).toHaveBeenCalledTimes(1);
    cleanup();
    setup();
    expect(screen.queryByTestId('receipt-email-button')).toBeNull();
  });

  it('with email, Email Receipt opens the form with the address prefilled', () => {
    setup({ email: { defaultAddress: 'jo@shop.co', onSend: vi.fn() } });
    expect(screen.queryByTestId('receipt-email-form')).toBeNull();
    expect(screen.getByTestId('receipt-email-button').textContent).toBe('Email Receipt');
    openForm();
    expect(screen.getByTestId('receipt-email-form')).toBeTruthy();
    expect(address().value).toBe('jo@shop.co');
    expect(address().getAttribute('aria-label')).toBe('Email Address');
    expect(send().textContent).toBe('Send');
    expect(screen.queryByTestId('receipt-email-error')).toBeNull();
  });

  it('Send calls onSend with the trimmed address and the switch value, then closes the form', async () => {
    const onSend = vi.fn(() => Promise.resolve(null));
    setup({ email: { saveToCustomer: true, onSend } });
    openForm();
    typeAddress('  a@b.co  ');
    const save = screen.getByTestId('receipt-email-save');
    expect(save.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(save);
    expect(save.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(send());
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ address: 'a@b.co', saveToCustomer: true });
    await waitFor(() => expect(screen.queryByTestId('receipt-email-form')).toBeNull());
  });

  it('an address without @ is refused inline and onSend is not called', () => {
    const onSend = vi.fn(() => null);
    setup({ email: { onSend } });
    openForm();
    typeAddress('ab.co');
    fireEvent.click(send());
    expect(screen.getByRole('alert').textContent).toBe('Enter an email address.');
    expect(screen.getByTestId('receipt-email-error').textContent).toBe('Enter an email address.');
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByTestId('receipt-email-form')).toBeTruthy();
  });

  it('a refusal from onSend shows and the form stays open with the address', async () => {
    const onSend = vi.fn(() => 'Store email is off');
    setup({ email: { onSend } });
    openForm();
    typeAddress('a@b.co');
    fireEvent.click(send());
    await act(async () => {});
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toBe('Store email is off');
    expect(address().value).toBe('a@b.co');
    expect(screen.getByTestId('receipt-email-form')).toBeTruthy();
  });

  it('a rejected onSend shows its message, or a fallback, and the form stays open', async () => {
    const onSend = vi.fn().mockRejectedValueOnce(new Error('Network down')).mockRejectedValueOnce('nope');
    setup({ email: { defaultAddress: 'a@b.co', onSend } });
    openForm();
    fireEvent.click(send());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Network down'));
    // RNW applies a new press config in an effect, so a press right after a re-render can be dropped (#1439).
    await waitFor(() => {
      if (onSend.mock.calls.length < 2) fireEvent.click(send());
      expect(onSend).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not send the receipt.'));
    expect(address().value).toBe('a@b.co');
    expect(screen.getByTestId('receipt-email-form')).toBeTruthy();
  });

  it('while onSend is pending, Send is busy and cannot be pressed again', async () => {
    let resolve: (value: string | null) => void = () => {};
    const onSend = vi.fn(() => new Promise<string | null>((done) => { resolve = done; }));
    setup({ email: { defaultAddress: 'a@b.co', onSend } });
    openForm();
    fireEvent.click(send());
    expect(send().getAttribute('aria-disabled')).toBe('true');
    expect(send().querySelector('[role="progressbar"]')).not.toBeNull();
    fireEvent.click(send());
    expect(onSend).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(null); });
    await waitFor(() => expect(screen.queryByTestId('receipt-email-form')).toBeNull());
  });

  it('offline: the notice shows and the button reads Send when online', () => {
    setup({ email: { offline: true, onSend: vi.fn() } });
    openForm();
    expect(screen.getByTestId('receipt-email-offline').textContent).toBe(
      'This device can’t reach your store right now. The receipt will be emailed automatically when the connection returns.');
    expect(send().textContent).toBe('Send when online');
    cleanup();
    setup({ email: { onSend: vi.fn() } });
    openForm();
    expect(screen.queryByTestId('receipt-email-offline')).toBeNull();
    expect(send().textContent).toBe('Send');
  });

  it('the save switch is drawn only when saveToCustomer is true; without email the form is never drawn and onEmail still works', () => {
    setup({ email: { saveToCustomer: true, onSend: vi.fn() } });
    openForm();
    expect(screen.getByTestId('receipt-email-save-row').textContent).toBe('Save email to the customer');
    expect(screen.getByTestId('receipt-email-save')).toBeTruthy();
    cleanup();
    setup({ email: { onSend: vi.fn() } });
    openForm();
    expect(screen.queryByTestId('receipt-email-save')).toBeNull();
    cleanup();
    const onEmail = vi.fn();
    setup({ onEmail });
    openForm();
    expect(onEmail).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('receipt-email-form')).toBeNull();
  });

  it('with email, onEmail is not called, Email Receipt opens the email dialog, Cancel closes it, and each opening starts fresh', () => {
    const onEmail = vi.fn();
    const { onOpenChange } = setup({ onEmail, email: { defaultAddress: 'jo@shop.co', saveToCustomer: true, onSend: vi.fn() } });
    openForm();
    typeAddress('ab.co');
    fireEvent.click(screen.getByTestId('receipt-email-save'));
    fireEvent.click(send());
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
    expect(screen.queryByTestId('receipt-email-form')).toBeNull();
    expect(screen.getByTestId('receipt-dialog')).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
    openForm();
    expect(address().value).toBe('jo@shop.co');
    expect(screen.getByTestId('receipt-email-save').getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByTestId('receipt-email-error')).toBeNull();
    expect(onEmail).not.toHaveBeenCalled();
  });

  it("ED1: the form is drawn in its own dialog titled Email Receipt, outside the sheet's body", () => {
    setup({ email: { onSend: vi.fn() } });
    openForm();
    const dialog = within(screen.getByTestId('receipt-email-dialog'));
    expect(dialog.getByRole('heading', { name: 'Email Receipt' })).toBeTruthy();
    const form = dialog.getByTestId('receipt-email-form');
    expect(screen.getByTestId('receipt-body').contains(form)).toBe(false);
    expect(dialog.getByTestId('receipt-email-send')).toBeTruthy();
    expect(dialog.getByTestId('receipt-email-cancel').textContent).toBe('Cancel');
    expect(dialog.getByTestId('receipt-email-dialog-close').getAttribute('aria-label')).toBe('Close');
  });

  it('ED2: Escape closes only the email dialog, and a second Escape closes the sheet', () => {
    const { onOpenChange } = setup({ email: { onSend: vi.fn() } });
    openForm();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
    expect(screen.getByTestId('receipt-dialog')).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('ED3: a refusal keeps the dialog open with the typed address', () => {
    setup({ email: { onSend: () => 'Store email is off' } });
    openForm();
    typeAddress('sam@shop.co');
    fireEvent.click(send());
    expect(screen.getByRole('alert').textContent).toBe('Store email is off');
    expect(screen.getByTestId('receipt-email-dialog')).toBeTruthy();
    expect(address().value).toBe('sam@shop.co');
    expect(screen.queryByTestId('receipt-email-sent')).toBeNull();
  });

  it('ED4: two presses in one tick while onSend is pending call it once, then null closes the dialog and the line shows', async () => {
    let resolve!: (value: null) => void;
    const onSend = vi.fn(() => new Promise<null>((done) => { resolve = done; }));
    setup({ email: { defaultAddress: 'sam@shop.co', onSend } });
    openForm();
    act(() => { fireEvent.click(send()); fireEvent.click(send()); });
    expect(onSend).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(null); });
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
    const line = screen.getByTestId('receipt-email-sent');
    expect(line.textContent).toBe('Email sent');
    expect(screen.getByTestId('receipt-body').contains(line)).toBe(true);
  });

  it('ED4b: a synchronous null with two presses in one tick sends once', () => {
    const onSend = vi.fn(() => null);
    setup({ email: { defaultAddress: 'sam@shop.co', onSend } });
    openForm();
    act(() => { fireEvent.click(send()); fireEvent.click(send()); });
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
    expect(screen.getByTestId('receipt-email-sent').textContent).toBe('Email sent');
  });

  it('ED5: Cancel returns focus to Email Receipt', () => {
    setup({ email: { onSend: vi.fn() } });
    openForm();
    expect(document.activeElement).toBe(address());
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    expect(document.activeElement).toBe(screen.getByTestId('receipt-email-button'));
  });

  it('ED6: Enter in the address field sends through the same guard', () => {
    const onSend = vi.fn(() => null);
    setup({ email: { defaultAddress: 'sam@shop.co', onSend } });
    openForm();
    act(() => { fireEvent.keyDown(address(), { key: 'Enter' }); fireEvent.click(send()); });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ address: 'sam@shop.co', saveToCustomer: false });
  });

  it('ED6b: Enter alone in the address field sends once', () => {
    const onSend = vi.fn(() => null);
    setup({ email: { defaultAddress: 'sam@shop.co', onSend } });
    openForm();
    act(() => { fireEvent.keyDown(address(), { key: 'Enter' }); });
    expect(onSend).toHaveBeenCalledExactlyOnceWith({ address: 'sam@shop.co', saveToCustomer: false });
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
  });

  it('ED7: the dialog closes when email goes away, and stays closed when it comes back', () => {
    const props = { templates: TEMPLATES, onPrint: vi.fn(), onOpenChange: vi.fn(), email: { onSend: vi.fn() } };
    const { rerender } = render(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    openForm();
    rerender(<><ReceiptSheet open {...props} email={undefined}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
    rerender(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
  });

  it('ED8: the dialog body scrolls between the pinned title and footer', () => {
    setup({ email: { onSend: vi.fn() } });
    openForm();
    const dialog = within(screen.getByTestId('receipt-email-dialog'));
    const scroll = dialog.getByTestId('receipt-email-scroll');
    expect(scroll.contains(dialog.getByTestId('receipt-email-form'))).toBe(true);
    expect(scroll.contains(dialog.getByTestId('receipt-email-send'))).toBe(false);
    expect(scroll.contains(dialog.getByTestId('receipt-email-cancel'))).toBe(false);
    expect(scroll.contains(dialog.getByRole('heading', { name: 'Email Receipt' }))).toBe(false);
  });

  it('ST1: a send from an earlier opening leaves the reopened dialog and its typed address alone', async () => {
    let resolve!: (value: null) => void;
    const onSend = vi.fn(() => new Promise<null>((done) => { resolve = done; }));
    setup({ email: { defaultAddress: 'a@b.co', onSend } });
    openForm();
    fireEvent.click(send());
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    openForm();
    typeAddress('second@shop.co');
    await act(async () => { resolve(null); });
    expect(screen.getByTestId('receipt-email-dialog')).toBeTruthy();
    expect(address().value).toBe('second@shop.co');
    expect(screen.queryByTestId('receipt-email-sent')).toBeNull();
  });

  it('ST1b: that send, resolving with no dialog open, still shows the line', async () => {
    let resolve!: (value: null) => void;
    const onSend = vi.fn(() => new Promise<null>((done) => { resolve = done; }));
    setup({ email: { defaultAddress: 'a@b.co', onSend } });
    openForm();
    fireEvent.click(send());
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    openForm();
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    await act(async () => { resolve(null); });
    expect(screen.getByTestId('receipt-email-sent').textContent).toBe('Email sent');
  });

  it('ST2: a send from before the sheet closed draws nothing on the reopened sheet and leaves its dialog open', async () => {
    let resolve!: (value: null) => void;
    const onSend = vi.fn(() => new Promise<null>((done) => { resolve = done; }));
    const props = { templates: TEMPLATES, onPrint: vi.fn(), onOpenChange: vi.fn(), email: { defaultAddress: 'a@b.co', onSend } };
    const { rerender } = render(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    openForm();
    fireEvent.click(send());
    rerender(<><ReceiptSheet open={false} {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    rerender(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    openForm();
    typeAddress('next@shop.co');
    await act(async () => { resolve(null); });
    expect(screen.getByTestId('receipt-email-dialog')).toBeTruthy();
    expect(address().value).toBe('next@shop.co');
    expect(screen.queryByTestId('receipt-email-sent')).toBeNull();
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    expect(screen.queryByTestId('receipt-email-sent')).toBeNull();
  });

  it('ST2b: a send from before the sheet closed, resolving on the reopened sheet with no dialog open, draws no line', async () => {
    let resolve!: (value: null) => void;
    const onSend = vi.fn(() => new Promise<null>((done) => { resolve = done; }));
    const props = { templates: TEMPLATES, onPrint: vi.fn(), onOpenChange: vi.fn(), email: { defaultAddress: 'a@b.co', onSend } };
    const { rerender } = render(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    openForm();
    fireEvent.click(send());
    rerender(<><ReceiptSheet open={false} {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    rerender(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    await act(async () => { resolve(null); });
    expect(screen.queryByTestId('receipt-email-sent')).toBeNull();
    expect(screen.queryByTestId('receipt-email-dialog')).toBeNull();
  });

  it('closing the sheet closes the form', () => {
    const props = { templates: TEMPLATES, onPrint: vi.fn(), onOpenChange: vi.fn(), email: { onSend: vi.fn() } };
    const { rerender } = render(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    openForm();
    expect(screen.getByTestId('receipt-email-form')).toBeTruthy();
    rerender(<><ReceiptSheet open={false} {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    rerender(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    expect(screen.getByTestId('receipt-email-button')).toBeTruthy();
    expect(screen.queryByTestId('receipt-email-form')).toBeNull();
  });

  it('the header close icon closes the sheet', () => {
    const { onOpenChange } = setup();
    const close = screen.getByTestId('receipt-dialog-close');
    expect(close.getAttribute('aria-label')).toBe('Close');
    fireEvent.click(close);
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('Print shows the printer icon, and the loader in its place while printing', () => {
    setup();
    expect(print().querySelector('svg')).not.toBeNull();
    expect(print().querySelector('[role="progressbar"]')).toBeNull();
    cleanup();
    setup({ printing: true });
    expect(print().querySelector('[role="progressbar"]')).not.toBeNull();
    expect(print().querySelector('svg')).toBeNull();
  });

  it('Close calls onOpenChange(false)', () => {
    const { onOpenChange } = setup();
    fireEvent.click(screen.getByTestId('receipt-close-button'));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe('email sent line', () => {
  const line = () => screen.queryByTestId('receipt-email-sent');

  it('S1: a null from a promise closes the form and says Email sent', async () => {
    setup({ email: { onSend: vi.fn(() => Promise.resolve(null)) } });
    openForm();
    expect(line()).toBeNull();
    typeAddress('a@b.co');
    fireEvent.click(send());
    await waitFor(() => expect(screen.queryByTestId('receipt-email-form')).toBeNull());
    expect(line()?.textContent).toBe('Email sent');
    expect(screen.queryByTestId('receipt-email-error')).toBeNull();
  });

  it('S2: offline, a synchronous null says Receipt email queued', async () => {
    setup({ email: { offline: true, onSend: vi.fn(() => null) } });
    openForm();
    typeAddress('a@b.co');
    fireEvent.click(send());
    await waitFor(() => expect(screen.queryByTestId('receipt-email-form')).toBeNull());
    expect(line()?.textContent).toBe('Receipt email queued');
  });

  it('S3: a refusal or a rejection shows the alert and no sent line', async () => {
    setup({ email: { defaultAddress: 'a@b.co', onSend: vi.fn(() => 'Store email is off') } });
    openForm();
    fireEvent.click(send());
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toBe('Store email is off');
    expect(line()).toBeNull();
    cleanup();
    setup({ email: { defaultAddress: 'a@b.co', onSend: vi.fn().mockRejectedValueOnce(new Error('Network down')) } });
    openForm();
    fireEvent.click(send());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Network down'));
    expect(line()).toBeNull();
  });

  it('S4: opening the form again clears the line, and closing it unsent shows none', async () => {
    setup({ email: { defaultAddress: 'jo@shop.co', onSend: vi.fn(() => Promise.resolve(null)) } });
    openForm();
    typeAddress('a@b.co');
    fireEvent.click(send());
    await waitFor(() => expect(line()?.textContent).toBe('Email sent'));
    openForm();
    expect(screen.getByTestId('receipt-email-form')).toBeTruthy();
    expect(address().value).toBe('jo@shop.co');
    expect(line()).toBeNull();
    fireEvent.click(screen.getByTestId('receipt-email-cancel'));
    expect(screen.queryByTestId('receipt-email-form')).toBeNull();
    expect(line()).toBeNull();
  });

  it('S5: closing the sheet clears the line', async () => {
    const props = { templates: TEMPLATES, onPrint: vi.fn(), onOpenChange: vi.fn(), email: { onSend: vi.fn(() => Promise.resolve(null)) } };
    const { rerender } = render(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    openForm();
    typeAddress('a@b.co');
    fireEvent.click(send());
    await waitFor(() => expect(line()?.textContent).toBe('Email sent'));
    rerender(<><ReceiptSheet open={false} {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    rerender(<><ReceiptSheet open {...props}><Text>Preview</Text></ReceiptSheet><PortalHost /></>);
    expect(screen.getByTestId('receipt-email-button')).toBeTruthy();
    expect(line()).toBeNull();
  });

  it('S6: the line reads the catalogue of the nearest I18nProvider', async () => {
    render(
      <I18nProvider locale="fr" resources={{ fr: { 'receipt.email_sent': 'E-mail envoyé' } }}>
        <ReceiptSheet open onOpenChange={vi.fn()} templates={TEMPLATES} onPrint={vi.fn()} email={{ onSend: vi.fn(() => null) }}>
          <Text>Preview</Text>
        </ReceiptSheet>
        <PortalHost />
      </I18nProvider>,
    );
    openForm();
    typeAddress('a@b.co');
    fireEvent.click(send());
    await waitFor(() => expect(line()?.textContent).toBe('E-mail envoyé'));
  });
});

describe('printer switcher', () => {
  const PRINTERS = [{ id: 'front', name: 'Front counter' }, { id: 'kitchen', name: 'Kitchen' }];
  const trigger = () => screen.getByTestId('receipt-printer-select');

  it('RP1: without printers, or with none, the row shows the label and no switcher', () => {
    setup();
    expect(screen.getByTestId('print-sheet-printer').textContent).toBe('PrinterBrowser print dialog');
    expect(screen.queryByTestId('receipt-printer-select')).toBeNull();
    cleanup();
    setup({ printers: [] });
    expect(screen.getByTestId('print-sheet-printer').textContent).toBe('PrinterBrowser print dialog');
    expect(screen.queryByTestId('receipt-printer-select')).toBeNull();
  });

  it('RP2: on Auto the trigger reads Auto — the resolved name, or Auto alone', () => {
    setup({ printers: PRINTERS, autoPrinterName: 'Front counter' });
    expect(trigger().textContent).toBe('Auto — Front counter');
    expect(trigger().getAttribute('aria-label')).toBe('Printer');
    cleanup();
    setup({ printers: PRINTERS });
    expect(trigger().textContent).toBe('Auto');
  });

  it('RP3: the list is Auto first, then each printer by name, or its id without one', () => {
    setup({ printers: PRINTERS });
    fireEvent.click(trigger());
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Auto', 'Front counter', 'Kitchen']);
    expect(screen.getByTestId('receipt-printer-auto').textContent).toBe('Auto');
    cleanup();
    setup({ printers: [{ id: 'bar' }, { id: 'back', name: '  ' }] });
    fireEvent.click(trigger());
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Auto', 'bar', 'back']);
  });

  it('RP4: choosing a printer calls onPrinterChange with its id, and Auto with null', () => {
    const onPrinterChange = vi.fn();
    setup({ printers: PRINTERS, onPrinterChange });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId('receipt-printer-kitchen'));
    expect(onPrinterChange).toHaveBeenCalledExactlyOnceWith('kitchen');
    cleanup();
    const back = vi.fn();
    setup({ printers: PRINTERS, printerId: 'kitchen', onPrinterChange: back });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId('receipt-printer-auto'));
    expect(back).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('RP5: the trigger shows the picked printer, and an unknown pick as Auto', () => {
    setup({ printers: PRINTERS, printerId: 'kitchen', autoPrinterName: 'Front counter' });
    expect(trigger().textContent).toBe('Kitchen');
    cleanup();
    setup({ printers: PRINTERS, printerId: 'gone', autoPrinterName: 'Front counter' });
    expect(trigger().textContent).toBe('Auto — Front counter');
  });

  it('RP6: choosing the current value calls nothing', () => {
    const onPrinterChange = vi.fn();
    setup({ printers: PRINTERS, printerId: 'kitchen', onPrinterChange });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId('receipt-printer-kitchen'));
    cleanup();
    setup({ printers: PRINTERS, onPrinterChange });
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId('receipt-printer-auto'));
    expect(onPrinterChange).not.toHaveBeenCalled();
  });
});

describe('ReceiptSheet preview well (v2 receipt.jpg)', () => {
  const value = () => screen.getByTestId('receipt-preview-zoom-value').textContent;
  const zoomIn = () => screen.getByRole('button', { name: 'Zoom in' });
  const zoomOut = () => screen.getByRole('button', { name: 'Zoom out' });

  it('contains the preview body and opens at 100% with named zoom controls', () => {
    const body = <Text>Preview body</Text>;
    render(<><ReceiptSheet open onOpenChange={vi.fn()} templates={[]} onPrint={vi.fn()}>{body}</ReceiptSheet><PortalHost /></>);
    expect(screen.getByTestId('receipt-preview').contains(screen.getByText('Preview body'))).toBe(true);
    expect(value()).toBe('100%');
    expect(zoomOut()).toBeTruthy();
    expect(zoomIn()).toBeTruthy();
  });

  it('steps up to 110% and back down to 90%', () => {
    setup();
    fireEvent.click(zoomIn());
    expect(value()).toBe('110%');
    fireEvent.click(zoomOut());
    fireEvent.click(zoomOut());
    expect(value()).toBe('90%');
  });

  it.each([[9, zoomOut, '10%'], [10, zoomIn, '200%']] as const)('disables the control after %i presses at its limit', (count, control, limit) => {
    setup();
    const button = control();
    for (let press = 0; press < count; press++) fireEvent.click(button);
    expect(value()).toBe(limit);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(value()).toBe(limit);
  });

  it('drops the picked zoom when the sheet closes', () => {
    const sheet = (open: boolean) => <><ReceiptSheet open={open} onOpenChange={vi.fn()} templates={[]} onPrint={vi.fn()}><Text>Preview</Text></ReceiptSheet><PortalHost /></>;
    const { rerender } = render(sheet(true));
    fireEvent.click(zoomIn());
    fireEvent.click(zoomIn());
    expect(value()).toBe('120%');
    rerender(sheet(false));
    rerender(sheet(true));
    expect(value()).toBe('100%');
  });

  it('starts at 100% with A4 paper before layout', () => {
    setup({ paperWidth: 794 });
    expect(value()).toBe('100%');
  });

  it('keeps the template picker inside its row', () => {
    setup();
    expect(screen.getByTestId('print-sheet-template').contains(screen.getByTestId('receipt-template-select'))).toBe(true);
  });
});

describe('Download PDF', () => {
  it('D1: Download PDF is drawn only with onDownloadPdf', () => {
    setup();
    expect(screen.queryByTestId('receipt-download-pdf-button')).toBeNull();
    cleanup();
    setup({ onDownloadPdf: vi.fn() });
    expect(screen.getByTestId('receipt-download-pdf-button').textContent).toBe('Download PDF');
  });

  it('D2: one press calls onDownloadPdf once', () => {
    const onDownloadPdf = vi.fn();
    setup({ onDownloadPdf });
    fireEvent.click(screen.getByTestId('receipt-download-pdf-button'));
    expect(onDownloadPdf).toHaveBeenCalledTimes(1);
  });

  it('D3: while downloadingPdf, Download PDF is disabled and a press makes no call', () => {
    const fn = vi.fn();
    setup({ onDownloadPdf: fn, downloadingPdf: true });
    const button = screen.getByTestId('receipt-download-pdf-button');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(fn).not.toHaveBeenCalled();
  });

  it('D4: the footer order is Close, Email Receipt, Download PDF, Print', () => {
    setup({ onEmail: vi.fn(), onDownloadPdf: vi.fn() });
    const ids = Array.from(screen.getByTestId('receipt-footer').querySelectorAll('[data-testid]'),
      (button) => button.getAttribute('data-testid'));
    expect(ids).toEqual(['receipt-close-button', 'receipt-email-button', 'receipt-download-pdf-button', 'receipt-print-button']);
  });
});

it('ReceiptSheet shows printLabel', () => {
  setup({ printLabel: 'Print report' });
  expect(print().textContent).toBe('Print report');
  cleanup();
  setup({ printLabel: 'Print report', printed: true });
  expect(print().textContent).toBe('Print again');
});
