import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { SalePaidBack } from '@tallyui/pos';
import { useT } from '../i18n';
import { Toast, ToastClose, ToastDescription, ToastTitle } from '../ui/toast';

// Cash-only confirmations expire; terminal refund instructions stay until closed because the cashier must act on them.
const VISIBLE_MS = 4_000;

export interface PaidBackToastProps {
  paidBack: SalePaidBack | null;
  testID?: string;
}

export function PaidBackToast({ paidBack, testID = 'paid-back-toast' }: PaidBackToastProps) {
  const t = useT(), formatMoney = useFormatMoney();
  const lastSeq = useRef(paidBack?.seq);
  const [shown, setShown] = useState<SalePaidBack | null>(null);

  useEffect(() => {
    if (paidBack === null) lastSeq.current = undefined;
    if (paidBack === null || paidBack.seq === lastSeq.current) return;
    lastSeq.current = paidBack.seq;
    setShown(paidBack);
  }, [paidBack]);

  useEffect(() => {
    if (shown === null || shown.refunds.length) return;
    const timer = setTimeout(() => setShown(null), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  const title = shown && t('pos_checkout.paid_back', { total: formatMoney({ amount: shown.totalMinor, currency: shown.currency }) ?? '' });
  const descriptions = shown?.refunds.map(({ minor, method, atProvider }) => {
    const amount = formatMoney({ amount: minor, currency: shown.currency }) ?? '';
    if (atProvider) return t('pos_checkout.discard_pay_back_provider', { amount, method: method ?? t('pos_checkout.pay_back_method_fallback') });
    return method ? t('pos_checkout.paid_back_refund', { amount, method }) : t('pos_checkout.paid_back_refund_fallback', { amount });
  }) ?? [];
  const announcement = [title, ...descriptions].join(' ');
  useEffect(() => {
    if (shown && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(announcement);
  }, [shown, announcement]);

  if (!shown) return null;
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-4 z-50 items-center px-4">
      <Toast testID={testID} accessibilityLiveRegion="polite" accessibilityRole="alert" className="max-w-sm">
        <View className="flex-1 gap-1">
          <ToastTitle>{title}</ToastTitle>
          {descriptions.map((line, index) => <ToastDescription key={index}>{line}</ToastDescription>)}
        </View>
        <ToastClose accessibilityLabel={t('common.close')} onPress={() => setShown(null)} />
      </Toast>
    </View>
  );
}
