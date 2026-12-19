import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Button, ClosureSheet, Text } from '@tallyui/components';
import { closeSession, openSession, writeClosure, type PosOrder } from '@tallyui/pos';
import { useDemoRegister, type DemoRegisterDb } from '../../../lib/use-demo-register';

/** `?counted=` overrides the 19500 cash count in minor units. `?presentation=side` opens the side sheet instead of the dialog. */
function seedWith(countedCash: number) {
  return async function seed(db: DemoRegisterDb) {
    const session = await openSession(db.register_sessions, {
      registerId: 'demo-register', expectedFloatMinor: 20000, countedFloatMinor: 20000,
      openedBy: 'demo-cashier', businessDay: { year: 2026, month: 9, day: 20 }, storeKey: 'store',
    });
    const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: countedCash, card: 640 } });
    const createdAt = '2026-10-07T10:00:00.000Z', sessionId = session.id, registerId = session.register_id;
    const sale = { id: 'order', sessionId, syncStatus: 'applied', pricesIncludeTax: false, lines: [], taxMinor: 0,
      payments: [{ id: 'p1', method: 'card', amountMinor: 1395 }] } as unknown as PosOrder;
    await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: countedCash,
      otherTenders: { card: 640 }, movements: [], softwareVersion: '1.0.0', orders: [sale], refunds: [{
        id: 'refund', commandId: 'command', orderId: sale.id, sessionId, registerId, createdAt, updatedAt: createdAt,
        status: 'applied', tax: { taxMinor: 0 }, result: { byMethod: { card: 755 }, totalMinor: 755, refunds: [] },
        envelope: { id: 'command', type: 'order.refund', version: 1, createdAt, deviceId: 'till', attempt: 1,
          payload: { clientRefundId: 'refund', orderId: sale.id, sessionId, registerId, createdAt, lines: [],
            shippingMinor: 755, adjustmentMinor: 0, totalMinor: 755, destination: 'original_method', reason: 'Return' } },
      }],
    });
  };
}

export default function ClosureSheetScreen() {
  const { counted, presentation } = useLocalSearchParams<{ counted?: string; presentation?: string }>();
  const countedCash = counted ? Number(counted) : NaN;
  const { register, ready } = useDemoRegister({ seed: seedWith(Number.isFinite(countedCash) ? countedCash : 19500) });
  const [open, setOpen] = useState(true);
  return (
    <>
      <Stack.Screen options={{ title: 'ClosureSheet' }} />
      <View className="flex-1 bg-background p-4 gap-3" testID="closure-sheet-screen">
        <Button testID="reopen-closure" onPress={() => setOpen(true)} disabled={!ready}>
          <Text>Show closure sheet</Text>
        </Button>
        {ready && open && (
          <ClosureSheet register={register} currency="EUR" presentation={presentation === 'side' ? 'side' : 'dialog'} onDone={() => setOpen(false)} />
        )}
      </View>
    </>
  );
}
