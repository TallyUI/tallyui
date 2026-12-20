/**
 * The Reports screen's Sales room: filters, hero and cards over one `SalesFigures` result.
 * Port of the WCPOS v2 Sales room layout (`screens/main/reports/`, `LEDGER.md`). It takes the
 * figures and the filter state as props; the screen works the figures out and owns the state.
 */
import type { JSX } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import type { SalesFigures } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Card } from '../ui/card';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { IconButton } from '../ui/icon-button';
import { SalesCards, type SalesCardId } from './cards';
import { WIDE_MIN_WIDTH } from './date-range-menu';
import { SalesFiltersBar, type SalesFiltersBarProps } from './filters-bar';
import { SalesHero } from './hero';
import { MenuChip } from './menu-chip';

export interface SalesRoomProps extends SalesFiltersBarProps {
  figures: SalesFigures;
  currency: string;
  /** Names a cashier id on the Cashiers card; defaults to the cashierOptions label. Pass the same function to SalesCardPanel. Return undefined while names load. */
  cashierName?: (id: string) => string | undefined;
  /** Opens a card's panel. */
  onOpenCard?: (card: SalesCardId) => void;
  /** Forwarded to SalesCards as `hide`. */
  hideCards?: SalesCardId[];
  /** Forwarded to SalesCards. */
  allLeftOut?: boolean;
  /**
   * v2's till strip (`reports/till-strip.tsx`): a full-width card above the filters. Today it draws the unbound state,
   * "No register on this device", with a › that calls `onOpenClosures` when given. A registered till's row will extend
   * this same prop. Omitted: no card.
   */
  tillRow?: { onOpenClosures?: () => void };
  /** v2's scope header: the register choice as a "Store · All registers ⌄" title above the room, and out of the filter row. `storeName` leads the title when given. Omitted: the register stays a chip in the row. */
  scope?: { storeName?: string };
}

export function SalesRoom({ figures, filters, onFiltersChange, currency, cashierName, onOpenCard, hideCards, allLeftOut, tillRow, scope, ...bar }: SalesRoomProps): JSX.Element {
  const t = useT();
  const wide = useWindowDimensions().width >= WIDE_MIN_WIDTH;
  const prefix = bar.testIDPrefix ?? 'sales';
  const registers = [{ value: 'all', label: t('filters_bar.all_registers') }, ...bar.registerOptions];
  const register = filters.registerId ?? 'all';
  const label = registers.find((option) => option.value === register)?.label ?? register;
  // v2's till strip uses the default IconButton, 44 px (size-ctl); ours defaults to 40.
  const closures = tillRow?.onOpenClosures && (
    <IconButton testID="sales-no-register-closures" className="h-11 w-11" accessibilityLabel={t('sales_room.closures')} onPress={tillRow.onOpenClosures}>
      <ChevronRightIcon size={20} className="text-muted-foreground" />
    </IconButton>
  );
  const name = cashierName ?? ((id: string) => bar.cashierOptions.find((option) => option.value === id)?.label);
  return (
    <View testID="sales-room" className="gap-4">
      {scope && (
        <MenuChip appearance="title" testID={`${prefix}-scope`} menuTestID={`${prefix}-scope-menu`}
          optionTestID={(v) => `${prefix}-scope-option-${v}`} value={register} options={registers} scroll
          label={scope.storeName ? t('sales_room.scope', { store: scope.storeName, register: label }) : label}
          onChange={(v) => onFiltersChange({ ...filters, registerId: v === 'all' ? null : v })} />
      )}
      {tillRow && (
        <Card testID="sales-no-register" className={cn('gap-3 p-4', wide && 'flex-row items-center gap-5')}>
          <Text testID="sales-no-register-title" className={cn('text-base font-semibold text-foreground', wide && 'min-w-0 flex-1')}>
            {t('sales_room.no_register')}
          </Text>
          {wide ? closures : closures && (
            <View testID="sales-no-register-actions" className="flex-row items-center gap-2 justify-end">
              {closures}
            </View>
          )}
        </Card>
      )}
      <SalesFiltersBar filters={filters} onFiltersChange={onFiltersChange} {...bar} hideRegister={scope ? true : bar.hideRegister} />
      <SalesHero figures={figures} filters={filters} onFiltersChange={onFiltersChange} currency={currency} timezone={bar.timezone} now={bar.now} />
      <SalesCards figures={figures} currency={currency} onOpenCard={onOpenCard} hide={hideCards} allLeftOut={allLeftOut} cashierName={name} />
    </View>
  );
}
