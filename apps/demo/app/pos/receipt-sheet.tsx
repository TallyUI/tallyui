import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Button, ReceiptPreview, ReceiptSheet, Text, type ReceiptSheetTemplate } from '@tallyui/components';

const TEMPLATES: ReceiptSheetTemplate[] = [
  { id: 'receipt', title: 'Receipt' },
  { id: 'gift', title: 'Gift receipt' },
  { id: 'kitchen', title: 'Kitchen ticket', disabled: true },
];

const ITEMS = [
  { name: 'Espresso', quantity: 2, total: '€5.00' },
  { name: 'Croissant', quantity: 1, total: '€3.20' },
  { name: 'Orange juice', quantity: 1, total: '€4.50' },
];

const PRINTERS = [{ id: 'front', name: 'Front counter' }, { id: 'kitchen', name: 'Kitchen' }];

// The demo's fake send refuses this one address, so the e2e sees a refusal.
const REFUSED = 'refused@example.com';
const LONG_REFUSAL = 'The store refused this address because the customer asked not to receive email receipts. Ask them for another address, or print the receipt instead.';

/**
 * `?open=1` opens the sheet on load and `?one=1` passes only the first template, for the screenshots.
 * `?tall=1` shows the save switch and offline notice and uses a long refusal.
 */
export default function ReceiptSheetScreen() {
  const params = useLocalSearchParams<{ open?: string; one?: string; tall?: string }>();
  const tall = params.tall === '1';
  const [open, setOpen] = useState(params.open === '1');
  const [sends, setSends] = useState(0);
  const [templateId, setTemplateId] = useState('receipt');
  const [printing, setPrinting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [printed, setPrinted] = useState(false);
  // The printer pick holds for this print only and resets when the template changes, as in v2.
  const [printerId, setPrinterId] = useState<string | null>(null);
  const onTemplateChange = (id: string) => { setTemplateId(id); setPrinterId(null); };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pdfTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(pdfTimer.current); }, []);

  const onPrint = () => {
    setPrinting(true);
    timer.current = setTimeout(() => { setPrinting(false); setPrinted(true); }, 1000);
  };
  const onDownloadPdf = () => {
    setDownloadingPdf(true);
    pdfTimer.current = setTimeout(() => setDownloadingPdf(false), 1000);
  };

  return (
    <View className="flex-1 items-start bg-background p-4" testID="receipt-sheet-screen">
      <Stack.Screen options={{ title: 'ReceiptSheet' }} />
      <Button testID="receipt-sheet-open" onPress={() => setOpen(true)}><Text>Show receipt</Text></Button>
      <Text testID="receipt-email-send-count">{`Sends: ${sends}`}</Text>
      <ReceiptSheet open={open} onOpenChange={setOpen} templates={params.one === '1' ? TEMPLATES.slice(0, 1) : TEMPLATES}
        templateId={templateId} onTemplateChange={onTemplateChange} printers={PRINTERS} printerId={printerId}
        autoPrinterName="Front counter" onPrinterChange={setPrinterId} onPrint={onPrint} printing={printing} printed={printed}
        onDownloadPdf={onDownloadPdf} downloadingPdf={downloadingPdf}
        // A4 in CSS px, v2's PAPER_DIMENSIONS.a4, so the sheet opens at the width fit as in v2's screenshot.
        paperWidth={794}
        email={{ defaultAddress: 'jo@example.com', saveToCustomer: tall, offline: tall,
          onSend: async ({ address }) => {
            setSends((n) => n + 1);
            return address === REFUSED ? (tall ? LONG_REFUSAL : 'The store refused this address.') : null;
          } }}>
        <ReceiptPreview items={ITEMS} subtotal="€12.70" tax="€3.18" total="€15.88"
          headerSlot={<Text className="text-sm font-semibold text-foreground">Demo Café</Text>} />
      </ReceiptSheet>
    </View>
  );
}
