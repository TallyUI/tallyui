import { useLayoutEffect, useRef, useState, type JSX } from 'react';
import { View } from 'react-native';
import type { RefundReleaseRefusal } from '@tallyui/pos';
import { useT } from '../i18n';
import { errorText } from '../lib/error-text';
import { Button } from '../ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../ui/dialog';
import { Label } from '../ui/label';
import { Text } from '../ui/text';
import { Textarea } from '../ui/textarea';

/** What the dialog needs of the host: the refund it describes, the manager check and the release itself. */
export type RefundReleaseRequest = {
  refundId: string;
  /** The amount as the till shows it. */
  amount: string;
  /** The order number the cashier and the store admin know. */
  orderReference: string;
  /** Releases the refund: `releaseRefund` of @tallyui/pos. */
  onRelease: (input: { reason: string; approvedBy: string; approvedByName?: string }) =>
    Promise<{ released: true } | { released: false; reason: RefundReleaseRefusal }>;
  /** Asks for a manager; null when nobody approved. Leave it out and there is no button. */
  approve?: () => Promise<{ approvedBy: string; approvedByName?: string } | null>;
};

const REFUSAL_KEY: Record<RefundReleaseRefusal, string> = {
  empty_reason: 'refund_needs_admin.release_empty_reason',
  sending: 'refund_needs_admin.release_sending',
  not_pending: 'refund_needs_admin.release_not_pending',
  not_recorded: 'refund_needs_admin.release_not_recorded',
  not_saved: 'refund_needs_admin.release_not_saved',
};

/** A manager's release of a refund the till got no usable answer for. The caller unmounts it to close it, and mounts a new one for another refund. */
export function RefundReleaseDialog({ amount, orderReference, onRelease, approve, onClose }: Omit<RefundReleaseRequest, 'refundId'> & {
  approve: NonNullable<RefundReleaseRequest['approve']>;
  onClose: () => void;
}): JSX.Element {
  const t = useT();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The running attempt. A second press finds it; an approval that comes back after the dialog closed no longer finds its own.
  const attempt = useRef<object | null>(null);
  useLayoutEffect(() => () => { attempt.current = null; }, []);

  const close = () => {
    attempt.current = null;
    onClose();
  };
  const confirm = async () => {
    const found = reason.trim();
    if (!found || attempt.current) return;
    const mine = {};
    attempt.current = mine;
    setBusy(true);
    setError('');
    let message: string;
    try {
      const manager = await approve();
      if (attempt.current !== mine) return;
      if (manager) {
        const { approvedBy, approvedByName } = manager;
        const result = await onRelease({ reason: found, approvedBy, ...(approvedByName !== undefined ? { approvedByName } : {}) });
        if (attempt.current !== mine) return;
        if (result.released) {
          close();
          return;
        }
        message = t(REFUSAL_KEY[result.reason]);
      } else message = t('refund_needs_admin.release_not_approved');
    } catch (thrown) {
      if (attempt.current !== mine) return;
      message = errorText(t, thrown);
    }
    attempt.current = null;
    setBusy(false);
    setError(message);
  };

  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent testID="refund-release-dialog">
      <DialogTitle>{t('refund_needs_admin.release_title')}</DialogTitle>
      <DialogBody testID="refund-release-dialog-body">
        <DialogDescription>{t('refund_needs_admin.release_body', { amount, order: orderReference })}</DialogDescription>
        <Text>{t('refund_needs_admin.release_warning')}</Text>
        <View className="gap-2">
          <Label nativeID="refund-release-reason-label" className="text-muted-foreground">{t('refund_needs_admin.release_reason')}</Label>
          <Textarea testID="refund-release-dialog-reason" accessibilityLabel={t('refund_needs_admin.release_reason')}
            accessibilityLabelledBy="refund-release-reason-label" editable={!busy} value={reason} onChangeText={setReason} />
        </View>
      </DialogBody>
      {error ? <Text role="alert" testID="refund-release-dialog-error" className="text-destructive">{error}</Text> : null}
      <DialogFooter>
        <Button testID="refund-release-dialog-cancel" variant="outline" className="min-h-11" onPress={close}><Text>{t('common.cancel')}</Text></Button>
        <Button testID="refund-release-dialog-confirm" variant="destructive" className="min-h-11" disabled={busy || !reason.trim()} onPress={() => { void confirm(); }}><Text>{t('refund_needs_admin.release')}</Text></Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
