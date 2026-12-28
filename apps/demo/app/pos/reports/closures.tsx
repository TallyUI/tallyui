import { useState } from 'react';
import { Platform, View } from 'react-native';
import { Stack, router } from 'expo-router';
import {
  Button, ClosurePanel, ClosuresRoom, Text, type ClosureRow, type OpenSessionRow,
} from '@tallyui/components';
import type { Correction, StoreClosure } from '@tallyui/core';
import { presetRange } from '@tallyui/pos';

const TIMEZONE = 'Pacific/Auckland';
const HOUR = 3_600_000;
const DAY = 86_400_000;
const dayOf = (at: Date) => presetRange('today', at, TIMEZONE).from;

const daysAgo = (n: number) => dayOf(new Date(Date.now() - n * DAY));

/** The instant of wall-clock `hour:minute` on store day `day` (`YYYY-MM-DD`) in TIMEZONE. */
function atStoreTime(day: string, hour: number, minute: number): Date {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour, minute);
  const format = new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const offset = (at: number) => {
    const part = (type: string) => Number(format.formatToParts(at).find((p) => p.type === type)?.value);
    return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute')) - at;
  };
  const guess = wall - offset(wall);
  return new Date(wall - offset(guess));
}

const RECOUNT: Correction = {
  id: 1, type: 'recount', created_at: atStoreTime(daysAgo(2), 18, 10).toISOString(),
  actor: { id: 'u1', name: 'Aroha' }, approver: null, reason: 'Found a $2 coin under the till',
  figures: { counted: { cash: 25_000, card: 9_100 }, variance: { cash: 0, card: 0 } },
};

// Five closures on three store days: [days ago, closure number, register, closer, expected, counted, extra row fields].
// A closure number rises per register over time, so the newest closure has the highest one.
const FIXTURES = [
  [1, 14, 'Front counter', 'Aroha', { cash: 32_000, card: 12_000 }, { cash: 31_500, card: 12_000 }, {}],
  [1, 8, 'Window', 'Sam', { cash: 18_000, card: 6_400 }, { cash: 18_250, card: 6_400 }, { unsynced: true }],
  [2, 13, 'Front counter', 'Aroha', { cash: 25_000, card: 9_100 }, { cash: 24_800, card: 9_100 }, {}],
  [2, 7, 'Window', 'Sam', { cash: 15_000, card: 4_000 }, { cash: 15_000, card: 4_000 }, { unavailable: true }],
  [4, 12, 'Front counter', 'Sam', { cash: 27_000, card: 11_000 }, { cash: 26_900, card: 11_000 }, {}],
] as const;

// Each register's store hours: [open hour, open minute, close hour, close minute].
const STORE_HOURS = { 'Front counter': [9, 0, 17, 30], Window: [9, 30, 16, 50] } as const;

const ROWS: ClosureRow[] = FIXTURES.map(([ago, number, registerName, closerName, expected, counted, extra], i) => {
  const day = daysAgo(ago);
  const [openHour, openMinute, closeHour, closeMinute] = STORE_HOURS[registerName];
  const variance = Object.fromEntries(Object.entries(expected).map(([tender, minor]) =>
    [tender, counted[tender as keyof typeof counted] - minor]));
  const corrected = i === 2 ? { correctionsCount: 1, corrections: [RECOUNT] } : {};
  const closure: StoreClosure = {
    id: `demo-z-${i + 1}`, number, registerId: registerName === 'Window' ? 'r2' : 'r1', sessionId: `demo-session-${i + 1}`,
    reason: 'close', businessDay: day, openedAt: atStoreTime(day, openHour, openMinute).toISOString(),
    closedAt: atStoreTime(day, closeHour, closeMinute).toISOString(),
    printCount: 0, unsyncedCount: 'unsynced' in extra ? 1 : 0, expected, counted, variance, ...corrected,
  };
  return { closure, day, registerName, closerName, ...extra };
});

const SESSIONS: OpenSessionRow[] = [{
  id: 'demo-session-open', registerName: 'Front counter', openedAt: new Date(Date.now() - 3 * HOUR).toISOString(),
  openedBy: 'u1', openedByName: 'Aroha', status: 'open', sales: 4, expectedMinor: 28_500,
  countedFloatMinor: 20_000, expectedFloatMinor: 20_000,
}];

function download(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export default function ClosuresRoomScreen() {
  const [selected, setSelected] = useState<ClosureRow>();
  const [exported, setExported] = useState<string>();
  // The last seven store days, today included.
  const [scope] = useState(() => ({
    from: presetRange('today', new Date(Date.now() - 6 * DAY), TIMEZONE).from,
    to: presetRange('today', new Date(), TIMEZONE).from,
  }));

  return (
    <>
      <Stack.Screen options={{ title: 'Closures room' }} />
      <View className="flex-1 bg-background gap-4 p-4">
        <Button testID="reports-back-sales" variant="outline" size="sm" className="min-h-11 self-start"
          onPress={() => router.replace('/pos/reports/sales')}>
          <Text>Sales</Text>
        </Button>
        {exported && <Text className="text-sm text-muted-foreground">{`Exported ${exported}`}</Text>}
        <ClosuresRoom rows={ROWS} sessions={SESSIONS} currency="NZD" timezone={TIMEZONE}
          scopeFrom={scope.from} scopeTo={scope.to} status="ready" storeName="Demo store"
          onSelect={(row) => setSelected(row)}
          panel={selected && (
            <ClosurePanel state={{ closure: selected.closure, loading: false, error: undefined, refetch: async () => {} }}
              currency="NZD" timezone={TIMEZONE} online scope={`${selected.registerName} · ${selected.day}`} onClose={() => setSelected(undefined)} />
          )}
          onExportCsv={(csv, filename) => {
            if (Platform.OS === 'web') download(csv, filename);
            else setExported(filename);
          }}
          onPrintXReport={(session) => console.info('x report', session.id)} />
      </View>
    </>
  );
}
