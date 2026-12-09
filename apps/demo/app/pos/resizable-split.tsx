import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Stack } from 'expo-router';
import { ResizableSplit, Text } from '@tallyui/components';

const pane = (label: string) => (
  <View className="flex-1 items-center justify-center rounded-md border border-border bg-card">
    <Text>{label}</Text>
  </View>
);

export default function ResizableSplitScreen() {
  // v2's POS columns open at 60/40 (products / cart).
  const [ratio, setRatio] = useState(0.6);
  const [commits, setCommits] = useState(0);
  const [direction, setDirection] = useState<'row' | 'row-reverse'>('row');
  return (
    <View className="flex-1 gap-2 bg-background p-4" testID="resizable-split-screen">
      <Stack.Screen options={{ title: 'ResizableSplit' }} />
      <View className="flex-row items-center gap-4">
        <Text testID="split-ratio">{ratio.toFixed(2)}</Text>
        <Text testID="split-commits">{commits}</Text>
        <Pressable testID="split-direction" accessibilityRole="button" className="rounded-md border border-border px-3 py-1"
          onPress={() => setDirection((now) => (now === 'row' ? 'row-reverse' : 'row'))}>
          <Text>{direction}</Text>
        </Pressable>
      </View>
      <ResizableSplit
        ratio={ratio}
        onRatioChange={(next) => { setRatio(next); setCommits((n) => n + 1); }}
        direction={direction}
        minStart={240}
        minEnd={280}
        start={pane('Products')}
        end={pane('Cart')}
      />
    </View>
  );
}
