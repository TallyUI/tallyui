/**
 * The Sales room's cards over unit 10's figures. Port of WCPOS v2 `screens/main/reports/cards/`
 * (`card.tsx`, `primitives.tsx`, `orders.tsx`, `payments.tsx`, `where-sold.tsx`, `top-products.tsx`,
 * `categories.tsx`, `brands.tsx`, `cashiers.tsx`, `taxes.tsx`, `refunds.tsx`); copy is v2's English (`core.json`). An unknown
 * figure (margin with no costed line, kept share of no sales) shows `—`, never 0.
 * Where sold shows v2's channel view only; Brands follows Categories (net, lines with no brand left out).
 */
import type { JSX, ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFormatMoney } from '@tallyui/core';
import type { GroupRow, PaymentRow, SalesFigures, TaxRow, WhereSoldRow } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { Card } from '../ui/card';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';

export type SalesCardId = 'orders' | 'payments' | 'where-sold' | 'products' | 'categories' | 'brands' | 'cashiers' | 'taxes' | 'refunds';
export interface SalesCardsProps {
  figures: SalesFigures;
  currency: string;
  /** Opens the card's panel. */
  onOpenCard?: (card: SalesCardId) => void;
  /** A cashier id's display name (the Sales room passes its cashier filter's labels); unknown or absent ids show "Unknown", as v2. */
  cashierName?: (id: string) => string | undefined;
  /** Cards to leave out, e.g. one the backend's report cannot fill; the rest keep their order. Default: all nine, except that Brands shows only when some line has a brand or a cost. */
  hide?: SalesCardId[];
  /** The host left out every order of the period (SalesCardPanel's Orders checklist): the Orders card reads "Every order is left out" while it counts none. */
  allLeftOut?: boolean;
}

const SWATCHES = ['bg-primary', 'bg-info', 'bg-success', 'bg-warning', 'bg-destructive'];
const OTHER_SWATCH = 'bg-muted-foreground';
const LEGEND_ROWS = 5;
const TOP_PRODUCTS = 4;
export const UNKNOWN = '—';
export const percent = (fraction: number) => `${(fraction * 100).toFixed(1)}%`;
// The row names the cards and the detail panel (card-panel.tsx) share.
export const paymentLabel = (row: PaymentRow) =>
  row.label || (row.method === 'unpaid' ? 'Unpaid' : row.method === 'unknown' ? 'Unknown' : row.method);
export const productLabel = (row: GroupRow) => row.name || 'Unknown';
export const categoryLabel = (row: GroupRow) => (row.key === '' ? 'Uncategorised' : row.name);
export const channelLabel = (row: WhereSoldRow) => (row.key === 'store' ? 'In store' : 'Online');
export const taxLabel = (row: TaxRow) => row.label || 'Tax';
/** "1 order" / "N orders" for legend notes and panel status lines (v2 reports.n_orders_note_one / _other). */
export const ordersNote = (count: number) => `${count} ${count === 1 ? 'order' : 'orders'}`;

interface Share { label: string; value: number; text: string; note?: string; swatch: string }

function ReportCard({ id, name, figure, onOpen, children }: {
  id: SalesCardId; name: string; figure: string; onOpen?: (card: SalesCardId) => void; children: ReactNode;
}): JSX.Element {
  const label = <Text className="text-sm text-muted-foreground">{name}</Text>;
  const value = <Text testID={`card-${id}-figure`} className="text-lg font-semibold text-foreground">{figure}</Text>;
  return (
    <Card testID={`card-${id}`} className="min-w-72 flex-1 gap-3 p-4">
      {onOpen ? (
        // v2 card.tsx: a 44 pt head that dims on press, the chevron after the figure.
        <Pressable testID={`card-${id}-open`} accessibilityRole="button" accessibilityLabel={name} onPress={() => onOpen(id)}
          className="min-h-11 flex-row items-center justify-between gap-2 active:opacity-70">
          {label}
          <View className="flex-row items-center gap-1">
            {value}
            <ChevronRightIcon testID={`card-${id}-chevron`} size={16} className="text-muted-foreground" />
          </View>
        </Pressable>
      ) : (
        <View className="flex-row items-baseline justify-between gap-2">{label}{value}</View>
      )}
      {children}
    </Card>
  );
}

const Empty = ({ testID, children }: { testID: string; children: string }) => (
  <Text testID={testID} className="text-sm text-muted-foreground">{children}</Text>
);

function StatGrid({ stats }: { stats: { label: string; value: string; testID?: string }[] }): JSX.Element {
  return (
    <View className="flex-row flex-wrap gap-y-2">
      {stats.map((stat) => (
        <View key={stat.label} className="basis-1/3 gap-0.5">
          <Text className="text-xs text-muted-foreground">{stat.label}</Text>
          <Text testID={stat.testID} className="text-sm font-medium text-foreground">{stat.value}</Text>
        </View>
      ))}
    </View>
  );
}

function ProportionalBar({ shares }: { shares: Share[] }): JSX.Element {
  const positive = shares.filter((share) => share.value > 0);
  return (
    <View className="h-2 flex-row gap-0.5 overflow-hidden rounded-md">
      {positive.length ? positive.map((share, i) => (
        <View key={i} className={share.swatch} style={{ flex: share.value }} />
      )) : <View className="flex-1 bg-muted" />}
    </View>
  );
}

function Legend({ shares, testID }: { shares: Share[]; testID?: string }): JSX.Element {
  return (
    <View className="gap-1.5">
      {shares.map((share, i) => (
        <View key={i} testID={testID ? `${testID}-${i}` : undefined} className="flex-row items-center gap-2">
          <View className={cn('h-2.5 w-2.5 rounded-sm', share.swatch)} />
          <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>{share.label}</Text>
          {share.note && <Text className="text-xs text-muted-foreground">{share.note}</Text>}
          <Text className="text-sm font-medium text-foreground">{share.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** The first rows with their own swatch, the rest folded into Other. */
function shares<T>(rows: T[], toShare: (row: T) => Omit<Share, 'swatch'>, otherText: (total: number) => string): Share[] {
  const head = rows.slice(0, LEGEND_ROWS).map((row, i) => ({ ...toShare(row), swatch: SWATCHES[i % SWATCHES.length] }));
  const rest = rows.slice(LEGEND_ROWS);
  if (!rest.length) return head;
  const total = rest.reduce((sum, row) => sum + toShare(row).value, 0);
  return [...head, { label: 'Other', value: total, text: otherText(total), swatch: OTHER_SWATCH }];
}

export function SalesCards({ figures, currency, onOpenCard, cashierName, hide, allLeftOut }: SalesCardsProps): JSX.Element {
  const formatMoney = useFormatMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const { totals, payments, whereSold, products, categories, brands, cashiers, taxes, refunds } = figures;
  const { margin } = totals;
  const productNet = products.reduce((sum, row) => sum + row.netMinor, 0);
  const categoryNet = categories.reduce((sum, row) => sum + row.netMinor, 0);
  const brandNet = brands.reduce((sum, row) => sum + row.netMinor, 0);
  const paymentShares = shares(payments.rows, (row) => ({
    label: paymentLabel(row), value: row.amountMinor, text: money(row.amountMinor), note: ordersNote(row.orders),
  }), money);
  const whereSoldShares = shares(whereSold.channel, (row) => ({
    label: channelLabel(row), value: row.amountMinor, text: money(row.amountMinor), note: ordersNote(row.orders),
  }), money);
  const categoryShares = shares(categories, (row) => ({
    label: categoryLabel(row), value: row.netMinor, text: money(row.netMinor), note: `${row.quantity} sold`,
  }), money);
  const brandShares = shares(brands, (row) => ({
    label: row.name || 'Unknown', value: row.netMinor, text: money(row.netMinor), note: `${row.quantity} sold`,
  }), money);
  const cashierShares = shares(cashiers, (row) => ({
    label: (row.key && cashierName?.(row.key)) || 'Unknown', value: row.amountMinor, text: money(row.amountMinor), note: ordersNote(row.orders),
  }), money);
  const taxShares = shares(taxes, (row) => ({
    label: taxLabel(row), value: row.taxMinor, text: money(row.taxMinor),
    note: row.netMinor === null ? undefined : `on ${money(row.netMinor)}`,
  }), money);
  const card = { onOpen: onOpenCard };
  const shows = (id: SalesCardId) => !hide?.includes(id);
  // Some line carries a cost (marginOf adds only costed lines to these). A store that labels products by brand, or enters costs, expects the Brands card; a store with neither sees no empty card (v2 cards/index.tsx; front desk Q-D, 1 Dec).
  const costed = margin.costMinor !== 0 || margin.costedNetMinor !== 0;
  const showsBrands = shows('brands') && (brands.length > 0 || costed);

  return (
    <View testID="sales-cards" className="flex-row flex-wrap gap-4">
      {shows('orders') && (<ReportCard id="orders" name="Orders" figure={String(totals.orderCount)} {...card}>
        {totals.orderCount === 0 ? <Empty testID="card-orders-empty">{allLeftOut ? 'Every order is left out' : 'No orders in this period'}</Empty> : (
          <View className="gap-2">
            <StatGrid stats={[
              { label: 'Average order', value: money(totals.averageMinor) },
              { label: 'Median', value: totals.medianMinor === undefined ? UNKNOWN : money(totals.medianMinor), testID: 'card-orders-median' },
              { label: 'Largest', value: totals.largestMinor == null ? UNKNOWN : money(totals.largestMinor), testID: 'card-orders-largest' },
              { label: 'Items Sold', value: String(totals.items) },
              { label: 'Items per order', value: (totals.items / totals.orderCount).toFixed(1) },
              { label: 'Discounts', value: money(totals.discountMinor) },
              { label: 'Margin %', value: margin.marginPct === null ? UNKNOWN : percent(margin.marginPct), testID: 'card-orders-margin' },
            ]} />
            {margin.missingLines > 0 && (
              <Text testID="card-orders-cost-missing" className="text-xs text-muted-foreground">
                {`Cost missing on ${margin.missingQuantity} of ${totals.items} items`}
              </Text>
            )}
          </View>
        )}
      </ReportCard>)}
      {shows('payments') && (<ReportCard id="payments" name="Payments" figure={money(totals.grossMinor)} {...card}>
        {payments.rows.length === 0 ? <Empty testID="card-payments-empty">No payments in this period</Empty> : (
          <><ProportionalBar shares={paymentShares} /><Legend testID="card-payments-legend" shares={paymentShares} /></>
        )}
      </ReportCard>)}
      {shows('where-sold') && (<ReportCard id="where-sold" name="Where sold" figure={money(totals.grossMinor)} {...card}>
        {whereSold.channel.length === 0 ? <Empty testID="card-where-sold-empty">No sales in this period</Empty> : (
          <><ProportionalBar shares={whereSoldShares} /><Legend testID="card-where-sold-legend" shares={whereSoldShares} /></>
        )}
      </ReportCard>)}
      {shows('products') && (<ReportCard id="products" name="Top products" figure={String(totals.items)} {...card}>
        {products.length === 0 ? <Empty testID="card-products-empty">No sales in this period</Empty> : (
          <View className="gap-2">
            {products.slice(0, TOP_PRODUCTS).map((row) => {
              const share = productNet > 0 ? Math.min(1, Math.max(0, row.netMinor / productNet)) : 0;
              return (
                <View key={row.key} className="gap-1">
                  <View className="flex-row justify-between gap-2">
                    <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>{productLabel(row)}</Text>
                    <Text className="text-sm font-medium text-foreground">{money(row.netMinor)}</Text>
                  </View>
                  <View className="h-1.5 overflow-hidden rounded-md bg-muted">
                    <View className="h-full bg-primary" style={{ width: `${share * 100}%` }} />
                  </View>
                  <Text className="text-xs text-muted-foreground">{`${percent(share)} · ${row.quantity} sold`}</Text>
                </View>
              );
            })}
          </View>
        )}
      </ReportCard>)}
      {shows('categories') && (<ReportCard id="categories" name="Categories" figure={money(categoryNet)} {...card}>
        {categories.length === 0 ? <Empty testID="card-categories-empty">No sales in this period</Empty> : (
          <><ProportionalBar shares={categoryShares} /><Legend shares={categoryShares} /></>
        )}
      </ReportCard>)}
      {showsBrands && (<ReportCard id="brands" name="Brands" figure={money(brandNet)} {...card}>
        {brands.length === 0 ? <Empty testID="card-brands-empty">No brands on these products</Empty> : (
          <><ProportionalBar shares={brandShares} /><Legend testID="card-brands-legend" shares={brandShares} /></>
        )}
      </ReportCard>)}
      {shows('cashiers') && (<ReportCard id="cashiers" name="Cashiers" figure={String(cashiers.length)} {...card}>
        {cashiers.length === 0 ? <Empty testID="card-cashiers-empty">No sales in this period</Empty> : (
          <><ProportionalBar shares={cashierShares} /><Legend testID="card-cashiers-legend" shares={cashierShares} /></>
        )}
      </ReportCard>)}
      {shows('taxes') && (<ReportCard id="taxes" name="Taxes" figure={money(totals.taxMinor)} {...card}>
        {taxes.length === 0 ? <Empty testID="card-taxes-empty">None in this period</Empty> : (
          <>
            <ProportionalBar shares={taxShares} /><Legend shares={taxShares} />
            <StatGrid stats={[
              { label: 'Net', value: money(totals.netMinor) },
              { label: 'Tax', value: money(totals.taxMinor) },
              ...(totals.roundingMinor !== 0 ? [{ label: 'Rounding', value: money(totals.roundingMinor) }] : []),
              { label: 'Gross', value: money(totals.grossMinor) },
            ]} />
          </>
        )}
      </ReportCard>)}
      {shows('refunds') && (<ReportCard id="refunds" name="Refunds" figure={money(refunds.amountMinor)} {...card}>
        {refunds.count === 0 ? <Empty testID="card-refunds-none">None in this period</Empty> : (
          <StatGrid stats={[
            { label: 'Refunded', value: money(refunds.amountMinor) },
            { label: 'Orders', value: `${refunds.orders} of ${totals.orderCount}` },
            { label: 'Kept', testID: 'card-refunds-kept',
              value: totals.grossMinor === 0 ? UNKNOWN : percent((totals.grossMinor - refunds.amountMinor) / totals.grossMinor) },
          ]} />
        )}
      </ReportCard>)}
    </View>
  );
}
