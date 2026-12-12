import { ScrollView, View } from 'react-native';
import type { ReportTable } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Checkbox } from '../ui/checkbox';
import { Text } from '../ui/text';

export function OrdersChecklist({ rows, leftOut, excluded, onLeftOutChange }: {
  rows: ReportTable['rows'];
  leftOut?: ReadonlySet<string>;
  excluded: number;
  onLeftOutChange?: (ids: ReadonlySet<string>) => void;
}) {
  const t = useT();
  const toggle = (ids: string[], include: boolean) => {
    const next = new Set(leftOut);
    for (const id of ids) {
      if (include) next.delete(id);
      else next.add(id);
    }
    onLeftOutChange?.(next);
  };
  return (
    <ScrollView testID="orders-list" className="flex-1">
      <View className="min-h-12 flex-row items-center gap-3 border-b py-2">
        <Checkbox testID="orders-panel-tick-all" accessibilityLabel={t('orders_checklist.toggle_all')} className="size-5"
          checked={rows.length > 0 && excluded === 0} indeterminate={excluded > 0 && excluded < rows.length}
          disabled={rows.length === 0} onCheckedChange={(include) => toggle(rows.map(({ key }) => String(key)), include)} />
        <Text className="flex-1 font-semibold">{t('orders_checklist.all_orders')}</Text>
        {excluded > 0 && <Text className="text-muted-foreground">{t('orders_checklist.left_out', { count: excluded })}</Text>}
      </View>
      {rows.slice(0, 60).map(({ key, cells: [number, time, cashier, paidBy, total] }) => {
        const id = String(key);
        const checked = !leftOut?.has(id);
        return (
          <View key={id} testID={`orders-panel-row-${id}`} className={cn('min-h-12 flex-row items-center gap-3 border-b py-2', !checked && 'opacity-50')}>
            <Checkbox testID={`orders-panel-tick-${id}`} accessibilityLabel={t('orders_checklist.include_order', { number: number.replace(/^#/, '') })}
              className="size-5" checked={checked} onCheckedChange={(include) => toggle([id], include)} />
            <View className="min-w-0 flex-1">
              <Text className="font-semibold" numberOfLines={1}>{number}</Text>
              <Text className="text-muted-foreground">{t('orders_checklist.time_cashier', { time, cashier })}</Text>
            </View>
            <View className="shrink items-end">
              <Text className="tabular-nums">{total}</Text>
              <Text className="text-muted-foreground">{paidBy}</Text>
            </View>
          </View>
        );
      })}
      {rows.length === 0 && <Text testID="orders-panel-empty" className="py-3">{t('orders_checklist.none')}</Text>}
      {rows.length > 60 && <Text testID="orders-panel-more" className="py-3 text-muted-foreground">{t('orders_checklist.more', { count: rows.length - 60 })}</Text>}
    </ScrollView>
  );
}
