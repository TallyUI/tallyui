import { useState, type JSX } from 'react';
import { View } from 'react-native';
import { NEEDS_ADMIN_MESSAGE_MAX } from '@tallyui/core';
import { refundNeedsAdminLine } from '@tallyui/pos';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Text } from '../ui/text';
import { RefundReleaseDialog, type RefundReleaseRequest } from './refund-release-dialog';

export type RefundNeedsAdminNoticeProps = {
  /** The server's needs_admin reason: the outcome's `reason`, or a pending record's `error.data.reason`. */
  reason: string;
  /** The server's message: shown under the lead line as plain text, cut to NEEDS_ADMIN_MESSAGE_MAX. */
  message?: string;
  /** The store's refund route is missing (`refundRouteMissing`): one more line says so and what to do. Pass it only while the record is `pending`.
   * `pluginName` is the plugin that owns the route. */
  storeCannotAnswer?: { pluginName?: string };
  /** Resends the same refund envelope (same id); omit to hide the button. */
  onCheckAgain?: () => void;
  /** Lets a manager release this refund by hand. With `approve` there is a button; without it only a line that a manager can. */
  release?: RefundReleaseRequest;
};

export function RefundNeedsAdminNotice({ reason, message, storeCannotAnswer, onCheckAgain, release }: RefundNeedsAdminNoticeProps): JSX.Element {
  const t = useT();
  const approve = release?.approve;
  // The refund the button stands for, as the dialog describes it; null when there is nothing to open.
  const shown = release && approve ? JSON.stringify([release.refundId, release.amount, release.orderReference]) : null;
  const [openFor, setOpenFor] = useState<string | null>(null);
  // An open dialog describes one refund: when that changes it closes, and stays closed if the old one comes back.
  if (openFor !== null && openFor !== shown) setOpenFor(null);
  return <View>
    <Text testID="refund-needs-admin-line" accessibilityLiveRegion="polite" className="text-destructive">
      {refundNeedsAdminLine(reason)}
    </Text>
    {storeCannotAnswer ? <Text testID="refund-needs-admin-store-line" className="text-muted-foreground">
      {t('refund_needs_admin.store_cannot_answer', { pluginName: storeCannotAnswer.pluginName ?? t('sync_status.default_plugin_name') })}
    </Text> : null}
    {message ? <Text testID="refund-needs-admin-message" className="text-muted-foreground">
      {message.slice(0, NEEDS_ADMIN_MESSAGE_MAX)}
    </Text> : null}
    {onCheckAgain ? <Button testID="refund-needs-admin-check-again" onPress={onCheckAgain}>
      <Text>{t('refund_needs_admin.check_again')}</Text>
    </Button> : null}
    {release && !approve ? <Text testID="refund-needs-admin-release-line" className="text-muted-foreground">
      {t('refund_needs_admin.release_by_manager')}
    </Text> : null}
    {release && approve ? <Button testID="refund-needs-admin-release" variant="outline" className="mt-2 min-h-11" onPress={() => setOpenFor(shown)}>
      <Text>{t('refund_needs_admin.release')}</Text>
    </Button> : null}
    {release && approve && openFor !== null && openFor === shown ? <RefundReleaseDialog key={openFor} amount={release.amount}
      orderReference={release.orderReference} onRelease={release.onRelease} approve={approve} onClose={() => setOpenFor(null)} /> : null}
  </View>;
}
