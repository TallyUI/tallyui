import * as React from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { cn } from '@tallyui/theme';
import { Button } from '../button';
import { AlertTriangleIcon } from '../icon/alert-triangle-icon';
import { InfoCircleIcon } from '../icon/info-circle-icon';
import { SearchIcon } from '../icon/search-icon';
import type { SvgIconProps } from '../icon/svg-icon';
import { Text } from '../text';

type EmptyStateAction = { label: string; onPress: () => void; testID?: string };
type EmptyStateProps = {
  /** Default 'empty'. */
  kind?: 'empty' | 'no-results' | 'failed';
  title: string;
  description?: string;
  action?: EmptyStateAction;
  /** The kind's glyph by default; `null` draws none. */
  icon?: React.ComponentType<SvgIconProps> | null;
  /** Extra controls drawn under the message (and under `action`), centred in a row: e.g. a retry and a guide link. */
  children?: React.ReactNode;
  testID?: string; className?: string;
};

// Matches v2's EmptyState Icon size="3xl" (size-8, 32 px).
const GLYPH_SIZE = 32;

const KINDS = {
  empty: { glyph: InfoCircleIcon, glyphClass: 'text-muted-foreground' },
  'no-results': { glyph: SearchIcon, glyphClass: 'text-muted-foreground' },
  failed: { glyph: AlertTriangleIcon, glyphClass: 'text-warning-text' },
} as const;

export function EmptyState({ kind = 'empty', title, description, action, icon, children, testID, className }: EmptyStateProps): React.JSX.Element {
  const alerting = kind === 'failed' && !action;
  const spoken = React.useRef(alerting ? title : undefined);
  React.useEffect(() => {
    if (spoken.current && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(spoken.current);
  }, []);
  const Glyph = icon ?? KINDS[kind].glyph;
  const id = (part: string) => (testID ? `${testID}-${part}` : undefined);
  return (
    <View
      testID={testID}
      role={alerting ? 'alert' : 'group'}
      className={cn('items-center justify-center gap-2 px-6 py-10', className)}
    >
      {icon !== null && (
        <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Glyph size={GLYPH_SIZE} className={KINDS[kind].glyphClass} />
        </View>
      )}
      <Text testID={id('title')} role="heading" aria-level={3} className="text-center text-base font-medium text-foreground">{title}</Text>
      {description ? (
        <Text testID={id('description')} className="max-w-sm text-center text-base text-muted-foreground">{description}</Text>
      ) : null}
      {action && (
        <Button variant="outline" size="sm" className="mt-2 min-h-11" testID={action.testID ?? id('action')} onPress={action.onPress}>
          <Text>{action.label}</Text>
        </Button>
      )}
      {children !== null && children !== undefined && children !== false && (
        <View className="mt-2 flex-row flex-wrap items-center justify-center gap-3">{children}</View>
      )}
    </View>
  );
}
export type { EmptyStateProps, EmptyStateAction };
