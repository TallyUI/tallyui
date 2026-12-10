import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Stack } from 'expo-router';
import { ResizableSplit, Text } from '@tallyui/components';

// Selectable text in each pane, so the e2e can check a handle drag selects none of it (#2033).
const pane = (label: string, testID: string, body: string) => (
  <View className="flex-1 items-center justify-center gap-2 rounded-md border border-border bg-card p-4">
    <Text>{label}</Text>
    <Text testID={testID} selectable className="self-stretch text-muted-foreground">{body}</Text>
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
        start={pane('Products', 'split-text-start',
          'The catalogue sits in this pane. Drag the handle to give it more room. Its text stays selectable when no drag runs.')}
        end={pane('Cart', 'split-text-end',
          'The cart sits in this pane. Dragging the handle across it should leave no text selected. Press and drag the text itself to select it.')}
      />
    </View>
  );
}
