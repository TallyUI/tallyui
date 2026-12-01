import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { Button, ClosurePanel, RecountSheet, Text, type RecountSheetProps } from '@tallyui/components';
import type { Cashier, StoreClosure } from '@tallyui/core';
import type { StoreClosureState } from '@tallyui/pos';

const ROLES = ['No cashier', 'Manager', 'Cashier'] as const;
type Role = (typeof ROLES)[number];
const CASHIERS: Record<Role, Cashier | null> = {
  'No cashier': null,
  Manager: { id: 'demo-manager', name: 'Demo manager', permissions: ['manageClosures'] },
  Cashier: { id: 'demo-cashier', name: 'Demo cashier', permissions: [] },
};

/** No connector: one store Z closure in memory, with a late card sale on another tender. */
const SEED: StoreClosure = {
  id: 'demo-z-1', number: 1, registerId: 'demo-register', sessionId: 'demo-session', reason: 'close',
  openedAt: '2026-12-01T08:00:00.000Z', closedAt: '2026-12-01T17:00:00.000Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 20000, card: 4500 }, counted: { cash: 19500, card: 4500 }, variance: { cash: -500, card: 0 },
  correctionsCount: 1,
  corrections: [{
    id: 1, type: 'late_sale', created_at: '2026-12-01T17:30:00.000Z', actor: { id: 'demo-cashier', name: 'Demo cashier' },
    approver: null, reason: 'Late sale', figures: { expected_delta: { stripe: 1200 } },
  }],
};

export default function RecountSheetScreen() {
  const [closure, setClosure] = useState(SEED);
  const [open, setOpen] = useState(false);
  // One dialog at a time: the panel unmounts while its Recount… sheet is open, and comes back when the sheet closes.
  const [panel, setPanel] = useState(false);
  const [fromPanel, setFromPanel] = useState(false);
  const [online, setOnline] = useState(true);
  const [role, setRole] = useState<Role>('No cashier');
  const [last, setLast] = useState('');
  const latest = useRef(SEED);

  // The store's answer after 300 ms: the refusals the browser proof drives, otherwise one appended recount.
  const onRecount: RecountSheetProps['onRecount'] = async ({ counted, reason, approval }) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const refused = !approval && role === 'Cashier' ? 'approval_required'
      : approval?.username === 'locked' ? 'approval_locked'
      : approval?.password === 'wrong' ? 'approval_invalid'
      : null;
    if (refused) {
      setLast(refused);
      return { refused };
    }
    const corrections = latest.current.corrections ?? [];
    const next: StoreClosure = {
      ...latest.current,
      correctionsCount: corrections.length + 1,
      corrections: [...corrections, {
        id: corrections.length + 1, type: 'recount', created_at: new Date().toISOString(),
        actor: { id: 'demo-cashier', name: 'Demo cashier' },
        approver: approval ? { id: 'demo-manager', name: approval.username } : null, reason, figures: { counted },
      }],
    };
    latest.current = next;
    setLast(JSON.stringify(counted));
    return { closure: next };
  };

  return (
    <>
      <Stack.Screen options={{ title: 'RecountSheet' }} />
      <View className="flex-1 bg-background p-4 gap-3" testID="recount-sheet-screen">
        <Button testID="open-recount" onPress={() => { setFromPanel(false); setOpen(true); }}>
          <Text>Recount closure</Text>
        </Button>
        <Button testID="open-closure-panel" variant="outline" onPress={() => setPanel(true)}>
          <Text>Show closure</Text>
        </Button>
        <Button testID="demo-online" variant="outline" aria-pressed={online} onPress={() => setOnline(!online)}>
          <Text>{online ? 'Online' : 'Offline'}</Text>
        </Button>
        <Button testID="demo-cashier" variant="outline"
          onPress={() => setRole(ROLES[(ROLES.indexOf(role) + 1) % ROLES.length])}>
          <Text>{role}</Text>
        </Button>
        <Text testID="last-recount">{last}</Text>
        <Text testID="demo-corrections" className="text-muted-foreground">
          {`Corrections on closure #${closure.number}: ${closure.corrections?.length ?? 0}`}
        </Text>
        {panel && (
          <ClosurePanel
            state={{ closure, loading: false, error: undefined, refetch: async () => {} } satisfies StoreClosureState}
            currency="EUR"
            online={online}
            scope="Demo register"
            onClose={() => setPanel(false)}
            onRecount={() => { setPanel(false); setFromPanel(true); setOpen(true); }}
          />
        )}
        {open && (
          <RecountSheet
            key={closure.id}
            closure={closure}
            currency="EUR"
            online={online}
            cashier={CASHIERS[role]}
            onRecount={onRecount}
            onSaved={(saved) => { if (saved) setClosure(saved); }}
            onOpenChange={(next) => { setOpen(next); if (!next && fromPanel) setPanel(true); }}
          />
        )}
      </View>
    </>
  );
}
