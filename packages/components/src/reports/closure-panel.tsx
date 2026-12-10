import { useState, type JSX } from 'react';
import { ScrollView, View } from 'react-native';
import { minorUnitDigits, useFormatMoney, type Correction } from '@tallyui/core';
import { countVariance, settledOf, varianceText, type StoreClosureState } from '@tallyui/pos';
import { errorText } from '../lib/error-text';
import { tenderLabel, varianceWord } from '../register/register-count';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';
import { Text } from '../ui/text';

export interface ClosurePanelProps {
  /** `useStoreClosure`'s value from @tallyui/pos: the closure with its corrections, loading, error and refetch. */
  state: StoreClosureState;
  /** Currency the closure's minor units are formatted in. */
  currency: string;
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
  recount: 'Recount', late_sale: 'Late sale', late_refund: 'Late refund', late_movement: 'Late movement',
};

function defaultFormatDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function ClosurePanel({ state, currency, online, onRecount, onPrint, onClose, scope }: ClosurePanelProps): JSX.Element {
  const { closure } = state;
  const [busy, setBusy] = useState(false);
  const [printError, setPrintError] = useState('');
  const settled = closure ? settledOf(closure) : null;
  const corrections = closure?.corrections ?? [];
  const tenders = settled ? [...new Set([...Object.keys(settled.counted), ...Object.keys(settled.expected)])] : [];
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const digits = minorUnitDigits(currency);
  const formatMajor = (major: number) => money(Math.round(major * 10 ** digits));

  let notice: string | undefined;
  if (closure && settled && settled.touched.size > 0) {
    const recorded = closure.counted?.cash ?? 0;
    const recordedVariance = closure.variance?.cash ?? countVariance(recorded, closure.expected?.cash ?? 0);
    const result = varianceText(recordedVariance, digits, formatMajor, varianceWord);
    const recounts = corrections.filter((correction) => correction.type === 'recount').length;
    const after = recounts > 0 ? `${recounts} ${recounts === 1 ? 'recount' : 'recounts'}` : 'a late sale, refund or movement';
    notice = `Recorded ${money(recorded)} · ${result}. Settled at ${money(settled.counted.cash ?? 0)} after ${after}.`;
  }

  const failed = 'Printing failed. Try again.';
  const print = async () => {
    if (!onPrint) return;
    setBusy(true);
    setPrintError('');
    try {
      if ((await onPrint()) === false) setPrintError(failed);
    } catch (e) {
      setPrintError(errorText(e) || failed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent side="right" testID="closure-panel" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle testID="closure-panel-title">{closure ? `Closure #${closure.number}` : 'Closure'}</DialogTitle>
          {scope && <DialogDescription testID="closure-panel-scope">{scope}</DialogDescription>}
        </DialogHeader>
        <ScrollView testID="closure-panel-body" className="flex-1">
          {state.loading && !closure && <Text testID="closure-panel-loading">Loading…</Text>}
          {state.error !== undefined && (
            <>
              <Text testID="closure-panel-error" className="text-destructive">{errorText(state.error)}</Text>
              <Button testID="closure-panel-retry" variant="outline" className="min-h-11" onPress={() => void state.refetch()}><Text>Retry</Text></Button>
            </>
          )}
          {!state.loading && state.error === undefined && !closure && <Text testID="closure-panel-empty">No closure to show</Text>}
          {settled && (
            <View testID="closure-panel-figures" className="gap-3">
              {tenders.includes('cash') && (() => {
                const countedMinor = settled.counted.cash ?? 0;
                const expectedMinor = settled.expected.cash ?? 0;
                const varianceMinor = settled.variance.cash ?? countVariance(countedMinor, expectedMinor);
                const word = varianceWord(varianceMinor === 0 ? 'register.exact' : varianceMinor < 0 ? 'register.short' : 'register.over');
                const signed = varianceMinor < 0 ? `−${money(Math.abs(varianceMinor))}` : varianceMinor > 0 ? `+${money(varianceMinor)}` : money(0);
                const tone = varianceMinor < 0 ? 'text-destructive' : varianceMinor > 0 ? 'text-success' : 'text-foreground';
                return (
                  <View key="cash" className="gap-3">
                    <View className="items-center gap-1">
                      <Text testID="closure-panel-variance-eyebrow" className="text-muted-foreground text-xs font-semibold uppercase">{`Variance · ${word}`}</Text>
                      <Text testID="closure-panel-variance-cash" className={`text-4xl font-bold tabular-nums text-center ${tone}`}>{signed}</Text>
                    </View>
                    <View className="flex-row gap-2">
                      {([['Counted', 'closure-panel-counted-cash', countedMinor], ['Expected', 'closure-panel-expected-cash', expectedMinor]] as const).map(
                        ([label, testID, minor]) => (
                          <View key={testID} className="border-border flex-1 rounded-lg border px-3 py-2.5">
                            <Text className="text-muted-foreground text-sm">{label}</Text>
                            <Text testID={testID} className="text-xl font-bold tabular-nums">{money(minor)}</Text>
                          </View>
                        ),
                      )}
                    </View>
                  </View>
                );
              })()}
              {tenders.filter((tender) => tender !== 'cash').map((tender) => {
                const countedMinor = settled.counted[tender] ?? 0;
                const expectedMinor = settled.expected[tender] ?? 0;
                const varianceMinor = settled.variance[tender] ?? countVariance(countedMinor, expectedMinor);
                return (
                  <View key={tender} className="gap-1">
                    <Text className="text-muted-foreground text-xs font-semibold">{tenderLabel(tender)}</Text>
                    <Text testID={`closure-panel-counted-${tender}`} className="min-h-11 tabular-nums">{`Counted ${money(countedMinor)}`}</Text>
                    <Text testID={`closure-panel-expected-${tender}`} className="min-h-11 tabular-nums">{`Expected ${money(expectedMinor)}`}</Text>
                    <Text testID={`closure-panel-variance-${tender}`} className="min-h-11 tabular-nums">{varianceText(varianceMinor, digits, formatMajor, varianceWord)}</Text>
                  </View>
                );
              })}
            </View>
          )}
          {/* The notice names recorded money, so it never shows when the store withheld figures.
              A late sale, refund or movement settles without a recount: never say "0 recounts" (v2 closure-body.tsx:240-251). */}
          {notice && <Notice testID="closure-panel-settled" tone="warning" title={notice} />}
          {corrections.length > 0 && (
            <>
              <Text testID="closure-panel-corrections" className="text-muted-foreground text-xs font-semibold uppercase">Corrections</Text>
              {corrections.map((correction) => (
                <View key={correction.id} testID={`closure-panel-correction-${correction.id}`}>
                  <Text className="font-semibold">{correctionLabels[correction.type]}</Text>
                  <Text>{correction.actor.name}{correction.approver && ` · Approved by ${correction.approver.name}`}</Text>
                  {!!correction.reason.trim() && <Text>{correction.reason}</Text>}
                  <Text className="text-muted-foreground">{defaultFormatDate(correction.created_at)}</Text>
                </View>
              ))}
            </>
          )}
        </ScrollView>
        {!!printError && <Text testID="closure-panel-print-error" className="text-destructive">{printError}</Text>}
        <DialogFooter testID="closure-panel-footer" className="flex-row items-center gap-2">
          {onRecount && !online && <Text testID="closure-panel-recount-offline" className="flex-1 text-sm text-muted-foreground">Connect to recount</Text>}
          <Button testID="closure-panel-close" variant="outline" className="min-h-11" onPress={onClose}><Text>Close</Text></Button>
          {onPrint && (
            <Button testID="closure-panel-print" variant="outline" className="min-h-11" disabled={busy || !closure} onPress={() => void print()}>
              <Text>{busy ? 'Printing…' : 'Print closure'}</Text>
            </Button>
          )}
          {onRecount && (
            <Button testID="closure-panel-recount" className="min-h-11" disabled={!online || !closure || state.loading || state.error !== undefined} onPress={onRecount}>
              <Text>Recount…</Text>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
