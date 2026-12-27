import type { JSX } from 'react';
import { View } from 'react-native';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Text } from '../ui/text';

export type RefundNotSentNoticeProps = {
  /** `refunded_since`: the order has had another refund, so this one was not sent. `order_unread`: the order could not be read, so nothing was sent. */
  reason: 'refunded_since' | 'order_unread';
  /** Submits the same refund envelope again (same id). Used for `order_unread` only; omit to hide the button. */
  onTryAgain?: () => void;
};

export function RefundNotSentNotice({ reason, onTryAgain }: RefundNotSentNoticeProps): JSX.Element {
  const t = useT();
  return <View>
    <Text testID="refund-not-sent-line" accessibilityLiveRegion="polite" className="text-destructive">
      {reason === 'refunded_since' ? t('refund_not_sent.refunded_since') : t('refund_not_sent.order_unread')}
    </Text>
    {reason === 'order_unread' && onTryAgain ? <Button testID="refund-not-sent-try-again" onPress={onTryAgain}>
      <Text>{t('refund_not_sent.try_again')}</Text>
    </Button> : null}
  </View>;
}
