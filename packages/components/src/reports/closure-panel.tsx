import { useState, type JSX } from 'react';
import { ScrollView, View } from 'react-native';
import { minorUnitDigits, useFormatMoney, type Correction } from '@tallyui/core';
import { countVariance, settledOf, varianceText, type StoreClosureState } from '@tallyui/pos';
import { useIntlLocale, useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { zoneOption } from '../lib/zone-option';
import { tenderText, varianceWord } from '../register/register-count';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';
import { Text } from '../ui/text';

export interface ClosurePanelProps {
  /** `useStoreClosure`'s value from @tallyui/pos: the closure with its corrections, loading, error and refetch. */
  state: StoreClosureState;
  /** Currency the closure's minor units are formatted in. */
  currency: string;
  /** The store's zone for correction times. Uses the device's zone if omitted, set to `'device'` or unrecognised by the runtime. */
  timezone?: string;
  /** False disables Recount… and says "Connect to recount": a recount is an online call (ADR-093). */
  online: boolean;
  /** Shows Recount… in the footer; omit when the connector has no `closures` (ADR-093 hides recount there). */
  onRecount?: () => void;
  /** Shows Print closure in the footer; omit to hide it. A false result or a throw shows a red line above the footer. */
  onPrint?: () => boolean | void | Promise<boolean | void>;
  /** Called by Close and when the panel is dismissed. */
  onClose: () => void;
  /** The line under the title, such as the register and closing time; the app words it. */
  scope?: string;
}

const correctionLabels: Record<Correction['type'], string> = {
  recount: 'closure_panel.correction_recount', late_sale: 'closure_panel.correction_late_sale',
  late_refund: 'closure_panel.correction_late_refund', late_movement: 'closure_panel.correction_late_movement',
};

function defaultFormatDate(iso: string, locale: string, timezone?: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', ...zoneOption(timezone) }).format(date);
}

export function ClosurePanel({ state, currency, timezone, online, onRecount, onPrint, onClose, scope }: ClosurePanelProps): JSX.Element {
  const t = useT();
  const locale = useIntlLocale();
  const { closure } = state;
  const [busy, setBusy] = useState(false);
  const [printError, setPrintError] = useState('');
  const settled = closure && !closure.currencyMismatch ? settledOf(closure) : null;
  const corrections = closure?.corrections ?? [];
  const tenders = settled ? [...new Set([...Object.keys(settled.counted), ...Object.keys(settled.expected)])] : [];
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const signedMoney = (minor: number) => `${minor < 0 ? '−' : '+'}${money(Math.abs(minor))}`;
  const digits = minorUnitDigits(currency);
  const formatMajor = (major: number) => money(Math.round(major * 10 ** digits));

  let notice: string | undefined;
  const touchedTenders = [...new Set(Array.from(settled?.touched ?? [], key => key.slice(key.indexOf('.') + 1)))];
  const recounts = corrections.filter((correction) => correction.type === 'recount').length;
  if (touchedTenders.length > 0 && !touchedTenders.includes('cash') && recounts === 0) {
    notice = t('closure_panel.settled_tenders', { tenders: touchedTenders.map(tender => tenderText(tender, t)).join(', ') });
  } else if (closure && settled && settled.touched.size > 0) {
    const recorded = closure.counted?.cash ?? 0;
    const recordedVariance = closure.variance?.cash ?? countVariance(recorded, closure.expected?.cash ?? 0);
    const result = varianceText(recordedVariance, digits, formatMajor, (key) => varianceWord(key, t));
    notice = recounts > 0
      ? t('closure_panel.settled_recounts', { count: recounts, recorded: money(recorded), result, settled: money(settled.counted.cash ?? 0) })
      : t('closure_panel.settled_late', { recorded: money(recorded), result, settled: money(settled.counted.cash ?? 0) });
  }

  const failed = t('closure_panel.print_failed');
  const print = async () => {
    if (!onPrint) return;
    setBusy(true);
    setPrintError('');
    try {
      if ((await onPrint()) === false) setPrintError(failed);
    } catch (e) {
      setPrintError(errorText(t, e) || failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent side="right" testID="closure-panel" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle testID="closure-panel-title">{closure ? t('closure_panel.title', { number: closure.number }) : t('closure_panel.title_empty')}</DialogTitle>
          {scope && <DialogDescription testID="closure-panel-scope">{scope}</DialogDescription>}
        </DialogHeader>
        <ScrollView testID="closure-panel-body" className="flex-1">
          {state.loading && !closure && <Text testID="closure-panel-loading">{t('closure_panel.loading')}</Text>}
          {state.error !== undefined && (
            <>
              <Text testID="closure-panel-error" className="text-destructive">{errorText(t, state.error)}</Text>
              <Button testID="closure-panel-retry" variant="outline" className="min-h-11" onPress={() => void state.refetch()}><Text>{t('common.retry')}</Text></Button>
            </>
          )}
          {!state.loading && state.error === undefined && !closure && <Text testID="closure-panel-empty">{t('closure_panel.empty')}</Text>}
          {closure?.currencyMismatch && <Text testID="closure-panel-currency" className="text-muted-foreground">
            {t(closure.currencyMismatch === 'other' ? 'common.other_currency' : 'common.unknown_currency')}
          </Text>}
          {settled && (
            <View testID="closure-panel-figures" className="gap-3">
              {tenders.includes('cash') && (() => {
                const countedMinor = settled.counted.cash ?? 0;
                const expectedMinor = settled.expected.cash ?? 0;
                const varianceMinor = settled.variance.cash ?? countVariance(countedMinor, expectedMinor);
                const word = varianceWord(varianceMinor === 0 ? 'register.exact' : varianceMinor < 0 ? 'register.short' : 'register.over', t);
                const signed = varianceMinor < 0 ? `−${money(Math.abs(varianceMinor))}` : varianceMinor > 0 ? `+${money(varianceMinor)}` : money(0);
                const tone = varianceMinor < 0 ? 'text-destructive' : varianceMinor > 0 ? 'text-success' : 'text-foreground';
                return (
                  <View key="cash" className="gap-3">
                    <View className="items-center gap-1">
                      <Text testID="closure-panel-variance-eyebrow" className="text-muted-foreground text-xs font-semibold uppercase">{t('closure_panel.variance_eyebrow', { word })}</Text>
                      <Text testID="closure-panel-variance-cash" className={`text-4xl font-bold tabular-nums text-center ${tone}`}>{signed}</Text>
                    </View>
                    <View className="flex-row gap-2">
                      {([['closure_panel.counted', 'closure-panel-counted-cash', countedMinor], ['closure_panel.expected', 'closure-panel-expected-cash', expectedMinor]] as const).map(
                        ([labelKey, testID, minor]) => (
                          <View key={testID} className="border-border flex-1 rounded-lg border px-3 py-2.5">
                            <Text className="text-muted-foreground text-sm">{t(labelKey)}</Text>
                            <Text testID={testID} className="text-xl font-bold tabular-nums">{money(minor)}</Text>
                          </View>
                        ),
                      )}
                    </View>
                  </View>
                );
              })()}
              {tenders.filter((tender) => tender !== 'cash').map((tender) => {
                const countedMinor = settled.counted[tender];
                const expectedMinor = settled.expected[tender] ?? 0;
                const varianceMinor = countedMinor === undefined ? undefined : settled.variance[tender] ?? countVariance(countedMinor, expectedMinor);
                return (
                  <View key={tender} className="gap-1">
                    <Text className="text-muted-foreground text-xs font-semibold">{tenderText(tender, t)}</Text>
                    <Text testID={`closure-panel-counted-${tender}`} className="min-h-11 tabular-nums">{countedMinor === undefined ? t('closure_panel.not_counted') : t('closure_panel.counted_amount', { amount: money(countedMinor) })}</Text>
                    <Text testID={`closure-panel-expected-${tender}`} className="min-h-11 tabular-nums">{t('closure_panel.expected_amount', { amount: money(expectedMinor) })}</Text>
                    {varianceMinor !== undefined && <Text testID={`closure-panel-variance-${tender}`} className="min-h-11 tabular-nums">{varianceText(varianceMinor, digits, formatMajor, (key) => varianceWord(key, t))}</Text>}
                  </View>
                );
              })}
            </View>
          )}
          {/* v2 closure-body.tsx:234-238: words, not money, so it shows even when the store withholds figures. */}
          {!!closure?.countNote && <Text testID="closure-panel-note" className="text-muted-foreground">{t('closure_panel.note', { note: closure.countNote })}</Text>}
          {/* The notice names recorded money, so it never shows when the store withheld figures.
              A late sale, refund or movement settles without a recount: never say "0 recounts" (v2 closure-body.tsx:240-251). */}
          {notice && <Notice testID="closure-panel-settled" tone="warning" title={notice} />}
          {corrections.length > 0 && (
            <>
              <Text testID="closure-panel-corrections" className="text-muted-foreground text-xs font-semibold uppercase">{t('closure_panel.corrections')}</Text>
              {corrections.map(({ id, type, figures, actor, approver, reason, created_at }) => (
                <View key={id} testID={`closure-panel-correction-${id}`}>
                  <Text className="font-semibold">{t(type === 'late_refund' && (figures.refunds_delta ?? 0) < 0 ? 'closure_panel.correction_refund_reversed' : correctionLabels[type])}</Text>
                  <Text>{approver ? t('closure_panel.actor_approved', { actor: actor.name, approved: t('closure_panel.approved_by', { name: approver.name }) }) : actor.name}</Text>
                  {type === 'late_movement' && !!figures.cash_delta && <Text testID={`closure-panel-correction-${id}-delta-cash`}>{t('closure_panel.delta_expected', { tender: tenderText('cash', t), amount: signedMoney(figures.cash_delta) })}</Text>}
                  {(type === 'late_sale' || type === 'late_refund') && <>
                    {Object.entries(figures.expected_delta ?? {}).map(([tender, delta]) => delta !== 0 && (
                      <Text key={tender} testID={`closure-panel-correction-${id}-delta-${tender}`}>
                        {t('closure_panel.delta_expected', { tender: tenderText(tender, t), amount: signedMoney(delta) })}
                      </Text>
                    ))}
                    {!!figures.sales_delta && <Text testID={`closure-panel-correction-${id}-delta-sales`}>{t('closure_panel.delta_sales', { amount: signedMoney(figures.sales_delta) })}</Text>}
                    {!!figures.refunds_delta && <Text testID={`closure-panel-correction-${id}-delta-refunds`}>{t('closure_panel.delta_refunds', { amount: signedMoney(figures.refunds_delta) })}</Text>}
                  </>}
                  {!!reason.trim() && <Text>{reason}</Text>}
                  <Text className="text-muted-foreground">{defaultFormatDate(created_at, locale, timezone)}</Text>
                </View>
              ))}
            </>
          )}
        </ScrollView>
        {!!printError && <Text testID="closure-panel-print-error" className="text-destructive">{printError}</Text>}
        <DialogFooter testID="closure-panel-footer" className="flex-row items-center gap-2">
          {onRecount && !online && <Text testID="closure-panel-recount-offline" className="flex-1 text-sm text-muted-foreground">{t('closure_panel.recount_offline')}</Text>}
          <Button testID="closure-panel-close" variant="outline" className="min-h-11" onPress={onClose}><Text>{t('common.close')}</Text></Button>
          {onPrint && (
            <Button testID="closure-panel-print" variant="outline" className="min-h-11" disabled={busy || !closure} onPress={() => void print()}>
              <Text>{busy ? t('closure_panel.printing') : t('closure_panel.print')}</Text>
            </Button>
          )}
          {onRecount && (
            <Button testID="closure-panel-recount" className="min-h-11" disabled={!online || !closure || !!closure.currencyMismatch || state.loading || state.error !== undefined} onPress={onRecount}>
              <Text>{t('closure_panel.recount')}</Text>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
