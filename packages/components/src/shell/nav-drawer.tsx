// Port of WCPOS v2 `packages/core/src/screens/main/components/drawer-content/index.tsx` (the `front`
// presentation) and the drawer options of `apps/main/app/(app)/(drawer)/_layout.tsx`, MIT, WCPOS.
import * as React from 'react';
import { Animated, Platform, Pressable, View } from 'react-native';
import { useEscapeDismiss, useFocusTrap } from '@tallyui/primitives';
import { useT } from '../i18n';
import { draws } from '../lib/draws';
import { NavButton, splitGroups, type ShellNavItem } from './nav-item';
import { useShortcutBlock } from './shortcuts';

/** v2's phone drawer width, a literal there too (`drawerStyle.width: phone ? 200 : railWidth`). */
const DRAWER_WIDTH = 200;
const SLIDE_MS = 200;
const FOCUSABLE = 'button, [href], input, [tabindex]:not([tabindex="-1"])';

export interface NavDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: ShellNavItem[];
  activeId?: string;
  onNavigate: (id: string) => void;
  /** Drawn above the items (a store name or logo). */
  header?: React.ReactNode;
  /** Drawn at the foot of the panel, under the items (a version line). */
  footer?: React.ReactNode;
  testID?: string;
}

/**
 * The phone's navigation: a 200-wide panel that slides over the screen from the left, v2's
 * `drawerType: 'front'`, with a backdrop that closes it. Pressing the current page only closes it.
 * Escape and Android back close the drawer only when it tops the primitives layer stack.
 * On web, focus moves in on open and returns on close. Only the top trap keeps Tab inside.
 */
export function NavDrawer({ open, onOpenChange, items, activeId, onNavigate, header, footer, testID = 'nav-drawer' }: NavDrawerProps) {
  const [mounted, setMounted] = React.useState(open);
  const offset = React.useRef(new Animated.Value(open ? 0 : -DRAWER_WIDTH)).current;
  const panel = React.useRef<View>(null);
  const t = useT();
  if (open && !mounted) setMounted(true);

  React.useEffect(() => {
    if (!mounted) return;
    const animation = Animated.timing(offset, {
      toValue: open ? 0 : -DRAWER_WIDTH,
      duration: SLIDE_MS,
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start(({ finished }) => {
      if (finished && !open) setMounted(false);
    });
    return () => animation.stop();
  }, [open, mounted, offset]);

  const close = React.useCallback(() => onOpenChange(false), [onOpenChange]);
  const panelId = React.useId();
  const layerId = useEscapeDismiss(open && mounted, close);
  useFocusTrap(open && mounted, panelId, layerId);
  function focusPanel() {
    if (Platform.OS !== 'web') return;
    const root = panel.current as unknown as HTMLElement | null;
    root?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }
  React.useEffect(() => {
    if (open && mounted) focusPanel();
  }, [open, mounted]);
  // Desk ruling on #1553: any overlay that takes focus blocks chords; released as the exit slide starts (#1545 ruling b).
  useShortcutBlock(open);

  if (!mounted) return null;
  const [top, bottom] = splitGroups(items);
  const renderItem = (item: ShellNavItem) => (
    <NavButton
      key={item.id}
      item={item}
      labelled
      active={item.id === activeId}
      onPress={() => {
        if (item.id !== activeId) onNavigate(item.id);
        close();
      }}
    />
  );
  return (
    <View testID={testID} className="absolute inset-0 z-50" pointerEvents={open ? 'auto' : 'none'}>
      <Animated.View
        className="absolute inset-0"
        style={{ opacity: offset.interpolate({ inputRange: [-DRAWER_WIDTH, 0], outputRange: [0, 1] }) }}
      >
        <Pressable
          testID={`${testID}-backdrop`}
          accessibilityLabel={t('shell_nav.close_menu')}
          className="flex-1 bg-scrim"
          onPress={() => {
            // Move focus off the backdrop and into the panel so the trap restores the opener.
            focusPanel();
            close();
          }}
        />
      </Animated.View>
      <Animated.View
        ref={panel}
        nativeID={panelId}
        role="dialog"
        aria-modal
        aria-label={t('shell_nav.menu')}
        testID={`${testID}-panel`}
        className="absolute bottom-0 left-0 top-0 border-r border-sidebar-border bg-sidebar shadow-lg"
        style={{ width: DRAWER_WIDTH, transform: [{ translateX: offset }] }}
      >
        {header}
        <View role="navigation" aria-label={t('shell_nav.main')} className="flex-1 p-2">
          <View>{top.map(renderItem)}</View>
          {bottom.length > 0 && <View className="mt-auto">{bottom.map(renderItem)}</View>}
        </View>
        {draws(footer) ? <View testID={`${testID}-footer`}>{footer}</View> : null}
      </Animated.View>
    </View>
  );
}
