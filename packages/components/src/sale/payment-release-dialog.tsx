import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { Pressable, View } from 'react-native';
import type { Payment } from '@tallyui/pos';
import { useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../ui/dialog';
import { Label } from '../ui/label';
import { Text } from '../ui/text';
import { Textarea } from '../ui/textarea';
import { saleErrorText } from './sale-error-text';
import type { TenderLedger } from './tender-ledger';
import { claimVoid, releaseVoid } from './void-in-flight';

type Ledger = Parameters<typeof TenderLedger>[0];

/** Mounted only while this sale, payment, status and amount still offer Release. */
export function PaymentReleaseDialog({ sale, leg, amount, check, disabled, approveRelease, beforeVoid, afterVoid }: Pick<Ledger, 'sale' | 'beforeVoid' | 'afterVoid'> & {
  leg: Payment; amount: string; check: 'not_possible' | 'not_settled'; disabled: boolean; approveRelease: NonNullable<Ledger['approveRelease']>;
}): JSX.Element {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const attempt = useRef<object | null>(null);
  useLayoutEffect(() => () => { attempt.current = null; }, []);
  const { id: orderId, currency } = sale.order;
  const { id: legId, amountMinor, paymentIntentId: reference } = leg;

  const close = () => {
    attempt.current = null;
    setOpen(false);
    setReason('');
    setError('');
    setBusy(false);
  };
  const confirm = async () => {
    const found = reason.trim();
    if (!found || attempt.current) return;
    const mine = {};
    attempt.current = mine;
    setBusy(true);
    setError('');
    const fail = (message: string) => {
      if (attempt.current !== mine) return;
      attempt.current = null;
      setBusy(false);
      setError(message);
    };
    let manager;
    try {
      manager = await approveRelease({ orderId, legId, amountMinor, currency, ...(reference?.trim() ? { reference } : {}),
        status: leg.status === 'authorized' ? 'authorized' : 'pending', reason: found });
    } catch (error) { return fail(errorText(t, error)); }
    if (attempt.current !== mine) return;
    let claimed = false;
    try {
      if (typeof manager?.approvedBy !== 'string' || !manager.approvedBy.trim()) return fail(t('pos_checkout.release_not_approved'));
      const { approvedBy, approvedByName } = manager;
      claimed = claimVoid(orderId, legId);
      if (!claimed) return fail(t('pos_checkout.release_not_done'));
      if (beforeVoid) {
        if (await beforeVoid(leg) === false) return fail(t('pos_checkout.release_not_done'));
        if (attempt.current !== mine) {
          try { afterVoid?.(leg, false); } catch { /* the host reports its own error */ }
          return;
        }
      }
      const refusal = sale.releaseUncheckableLeg(legId, { approvedBy, reason: found, check,
        ...(typeof approvedByName === 'string' && approvedByName.trim() ? { approvedByName } : {}) });
      if (beforeVoid) {
        try { afterVoid?.(leg, refusal === null); } catch { /* the host reports its own error */ }
      }
      if (refusal !== null) return fail(saleErrorText(t, refusal));
      close();
    } catch { fail(t('pos_checkout.release_not_done')); }
    finally { if (claimed) releaseVoid(orderId, legId); }
  };

  return <>
    <Pressable testID={`tender-leg-${legId}-manager-release`} accessibilityRole="button" accessibilityLabel={t('pos_checkout.release_payment')}
      disabled={disabled} accessibilityState={{ disabled }} className="self-start min-h-11 justify-center px-2" onPress={() => setOpen(true)}>
      <Text className="text-destructive">{t('pos_checkout.release_payment')}</Text>
    </Pressable>
    {open ? <Dialog open onOpenChange={(value) => { if (!value) close(); }}>
      <DialogContent testID="payment-release-dialog">
        <DialogTitle>{t('pos_checkout.release_payment_question')}</DialogTitle>
        <DialogBody>
          <DialogDescription>{t('pos_checkout.manager_release_note', { amount })}</DialogDescription>
          {reference?.trim() ? <Text>{t('pos_checkout.manager_release_reference', { reference })}</Text>
            : <Text testID="payment-release-dialog-no-reference">{t('pos_checkout.manager_release_no_reference')}</Text>}
          <View className="gap-2">
            <Label nativeID="payment-release-reason-label" className="text-muted-foreground">{t('pos_checkout.manager_release_reason')}</Label>
            <Textarea testID="payment-release-dialog-reason" accessibilityLabel={t('pos_checkout.manager_release_reason')}
              accessibilityLabelledBy="payment-release-reason-label" editable={!busy} value={reason} onChangeText={setReason} />
          </View>
        </DialogBody>
        {error ? <Text role="alert" testID="payment-release-dialog-error" className="text-destructive">{error}</Text> : null}
        <DialogFooter>
          <Button testID="payment-release-dialog-cancel" variant="outline" className="min-h-11" onPress={close}><Text>{t('common.cancel')}</Text></Button>
          <Button testID="payment-release-dialog-confirm" variant="destructive" className="min-h-11" disabled={busy || !reason.trim()} onPress={() => { void confirm(); }}><Text>{t('pos_checkout.release_payment')}</Text></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog> : null}
  </>;
}
