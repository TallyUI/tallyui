import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { RegisterPicker, type RegisterPickerRegister, Text } from '@tallyui/components';

const today = new Date();
today.setHours(9, 2, 0, 0);
const yesterday = new Date();
yesterday.setDate(yesterday.getDate() - 1);
yesterday.setHours(19, 26, 0, 0);
const REGISTERS: RegisterPickerRegister[] = [
  { id: 'front', name: 'Front counter', status: 'open', actor: 'Amy Okafor', openedAt: today.getTime() },
  { id: 'back', name: 'Back office', status: 'closed', lastClosure: { number: 41, closedAt: yesterday.getTime() } },
  { id: 'patio', name: 'Patio', status: 'counting', actor: 'Sam Lee' },
  { id: 'side', name: 'Side window', status: 'open', actor: 'Alexandria Montgomery-Smithson', openedAt: today.getTime() },
];

export default function RegisterPickerScreen() {
  const { state } = useLocalSearchParams<{ state?: string }>();
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <Stack.Screen options={{ title: 'RegisterPicker' }} />
      <View className="flex-1 bg-background p-4 gap-3" testID="register-picker-screen">
        {state === 'unreachable' ? (
          <RegisterPicker
            registers={[]} unreachable onRetry={() => setNote('retried')} onOpenGuide={() => setNote('guide')}
            onPick={setPicked} switchHint className="flex-1"
          />
        ) : (
          <RegisterPicker registers={state === 'empty' ? [] : REGISTERS} onPick={setPicked} switchHint className="flex-1" />
        )}
        {picked && <Text testID="picked-register">Picked: {picked}</Text>}
        {note && <Text testID="register-picker-note">{note}</Text>}
      </View>
    </>
  );
}
