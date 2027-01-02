/**
 * The Sales room's cards over unit 10's figures. Port of WCPOS v2 `screens/main/reports/cards/`
 * (`card.tsx`, `primitives.tsx`, `orders.tsx`, `payments.tsx`, `where-sold.tsx`, `top-products.tsx`,
 * `categories.tsx`, `brands.tsx`, `cashiers.tsx`, `taxes.tsx`, `refunds.tsx`); copy is v2's English (`core.json`). An unknown
 * figure (margin with no costed line, kept share of no sales) shows `—`, never 0.
 * Where sold draws v2's donut ring (`donut.tsx`) for channels only. Brands follows Categories (net, lines with no brand left out).
 */
import { useState, type JSX, type ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { useFormatMoney, useFormatWholeMoney } from '@tallyui/core';
import type { GroupRow, PaymentRow, SalesFigures, TaxRow, WhereSoldRow } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { useRowChevronSize } from '../scale/sort-icon-size';
import { Card } from '../ui/card';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { DonutRing } from './donut';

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

// v2 reports/cards/donut.tsx:103 uses c5 for Other. taxes.tsx:10 cycles through c1..c5 for every rate.
const SWATCHES = ['bg-c1', 'bg-c2', 'bg-c3', 'bg-c4', 'bg-c5'];
const LEGEND_ROWS = 5;
const TOP_PRODUCTS = 4;
// v2 reports/cards/index.tsx:37-95: the card section measures its own width; 3 columns from 1000 px, 2 from 600 px, else 1.
const THREE_COLUMNS_MIN_WIDTH = 1000;
const TWO_COLUMNS_MIN_WIDTH = 600;
function columnsFor(width: number): 1 | 2 | 3 {
  return width >= THREE_COLUMNS_MIN_WIDTH ? 3 : width >= TWO_COLUMNS_MIN_WIDTH ? 2 : 1;
}
export const UNKNOWN = '—';
export const percent = (fraction: number) => `${(fraction * 100).toFixed(1)}%`;
type T = ReturnType<typeof useT>;
// The row names the cards and the detail panel (card-panel.tsx) share.
export const paymentLabel = (row: PaymentRow, t: T) =>
  row.label || (row.method === 'unpaid' ? t('sales_cards.unpaid') : row.method === 'unknown' ? t('sales_cards.unknown') : row.method);
export const productLabel = (row: GroupRow, t: T) => row.name || t('sales_cards.unknown');
export const categoryLabel = (row: GroupRow, t: T) => (row.key === '' ? t('sales_cards.uncategorised') : row.name);
export const channelLabel = (row: WhereSoldRow, t: T) => (row.key === 'store' ? t('sales_cards.in_store') : t('sales_cards.online'));
export const taxLabel = (row: TaxRow, t: T) => row.label || t('sales_cards.tax_fallback');
/** "1 order" / "N orders" for legend notes and panel status lines (v2 reports.n_orders_note_one / _other). */
export const ordersNote = (count: number, t: T) => t('sales_cards.orders_count', { count });

interface Share { label: string; value: number; text: string; note?: string; swatch: string }

function ReportCard({ id, name, figure, onOpen, children }: {
  id: SalesCardId; name: string; figure: string; onOpen?: (card: SalesCardId) => void; children: ReactNode;
}): JSX.Element {
  const rowChevronSize = useRowChevronSize();
  const label = <Text className="text-base text-muted-foreground">{name}</Text>;
  const value = <Text testID={`card-${id}-figure`} className="text-base font-semibold text-foreground tabular-nums">{figure}</Text>;
  return (
    <Card testID={`card-${id}`} className="flex-1 gap-3 p-4">
      {onOpen ? (
        // v2 card.tsx: a 44 pt head that dims on press, the chevron after the figure.
        <Pressable testID={`card-${id}-open`} accessibilityRole="button" accessibilityLabel={name} onPress={() => onOpen(id)}
          className="min-h-11 flex-row items-center justify-between gap-2 active:opacity-70">
          {label}
          <View className="flex-row items-center gap-1">
            {value}
            <ChevronRightIcon testID={`card-${id}-chevron`} size={rowChevronSize} className="text-muted-foreground" />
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
    <View className="flex-row flex-wrap gap-y-3">
      {stats.map((stat) => (
        <View key={stat.label} className="basis-1/3 gap-1 pr-2">
          <Text className="text-sm text-muted-foreground">{stat.label}</Text>
          <Text testID={stat.testID} className="text-base text-foreground tabular-nums">{stat.value}</Text>
        </View>
      ))}
    </View>
  );
}

function ProportionalBar({ shares, testID }: { shares: Share[]; testID?: string }): JSX.Element {
  const hasPositive = shares.some((share) => share.value > 0);
  return (
    <View testID={testID} className="h-2 flex-row gap-0.5 overflow-hidden rounded-md">
      {hasPositive ? shares.map((share, i) => share.value <= 0 ? null : (
        <View key={i} testID={testID ? `${testID}-${i}` : undefined} className={share.swatch} style={{ flex: share.value }} />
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
function shares<T>(rows: T[], toShare: (row: T) => Omit<Share, 'swatch'>, otherText: (total: number) => string, otherLabel: string): Share[] {
  const head = rows.slice(0, LEGEND_ROWS).map((row, i) => ({ ...toShare(row), swatch: SWATCHES[i % SWATCHES.length] }));
  const rest = rows.slice(LEGEND_ROWS);
  if (!rest.length) return head;
  const total = rest.reduce((sum, row) => sum + toShare(row).value, 0);
  return [...head, { label: otherLabel, value: total, text: otherText(total), swatch: SWATCHES[SWATCHES.length - 1] }];
}

export function SalesCards({ figures, currency, onOpenCard, cashierName, hide, allLeftOut }: SalesCardsProps): JSX.Element {
  const t = useT();
  const windowWidth = useWindowDimensions().width;
  const [width, setWidth] = useState<number | null>(null);
  const formatMoney = useFormatMoney();
  const formatWholeMoney = useFormatWholeMoney();
  const money = (minor: number) => formatMoney({ amount: minor, currency }) ?? '';
  const { totals, payments, whereSold, products, categories, brands, cashiers, taxes, refunds } = figures;
  const onSales = totals.refundBasis === 'embedded';
  const refundAmount = onSales ? totals.embeddedRefundsMinor : refunds.amountMinor;
  const refundOrders = onSales ? refunds.embedded?.orders : refunds.orders;
  const noRefunds = refundAmount === 0 && !totals.uncountedRefunds
    && !totals.unscopedRefunds && !totals.unreadableRefundOrders
    && (onSales ? !refunds.embedded?.rows.length : refunds.count === 0 && !refunds.rows?.length);
  const { margin } = totals;
  const productNet = products.reduce((sum, row) => sum + row.netMinor, 0);
  const categoryNet = categories.reduce((sum, row) => sum + row.netMinor, 0);
  const brandNet = brands.reduce((sum, row) => sum + row.netMinor, 0);
  const otherLabel = t('sales_cards.other');
  const paymentShares = shares(payments.rows, (row) => ({
    label: paymentLabel(row, t), value: row.amountMinor, text: money(row.amountMinor), note: ordersNote(row.orders, t),
  }), money, otherLabel);
  const whereSoldGross = Math.max(totals.grossMinor, whereSold.channel.reduce((sum, row) => sum + row.amountMinor, 0));
  const whereSoldShares = shares(whereSold.channel, (row) => ({
    label: channelLabel(row, t), value: row.amountMinor, text: money(row.amountMinor), note: ordersNote(row.orders, t),
  }), money, otherLabel);
  const categoryShares = shares(categories, (row) => ({
    label: categoryLabel(row, t), value: row.netMinor, text: money(row.netMinor), note: t('sales_cards.sold', { count: row.quantity }),
  }), money, otherLabel);
  const brandShares = shares(brands, (row) => ({
    label: row.name || t('sales_cards.unknown'), value: row.netMinor, text: money(row.netMinor), note: t('sales_cards.sold', { count: row.quantity }),
  }), money, otherLabel);
  const cashierShares = shares(cashiers, (row) => ({
    label: (row.key && cashierName?.(row.key)) || t('sales_cards.unknown'), value: row.amountMinor, text: money(row.amountMinor), note: ordersNote(row.orders, t),
  }), money, otherLabel);
  const taxShares = taxes.map((row, i) => ({
    label: taxLabel(row, t), value: row.taxMinor, text: money(row.taxMinor),
    note: row.netMinor === null ? undefined : t('sales_cards.on_net', { amount: money(row.netMinor) }),
    swatch: SWATCHES[i % SWATCHES.length],
  }));
  const card = { onOpen: onOpenCard };
  const shows = (id: SalesCardId) => !hide?.includes(id);
  // Some line carries a cost (marginOf adds only costed lines to these). A store that labels products by brand, or enters costs, expects the Brands card; a store with neither sees no empty card (v2 cards/index.tsx; front desk Q-D, 1 Dec).
  const costed = margin.costMinor !== 0 || margin.costedNetMinor !== 0;
  const showsBrands = shows('brands') && (brands.length > 0 || costed);

  const visible = [
      shows('orders') && (<ReportCard key="card-orders" id="orders" name={t('sales_cards.card_orders')} figure={String(totals.orderCount)} {...card}>
        {totals.orderCount === 0 ? <Empty testID="card-orders-empty">{allLeftOut ? t('sales_cards.every_order_left_out') : t('sales_cards.no_orders')}</Empty> : (
          <View className="gap-2">
            <StatGrid stats={[
              { label: t('sales_cards.average_order'), value: money(totals.averageMinor) },
              { label: t('sales_cards.median'), value: totals.medianMinor === undefined ? UNKNOWN : money(totals.medianMinor), testID: 'card-orders-median' },
              { label: t('sales_cards.largest'), value: totals.largestMinor == null ? UNKNOWN : money(totals.largestMinor), testID: 'card-orders-largest' },
              { label: t('sales_cards.items_sold'), value: String(totals.items) },
              { label: t('sales_cards.items_per_order'), value: (totals.items / totals.orderCount).toFixed(1) },
              { label: t('sales_cards.discounts'), value: money(totals.discountMinor) },
              { label: t('sales_cards.margin_pct'), value: margin.marginPct === null ? UNKNOWN : percent(margin.marginPct), testID: 'card-orders-margin' },
            ]} />
            {margin.missingLines > 0 && (
              <Text testID="card-orders-cost-missing" className="text-xs text-muted-foreground">
                {t('sales_cards.cost_missing', { missing: margin.missingQuantity, count: totals.items })}
              </Text>
            )}
          </View>
        )}
      </ReportCard>),
      shows('payments') && (<ReportCard key="card-payments" id="payments" name={t('sales_cards.card_payments')} figure={money(totals.grossMinor)} {...card}>
        {payments.rows.length === 0 ? <Empty testID="card-payments-empty">{t('sales_cards.no_payments')}</Empty> : (
          <><ProportionalBar testID="card-payments-bar" shares={paymentShares} /><Legend testID="card-payments-legend" shares={paymentShares} /></>
        )}
      </ReportCard>),
      shows('where-sold') && (<ReportCard key="card-where-sold" id="where-sold" name={t('sales_cards.card_where_sold')} figure={money(whereSoldGross)} {...card}>
        {whereSold.channel.length === 0 ? <Empty testID="card-where-sold-empty">{t('sales_cards.no_sales')}</Empty> : (
          <DonutRing testID="card-where-sold-ring"
            parts={whereSoldShares.map(({ value }, i) => ({ key: i < LEGEND_ROWS ? whereSold.channel[i].key : '__other', value }))}
            total={whereSoldGross}
            centre={{ figure: formatWholeMoney({ amount: whereSoldGross, currency }) ?? '', label: t('sales_cards.channels_count', { count: whereSold.channel.length }) }}>
            <Legend testID="card-where-sold-legend" shares={whereSoldShares} />
          </DonutRing>
        )}
      </ReportCard>),
      shows('products') && (<ReportCard key="card-products" id="products" name={t('sales_cards.card_products')} figure={String(totals.items)} {...card}>
        {products.length === 0 ? <Empty testID="card-products-empty">{t('sales_cards.no_sales')}</Empty> : (
          <View className="gap-2">
            {products.slice(0, TOP_PRODUCTS).map((row) => {
              const share = productNet > 0 ? Math.min(1, Math.max(0, row.netMinor / productNet)) : 0;
              return (
                <View key={row.key} className="gap-1">
                  <View className="flex-row justify-between gap-2">
                    <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>{productLabel(row, t)}</Text>
                    <Text className="text-sm font-medium text-foreground">{money(row.netMinor)}</Text>
                  </View>
                  <View className="h-1.5 overflow-hidden rounded-md bg-muted">
                    <View className="h-full bg-primary" style={{ width: `${share * 100}%` }} />
                  </View>
                  <Text className="text-xs text-muted-foreground">{t('sales_cards.share_sold', { share: percent(share), sold: t('sales_cards.sold', { count: row.quantity }) })}</Text>
                </View>
              );
            })}
          </View>
        )}
      </ReportCard>),
      shows('categories') && (<ReportCard key="card-categories" id="categories" name={t('sales_cards.card_categories')} figure={money(categoryNet)} {...card}>
        {categories.length === 0 ? <Empty testID="card-categories-empty">{t('sales_cards.no_sales')}</Empty> : (
          <><ProportionalBar testID="card-categories-bar" shares={categoryShares} /><Legend testID="card-categories-legend" shares={categoryShares} /></>
        )}
      </ReportCard>),
      showsBrands && (<ReportCard key="card-brands" id="brands" name={t('sales_cards.card_brands')} figure={money(brandNet)} {...card}>
        {brands.length === 0 ? <Empty testID="card-brands-empty">{t('sales_cards.no_brands')}</Empty> : (
          <><ProportionalBar testID="card-brands-bar" shares={brandShares} /><Legend testID="card-brands-legend" shares={brandShares} /></>
        )}
      </ReportCard>),
      shows('cashiers') && (<ReportCard key="card-cashiers" id="cashiers" name={t('sales_cards.card_cashiers')} figure={String(cashiers.length)} {...card}>
        {cashiers.length === 0 ? <Empty testID="card-cashiers-empty">{t('sales_cards.no_sales')}</Empty> : (
          <><ProportionalBar testID="card-cashiers-bar" shares={cashierShares} /><Legend testID="card-cashiers-legend" shares={cashierShares} /></>
        )}
      </ReportCard>),
      shows('taxes') && (<ReportCard key="card-taxes" id="taxes" name={t('sales_cards.card_taxes')} figure={money(totals.taxMinor)} {...card}>
        {taxes.length === 0 ? <Empty testID="card-taxes-empty">{t('sales_cards.none_in_period')}</Empty> : (
          <>
            <ProportionalBar testID="card-taxes-bar" shares={taxShares} /><Legend testID="card-taxes-legend" shares={taxShares} />
            <StatGrid stats={[
              { label: t('sales_cards.net'), value: money(totals.netMinor) },
              { label: t('sales_cards.tax'), value: money(totals.taxMinor) },
              ...(totals.roundingMinor !== 0 ? [{ label: t('sales_cards.rounding'), value: money(totals.roundingMinor) }] : []),
              { label: t('sales_cards.gross'), value: money(totals.grossMinor) },
            ]} />
          </>
        )}
      </ReportCard>),
      shows('refunds') && (<ReportCard key="card-refunds" id="refunds" name={t('sales_cards.card_refunds')} figure={money(refundAmount)} {...card}>
        {noRefunds ? <Empty testID="card-refunds-none">{t(onSales ? 'sales_cards.no_refunds_on_sales' : 'sales_cards.none_in_period')}</Empty> : (
          <StatGrid stats={[
            { label: t('sales_cards.refunded'), value: money(refundAmount) },
            { label: t('sales_cards.card_orders'), value: refundOrders === undefined ? UNKNOWN
              : t('sales_cards.refund_orders', { orders: refundOrders, total: totals.orderCount }) },
            { label: t('sales_cards.kept'), testID: 'card-refunds-kept',
              value: totals.grossMinor === 0 ? UNKNOWN : percent((totals.grossMinor - refundAmount) / totals.grossMinor) },
          ]} />
        )}
        {onSales && !noRefunds && <Text testID="card-refunds-basis" className="text-xs text-muted-foreground">
          {t('sales_cards.refunds_on_sales')}</Text>}
        {!!totals.uncountedRefunds && (
          <Text testID="card-refunds-uncounted" className="text-xs text-muted-foreground">
            {t('sales_cards.refunds_uncounted', { count: totals.uncountedRefunds })}
          </Text>
        )}
        {!!totals.unscopedRefunds && (
          <Text testID="card-refunds-unscoped" className="text-xs text-muted-foreground">
            {t('sales_cards.refunds_unscoped', { count: totals.unscopedRefunds })}
          </Text>
        )}
        {!!totals.unreadableRefundOrders && (
          <Text testID="card-refunds-orders-unreadable" className="text-xs text-muted-foreground">
            {t('sales_cards.refund_orders_unreadable', { count: totals.unreadableRefundOrders })}
          </Text>
        )}
      </ReportCard>),
  ].filter((element): element is JSX.Element => !!element);
  // v2's fixed cells: a short last row keeps empty cells, so its cards stay one column wide.
  const columns = columnsFor(width ?? windowWidth);
  return (
    <View testID="sales-cards" className="gap-4" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {Array.from({ length: Math.ceil(visible.length / columns) }, (_, row) => (
        <View key={row} testID={`sales-cards-row-${row}`} className="flex-row gap-4">
          {/* Key cells by card so column changes never hand one card's node to another. Key empty cells by position. */}
          {Array.from({ length: columns }, (_, cell) => {
            const item = visible[row * columns + cell];
            return <View key={item?.key ?? `empty-${cell}`} testID={`sales-cards-cell-${row}-${cell}`} className="min-w-0 flex-1">{item}</View>;
          })}
        </View>
      ))}
    </View>
  );
}
