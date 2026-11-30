import { useState } from 'react';
import { ScrollView, TextInput } from 'react-native';
import { Stack } from 'expo-router';
import {
  ShortcutProvider, useShortcut,
  Popover, PopoverTrigger, PopoverContent,
  Button, Text, VStack,
} from '@tallyui/components';

/** Counts the two default chords: Alt+P (sale.checkout) and Alt+ArrowRight (cart.next). */
function Probe() {
  const [checkout, setCheckout] = useState(0);
  const [next, setNext] = useState(0);
  useShortcut('sale.checkout', () => setCheckout((n) => n + 1));
  useShortcut('cart.next', () => setNext((n) => n + 1));
  return (
    <VStack className="gap-1">
      <Text className="text-sm">checkout: {checkout}</Text>
      <Text className="text-sm">next: {next}</Text>
    </VStack>
  );
}

export default function ShortcutsScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'Shortcuts' }} />
      <ShortcutProvider enabled>
        <ScrollView className="flex-1 bg-background" contentContainerClassName="p-4 gap-6">
          <VStack className="gap-3">
            <Text className="text-lg font-bold">Shortcut chords</Text>
            <Text className="text-sm text-muted-foreground">
              Alt+P checks out, from the field too. Alt+ArrowRight moves to the next cart, except inside the field.
            </Text>
            <TextInput
              accessibilityLabel="Shortcut field"
              className="h-10 rounded-md border border-input bg-background px-3 text-foreground"
            />
            <Probe />
          </VStack>

          <VStack className="gap-3">
            <Text className="text-lg font-bold">Picker blocks chords</Text>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline"><Text>Open picker</Text></Button>
              </PopoverTrigger>
              <PopoverContent>
                <Text className="text-sm">Picker content</Text>
              </PopoverContent>
            </Popover>
          </VStack>
        </ScrollView>
      </ShortcutProvider>
    </>
  );
}
