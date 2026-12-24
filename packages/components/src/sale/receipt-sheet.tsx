/**
 * The receipt print sheet: template choice, printer, the preview, and Close / Email Receipt / Print.
 * Layout of WCPOS v2, MIT, WCPOS: packages/core/src/screens/main/receipt/receipt.tsx, print-sheet.tsx,
 * receipt-body.tsx, template-switcher.tsx, printer-switcher.tsx and receipt-actions.tsx; the strings are v2's English ones from core.json;
 * Email Receipt opens v2's email form in its own dialog over the sheet. After a send the sheet shows
 * v2's 'Email sent' / 'Receipt email queued' as a line, not a toast.
 * Props-only: the sheet renders no receipt and prints nothing itself.
 */
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Switch } from '../ui/switch';
import { PrinterIcon } from '../ui/icon/printer-icon';
import { Loader } from '../ui/loader';
import { Text } from '../ui/text';
import { useT } from '../i18n';
import { useIsPhone } from '../lib/use-is-phone';

export interface ReceiptSheetTemplate {
  id: string;
  title: string;
  /** Shown but not choosable (v2: offline and not offline-capable). */
  disabled?: boolean;
}

export interface ReceiptSheetEmail {
  /** Prefills "Email Address" (v2: the order's billing email). */
  defaultAddress?: string;
  /** Draws v2's offline notice; Send reads "Send when online". */
  offline?: boolean;
  /** Draws "Save email to the customer" (default off). */
  saveToCustomer?: boolean;
  /** Sends or queues the receipt. Returns a refusal to show, or null once sent or queued; the form then shows "Email sent", or "Receipt email queued" when offline. */
  onSend: (input: { address: string; saveToCustomer: boolean }) => Promise<string | null> | string | null;
}

export interface ReceiptSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Default the catalogue's `common.receipt` (`Receipt` in English). */
  title?: string;
  templates: readonly ReceiptSheetTemplate[];
  templateId?: string;
  onTemplateChange?: (id: string) => void;
  /** The Printer row's text. Default the catalogue's `print_sheet.browser_dialog` (`Browser print dialog` in English). */
  printerLabel?: string;
  /** v2's printer switcher. The app keeps the pick, for this print only, and resets it when the template changes, as v2 does. */
  printers?: readonly { id: string; name?: string }[];
  /** The cashier's pick for this print; null or undefined is Auto. */
  printerId?: string | null;
  /** The name Auto resolves to, worked out by the app (for example with `resolvePrinter` from `@tallyui/pos`). */
  autoPrinterName?: string;
  /** Called with the picked printer's id, or null for Auto. */
  onPrinterChange?: (id: string | null) => void;
  onPrint: () => void;
  /** Print shows its loading state and cannot be pressed. */
  printing?: boolean;
  /** Print reads "Print again". */
  printed?: boolean;
  /** The Print button's text when not yet printed; default the catalogue's `receipt.print_receipt` (`Print receipt` in English). A host previewing a report passes 'Print report'. */
  printLabel?: string;
  /** "Email Receipt" is drawn only when given. */
  onEmail?: () => void;
  /** "Email Receipt" opens v2's email form in its own dialog over the sheet. When given, it takes the place of `onEmail`. */
  email?: ReceiptSheetEmail;
  /** v2's "Download PDF": drawn only when given, between Email Receipt and Print. The app makes and saves the PDF. */
  onDownloadPdf?: () => void;
  /** Download PDF shows its loading state and cannot be pressed. */
  downloadingPdf?: boolean;
  /**
   * The preview's paper width in px (v2's paper sizes: A4 794, 80 mm 302, 58 mm 219). With it the preview is laid out
   * at that width and opens at the zoom that fills the well's width, as v2 does; without it the preview is laid out at
   * the well's width and opens at 100%.
   */
  paperWidth?: number;
  /** The preview. */
  children: ReactNode;
}

/** v2's property list row: label left, value right (as SettingsRow lays one out, without the card). */
function SheetRow({ testID, label, children }: { testID: string; label: string; children: ReactNode }) {
  return (
    <View testID={testID} className="min-h-11 flex-row items-center gap-3">
      <Text className="flex-1 text-sm font-medium text-foreground">{label}</Text>
      {children}
    </View>
  );
}

/** As in v2's PropertyRow, the muted key stacks over the value on a phone and takes a 128 px column otherwise. */
function KeyRow({ testID, label, children }: { testID: string; label: string; children: ReactNode }) {
  const phone = useIsPhone();
  return (
    <View testID={testID} className={phone ? 'gap-1 py-1' : 'min-h-11 flex-row items-center gap-3'}>
      {phone ? (
        // v2's PropertyRow uses a 36 px key column.
        <View className="min-h-9 justify-center">
          <Text className="text-sm text-muted-foreground">{label}</Text>
        </View>
      ) : (
        <Text className="w-32 shrink-0 text-sm text-muted-foreground">{label}</Text>
      )}
      <View className={phone ? 'min-w-0' : 'min-w-0 flex-1'}>{children}</View>
    </View>
  );
}

function TemplateValue({ templates, templateId, onTemplateChange }:
  Pick<ReceiptSheetProps, 'templates' | 'templateId' | 'onTemplateChange'>) {
  const t = useT();
  if (templates.length === 1) return <Text className="text-base text-foreground">{templates[0].title}</Text>;
  const current = templates.find((template) => template.id === templateId);
  return (
    <Select value={current ? { value: current.id, label: current.title } : undefined}
      onValueChange={(option) => { if (option && option.value !== templateId) onTemplateChange?.(option.value); }}>
      <SelectTrigger testID="receipt-template-select" accessibilityLabel={t('print_sheet.template')} className="min-h-12 w-full gap-2">
        <SelectValue placeholder={t('receipt.select_template')} className="shrink text-base text-foreground" numberOfLines={1} />
      </SelectTrigger>
      <SelectContent>
        {templates.map((template) => (
          <SelectItem key={template.id} value={template.id} label={template.title} disabled={template.disabled}
            testID={`receipt-template-${template.id}`} className={cn('min-h-12', template.disabled && 'opacity-50')}>
            <Text className="text-base">{template.title}</Text>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const AUTO = '__auto__';

/** v2's printer-switcher.tsx: Auto first, then every printer by name, falling back to its id. */
function PrinterValue({ printers, printerId, autoPrinterName, onPrinterChange }:
  Required<Pick<ReceiptSheetProps, 'printers'>> & Pick<ReceiptSheetProps, 'printerId' | 'autoPrinterName' | 'onPrinterChange'>) {
  const t = useT();
  const labelOf = (printer: { id: string; name?: string }) => printer.name?.trim() || printer.id;
  const current = printers.find((printer) => printer.id === printerId);
  const value = current
    ? { value: current.id, label: labelOf(current) }
    : { value: AUTO, label: autoPrinterName ? t('receipt.auto_printer', { name: autoPrinterName }) : t('common.auto') };
  return (
    <Select value={value} onValueChange={(option) => {
      if (option && option.value !== value.value) onPrinterChange?.(option.value === AUTO ? null : option.value);
    }}>
      <SelectTrigger testID="receipt-printer-select" accessibilityLabel={t('print_sheet.printer')} className="min-h-12 w-full gap-2">
        <SelectValue placeholder={t('receipt.select_printer')} className="shrink text-base text-foreground" numberOfLines={1} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AUTO} label={t('common.auto')} testID="receipt-printer-auto" className="min-h-12">
          <Text className="text-base">{t('common.auto')}</Text>
        </SelectItem>
        {printers.map((printer) => (
          <SelectItem key={printer.id} value={printer.id} label={labelOf(printer)} testID={`receipt-printer-${printer.id}`} className="min-h-12">
            <Text className="text-base">{labelOf(printer)}</Text>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

/** The sent/queued line, drawn by ReceiptEmailForm after a send and by ReceiptSheet in the form's place. */
function EmailSentLine({ queued }: { queued: boolean }) {
  const t = useT();
  return <Text testID="receipt-email-sent" className="py-2 text-sm text-foreground">{t(queued ? 'receipt.email_queued' : 'receipt.email_sent')}</Text>;
}

export interface ReceiptEmailFormProps {
  email: ReceiptSheetEmail;
  /** Called once after `onSend` returns null, with true when `email.offline` was set (queued). */
  onDone?: (queued: boolean) => void;
}

/**
 * v2's email.tsx (MIT, WCPOS) inline, with the same fields as ReceiptSheet's dialog: "Email Address" prefilled from `defaultAddress`,
 * the save switch (off), the offline notice and Send. After `onSend` returns null it shows "Email sent" or
 * "Receipt email queued" in its own place and calls `onDone`. Remount it (for example with a new `key`) to send again.
 */
export function ReceiptEmailForm(props: ReceiptEmailFormProps): JSX.Element {
  return <EmailForm {...props} />;
}

function EmailForm({ email, onDone, inDialog }: ReceiptEmailFormProps & { inDialog?: boolean }) {
  const t = useT();
  const [text, setText] = useState(email.defaultAddress ?? '');
  const [save, setSave] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const [sent, setSent] = useState<'sent' | 'queued' | null>(null);
  const send = async () => {
    if (busy.current) return;
    const address = text.trim();
    if (!EMAIL_PATTERN.test(address)) return setError(t('receipt.enter_email'));
    busy.current = true;
    setError(null);
    let refusal: string | null;
    try {
      const result = email.onSend({ address, saveToCustomer: save });
      if (typeof result === 'string' || result === null) refusal = result;
      else { setSending(true); refusal = await result; }
    } catch (cause) {
      refusal = cause instanceof Error ? cause.message : t('receipt.send_failed');
    }
    setSending(false);
    if (refusal !== null) {
      busy.current = false;
      return setError(refusal || t('receipt.send_failed'));
    }
    if (!inDialog) setSent(email.offline ? 'queued' : 'sent');
    onDone?.(Boolean(email.offline));
  };
  if (sent) return <EmailSentLine queued={sent === 'queued'} />;
  const sendButton = (
    <Button testID="receipt-email-send" className={inDialog ? undefined : 'self-end'} onPress={() => void send()} disabled={sending}
      accessibilityState={{ disabled: sending, busy: sending }}>
      {sending ? <Loader size="sm" /> : null}
      <Text>{t(email.offline ? 'receipt.send_when_online' : 'receipt.send')}</Text>
    </Button>
  );
  const form = (
    <View testID="receipt-email-form" className={inDialog ? 'gap-4' : 'gap-2 py-2'}>
      <Text className="text-sm font-medium text-foreground">{t('receipt.email_address')}</Text>
      <Input><Input.Field testID="receipt-email-address" accessibilityLabel={t('receipt.email_address')} value={text} onChangeText={setText}
        onSubmitEditing={() => void send()}
        keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoFocus={inDialog} /></Input>
      {email.saveToCustomer ? (
        <SheetRow testID="receipt-email-save-row" label={t('receipt.save_email_to_billing_address')}>
          <Switch testID="receipt-email-save" accessibilityLabel={t('receipt.save_email_to_billing_address')} checked={save} onCheckedChange={setSave} />
        </SheetRow>
      ) : null}
      {email.offline ? (
        <Text testID="receipt-email-offline" className="text-sm text-muted-foreground">
          {t('receipt.email_offline_notice')}
        </Text>
      ) : null}
      {error ? <Text testID="receipt-email-error" accessibilityRole="alert" className="text-sm text-destructive">{error}</Text> : null}
      {inDialog ? null : sendButton}
    </View>
  );
  if (!inDialog) return form;
  return (
    <>
      <ScrollView testID="receipt-email-scroll" className="-mx-6 min-h-0 shrink grow-0"
        contentContainerClassName="px-6 py-1" keyboardShouldPersistTaps="handled">
        {form}
      </ScrollView>
      <DialogFooter className="gap-2">
        <DialogClose asChild>
          <Button variant="outline" testID="receipt-email-cancel"><Text>{t('common.cancel')}</Text></Button>
        </DialogClose>
        {sendButton}
      </DialogFooter>
    </>
  );
}

// v2's receipt-preview-viewport-utils.ts: manual zoom runs from 10% through 200%.
const ZOOM_STEPS = Array.from({ length: 20 }, (_, index) => (index + 1) * 10);
// Inset on each side of the preview canvas, in px.
const CANVAS_PAD = 12;
// The well's 1 px border (Tailwind `border`), on each side; its onLayout width includes it.
const WELL_BORDER = 1;

// v2's receipt-preview-viewport-utils.ts: fit to width, rounding down to a whole percent.
function pickAutoFitZoom(paperW: number, availW: number) {
  if (paperW <= 0 || availW <= 0) return 100;
  return Math.max(10, Math.min(200, Math.floor((availW / paperW) * 100)));
}

// v2's receipt-preview-viewport-utils.ts: step to the next stop even from a non-step fit.
function stepPreviewZoom(zoom: number, direction: -1 | 1) {
  if (direction === 1) return ZOOM_STEPS.find((step) => step > zoom) ?? 200;
  return ZOOM_STEPS.reduce((last, step) => step < zoom ? step : last, 10);
}

function PreviewWell({ paperWidth, pickedZoom, onPickZoom, children }: Pick<ReceiptSheetProps, 'paperWidth' | 'children'> & {
  pickedZoom: number | null; onPickZoom: (zoom: number) => void;
}) {
  const t = useT();
  const [wellWidth, setWellWidth] = useState<number | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const availW = wellWidth === null ? null : wellWidth - 2 * (CANVAS_PAD + WELL_BORDER);
  const canvasW = paperWidth ?? availW;
  const fitZoom = paperWidth !== undefined && availW !== null ? pickAutoFitZoom(paperWidth, availW) : 100;
  const zoom = pickedZoom ?? fitZoom;
  const scale = zoom / 100;
  const frameStyle = canvasW !== null && contentHeight !== null ? { width: canvasW * scale, height: contentHeight * scale } : undefined;
  const canvasStyle = canvasW === null ? undefined : { width: canvasW, transform: [{ scale }], transformOrigin: 'top left' };
  return (
    <View testID="receipt-preview" onLayout={({ nativeEvent }) => setWellWidth(nativeEvent.layout.width)} className="relative min-h-32 flex-1 basis-0 rounded-md border border-border bg-muted">
      <View testID="receipt-preview-zoom" className="absolute top-2 right-2 z-10 flex-row items-stretch overflow-hidden rounded-lg border border-border bg-background/95">
        <Pressable testID="receipt-preview-zoom-out" accessibilityRole="button" accessibilityLabel={t('receipt.zoom_out')}
          disabled={zoom <= 10} accessibilityState={{ disabled: zoom <= 10 }} className="h-7 w-7 items-center justify-center"
          onPress={() => onPickZoom(stepPreviewZoom(zoom, -1))}>
          <Text className={zoom <= 10 ? 'text-muted-foreground/50' : undefined}>−</Text>
        </Pressable>
        <View testID="receipt-preview-zoom-value" className="min-w-[44px] items-center justify-center border-l border-r border-border px-2">
          <Text accessibilityRole="text" className="text-xs tabular-nums">{`${zoom}%`}</Text>
        </View>
        <Pressable testID="receipt-preview-zoom-in" accessibilityRole="button" accessibilityLabel={t('receipt.zoom_in')}
          disabled={zoom >= 200} accessibilityState={{ disabled: zoom >= 200 }} className="h-7 w-7 items-center justify-center"
          onPress={() => onPickZoom(stepPreviewZoom(zoom, 1))}>
          <Text className={zoom >= 200 ? 'text-muted-foreground/50' : undefined}>+</Text>
        </Pressable>
      </View>
      {/* Vertical scroll outside, horizontal pan inside: a frame wider than the well starts at its left pad and scrolls to its right edge; a narrower one is centred. */}
      <ScrollView className="min-h-0 flex-1" contentContainerStyle={{ paddingVertical: CANVAS_PAD }} nestedScrollEnabled>
        <ScrollView horizontal testID="receipt-preview-pan"
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: CANVAS_PAD, justifyContent: canvasW === null ? 'flex-start' : 'center' }}>
          <View testID="receipt-preview-frame" className="overflow-hidden bg-background" style={frameStyle}>
            <View testID="receipt-preview-canvas" onLayout={({ nativeEvent }) => setContentHeight(nativeEvent.layout.height)} style={canvasStyle}>{children}</View>
          </View>
        </ScrollView>
      </ScrollView>
    </View>
  );
}

export function ReceiptSheet({ open, onOpenChange, title, templates, templateId, onTemplateChange,
  printerLabel, printers, printerId, autoPrinterName, onPrinterChange,
  onPrint, printing = false, printed = false, printLabel, onEmail, email, onDownloadPdf, downloadingPdf = false, paperWidth, children }: ReceiptSheetProps): JSX.Element {
  const t = useT();
  const phone = useIsPhone();
  const bodyRef = useRef<ScrollView>(null);
  const [sent, setSent] = useState<'sent' | 'queued' | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [round, setRound] = useState(0);
  const [seenOpen, setSeenOpen] = useState(open);
  const [gen, setGen] = useState(0);
  if (open !== seenOpen) { setSeenOpen(open); setGen((n) => n + 1); }
  const latest = useRef({ gen, round, emailOpen });
  useLayoutEffect(() => { latest.current = { gen, round, emailOpen }; });
  const emailButtonRef = useRef<View>(null);
  const wasEmailOpen = useRef(false);
  useEffect(() => {
    if (wasEmailOpen.current && !emailOpen && open && Platform.OS === 'web') {
      (emailButtonRef.current as unknown as HTMLElement | null)?.focus?.({ preventScroll: true });
    }
    wasEmailOpen.current = emailOpen;
  }, [emailOpen, open]);
  const [pickedZoom, setPickedZoom] = useState<number | null>(null);
  // Closing the sheet resets the form and the cashier's zoom.
  if (!open && (emailOpen || sent || pickedZoom !== null)) { setEmailOpen(false); setSent(null); setPickedZoom(null); }
  if (!email && emailOpen) setEmailOpen(false);
  const onEmailPress = email ? () => { setSent(null); setRound((n) => n + 1); setEmailOpen(true); } : onEmail;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="right" testID="receipt-dialog" className="max-w-160 flex-col p-4" showClose closeLabel={t('common.close')}>
        <DialogHeader>
          {/* v2 titles a refund document "Refund receipt"; TallyUI's app passes `title` for that. */}
          <DialogTitle>{title ?? t('common.receipt')}</DialogTitle>
        </DialogHeader>
        {/* On short windows the well keeps its minimum height and this whole part scrolls.
            py-1, as v2's DialogBody, leaves room for a focus ring at the edges the scroller clips. */}
        <ScrollView ref={bodyRef} testID="receipt-body" className="-mx-4 min-h-0 flex-1"
          contentContainerClassName="grow gap-4 px-4 py-1" keyboardShouldPersistTaps="handled">
        {/* v2's PropertyList uses gap-0 so stacked rows are spaced by their own py-1. */}
        <View className={phone ? 'gap-0' : 'gap-2'}>
          {templates.length === 0 ? null : (
            <KeyRow testID="print-sheet-template" label={t('print_sheet.template')}>
              <TemplateValue templates={templates} templateId={templateId} onTemplateChange={onTemplateChange} />
            </KeyRow>
          )}
          {/* v2's printer-switcher.tsx when the app passes printers; otherwise the app's one label. */}
          <KeyRow testID="print-sheet-printer" label={t('print_sheet.printer')}>
            {printers && printers.length > 0 ? (
              <PrinterValue printers={printers} printerId={printerId} autoPrinterName={autoPrinterName} onPrinterChange={onPrinterChange} />
            ) : <Text className="text-base text-foreground">{printerLabel ?? t('print_sheet.browser_dialog')}</Text>}
          </KeyRow>
        </View>
        {/* v2's preview well and zoom; TallyUI measures the app's children in place of a WebView. */}
        <PreviewWell paperWidth={paperWidth} pickedZoom={pickedZoom} onPickZoom={setPickedZoom}>{children}</PreviewWell>
        {email && sent ? (
          <View onLayout={() => bodyRef.current?.scrollToEnd({ animated: false })}>
            <EmailSentLine queued={sent === 'queued'} />
          </View>
        ) : null}
        </ScrollView>
        {/* v2's footer also has Sync order, which TallyUI does not have. `email` opens v2's dialog, and the app sends. Download PDF is drawn when `onDownloadPdf` is given. */}
        <DialogFooter bordered className="-mx-4 gap-2 px-4" testID="receipt-footer">
          <DialogClose asChild>
            <Button variant="outline" className="h-11" testID="receipt-close-button"><Text>{t('common.close')}</Text></Button>
          </DialogClose>
          {onEmailPress ? (
            <Button ref={emailButtonRef} variant="outline" className="h-11" testID="receipt-email-button" onPress={onEmailPress}><Text>{t('receipt.email_receipt')}</Text></Button>
          ) : null}
          {onDownloadPdf ? (
            <Button variant="outline" className="h-11" testID="receipt-download-pdf-button" onPress={onDownloadPdf} disabled={downloadingPdf}
              accessibilityState={{ disabled: downloadingPdf, busy: downloadingPdf }}>
              {downloadingPdf ? <Loader size="sm" /> : null}
              <Text>{t('receipt.download_pdf')}</Text>
            </Button>
          ) : null}
          <Button className="h-11" testID="receipt-print-button" onPress={onPrint} disabled={printing}
            accessibilityState={{ disabled: printing, busy: printing }}>
            {printing ? <Loader size="sm" /> : <PrinterIcon size={18} className="text-primary-foreground" />}
            <Text>{printed ? t('receipt.print_again') : printLabel ?? t('receipt.print_receipt')}</Text>
          </Button>
        </DialogFooter>
        {email ? (
          <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
            <DialogContent testID="receipt-email-dialog" className="max-h-full max-w-96" showClose closeLabel={t('common.close')}>
              <DialogHeader><DialogTitle>{t('receipt.email_receipt')}</DialogTitle></DialogHeader>
              <EmailForm key={round} inDialog email={email} onDone={(queued) => {
                const now = latest.current;
                // A send from before the sheet last opened or closed belongs to another order: drop it.
                if (gen !== now.gen) return;
                // A send from an earlier opening leaves a newer open dialog alone, and draws its line only when no dialog is open.
                if (round !== now.round && now.emailOpen) return;
                setEmailOpen(false);
                setSent(queued ? 'queued' : 'sent');
              }} />
            </DialogContent>
          </Dialog>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
