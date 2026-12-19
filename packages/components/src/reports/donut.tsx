import { useState, type JSX, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';

const C = 2 * Math.PI * 46;
// Light theme --color-c1 through --color-c5 from packages/theme/src/tokens.css.
const LIGHT = ['#0031cc', '#00a166', '#d08300', '#a355b4', '#8d94a0'];

export interface RingSegment { key: string; value: number; share: number; dash: number; offset: number }

/** v2 donut.tsx's arcs: one per part with value > 0, in part order. */
export function ringSegments(parts: { key: string; value: number }[], total: number): RingSegment[] {
  const arcTotal = parts.some((part) => part.value < 0)
    ? Math.max(total, parts.reduce((sum, part) => sum + Math.max(0, part.value), 0))
    : total;
  const segments: RingSegment[] = [];
  let before = 0;
  for (const { key, value } of parts) {
    if (value <= 0) continue;
    const share = arcTotal ? value / arcTotal : 0;
    const dash = Math.max(2, C * share - 2);
    const offset = arcTotal ? -C * before / arcTotal : 0;
    segments.push({ key, value, share, dash, offset });
    before += value;
  }
  return segments;
}

export function DonutRing({ testID, parts, total, centre, children }: {
  testID: string;
  parts: { key: string; value: number }[];
  total: number;
  centre: { figure: string; label: string };
  children: ReactNode;
}): JSX.Element {
  const [width, setWidth] = useState(0);
  const wide = width >= 360;
  const tokens = useCSSVariable(['--color-c1', '--color-c2', '--color-c3', '--color-c4', '--color-c5']);
  const colours = LIGHT.map((fallback, i) => {
    const token = Array.isArray(tokens) ? tokens[i] : undefined;
    return typeof token === 'string' && token.length > 0 ? token : fallback;
  });
  return (
    <View testID={testID} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      className={wide ? 'flex-row items-center gap-3' : 'gap-3'}>
      <View className="relative items-center justify-center self-center" style={{ width: 120, height: 120 }}>
        <Svg width={120} height={120} viewBox="0 0 120 120" aria-hidden>
          <G transform="rotate(-90 60 60)">
            {ringSegments(parts, total).map((segment) => (
              <Circle key={segment.key} r={46} cx={60} cy={60} strokeWidth={20} fill="none"
                stroke={colours[parts.findIndex((part) => part.key === segment.key)]}
                strokeDasharray={[segment.dash, C]} strokeDashoffset={segment.offset} />
            ))}
          </G>
        </Svg>
        <View className="absolute inset-0 z-10 items-center justify-center">
          <Text testID={`${testID}-figure`} numberOfLines={1} className="text-sm font-semibold text-foreground tabular-nums">{centre.figure}</Text>
          <Text testID={`${testID}-label`} numberOfLines={1} className="text-xs text-muted-foreground">{centre.label}</Text>
        </View>
      </View>
      <View className={wide ? 'min-w-0 flex-1' : 'w-full'}>{children}</View>
    </View>
  );
}
