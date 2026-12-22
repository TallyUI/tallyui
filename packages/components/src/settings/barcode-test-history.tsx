import { ScrollView, View } from 'react-native';
import type { TraceAnalysis } from '@tallyui/pos';
import { useT } from '../i18n';
import { Text } from '../ui/text';

// v2 caps the displayed bar height at 60 ms.
const BAR_HEIGHT_CAP_MS = 60;
// Under each bar: gap-0.5 (2px) + glyph line (text-xs, 16px) + gap-0.5 (2px) + gap label (16px). v2 uses 28, which puts the line 8px low.
const LABELS_HEIGHT_PX = 36;

export function keyGlyph(key: string): string {
  if (key === 'Shift') return '⇧';
  if (key === 'Enter' || key === 'Return') return '↵';
  return key;
}

export function historyResult(entry: TraceAnalysis): 'scan' | 'typing' | 'too short' {
  if (!entry.detectedAsScan) return 'typing';
  return entry.tooShort ? 'too short' : 'scan';
}

export function BarcodeTimingChart({ analysis, keys, threshold }: {
  analysis: TraceAnalysis; keys: readonly string[]; threshold: number;
}) {
  const t = useT();
  return (
    <View testID="barcode-test-chart" className="gap-1">
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View className="relative flex-row items-end gap-1 pt-2" style={{ height: 96 }}>
          <View className="absolute left-0 right-0 border-t border-dashed border-border"
            style={{ bottom: Math.min(threshold, BAR_HEIGHT_CAP_MS) + LABELS_HEIGHT_PX }} />
          {analysis.gaps.map((gap, index) => {
            const key = keys[index] ?? '';
            const glyph = keyGlyph(key);
            const overThreshold = index > 0 && gap > threshold;
            const label = index === 0 ? key : overThreshold
              ? t('barcode_scanning.chart_bar_over', { key, gap: Math.round(gap) })
              : t('barcode_scanning.chart_bar', { key, gap: Math.round(gap) });
            const testID = `barcode-test-bar-${index}`;
            return (
              <View key={index} testID={testID} className="w-6 items-center gap-0.5"
                accessible role="img" accessibilityLabel={label}>
                <View className={`w-4 rounded-t-sm ${overThreshold ? 'bg-warning' : 'bg-primary'}`}
                  style={{ height: Math.max(3, Math.min(gap, BAR_HEIGHT_CAP_MS)) }} />
                <Text className="font-mono text-xs text-foreground">{glyph}</Text>
                <Text testID={`${testID}-gap`} className="text-xs text-muted-foreground">
                  {index === 0 ? '—' : String(Math.round(gap))}
                </Text>
              </View>
            );
          })}
          {analysis.gaps.length === 0 && (
            <Text testID="barcode-test-chart-empty" className="text-xs text-muted-foreground">
              {t('barcode_scanning.chart_empty')}
            </Text>
          )}
        </View>
      </ScrollView>
      <Text testID="barcode-test-chart-legend" className="text-xs text-muted-foreground">
        {t('barcode_scanning.chart_legend', { threshold })}
      </Text>
    </View>
  );
}

const resultClasses = {
  scan: { ground: 'bg-success/15', text: 'text-foreground' },
  'too short': { ground: 'bg-warning/15', text: 'text-foreground' },
  typing: { ground: 'bg-muted', text: 'text-muted-foreground' },
};

export function BarcodeTestHistory({ history }: { history: readonly TraceAnalysis[] }) {
  const t = useT();
  return (
    <View testID="barcode-test-history" className="gap-1 pb-4">
      <Text className="text-base font-medium text-foreground">{t('barcode_scanning.recent_attempts')}</Text>
      {history.map((entry, index) => {
        const testID = `barcode-test-history-${index}`;
        const result = historyResult(entry);
        const { ground, text } = resultClasses[result];
        return (
          <View key={index} testID={testID} className="flex-row items-center gap-2 rounded-lg border border-border bg-card p-3">
            <Text testID={`${testID}-code`} className="flex-1 font-mono text-sm text-foreground" numberOfLines={1}>
              {entry.code || entry.raw || '—'}
            </Text>
            <View testID={`${testID}-result`}
              className={`h-5 min-w-5 items-center justify-center rounded-full px-1.5 ${ground}`}>
              <Text className={`text-xs font-bold ${text}`} numberOfLines={1}>
                {result === 'scan' ? t('barcode_scanning.result_scan')
                  : result === 'too short' ? t('barcode_scanning.result_too_short') : t('barcode_scanning.result_typing')}
              </Text>
            </View>
            <Text testID={`${testID}-avg`} className="w-16 text-right text-xs text-muted-foreground">
              {Number.isFinite(entry.avgGapMs) ? t('barcode_scanning.avg_ms', { avg: Math.round(entry.avgGapMs) }) : '—'}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
