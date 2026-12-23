import { useState, type JSX } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { ParkedOrderSummary, useSale } from '@tallyui/pos';
import { useIntlLocale, useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { saleErrorText } from './sale-error-text';
import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { XIcon } from '../ui/icon/x-icon';
import { Text } from '../ui/text';
import { formatStockSyncTime } from './catalogue';

/** Pass `useParkedSales(drafts)`'s `parked` and `discard`, or your own parked store's list and handlers (`onPark`, `onResume`, `onDiscard`) with the same results. */
export interface ParkedSalesProps {
  sale: ReturnType<typeof useSale>;
  parked: ParkedOrderSummary[];
  onDiscard: (id: string) => Promise<void>;
  onPark?: () => Promise<string | null>;
  onResume?: (id: string) => Promise<string | null>;
  currency: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hour12?: boolean;
}

export function ParkedSales({ sale, parked, onDiscard, onPark, onResume, currency, open, onOpenChange, hour12 }: ParkedSalesProps): JSX.Element {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = Math.max(280, windowHeight - 64);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState('');

  const attempt = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
    } catch (e) {
      setError(errorText(t, e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent testID="parked-sales" className="flex-col overflow-hidden" style={{ maxHeight }}>
        <DialogTitle className="pr-6">{t('parked_sales.title')}</DialogTitle>
        <DialogClose asChild>
          <IconButton variant="ghost" size="sm" className="absolute right-1 top-3 h-11 w-11" testID="parked-sales-dismiss" accessibilityLabel={t('parked_sales.close_panel')}>
            <XIcon size={18} />
          </IconButton>
        </DialogClose>
        <ScrollView className="flex-1" contentContainerClassName="gap-3">
          <Button testID="parked-sales-park" accessibilityLabel={t('parked_sales.park')}
            disabled={sale.order.lineItems.length === 0}
            onPress={() => attempt(async () => setError(saleErrorText(t, (await (onPark ?? sale.park)()) ?? '')))}>
            <Text>{t('parked_sales.park')}</Text>
          </Button>
          {!!error && <Text testID="parked-sales-error" className="text-destructive">{error}</Text>}
          {parked.length === 0 && <Text testID="parked-sales-empty">{t('parked_sales.empty')}</Text>}
          {parked.map((row) => (
            <View key={row.id} testID={`parked-row-${row.id}`} className="gap-2 rounded-md border border-border p-3">
              {confirming === row.id ? (
                <>
                  <Text>{t('parked_sales.discard_confirm')}</Text>
                  <View className="flex-row gap-2">
                    <Button testID={`parked-discard-confirm-${row.id}`} variant="destructive"
                      onPress={() => attempt(async () => {
                        await onDiscard(row.id);
                        setConfirming(null);
                      })}>
                      <Text>{t('parked_sales.discard')}</Text>
                    </Button>
                    <Button testID={`parked-discard-cancel-${row.id}`} variant="outline" onPress={() => setConfirming(null)}>
                      <Text>{t('common.cancel')}</Text>
                    </Button>
                  </View>
                </>
              ) : (
                <>
                  <Text>{formatStockSyncTime(new Date(row.parkedAt), locale, hour12)}</Text>
                  {row.unfinished ? <Text testID={`parked-unfinished-${row.id}`} className="text-warning-text">{t('parked_sales.unfinished')}</Text> : null}
                  <Text>{t('pos_cart.items_count', { count: row.itemCount })}</Text>
                  <Text>{formatMoney({ amount: row.totalMinor, currency })}</Text>
                  {!!(row.billingName || row.customerName) && <Text>{row.billingName || row.customerName}</Text>}
                  <View className="flex-row gap-2">
                    <Button testID={`parked-resume-${row.id}`} accessibilityLabel={t('parked_sales.resume_label')}
                      onPress={() => attempt(async () => {
                        const refusal = await (onResume ?? ((id) => sale.resume(id)))(row.id);
                        if (refusal === null) onOpenChange(false);
                        else setError(saleErrorText(t, refusal));
                      })}>
                      <Text>{t('parked_sales.resume')}</Text>
                    </Button>
                    <Button testID={`parked-discard-${row.id}`} accessibilityLabel={t('parked_sales.discard_label')}
                      variant="outline" onPress={() => setConfirming(row.id)}>
                      <Text>{t('parked_sales.discard')}</Text>
                    </Button>
                  </View>
                </>
              )}
            </View>
          ))}
        </ScrollView>
      </DialogContent>
    </Dialog>
  );
}
