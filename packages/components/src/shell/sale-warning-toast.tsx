// Port of WCPOS v2's backorder warning toast (MIT, WCPOS): packages/core/src/screens/main/pos/hooks/stock-guard-hook.ts
// raises a warning toast "{name} will be backordered" (pos_cart.will_be_backordered, en/core.json:1247) when an add or a
// quantity raise passes the stock of a product with notify backorders; the add itself still happens.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import type { SaleWarning } from '@tallyui/pos';
import { useT } from '../i18n';
import { AlertTriangleIcon } from '../ui/icon/alert-triangle-icon';
import { Toast, ToastClose, ToastTitle } from '../ui/toast';

// TallyUI's choice, matching AddedToCartToast: v2's sonner default duration was not read. A new warning restarts it.
const VISIBLE_MS = 4_000;

export interface SaleWarningToastProps {
  /** `useSale().warning`: the latest stock warning, or null before any. A new `seq` is a new warning. */
  warning: SaleWarning | null;
  testID?: string;
}

export function SaleWarningToast({ warning, testID = 'sale-warning-toast' }: SaleWarningToastProps) {
  const t = useT();
  // A warning already present at mount is old news and never shows.
  const lastSeq = useRef(warning?.seq);
  const [shown, setShown] = useState<SaleWarning | null>(null);

  useEffect(() => {
    if (warning == null) lastSeq.current = undefined;
    if (warning == null || warning.seq === lastSeq.current) return;
    lastSeq.current = warning.seq;
    setShown(warning);
  }, [warning]);

  useEffect(() => {
    if (shown === null) return;
    const timer = setTimeout(() => setShown(null), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  // The union is open to future kinds; only a backorder has copy today, so any other kind shows nothing.
  const title = shown?.kind === 'backorder' ? t('pos_cart.will_be_backordered', { name: shown.name }) : null;

  useEffect(() => {
    if (title !== null && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(title);
  }, [title]);

  if (title === null) return null;
  // top-24, not AddedToCartToast's top-4: v2 raises both toasts on the same tap and its sonner Toaster stacks them.
  // AddedToCartToast's one-line height stays 67.5 px (the shared Toast's p-6 plus border), so top-24 (96 px) still clears it. This toast's compact padding does not move the slot.
  // TallyUI's toasts are host-placed, so this one takes its own slot below the add toast and never covers it.
  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 top-24 z-50 items-center px-4">
      {/* role=alert with polite: a web live region inserted with its text is often not announced; the role makes it announce, polite keeps it from interrupting (differs from AddedToCartToast on purpose). */}
      <Toast
        testID={testID}
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        // v2's type: 'warning' toast in screens/v2/offline.jpg supplies the amber card, glyph and ink, as in ConnectivityToast.
        // Size, medium title and 16 px glyph with text 40 px in are Sonner 2.0.8's default card, as in ConnectivityToast.
        className="max-w-[356px] gap-2.5 p-4 pl-[13px] pr-8 border-warning/45 bg-warning-bg"
      >
        <AlertTriangleIcon size={16} className="text-warning-text" />
        <View className="flex-1 gap-1">
          <ToastTitle className="font-medium text-warning-text">{title}</ToastTitle>
        </View>
        <ToastClose iconClassName="text-warning-text" accessibilityLabel={t('common.close')} onPress={() => setShown(null)} />
      </Toast>
    </View>
  );
}
