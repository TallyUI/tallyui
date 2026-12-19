// Port of WCPOS v2 `apps/main/app/(app)/(drawer)/_layout.tsx` (the permanent rail on wide, the front
// drawer on phones) and the layout boundary of `packages/components/src/lib/device.ts`, MIT, WCPOS.
import * as React from 'react';
import { View } from 'react-native';
import { cn } from '@tallyui/theme';
import { useIsPhone } from '../lib/use-is-phone';
import type { ShellNavItem } from './nav-item';
import { NavDrawer } from './nav-drawer';
import { NavRail } from './nav-rail';
import { ShellContext, type ShellState } from './shell-context';

export interface AppShellProps {
  navItems: ShellNavItem[];
  activeId?: string;
  /** Routing is the app's: it maps the pressed item's id to its own route. */
  onNavigate: (id: string) => void;
  /** Drawn above the page (a `RegisterBar`); its menu button opens the drawer on phones. */
  registerBar?: React.ReactNode;
  /** Drawn at the foot of the rail on wide windows and of the drawer on phones (a version line). */
  navFooter?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  testID?: string;
}

/** The POS frame: the nav rail beside the page on wide windows, a slide-over drawer on phones. */
export function AppShell({
  navItems,
  activeId,
  onNavigate,
  registerBar,
  navFooter,
  children,
  className,
  testID = 'app-shell',
}: AppShellProps) {
  // v2's useIsPhone: under 768 wide or 480 tall (the layout viewport on web, so an on-screen keyboard does not flip the shell).
  const phone = useIsPhone();
  const [menuOpen, setMenuOpen] = React.useState(false);
  // Widening past the boundary swaps the drawer for the rail; it must not reopen on the next shrink.
  if (!phone && menuOpen) setMenuOpen(false);
  const openMenu = React.useCallback(() => setMenuOpen(true), []);
  const shell = React.useMemo<ShellState>(() => ({ phone, openMenu: phone ? openMenu : undefined }), [phone, openMenu]);
  const page = (
    <View className="min-w-0 flex-1">
      {registerBar}
      <View className="flex-1">{children}</View>
    </View>
  );
  return (
    <ShellContext.Provider value={shell}>
      <View testID={testID} className={cn('flex-1 bg-background', !phone && 'flex-row', className)}>
        {!phone && <NavRail items={navItems} activeId={activeId} onNavigate={onNavigate} footer={navFooter} />}
        {page}
        {phone && (
          <NavDrawer
            open={menuOpen}
            onOpenChange={setMenuOpen}
            items={navItems}
            activeId={activeId}
            onNavigate={onNavigate}
            footer={navFooter}
          />
        )}
      </View>
    </ShellContext.Provider>
  );
}
