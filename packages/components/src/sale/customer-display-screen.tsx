import type { ReactNode } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { DisplayPayment, DisplayState, ReceiptData } from '@tallyui/pos';
import { useT } from '../i18n';

// English copy is in the components catalogue (from WCPOS v2's display, Pro packages/display/src/sample-snapshot.json); config.i18n overrides it.
const COPY_KEYS = {
  welcome: 'customer_display.welcome',
  your_items: 'customer_display.your_items',
  items_appear_here: 'customer_display.items_appear_here',
  subtotal: 'customer_display.subtotal',
  discount: 'customer_display.discount',
  total_tax: 'customer_display.total_tax',
  included_tax: 'customer_display.included_tax',
  total: 'customer_display.total',
  paid_so_far: 'customer_display.paid_so_far',
  present_card: 'customer_display.present_card',
  approved: 'customer_display.approved',
  declined: 'customer_display.declined',
  try_another_card: 'customer_display.try_another_card',
  paid_in_full: 'customer_display.paid_in_full',
  change: 'customer_display.change',
  thank_you: 'customer_display.thank_you',
  tendered: 'customer_display.tendered',
  rounding: 'customer_display.rounding',
  you_saved: 'customer_display.you_saved',
} as const;

const CARD = { started: 'bg-primary', approved: 'bg-success', complete: 'bg-success', declined: 'bg-destructive' };
const CARD_TEXT = { started: 'text-primary-foreground', approved: 'text-success-foreground',
  complete: 'text-success-foreground', declined: 'text-destructive-foreground' };

/**
 * What the customer sees on the second screen, laid out as WCPOS v2's default "Ledger" display
 * (Pro templates/display.html): idle shows the store; cart and payment show the items on the left and a panel on the
 * right with the totals, or the payment card.
 */
export function CustomerDisplayScreen({ state }: { state: DisplayState }) {
  const formatMoney = useFormatMoney();
  const tr = useT();
  const { config, view } = state;
  const t = (key: keyof typeof COPY_KEYS) => config?.i18n[key] ?? tr(COPY_KEYS[key]);
  const pair = (label: string, amount: string) => tr('customer_display.label_amount', { label, amount });
  // What the store owes back on a reopened sale (ADR-090): its own label, never shown as change.
  const refundDueLabel = config?.i18n.refund_due ?? tr('customer_display.refund_due');
  if (view.screen === 'idle') {
    const logo = config?.store.logo;
    return <View testID="customer-display-idle" className="flex-1 items-center justify-center gap-6 bg-primary p-8">
      {logo ? <Image source={{ uri: logo }} accessibilityLabel={config.store.name} resizeMode="contain" style={{ width: 320, height: 180 }} />
        : <Text className="text-5xl font-bold text-primary-foreground">{config?.store.name ?? ''}</Text>}
      <Text className="text-2xl text-primary-foreground">{t('welcome')}</Text>
    </View>;
  }
  const { receipt } = view.cart;
  const saved = receipt.totals.totalSavedMinor;
  const money = (amount: number) => formatMoney({ amount, currency: receipt.currency }, config?.store.locale) ?? '';
  const row = (label: string, amount: string, key?: string) => <View key={key} className="flex-row justify-between gap-4 py-1">
    <Text className="text-lg text-muted-foreground">{label}</Text><Text className="text-lg text-muted-foreground">{amount}</Text>
  </View>;
  const total = <View className="mt-3 flex-row items-baseline justify-between gap-4 border-t-2 border-foreground pt-4">
    <Text className="text-base font-semibold uppercase text-foreground">{t('total')}</Text>
    <Text className="text-4xl font-bold text-foreground">{money(receipt.totals.totalMinor)}</Text>
  </View>;
  const refundDue = receipt.paidBack?.length ? receipt.paidBack.map((entry, index) => {
    const label = entry.kind === 'cash_returned' ? config?.i18n.cash_returned ?? tr('customer_display.cash_returned')
      : (config?.i18n.refund_owed ?? tr('customer_display.refund_owed', { method: '{method}' })).replace('{method}',
        entry.methodTitle ?? (config?.i18n.refund_owed_method_fallback ?? tr('customer_display.refund_owed_method_fallback')));
    const testID = `customer-display-paid-back-${index}`, amount = money(entry.amountMinor);
    return view.screen === 'payment' && view.payment.state === 'complete'
      ? <Text key={index} testID={testID} className={`text-lg ${CARD_TEXT.complete}`}>{pair(label, amount)}</Text>
      : <View key={index} testID={testID}>{row(label, amount)}</View>;
  }) : receipt.refundDueMinor && receipt.refundDueMinor > 0
    ? <View testID="customer-display-refund-due">{row(refundDueLabel, money(receipt.refundDueMinor))}</View> : null;
  return <View testID={`customer-display-${view.screen}`} className="flex-1 flex-col bg-card sm:flex-row">
    <ScrollView className="flex-1" contentContainerClassName="p-8 sm:p-12">
      <Text className="mb-5 text-sm font-semibold uppercase text-muted-foreground">{t('your_items')}</Text>
      {receipt.lineItems.length === 0 ? <Text className="py-8 text-center text-xl text-muted-foreground">{t('items_appear_here')}</Text> : null}
      {receipt.lineItems.map((line, index) => <View key={index} className="flex-row items-baseline gap-4 border-b border-border py-4">
        <Text className="w-14 text-xl text-muted-foreground">{`${line.quantity} ×`}</Text>
        <View className="flex-1">
          <Text className="text-xl font-semibold text-foreground">{line.name}</Text>
          {Object.entries(line.attributes ?? {}).map(([name, value]) => <Text key={name} className="text-base text-muted-foreground">{tr('common.attribute_value', { name, value })}</Text>)}
        </View>
        <Text className="text-xl font-semibold text-foreground">{money(line.displayAmountMinor)}</Text>
      </View>)}
    </ScrollView>
    <View className="justify-end border-t border-border p-8 sm:w-96 sm:border-l sm:border-t-0">
      <Text className="mb-auto text-lg font-bold text-foreground">{config?.store.name ?? receipt.header.storeName}</Text>
      {view.screen === 'cart' ? <View>
        {row(t('subtotal'), money(receipt.totals.subtotalMinor))}
        {receipt.fees.map((charge, index) => row(charge.name, money(charge.amountMinor), `fee-${index}`))}
        {receipt.shipping.map((charge, index) => row(charge.name, money(charge.amountMinor), `shipping-${index}`))}
        {receipt.rounding ? row(t('rounding'), money(receipt.rounding.amountMinor), 'rounding') : null}
        {receipt.totals.discountMinor > 0 ? row(t('discount'), `-${money(receipt.totals.discountMinor)}`) : null}
        {receipt.totals.taxMinor > 0 ? row(t(receipt.totals.taxInclusive ? 'included_tax' : 'total_tax'), money(receipt.totals.taxMinor)) : null}
        {total}
        {saved && saved > 0 ? <View testID="customer-display-saved" className="mt-3 rounded-lg bg-ok-bg px-3 py-2.5">
          <Text className="text-base font-semibold text-ok">{pair(t('you_saved'), money(saved))}</Text>
        </View> : null}
        {refundDue}
      </View> : <PaymentCard receipt={receipt} payment={view.payment} money={money} t={t} pair={pair} refundDueLabel={refundDueLabel}>
        {view.payment.state === 'complete' ? null : total}{refundDue}
      </PaymentCard>}
    </View>
  </View>;
}

function PaymentCard({ receipt, payment, money, t, pair, refundDueLabel, children }: {
  receipt: ReceiptData; payment: DisplayPayment; money: (amount: number) => string; t: (key: keyof typeof COPY_KEYS) => string;
  pair: (label: string, amount: string) => string;
  refundDueLabel: string; children: ReactNode;
}) {
  const paid = receipt.payments.reduce((sum, { amountMinor, changeMinor }) => sum + amountMinor - (changeMinor ?? 0), 0);
  const due = Math.max(0, receipt.totals.totalMinor - paid);
  const complete = payment.state === 'complete';
  const title = { started: t('present_card'), approved: t('approved'), declined: t('declined'), complete: t('paid_in_full') }[payment.state];
  const message = complete ? t('thank_you') : payment.message ?? (payment.state === 'declined' ? t('try_another_card') : undefined);
  const text = CARD_TEXT[payment.state];
  const method = payment.leg?.method.trim();
  return <View className="gap-4">
    {complete ? null : <View>{children}{paid > 0 ? <View className="flex-row justify-between py-1">
      <Text className="text-lg text-success">{t('paid_so_far')}</Text><Text className="text-lg text-success">{money(paid)}</Text>
    </View> : null}</View>}
    <View className={`gap-2 rounded-xl p-6 ${CARD[payment.state]}`}>
      <Text className={`text-sm font-semibold uppercase ${text}`}>{title}</Text>
      <Text className={`text-4xl font-bold ${text}`}>{money(complete ? receipt.totals.totalMinor : payment.leg?.amountMinor ?? due)}</Text>
      {complete && payment.legs?.length ? payment.legs.map((leg, index) => {
        const label = leg.method.trim();
        return label ? <Text key={index} testID={`customer-display-payment-leg-${index}`} className={`text-base ${text} opacity-80`}>{pair(label, money(leg.amountMinor))}</Text> : null;
      }) : method ? <Text testID="customer-display-payment-method" className={`text-base ${text} opacity-80`}>{method}</Text> : null}
      {!complete && payment.leg?.tenderedMinor !== undefined ? <>
        <Text className={`text-lg ${text}`}>{pair(t('tendered'), money(payment.leg.tenderedMinor))}</Text>
        <Text className={`text-lg ${text}`}>{pair(t('change'), money(payment.leg.changeMinor ?? 0))}</Text>
      </> : null}
      {complete && receipt.changeDueMinor > 0 ? <Text className={`text-lg ${text}`}>{pair(t('change'), money(receipt.changeDueMinor))}</Text> : null}
      {complete && receipt.paidBack?.length ? children : complete && receipt.refundDueMinor && receipt.refundDueMinor > 0
        ? <Text className={`text-lg ${text}`}>{pair(refundDueLabel, money(receipt.refundDueMinor))}</Text> : null}
      {message ? <Text className={`text-lg ${text}`}>{message}</Text> : null}
    </View>
  </View>;
}
