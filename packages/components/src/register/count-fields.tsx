/** Count fields shared by `RegisterCount` and the recount sheet, as in v2. Not part of the public index. */
import { useEffect, useRef } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { minorUnitDigits } from '@tallyui/core';
import { denominations } from '@tallyui/pos';
import { useT } from '../i18n';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Text } from '../ui/text';

/**
 * A tile's face value as a locale-aware whole amount ('€500', '€1') or fraction ('€0.50'), never
 * a bare '.00' — `Intl`'s `trailingZeroDisplay` (`@tallyui/core`'s `formatMoney` has nothing
 * like it yet, so this stays local rather than inventing a second money formatter there).
 */
type TileFormatOptions = Intl.NumberFormatOptions & { trailingZeroDisplay?: 'auto' | 'stripIfInteger' };
const tileFormatters = new Map<string, Intl.NumberFormat>();
function tileLabel(value: number, currency: string): string {
  let formatter = tileFormatters.get(currency);
  if (!formatter) {
    const options: TileFormatOptions = { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' };
    formatter = new Intl.NumberFormat(undefined, options);
    tileFormatters.set(currency, formatter);
  }
  return formatter.format(value / 10 ** minorUnitDigits(currency));
}

interface DenominationTileProps {
  value: number;
  count: number;
  currency: string;
  onAdd: (pieces: number) => void;
}

/**
 * One denomination face. A tap adds one; a 400 ms hold adds ten, repeating every 150 ms, with
 * no release tap on top (LEDGER 60): `held` claims the hold before `onPress` can also fire for
 * the same gesture, and the interval is cleared on release and on unmount.
 */
function DenominationTile({ value, count, currency, onAdd }: DenominationTileProps) {
  const label = tileLabel(value, currency);
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const stop = () => {
    if (timer.current !== undefined) clearInterval(timer.current);
    timer.current = undefined;
  };
  useEffect(() => stop, []);
  return (
    <Pressable
      testID={`den-tile-${value}`}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="border-border bg-muted active:bg-accent h-16 flex-1 items-center justify-center gap-0.5 overflow-hidden rounded-md border px-1"
      // Web adds its own ~50ms press-in delay, which would otherwise pad the 400ms hold.
      {...(Platform.OS === 'web' ? { delayPressIn: 0 } : {})}
      delayLongPress={400}
      onPressIn={() => {
        held.current = false;
      }}
      onLongPress={() => {
        held.current = true;
        onAdd(10);
        timer.current = setInterval(() => onAdd(10), 150);
      }}
      onPressOut={stop}
      onPress={() => {
        if (!held.current) onAdd(1);
      }}
    >
      <Text className="text-sm tabular-nums" numberOfLines={1}>{label}</Text>
      <Text testID={`den-count-${value}`} className="bg-background min-w-6 rounded-full px-1.5 text-center text-xs tabular-nums">
        {count}
      </Text>
    </Pressable>
  );
}

interface DenominationGridProps {
  /** ISO 4217 currency code for the denomination faces. */
  currency: string;
  /** Counted pieces by minor-unit face value. */
  pieces: Record<number, number>;
  /** Adds pieces to the count for a face value. */
  onAdd: (value: number, pieces: number) => void;
}

export function DenominationGrid({ currency, pieces, onAdd }: DenominationGridProps) {
  const faces = denominations[currency] ?? denominations.default;
  // Below 480px, a note's full label ('€500') and its count badge collide across 4 columns; 3
  // gives each tile room for both without either overflowing into its neighbour.
  const { width } = useWindowDimensions();
  const columns = width < 480 ? 3 : 4;
  return (
    <>
      {Array.from({ length: Math.ceil(faces.length / columns) }, (_, row) => (
        <View key={row} className="flex-row gap-2">
          {Array.from({ length: columns }, (_, column) => {
            const value = faces[row * columns + column];
            return value ? (
              <DenominationTile
                key={`face-${value}`}
                value={value}
                count={pieces[value] ?? 0}
                currency={currency}
                onAdd={(n) => onAdd(value, n)}
              />
            ) : (
              <View key={`empty-${column}`} className="flex-1" />
            );
          })}
        </View>
      ))}
    </>
  );
}

interface TenderAmountFieldProps {
  /** Test ID for the input and prefix for its label ID. */
  testID: string;
  /** Visible and accessible label for the input. */
  label: string;
  /** Current amount text. */
  value: string;
  /** Receives the edited amount text. */
  onChangeText: (value: string) => void;
  /** Draws the too-large message under the input. */
  tooLarge?: boolean;
}

export function TenderAmountField({ testID, label, value, onChangeText, tooLarge }: TenderAmountFieldProps) {
  const t = useT();
  return (
    <View className="gap-2">
      <Label testID={`${testID}-label`} nativeID={`${testID}-label`}>{label}</Label>
      <Input>
        <Input.Field
          testID={testID}
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          accessibilityLabel={label}
          accessibilityLabelledBy={`${testID}-label`}
        />
      </Input>
      {tooLarge && <Text role="alert" testID={`${testID}-too-large`} className="text-destructive">{t('tender.entry_too_large')}</Text>}
    </View>
  );
}
