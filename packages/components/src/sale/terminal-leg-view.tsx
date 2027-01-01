/**
 * A card-terminal leg in progress, as WCPOS v2's TerminalLegView (monorepo main,
 * packages/core/src/screens/main/pos/checkout/tender/terminal-leg-view.tsx): the amount on the terminal under its caption,
 * one status line, the reader with its connection and battery, Sent / On terminal / Approved / Captured, then Cancel or
 * Try again and Choose another way. Presentational: the host owns the leg (collectTerminalLeg) and every call.
 * A final captured or authorized leg renders nothing: the host opens the receipt, or the ledger shows the authorized leg.
 * Later work, not ported yet: v2's Details log and its copy, the order number and plan heading, the veto, release and
 * capture-retry states, and CapturedUnfinishedNotice.
 */
import { useState, type JSX } from 'react';
import { View } from 'react-native';
import { useFormatMoney, type PaymentMethodDescriptor } from '@tallyui/core';
import type { PaymentDriver } from '@tallyui/pos';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { StatusBadge } from '../ui/status-badge';
import { Text } from '../ui/text';
import { readerName } from './reader-connection';
import { useDriverStatus } from './use-driver-status';

export type TerminalLegPhase = 'starting' | 'collecting' | 'confirming' | 'cancelling' | 'final';

export interface TerminalLegViewProps {
  amountMinor: number;
  /** ISO 4217 code of `amountMinor`. */
  currency: string;
  phase: TerminalLegPhase;
  /** Read when phase is 'final'. With phase 'final' and no outcome, the leg reads as cancelled (grey, Try again). */
  outcome?: 'captured' | 'authorized' | 'failed' | 'voided' | null;
  /** The driver's or collectTerminalLeg's reason, e.g. 'card_declined', 'timed_out'. */
  failureReason?: string | null;
  method: PaymentMethodDescriptor;
  driver: PaymentDriver;
  onCancel?: () => void;
  onRetry?: () => void;
  onChooseAnother?: () => void;
  /** Default `'terminal-leg'`. */
  testID?: string;
}

/** v2 labels.ts failureReasonLabel, as catalogue keys; a reason this build does not know shows as itself. */
const REASON_LABEL: Record<string, string> = {
  card_declined: 'pos_checkout.reason_card_declined',
  expired: 'pos_checkout.reason_expired',
  timed_out: 'pos_checkout.reason_timed_out',
  cancelled: 'pos_checkout.reason_cancelled',
  declined_or_cancelled: 'pos_checkout.reason_declined_or_cancelled',
  refused: 'pos_checkout.reason_refused',
  not_found: 'pos_checkout.reason_not_found',
  amount_mismatch: 'pos_checkout.reason_amount_mismatch',
  stripe_refused: 'pos_checkout.reason_stripe_refused',
  store_configuration: 'pos_checkout.reason_store_configuration',
  reader_session_lost: 'pos_checkout.reader_session_lost',
  finished_elsewhere: 'pos_checkout.reason_finished_elsewhere',
  coupon_carry_stale: 'pos_sale.coupon_carry_stale',
};

function failureReasonLabel(reason: string | null | undefined, t: ReturnType<typeof useT>): string {
  if (!reason) return '';
  const key = REASON_LABEL[reason];
  return key ? t(key) : reason;
}

const LIVE_STEP: Partial<Record<TerminalLegPhase, number>> = { starting: 0, collecting: 1, confirming: 2 };

/** v2's StepProgress status for the current step: red when it failed, grey when it stopped, else the active mark. */
function Steps({ labels, current, status, testID }: { labels: string[]; current: number; status: 'active' | 'failed' | 'stopped'; testID: string }) {
  const currentClass = status === 'failed' ? 'text-destructive' : status === 'stopped' ? 'text-muted-foreground' : 'text-foreground font-semibold';
  return (
    <View className="w-full flex-row flex-wrap items-center justify-between gap-2">
      {labels.map((label, i) => (
        <Text key={label} testID={`${testID}-step-${i}`} accessibilityState={{ selected: i === current }} aria-selected={i === current}
          className={i < current ? 'text-sm text-foreground' : i === current ? `text-sm ${currentClass}` : 'text-sm text-muted-foreground opacity-60'}>
          {label}
        </Text>
      ))}
    </View>
  );
}

export function TerminalLegView({
  amountMinor, currency, phase, outcome, failureReason, method, driver, onCancel, onRetry, onChooseAnother, testID = 'terminal-leg',
}: TerminalLegViewProps): JSX.Element | null {
  const t = useT();
  const formatMoney = useFormatMoney();
  const { connection, reader } = useDriverStatus(driver);
  const live = LIVE_STEP[phase];
  const [currentStep, setCurrentStep] = useState(live ?? 0);
  // Cancelling and final drop the previous phase; keep the last visible step (v2 terminal-leg-view.tsx:59-75).
  if (live !== undefined && live !== currentStep) setCurrentStep(live);

  const final = phase === 'final';
  if (final && (outcome === 'captured' || outcome === 'authorized')) return null;
  const failed = final && outcome === 'failed';
  // Nobody lost money on a cancel or a time-out: the mark is grey, not red.
  const ended = final && !failed;
  const appCancel = driver.capabilities.cancel === 'app';

  let status: string;
  if (failed) status = t('pos_checkout.payment_failed_reason', { reason: failureReasonLabel(failureReason, t) });
  else if (ended) status = failureReason === 'timed_out' ? t('pos_checkout.payment_timed_out') : t('pos_checkout.payment_cancelled_on_terminal');
  else if (phase === 'cancelling') status = appCancel ? t('pos_checkout.terminal_cancelling') : t('pos_checkout.cancel_on_reader');
  else if (phase === 'confirming') status = t('pos_checkout.device_confirming');
  else if (phase === 'collecting') status = t('pos_checkout.present_card');
  else status = t('pos_checkout.terminal_starting');

  const steps = [t('pos_checkout.step_sent'), t('pos_checkout.step_on_terminal'), t('pos_checkout.step_approved'), t('pos_checkout.step_captured')];
  const cancelable = phase === 'starting' || phase === 'collecting';
  const cancelButton = (cancelable || phase === 'cancelling') && appCancel;

  return (
    <View testID={testID} className="w-full items-center gap-4">
      <View className="items-center gap-1">
        <Text testID={`${testID}-caption`} className="text-xs uppercase tracking-wide text-muted-foreground">{t('pos_checkout.on_the_terminal')}</Text>
        <Text testID={`${testID}-amount`} className="text-4xl font-bold text-foreground">{formatMoney({ amount: amountMinor, currency }) ?? ''}</Text>
      </View>
      <StatusBadge testID={`${testID}-status`} label={status} variant={failed ? 'bad' : 'muted'} />
      <View className="w-full max-w-md gap-3">
        <View className="flex-row items-center justify-between gap-2 pt-4">
          <Text testID={`${testID}-reader`} className="shrink text-sm text-muted-foreground" numberOfLines={1}>
            {reader ? t('pos_checkout.reader_method_line', { method: method.title, reader: readerName(reader, t) }) : method.title}
          </Text>
          {connection === 'connected' ? (
            <StatusBadge testID={`${testID}-reader-connected`} variant="ok"
              label={reader?.battery != null ? t('pos_checkout.reader_connected_battery', { battery: reader.battery }) : t('pos_checkout.reader_connected')} />
          ) : null}
        </View>
        <Steps labels={steps} current={currentStep} status={failed ? 'failed' : ended ? 'stopped' : 'active'} testID={testID} />
      </View>
      <View className="flex-row flex-wrap items-center justify-center gap-2">
        {cancelButton ? (
          <Button testID={`${testID}-cancel`} variant="destructive" disabled={phase === 'cancelling'} onPress={onCancel}>
            <Text>{t('pos_checkout.cancel_on_terminal')}</Text>
          </Button>
        ) : null}
        {cancelable && !appCancel ? (
          <Text testID={`${testID}-cancel-hint`} className="text-sm text-muted-foreground">{t('pos_checkout.cancel_on_reader')}</Text>
        ) : null}
        {final ? (
          <>
            <Button testID={`${testID}-retry`} variant="default" size="lg" onPress={onRetry}>
              <Text>{t('pos_checkout.try_again')}</Text>
            </Button>
            <Button testID={`${testID}-another`} variant="outline" onPress={onChooseAnother}>
              <Text>{t('pos_checkout.choose_another_way')}</Text>
            </Button>
          </>
        ) : null}
      </View>
    </View>
  );
}
