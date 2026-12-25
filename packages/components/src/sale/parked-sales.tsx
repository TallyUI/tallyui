import { useEffect, useRef, useState, type JSX } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { ParkedCashAnswer, ParkedCashQuestion, ParkedOrderSummary, useSale } from '@tallyui/pos';
import { useIntlLocale, useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { saleErrorText } from './sale-error-text';
import { Button } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '../ui/dialog';
import { IconButton } from '../ui/icon-button';
import { XIcon } from '../ui/icon/x-icon';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import { Text } from '../ui/text';
import { formatStockSyncTime } from './catalogue';

/** Pass `useParkedSales(drafts)`'s `parked` and `discard`, or your own parked store's list and handlers (`onPark`, `onResume`, `onDiscard`) with the same results. */
export interface ParkedSalesProps {
  sale: ReturnType<typeof useSale>;
  parked: ParkedOrderSummary[];
  discardCash?: (id: string) => Promise<ParkedCashQuestion | null>;
  onDiscard: (id: string, cash?: ParkedCashAnswer) => Promise<void>;
  onPark?: () => Promise<string | null>;
  onResume?: (id: string) => Promise<string | null>;
  currency: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  hour12?: boolean;
}

export function ParkedSales({ sale, parked, discardCash, onDiscard, onPark, onResume, currency, open, onOpenChange, hour12 }: ParkedSalesProps): JSX.Element {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = Math.max(280, windowHeight - 64);
  const [confirming, setConfirming] = useState<{ id: string; question: ParkedCashQuestion | null; pick?: ParkedCashAnswer['answer'] } | null>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const question = confirming?.question;
  const needsAnswer = !!question && question.amountMinor > 0;
  const prompt = needsAnswer ? t('parked_sales.cash_question', { amount: formatMoney({ amount: question.amountMinor, currency }) }) : undefined;

  useEffect(() => {
    if (confirming && ((!open && !busy) || !parked.some(row => row.id === confirming.id))) setConfirming(null);
  }, [open, busy, parked, confirming]);

  const pick = (answer: ParkedCashAnswer['answer']) => {
    if (confirming && !running.current) setConfirming({ ...confirming, pick: answer });
  };

  const discard = async (id: string, confirm: boolean) => {
    if (running.current) return;
    if (confirm && (confirming?.id !== id || (needsAnswer && !confirming.pick))) return;
    if (!confirm && !discardCash) return setConfirming({ id, question: null });
    running.current = true;
    setBusy(true);
    setError('');
    try {
      if (!confirm) {
        setConfirming({ id, question: await discardCash!(id) });
      } else {
        if (needsAnswer && confirming?.pick) await onDiscard(id, { answer: confirming.pick, amountMinor: question.amountMinor });
        else await onDiscard(id);
        setConfirming(null);
      }
    } catch (e) {
      setError(saleErrorText(t, errorText(t, e)));
      if (confirm && discardCash) {
        try {
          const next = await discardCash(id);
          if (!next || next.amountMinor !== question?.amountMinor || next.alreadyGivenBackMinor !== question.alreadyGivenBackMinor) {
            setConfirming(current => current?.id === id ? { id, question: next } : null);
          }
        } catch {
          setConfirming(null);
        }
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const attempt = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    setError('');
    try {
      await action();
    } catch (e) {
      setError(saleErrorText(t, errorText(t, e)));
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
            disabled={busy || sale.order.lineItems.length === 0}
            onPress={() => attempt(async () => setError(saleErrorText(t, (await (onPark ?? sale.park)()) ?? '')))}>
            <Text>{t('parked_sales.park')}</Text>
          </Button>
          {!!error && <Text testID="parked-sales-error" className="text-destructive">{error}</Text>}
          {parked.length === 0 && <Text testID="parked-sales-empty">{t('parked_sales.empty')}</Text>}
          {parked.map((row) => (
            <View key={row.id} testID={`parked-row-${row.id}`} className="gap-2 rounded-md border border-border p-3">
              {confirming?.id === row.id ? (
                <>
                  <Text>{t('parked_sales.discard_confirm')}</Text>
                  {needsAnswer && (
                    <>
                      <Text>{prompt}</Text>
                      <RadioGroup testID={`parked-cash-${row.id}`} aria-label={prompt} value={confirming.pick ?? ''} disabled={busy}
                        onValueChange={value => pick(value as ParkedCashAnswer['answer'])}>
                        {([
                          ['given_back', 'given-back', t('parked_sales.cash_given_back'), t('parked_sales.cash_given_back_help')],
                          ['kept', 'kept', t('parked_sales.cash_kept'), t('parked_sales.cash_kept_help')],
                        ] as const).map(([answer, key, label, help]) => (
                          <View key={answer} className="min-h-11 flex-row items-center gap-2">
                            <RadioGroupItem value={answer} testID={`parked-cash-${key}-${row.id}`} aria-label={label} />
                            <Text className="text-sm font-medium" onPress={() => pick(answer)}>{label}</Text>
                            <Text className="flex-1 text-xs text-muted-foreground">{help}</Text>
                          </View>
                        ))}
                      </RadioGroup>
                    </>
                  )}
                  {question && question.alreadyGivenBackMinor > 0 && <Text testID={`parked-cash-already-${row.id}`}>
                    {t('parked_sales.cash_already_given_back', { amount: formatMoney({ amount: question.alreadyGivenBackMinor, currency }) })}
                  </Text>}
                  <View className="flex-row gap-2">
                    <Button testID={`parked-discard-confirm-${row.id}`} variant="destructive"
                      disabled={busy || (needsAnswer && !confirming.pick)} onPress={() => discard(row.id, true)}>
                      <Text>{t('parked_sales.discard')}</Text>
                    </Button>
                    <Button testID={`parked-discard-cancel-${row.id}`} variant="outline" disabled={busy} onPress={() => !running.current && setConfirming(null)}>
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
                      disabled={busy}
                      onPress={() => attempt(async () => {
                        const refusal = await (onResume ?? ((id) => sale.resume(id)))(row.id);
                        if (refusal === null) onOpenChange(false);
                        else setError(saleErrorText(t, refusal));
                      })}>
                      <Text>{t('parked_sales.resume')}</Text>
                    </Button>
                    <Button testID={`parked-discard-${row.id}`} accessibilityLabel={t('parked_sales.discard_label')}
                      variant="outline" disabled={busy} onPress={() => discard(row.id, false)}>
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
