// Port of WCPOS v2's OnlineStatusLogger and its toast (MIT, WCPOS): the settle rule and the three titles from
// packages/core/src/screens/main/components/online-status/online-status-logger.tsx, the description kept from the
// code's action hint as in packages/core/src/contexts/merchant-toast.ts, the text of SYNC121's actionHint in
// packages/utils/src/logger/error-registry.json, and the top-centre placement of apps/main/app/_layout.tsx:84.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import type { ConnectivityState } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { AlertTriangleIcon } from '../ui/icon/alert-triangle-icon';
import { Toast, ToastClose, ToastDescription, ToastTitle } from '../ui/toast';

// v2's CONNECTIVITY_SETTLE_MS: a verdict that reverts inside it is a flap, not an outage.
const SETTLE_MS = 5_000;
// How long the toast stays; TallyUI's choice, v2's Toaster passes no duration of its own.
const VISIBLE_MS = 4_000;
// v2 SYNC121's action hint, shown under both warnings.
const DESCRIPTION = 'connectivity_toast.description';

const TEXT: Record<ConnectivityState, { title: string; description?: string; warning: boolean }> = {
  offline: { title: 'connectivity_toast.offline', description: DESCRIPTION, warning: true },
  degraded: { title: 'connectivity_toast.degraded', description: DESCRIPTION, warning: true },
  online: { title: 'connectivity_toast.online', warning: false },
};

export interface ConnectivityToastProps {
  /** The till's connectivity verdict, e.g. a `@tallyui/database` connectivity tracker's `state`. */
  state: ConnectivityState;
  testID?: string;
}

export function ConnectivityToast({ state, testID = 'connectivity-toast' }: ConnectivityToastProps) {
  const t = useT();
  const previous = useRef(state);
  const lastShown = useRef(state);
  const [shown, setShown] = useState<ConnectivityState | null>(null);

  useEffect(() => {
    if (state === previous.current) return;
    previous.current = state;
    const timer = setTimeout(() => {
      if (state === lastShown.current) return;
      lastShown.current = state;
      setShown(state);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (shown === null) return;
    const timer = setTimeout(() => setShown(null), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  let announcement: string | null = null;
  if (shown !== null) {
    const { title, description } = TEXT[shown];
    announcement = description ? `${t(title)} ${t(description)}` : t(title);
  }
  useEffect(() => {
    if (announcement !== null && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  if (shown === null) return null;
  const { title, description, warning } = TEXT[shown];
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-4 z-50 items-center px-4">
      <Toast
        testID={testID}
        accessibilityLiveRegion="polite"
        // screens/v2/offline.jpg supplies the amber card, glyph and ink; its app-specific Help button is omitted.
        // Size, medium title and 16 px glyph with text 40 px in are Sonner 2.0.8's default card, which v2 draws unstyled.
        className={cn('max-w-[356px] p-4 pr-8', warning ? 'gap-2.5 pl-[13px] border-warning/45 bg-warning-bg' : 'gap-3 border-success')}
      >
        {warning ? <AlertTriangleIcon size={16} className="text-warning-text" /> : <View aria-hidden className="absolute inset-0 bg-success/15" />}
        <View className="flex-1 gap-1">
          <ToastTitle className={cn('font-medium', warning && 'text-warning-text')}>{t(title)}</ToastTitle>
          {description ? <ToastDescription className="text-warning-text">{t(description)}</ToastDescription> : null}
        </View>
        <ToastClose
          iconClassName={warning ? 'text-warning-text' : undefined}
          accessibilityLabel={t('common.close')}
          onPress={() => setShown(null)}
        />
      </Toast>
    </View>
  );
}
