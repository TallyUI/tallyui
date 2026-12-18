/**
 * The Reports screen's Sales room: filters, hero and cards over one `SalesFigures` result.
 * Port of the WCPOS v2 Sales room layout (`screens/main/reports/`, `LEDGER.md`). It takes the
 * figures and the filter state as props; the screen works the figures out and owns the state.
 */
import type { JSX } from 'react';
import { View } from 'react-native';
import type { SalesFigures } from '@tallyui/pos';
import { SalesCards, type SalesCardId } from './cards';
import { SalesFiltersBar, type SalesFiltersBarProps } from './filters-bar';
import { SalesHero } from './hero';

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
}

export function SalesRoom({ figures, filters, onFiltersChange, currency, cashierName, onOpenCard, hideCards, allLeftOut, ...bar }: SalesRoomProps): JSX.Element {
  const name = cashierName ?? ((id: string) => bar.cashierOptions.find((option) => option.value === id)?.label);
  return (
    <View testID="sales-room" className="gap-4">
      <SalesFiltersBar filters={filters} onFiltersChange={onFiltersChange} {...bar} />
      <SalesHero figures={figures} filters={filters} onFiltersChange={onFiltersChange} currency={currency} timezone={bar.timezone} now={bar.now} />
      <SalesCards figures={figures} currency={currency} onOpenCard={onOpenCard} hide={hideCards} allLeftOut={allLeftOut} cashierName={name} />
    </View>
  );
}
