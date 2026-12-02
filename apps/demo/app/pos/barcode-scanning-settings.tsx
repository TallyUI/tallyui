import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { BarcodeScanningSettings, type BarcodeScanningValues, type BarcodeSoundValues } from '@tallyui/components';
import type { ScannerProfile, TraceAnalysis } from '@tallyui/pos';

// WCPOS v2's defaults. The app would save each patch to its settings; the demo keeps the values in state.
const DEFAULTS: BarcodeScanningValues = { threshold: 24, minChars: 8, prefix: '', suffix: '' };

const HID: ScannerProfile = {
  deviceKey: 'hid-pos:1504:4608', connectionType: 'hid-pos', deviceName: 'USB scanner',
  name: 'Front counter', vendorId: 1504, productId: 4608,
};
const SERVICE_UUID = '00001101-0000-1000-8000-00805f9b34fb';
const SERIAL: ScannerProfile = {
  deviceKey: `bluetooth-spp:${SERVICE_UUID}`, connectionType: 'bluetooth-spp',
  deviceName: 'Handheld scanner', serviceUuid: SERVICE_UUID,
};

// Fixed demo verdicts, not a live capture.
const FIXTURES: Record<'scan' | 'near' | 'typing', TraceAnalysis> = {
  scan: {
    raw: '0123', code: '0123', avgGapMs: 9, gaps: [0, 9, 9, 9, 9],
    detectedAsScan: true, tooShort: true, nearMiss: false, leadingSymbol: null,
    trailingEnter: true, shiftMangled: false,
    suggestions: [{ kind: 'lower-min-chars', value: 4, settings: { minChars: 4 } }],
  },
  near: {
    raw: '01234567', code: '', avgGapMs: 31.2, gaps: [0, 31.2, 31.2, 31.2, 31.2, 31.2, 31.2, 31.2, 31.2, 31.2],
    detectedAsScan: false, tooShort: false, nearMiss: true, leadingSymbol: null,
    trailingEnter: false, shiftMangled: true,
    suggestions: [{ kind: 'raise-threshold', value: 40, settings: { threshold: 40 } }],
  },
  typing: {
    raw: 'hello', code: '', avgGapMs: 180, gaps: [0, 180, 180, 180, 180],
    detectedAsScan: false, tooShort: false, nearMiss: false, leadingSymbol: null,
    trailingEnter: false, shiftMangled: false, suggestions: [],
  },
};

const KEYS: Record<'scan' | 'near' | 'typing', string[]> = {
  scan: ['0', '1', '2', '3', 'Enter'],
  near: ['Shift', '0', '1', '2', '3', '4', '5', '6', '7', 'Enter'],
  typing: ['h', 'e', 'l', 'l', 'o'],
};

export default function BarcodeScanningSettingsScreen() {
  const [values, setValues] = useState(DEFAULTS);
  const [sound, setSound] = useState<BarcodeSoundValues>({
    enabled: true, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true,
  });
  const { verdict, sources } = useLocalSearchParams<{ verdict?: string; sources?: string }>();
  const [profiles, setProfiles] = useState([HID, SERIAL]);
  const [hidConnected, setHidConnected] = useState(true);
  const [serialConnected, setSerialConnected] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: 'BarcodeScanningSettings' }} />
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-3 p-4">
        <BarcodeScanningSettings values={values}
          sound={{
            values: sound,
            onChange: (patch) => setSound((current) => ({ ...current, ...patch })),
            onTest: (theme, kind) => console.log('Barcode sound preview', theme, kind),
          }}
          inputSources={sources === '1' ? {
            profiles, onRemove: (profile) => setProfiles((current) => current.filter((item) => item.deviceKey !== profile.deviceKey)),
            onAddProfile: (profile) => setProfiles((current) => [...current, profile]),
            controls: {
              hid: {
                available: true, connected: hidConnected, connectedDeviceKey: hidConnected ? HID.deviceKey : null,
                connect: async () => setHidConnected(true), disconnect: async () => setHidConnected(false),
              },
              serial: {
                available: true, connected: serialConnected, connectedDeviceKey: serialConnected ? SERIAL.deviceKey : null,
                connect: async () => setSerialConnected(true), disconnect: async () => setSerialConnected(false),
              },
            },
          } : undefined}
          test={verdict === 'scan' || verdict === 'near' || verdict === 'typing' ? {
            analysis: FIXTURES[verdict], keys: KEYS[verdict],
            history: [FIXTURES[verdict], ...Object.values(FIXTURES).filter((entry) => entry !== FIXTURES[verdict])],
          } : undefined}
          onChange={(patch) => setValues((current) => ({ ...current, ...patch }))} />
        <Text testID="demo-barcode-saved" className="px-4 text-xs text-muted-foreground">
          {`Saved: threshold ${values.threshold} ms · minimum length ${values.minChars} · prefix ${
            JSON.stringify(values.prefix)} · suffix ${JSON.stringify(values.suffix)}`}
        </Text>
      </ScrollView>
    </>
  );
}
