import { useEffect, type ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { PaymentMethodDescriptor } from '@tallyui/core';
import { buildReceiptData, changeLeftMinor, isCarriedCouponLabel, noteDelivery, type ReceiptData, type SentOrder } from '@tallyui/pos';
import type { PosOrder } from '@tallyui/pos';
import { injectPrintStyle } from './print-style';
import { discountLabel } from './discount-form';
import { orderReference } from './order-reference';
import { useIntlLocale, useT } from '../i18n';
import { draws } from '../lib/draws';

// A little over the average character width in a 14 px amount. An underestimate shifts a column by a few pixels, but nowrap keeps the number whole.
const FIGURE_PX = 8.5;
const defaultFormatDate = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

type ReceiptProps = {
  taxLabel?: (ratePpm: number) => string; topInset?: number; formatDate?: (iso: string) => string;
  /** Show the quantity and unit price below the name (default), or use Item, Qty and Total columns. */
  itemLayout?: 'stacked' | 'columns';
  /** Prints after the Change row and above the on-screen buttons (e.g. an app's register/software block). */
  footerSlot?: ReactNode;
  /** The second button's text; default the catalogue's `pos_checkout.new_sale` (`New sale` in English). */
  doneLabel?: string;
  /** The app's own record that this receipt was printed; Print reads 'Print again' (as `ReceiptSheet`, v2's `printedTo`). Ignored when `actions` replaces the buttons. */
  printed?: boolean;
} & ({
  order: SentOrder; store: { name: string; address?: string }; cashier: string; registerId: string;
  /** The register's name, printed as the catalogue's `receipt.register_line` (`Register: <name>` in English); the id is never printed. */
  registerName?: string;
  /** The finalized order (useSale's receipt stage has it). With it the receipt prints its reference and time, the
   * same as Orders; without it (a preview before finalize) the sale id is marked as a draft. */
  posOrder?: PosOrder;
  /** uvp: the till's payment methods, so a refund owed names its method. */
  paymentMethods?: readonly PaymentMethodDescriptor[];
  /** The store has not confirmed this sale yet (an offline tender still to send): the receipt leads with v2's "Awaiting store · not yet confirmed" on screen and on paper. */
  awaitingStore?: boolean;
  receipt?: never;
} | {
  /** A prebuilt receipt, e.g. a reprint from `buildReceiptDataFromPosOrder`/`buildReceiptDataFromStoreOrder` (ADR-081). */
  receipt: ReceiptData;
  /** With it the receipt prints its reference, the same as Orders; without it, the receipt's own order number. */
  posOrder?: PosOrder;
  order?: never; store?: never; cashier?: never; registerId?: never; registerName?: never;
  awaitingStore?: never;
}) & ({ newSale: () => void; actions?: undefined } | {
  newSale?: () => void;
  /** Replaces Print receipt and New sale (never printed), e.g. a host footer as in v2's receipt stage; `false` draws no buttons. */
  actions: ReactNode | false;
});

/** `store`/`taxLabel`/`topInset`/`formatDate` replace the app's Medusa settings, hard-coded VAT (default matches
 * TV6a's `Cart`), outbox strip and date util, so `Receipt` stays platform-neutral (ADR-052). */
export function Receipt(props: ReceiptProps) {
  const t = useT();
  const locale = useIntlLocale();
  const formatMoney = useFormatMoney();
  const { posOrder, newSale, topInset = 0, formatDate: formatDateProp, footerSlot, actions, printed = false } = props;
  const formatDate = formatDateProp ?? ((iso: string) => defaultFormatDate(iso, locale));
  const taxLabel = props.taxLabel ?? ((ratePpm: number) => t('pos_cart.tax_rate_label', { rate: ratePpm / 10000 }));
  const doneLabel = props.doneLabel ?? t('pos_checkout.new_sale');
  useEffect(injectPrintStyle, []);
  const order = props.receipt === undefined ? props.order : undefined;
  const receipt = props.receipt === undefined ? buildReceiptData(props.order, {
    storeName: props.store.name, storeAddress: props.store.address, cashier: props.cashier, register: props.registerId,
    registerName: props.registerName,
    ...(props.paymentMethods ? { paymentMethods: props.paymentMethods } : {}),
    ...(props.awaitingStore === true ? { awaitingStore: true } : {}),
  }, posOrder) : props.receipt;
  const money = (amount: number) => formatMoney({ amount, currency: receipt.currency }) ?? '';
  const row = (label: string, amount: string, bold = false, key?: number, testID?: string) => <View key={key} testID={testID} accessibilityLabel={t('receipt.label_value', { label, value: amount })} className="flex-row justify-between gap-4">
    <Text className={`text-foreground ${bold ? 'font-semibold' : ''}`}>{label}</Text>
    <Text className={`text-right text-foreground ${bold ? 'font-semibold' : ''}`}>{amount}</Text>
  </View>;
  const { totals } = receipt;
  const change = changeLeftMinor(receipt);
  const columns = props.itemLayout === 'columns';
  const { fontScale } = useWindowDimensions();
  let longestQty = 0, longestTotal = 0;
  if (columns) for (const line of receipt.lineItems) {
    longestQty = Math.max(longestQty, String(line.quantity).length);
    longestTotal = Math.max(longestTotal, money(line.displayAmountMinor).length);
  }
  const qtyStyle = { minWidth: Math.max(40, Math.ceil(longestQty * FIGURE_PX * fontScale) + 8) };
  const totalStyle = { minWidth: Math.max(112, Math.ceil(longestTotal * FIGURE_PX * fontScale) + 8) };
  const lineDiscountMinor = totals.discountMinor - receipt.orderDiscountMinor;
  const taxRows = totals.taxExempt === true && totals.taxMinor === 0 ? row(t('common.tax_exempt'), money(0)) : totals.taxLines.map((line, index) =>
    row(totals.taxInclusive ? t('receipt.tax_inclusive', { label: taxLabel(line.ratePpm) }) : taxLabel(line.ratePpm), money(line.amountMinor), false, index));
  return <>
    {topInset > 0 ? <View dataSet={{ print: 'hide' }} style={{ height: topInset, flexShrink: 0 }} /> : null}
    <View className="w-full max-w-md self-center gap-3 p-4 bg-card">
    {receipt.awaitingStore === true ? <Text testID="receipt-awaiting-store" className="font-semibold text-foreground">{t('receipt.awaiting_store')}</Text> : null}
    <Text className="text-lg font-semibold text-foreground">{receipt.header.storeName}</Text>
    {receipt.header.storeAddress ? <Text className="text-muted-foreground">{receipt.header.storeAddress}</Text> : null}
    <Text testID="receipt-order" className="text-foreground">{posOrder ? t('receipt.order_ref', { reference: orderReference(posOrder) })
      : order ? t('receipt.order_ref_draft', { reference: receipt.header.orderNumber.slice(-8) }) : t('receipt.order_ref', { reference: receipt.header.orderNumber })}</Text>
    {receipt.fiscal.is_reprint ? <Text testID="receipt-reprint" className="text-foreground">{t('receipt.reprint_number', { number: receipt.fiscal.reprint_count })}</Text> : null}
    <Text className="text-muted-foreground">{formatDate(order ? posOrder?.createdAt ?? receipt.header.date : receipt.header.date)}</Text>
    {order || receipt.header.cashier ? <Text className="text-muted-foreground">{t('receipt.cashier_line', { name: receipt.header.cashier })}</Text> : null}
    {receipt.register.name ? <Text testID="receipt-register" className="text-muted-foreground">{t('receipt.register_line', { name: receipt.register.name })}</Text> : null}
    {receipt.header.customer && <Text className="text-muted-foreground">{t('receipt.customer_line', { name: receipt.header.customer })}</Text>}
    {receipt.header.customerTaxIds?.map((id, index) => <Text key={index} testID="receipt-customer-tax-id" className="text-muted-foreground">{t('receipt.label_value', { label: id.label, value: id.value })}</Text>)}
    {columns && receipt.lineItems.length > 0 ? <View testID="receipt-items-head" className="flex-row flex-wrap border-b border-border">
      <Text className="min-w-0 grow shrink basis-20 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('pos_cart.col_item')}</Text>
      <View className="ml-auto max-w-full shrink-0 flex-row flex-wrap justify-end">
        <Text style={qtyStyle} className="pl-2 web:whitespace-nowrap text-right text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('pos_cart.col_qty')}</Text>
        <Text style={totalStyle} className="pl-2 web:whitespace-nowrap text-right text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('pos_cart.col_total')}</Text>
      </View>
    </View> : null}
    {receipt.lineItems.map((line, index) => {
      const quantityPrice = t('receipt.quantity_price', { quantity: line.quantity, price: money(line.unitPriceMinor) });
      const amount = money(line.displayAmountMinor);
      return <View key={index}>
      {columns ? <View testID={`receipt-item-${index}`} className="flex-row flex-wrap">
        <View className="min-w-0 grow shrink basis-20">
          <Text className="text-foreground">{line.name}</Text>
          {line.quantity !== 1 ? <Text className="text-muted-foreground">{quantityPrice}</Text> : null}
        </View>
        <View className="ml-auto max-w-full shrink-0 flex-row flex-wrap justify-end" accessibilityLabel={t('receipt.label_value', { label: quantityPrice, value: amount })}>
          <Text style={qtyStyle} className="pl-2 web:whitespace-nowrap text-right tabular-nums text-foreground">{line.quantity}</Text>
          <Text style={totalStyle} className="pl-2 web:whitespace-nowrap text-right tabular-nums text-foreground">{amount}</Text>
        </View>
      </View> : <Text className="text-foreground">{line.name}</Text>}
      {Object.entries(line.attributes ?? {}).map(([name, value]) => <Text key={name} className="text-muted-foreground">{t('receipt.label_value', { label: name, value })}</Text>)}
      {/* Before any discount, then the line's own discounts as sub-rows (TallyUI ADR-063); they add up to the subtotal. */}
      {columns ? null : row(quantityPrice, amount)}
      {line.savings ? <>
        <Text className="text-muted-foreground">{t('receipt.label_value', { label: t('products_screen.regular_price'), value: money(line.savings.regularUnitPriceMinor) })}</Text>
        <Text className="text-muted-foreground">{t('receipt.label_value', { label: t('receipt.savings'), value: `−${money(line.savings.savedMinor)}` })}</Text>
      </> : null}
      {/* A row with no cart discount behind it (a carried coupon) prints under its own label. */}
      {line.displayDiscounts.map((discount, i) => <View key={i} className="pl-4">{row((order && !order.lineItems[index].discounts[i]) || (!order && isCarriedCouponLabel(discount.label)) ? discount.label
        : t('receipt.discount_off', { discount: order ? discountLabel(order.lineItems[index].discounts[i], receipt.currency, formatMoney) : discount.label }), `−${money(discount.amountMinor)}`)}</View>)}
      </View>;
    })}
    {/* Each discount appears once in the totals: line discounts are itemised under their lines and summed once here;
        the order discount appears once. order.display's figures (ADR-063; medusapos ADR 0008). */}
    {row(t('common.subtotal'), money(totals.subtotalMinor))}
    {lineDiscountMinor > 0 ? row(t('receipt.line_discounts'), `−${money(lineDiscountMinor)}`) : null}
    {receipt.orderDiscountMinor > 0 ? row(t('pos_cart.order_discount'), `−${money(receipt.orderDiscountMinor)}`) : null}
    {/* Charges are not in the subtotal (order.display): they follow it and its discounts, before tax. */}
    {receipt.fees.map((charge, index) => row(charge.name, money(charge.amountMinor), false, index))}
    {receipt.shipping.map((charge, index) => row(charge.name, money(charge.amountMinor), false, index))}
    {receipt.rounding ? row(receipt.rounding.name, money(receipt.rounding.amountMinor)) : null}
    {taxRows}
    {row(t('common.total'), money(totals.totalMinor), true)}
    {totals.totalSavedMinor ? row(t('receipt.total_saved'), money(totals.totalSavedMinor)) : null}
    {receipt.payments.map((payment, index) => {
      const { tender, reference } = payment;
      const amount = money(tender?.paidMinor ?? payment.amountMinor);
      const value = reference ? t('receipt.amount_reference', { amount, reference }) : amount;
      if (!tender) return row(payment.method === 'cash' ? t('receipt.cash_tendered')
        : order || payment.method === 'external' ? t('pos_cart.card_terminal') : payment.method, value, false, index);
      return <View key={index} className="gap-1">
        {row(t('common.cash'), value)}
        <View className="pl-4">
          {row(t('pos_checkout.tendered'), money(tender.tenderedMinor))}
          {tender.changeMinor > 0 ? row(t('pos_checkout.change'), money(tender.changeMinor)) : null}
        </View>
      </View>;
    })}
    {change > 0 || (order && !receipt.paidBack && !receipt.payments.some((p) => p.tender)) ? row(t('pos_checkout.change'), money(change)) : null}
    {receipt.paidBack ? receipt.paidBack.map((entry, index) => row(entry.kind === 'cash_returned' ? t('customer_display.cash_returned')
      : t('customer_display.refund_owed', { method: entry.methodTitle ?? t('customer_display.refund_owed_method_fallback') }),
      money(entry.amountMinor), false, index, `receipt-paid-back-${index}`)) : receipt.refundDueMinor ? row(t('customer_display.refund_due'), money(receipt.refundDueMinor)) : null}
    {receipt.refundsOwed?.map((entry, index) => row(t('customer_display.refund_owed', {
      method: entry.methodTitle ?? t('customer_display.refund_owed_method_fallback'),
    }), money(entry.amountMinor), false, index))}
    {receipt.refundsUnconfirmedMinor ? row(t('receipt.refund_not_confirmed'), money(receipt.refundsUnconfirmedMinor)) : null}
    {receipt.footer.note ? <View testID="receipt-note" className="gap-1">
      <Text className="text-foreground">{receipt.footer.note}</Text>
      {/* ADR-083 condition 2: for the cashier, so it is not printed. */}
      {receipt.footer.noteNotSent || (posOrder !== undefined && noteDelivery(posOrder) === 'not_sent')
        ? <View dataSet={{ print: 'hide' }}><Text testID="receipt-note-not-sent" className="text-destructive">{t('common.note_not_sent')}</Text></View> : null}
    </View> : null}
    {draws(footerSlot) ? <View testID="receipt-footer" className="mt-3 items-center border-t border-dashed border-border pt-3">{footerSlot}</View> : null}
    {actions === false ? null : <View dataSet={{ print: 'hide' }} className="flex-row gap-4">
      {actions !== undefined ? actions : <>
      <Pressable accessibilityRole="button" onPress={() => { if (typeof window !== 'undefined' && typeof window.print === 'function') window.print(); }} className="rounded-md border border-border bg-card px-4 py-3">
        <Text className="text-center text-foreground">{printed ? t('receipt.print_again') : t('receipt.print_receipt')}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={newSale} className="rounded-md bg-primary px-4 py-3"><Text className="text-center font-semibold text-primary-foreground">{doneLabel}</Text></Pressable>
      </>}
    </View>}
  </View></>;
}
