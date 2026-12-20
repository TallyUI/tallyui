import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { CashierSheet, ExternalLinkIcon, RegisterBar, Switch, Text } from '@tallyui/components';
import { DEMO_ACTOR, useDemoRegister } from '../../../lib/use-demo-register';

function clock(ms: number) {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** The cashier sheet, opened from the bar's cashier avatar, with fixed figures. */
export default function CashierSheetScreen() {
  const { register, ready } = useDemoRegister();
  const [open, setOpen] = useState(false);
  const [signedInAt] = useState(() => Date.now() - 5 * 60_000);
  const [last, setLast] = useState('nothing');
  // The open sheet's scrim covers the toggle, so `?paying=1` opens the screen with the hold on.
  const { paying: payingParam } = useLocalSearchParams<{ paying?: string }>();
  const [paying, setPaying] = useState(payingParam === '1');
  return (
    <>
      <Stack.Screen options={{ title: 'CashierSheet' }} />
      <View className="flex-1 bg-background" testID="cashier-sheet-screen">
        {ready && (
          <RegisterBar register={register} registerId="demo-register" online registerName="Front counter" multiRegister={false}
            onOpenPanel={() => {}} cashier={{ name: DEMO_ACTOR.name, onPress: () => setOpen(true) }} />
        )}
        <View className="flex-row items-center gap-3 p-4">
          <Switch testID="cashier-sheet-paying-toggle" accessibilityLabel="Paying" checked={paying} onCheckedChange={setPaying} />
          <Text>Paying</Text>
        </View>
        <Text testID="cashier-sheet-sign-outs" className="p-4 text-muted-foreground text-sm">
          Last pressed: {last}
        </Text>
        {open && (
          // With one register, v2 user-sheet.tsx omits the register name from the header and hides the Register row.
          <CashierSheet
            cashier={{ name: DEMO_ACTOR.name }}
            description={`Main Street · since ${clock(signedInAt)}`}
            signedInAt={signedInAt}
            salesToday={{ amountMinor: 123450, currency: 'EUR' }}
            onSignOut={() => setLast('Sign out')}
            onOpenChange={setOpen}
            showClose
            showHeaderClose
            drawer={{ state: 'open', figure: { kind: 'cash', amountMinor: 18250, currency: 'EUR' }, openedAt: '09:05', opener: { name: DEMO_ACTOR.name }, onOpen: () => setLast('Drawer') }}
            handTo={{ cashiers: [{ id: 'sam', name: 'Sam Lee', openCarts: 2 }, { id: 'ana', name: 'Ana Ruiz' }], onHandTo: (id) => setLast(`Hand to ${id}`), onAnotherAccount: () => setLast('Another account') }}
            paying={paying}
            awaitingStore={3}
            store={{ name: 'Main Street', onSwitch: () => setLast('Switch store') }}
            foot={
              <>
                <FootLink testID="cashier-sheet-foot-admin" label="WordPress Admin" onPress={() => setLast('WordPress Admin')} />
                <FootLink testID="cashier-sheet-foot-desktop" label="Desktop App" onPress={() => setLast('Desktop App')} />
              </>
            }
          />
        )}
      </View>
    </>
  );
}

/** v2's foot link: an external-link icon before muted text. The demo records the press instead of opening a URL. */
function FootLink({ testID, label, onPress }: { testID: string; label: string; onPress: () => void }) {
  return (
    <Pressable testID={testID} role="link" onPress={onPress} className="flex-row items-center gap-1.5 py-1">
      <ExternalLinkIcon size={14} className="text-muted-foreground" />
      <Text className="text-sm text-muted-foreground">{label}</Text>
    </Pressable>
  );
}
