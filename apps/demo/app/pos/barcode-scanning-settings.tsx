// The Barcode Scanning Test is live unless `?verdict=scan|near|typing` selects a fixture. `?sources=1` adds scanners.
import { useEffect, useRef, useState } from 'react';
import {
  Text, TextInput, View, type NativeSyntheticEvent, type TextInputKeyPressEventData,
} from 'react-native';
import { Stack, useLocalSearchParams, useNavigation } from 'expo-router';
import { BarcodeScanningSettings, type BarcodeScanningSettingsProps, type BarcodeScanningValues, type BarcodeSoundValues } from '@tallyui/components';
import { analyzeScanTrace, type ScannerProfile, type TraceAnalysis, type TraceKey } from '@tallyui/pos';
import { SettingsFrame } from '../../lib/settings-frame';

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

// Recent attempts kept in the live test, newest first: enough to compare a few scans against each other.
const HISTORY_SIZE = 5;
// A trace with no Enter or Tab ends this long after its last key: a person typing ends their trace this way.
const IDLE_END_MS = 500;
// v2's test-panel.tsx: each test Input is `bg-accent font-mono`, and disabled on web, so its FieldBox draws `opacity-45`.
const TEST_BOX = 'h-11 rounded-md border border-input bg-accent px-3 font-mono text-foreground opacity-45';
// v2's Label.
const TEST_LABEL = 'text-sm font-medium leading-none text-muted-foreground';

/** The live test: records each keydown with its time, and analyses the trace when it ends. */
function useLiveTest(values: BarcodeScanningValues) {
  // The field is uncontrolled so a key causes no re-render between keydowns.
  const input = useRef<TextInput>(null);
  const [analysis, setAnalysis] = useState<TraceAnalysis | null>(null);
  const [keys, setKeys] = useState<string[]>([]);
  const [history, setHistory] = useState<TraceAnalysis[]>([]);
  // The code of the last trace detected as a scan; a typed trace leaves it.
  const [detected, setDetected] = useState('');
  const trace = useRef<TraceKey[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The values current when a trace ends, also for the idle timer's callback.
  const latest = useRef(values);
  useEffect(() => { latest.current = values; }, [values]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const end = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const done = trace.current;
    trace.current = [];
    if (done.length === 0) return;
    const result = analyzeScanTrace(done, latest.current);
    if (result.detectedAsScan) setDetected(result.code);
    setAnalysis(result);
    setKeys(done.map((entry) => entry.key));
    setHistory((current) => [result, ...current].slice(0, HISTORY_SIZE));
    input.current?.clear();
  };

  // On web, react-native-web calls onKeyPress from the input's keydown, so Shift, Enter and Tab arrive here too.
  const onKeyPress = (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
    const { key } = event.nativeEvent;
    const stamp = (event.nativeEvent as { timeStamp?: unknown }).timeStamp;
    trace.current.push({ key, timeMs: typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : performance.now() });
    if (key === 'Enter' || key === 'Tab') {
      // Keeps focus in the field for the next scan: without it, Tab moves focus on, and react-native-web blurs the field after Enter.
      event.preventDefault();
      end();
    } else {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(end, IDLE_END_MS);
    }
  };

  const capture = (
    <View className="gap-4 pt-1">
      <View className="gap-2">
        <Text className={TEST_LABEL}>Keypress Event</Text>
        <TextInput testID="demo-barcode-capture" accessibilityLabel="Barcode test input" placeholder="Scan a barcode here"
          className={TEST_BOX} placeholderTextColorClassName="accent-muted-foreground" ref={input} onKeyPress={onKeyPress} />
      </View>
      <View className="gap-2">
        <Text className={TEST_LABEL}>Detected Barcode</Text>
        <TextInput testID="demo-barcode-detected" accessibilityLabel="Detected Barcode" value={detected} editable={false}
          aria-disabled className={TEST_BOX} />
      </View>
    </View>
  );
  return { analysis, keys, history, capture };
}

export default function BarcodeScanningSettingsScreen() {
  const navigation = useNavigation();
  useEffect(() => {
    // v2's settings screen has no top bar, so hide the root stack's pos bar while this screen shows.
    const parent = navigation.getParent();
    parent?.setOptions({ headerShown: false });
    return () => parent?.setOptions({ headerShown: true });
  }, [navigation]);
  const [values, setValues] = useState(DEFAULTS);
  const [fieldMark, setFieldMark] = useState<BarcodeScanningSettingsProps['fieldMark']>(null);
  useEffect(() => {
    if (!fieldMark) return;
    const timer = setTimeout(() => setFieldMark(null), 1200);
    return () => clearTimeout(timer);
  }, [fieldMark]);
  // v2 starts with "Play a sound on scan" off.
  const [sound, setSound] = useState<BarcodeSoundValues>({
    enabled: false, theme: 'classic', volume: 0.15, success: true, failure: true, haptic: true,
  });
  const { verdict, sources } = useLocalSearchParams<{ verdict?: string; sources?: string }>();
  // The Scanner section shows v2's empty state by default. `?sources=1` adds the two fixture scanners.
  const [profiles, setProfiles] = useState(sources === '1' ? [HID, SERIAL] : []);
  const [hidConnected, setHidConnected] = useState(sources === '1');
  const [serialConnected, setSerialConnected] = useState(false);
  const live = useLiveTest(values);
  return (
    <>
      <Stack.Screen options={{ title: 'BarcodeScanningSettings', headerShown: false }} />
      <SettingsFrame active="barcode-scanning" title="Barcode Scanning">
        <BarcodeScanningSettings values={values}
          sound={{
            values: sound,
            onChange: (patch) => setSound((current) => ({ ...current, ...patch })),
            onTest: (theme, kind) => console.log('Barcode sound preview', theme, kind),
          }}
          inputSources={{
            profiles, onRemove: (profile) => setProfiles((current) => current.filter((item) => item.deviceKey !== profile.deviceKey)),
            onAddProfile: (profile) => setProfiles((current) => [...current, profile]),
            onOpenGuide: () => console.log('Scanner setup guide'),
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
          }}
          test={{
            ...(verdict === 'scan' || verdict === 'near' || verdict === 'typing' ? {
              analysis: FIXTURES[verdict], keys: KEYS[verdict],
              history: [FIXTURES[verdict], ...Object.values(FIXTURES).filter((entry) => entry !== FIXTURES[verdict])],
            } : live),
            // The app opens its scanner troubleshooting help; the demo has no docs to open, so the link only shows.
            onOpenTroubleshooting: () => {},
          }}
          fieldMark={fieldMark}
          onChange={(patch) => {
            setValues((current) => ({ ...current, ...patch }));
            const field = (Object.keys(patch) as (keyof BarcodeScanningValues)[]).pop();
            if (field) setFieldMark({ field, outcome: 'saved' });
          }} />
        <Text testID="demo-barcode-saved" className="text-xs text-muted-foreground">
          {`Saved: threshold ${values.threshold} ms · minimum length ${values.minChars} · prefix ${
            JSON.stringify(values.prefix)} · suffix ${JSON.stringify(values.suffix)}`}
        </Text>
      </SettingsFrame>
    </>
  );
}
