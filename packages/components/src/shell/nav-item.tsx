// Port of WCPOS v2 `packages/components/src/nav-item/index.tsx` (the `drawer` size), MIT, WCPOS.
import * as React from 'react';
import { Pressable, View, type PressableProps } from 'react-native';
import { TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Text } from '../ui/text';

export interface ShellNavItem {
  id: string;
  label: string;
  /** An icon element drawn in currentColor (`createSvgIcon`), 24 px. */
  icon: React.ReactNode;
  /** A count or short text on the icon's shoulder, or `true` for a dot with no text; nothing when undefined, false, 0 or ''. */
  badge?: number | string | boolean;
  /** The badge's colour: `destructive` (default, red) for counts that need action, `warning` (amber) for a status such as a till not ready to sell. */
  badgeTone?: 'destructive' | 'warning';
  /** What the badge means in words, e.g. 'Not ready to sell' or '3 unsynced': read with the label by screen readers and shown in the rail's hint while the badge is shown, so a status never reads by colour alone. */
  badgeLabel?: string;
  /** `bottom` items sit in the group pinned to the end of the rail or drawer (v2's `marginTop: 'auto'`). */
  group?: 'top' | 'bottom';
}

/** The items in their two groups, in the order given: v2's top group and its bottom group. */
export function splitGroups(items: ShellNavItem[]): [ShellNavItem[], ShellNavItem[]] {
  return [items.filter((item) => item.group !== 'bottom'), items.filter((item) => item.group === 'bottom')];
}

/** Whether the item shows a dot or a count or text pill. */
export function badgeShown(item: ShellNavItem): boolean {
  const { badge } = item;
  return badge === true || (typeof badge === 'number' && badge !== 0) || (typeof badge === 'string' && badge !== '');
}

/** The accessible name and rail hint use the catalogue to join the label and visible badge meaning. */
export function navItemLabel(item: ShellNavItem, t: ReturnType<typeof useT>): string {
  return badgeShown(item) && item.badgeLabel ? t('shell_nav.label_with_badge', { label: item.label, badge: item.badgeLabel }) : item.label;
}

type NavButtonProps = Omit<PressableProps, 'children'> & {
  item: ShellNavItem;
  active: boolean;
  /** The drawer's labelled row; the rail draws the icon-only square. */
  labelled?: boolean;
};

/**
 * One nav entry: `h-12 rounded-lg` as v2's drawer size. On the sidebar wash the active square lifts
 * to `rail-selected` with the selected ink.
 */
export const NavButton = React.forwardRef<View, NavButtonProps>(function NavButton(
  { item, active, labelled = false, className, ...props },
  ref,
) {
  const t = useT();
  const tint = active ? 'text-rail-selected-foreground' : 'text-sidebar-foreground';
  const toneBg = item.badgeTone === 'warning' ? 'bg-warning' : 'bg-destructive';
  const toneInk = item.badgeTone === 'warning' ? 'text-warning-foreground' : 'text-destructive-foreground';
  return (
    <Pressable
      ref={ref}
      role="button"
      aria-current={active ? 'page' : undefined}
      accessibilityLabel={navItemLabel(item, t)}
      testID={`nav-item-${item.id}`}
      className={cn(
        'h-12 flex-row items-center rounded-lg web:transition-colors',
        labelled ? 'gap-3 px-3' : 'w-12 justify-center',
        active ? 'bg-rail-selected' : 'web:hover:bg-rail-accent active:bg-rail-accent',
        'web:focus-visible:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring',
        typeof className === 'string' ? className : undefined,
      )}
      {...props}
    >
      <View className={cn('h-6 w-6 items-center justify-center', tint)}>
        {/* The icon arrives as a slot: the context gives it the tint (on web the svg carries the class). */}
        <TextClassContext.Provider value={tint}>{item.icon}</TextClassContext.Provider>
        {item.badge === true ? (
          <View testID={`nav-item-${item.id}-badge`} className={cn('absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full', toneBg)} />
        ) : badgeShown(item) && (
          <View
            testID={`nav-item-${item.id}-badge`}
            className={cn('absolute -right-2 -top-1 h-4 min-w-4 items-center justify-center rounded-full', toneBg, 'px-1')}
          >
            <Text className={cn('text-2xs font-semibold', toneInk)}>{item.badge}</Text>
          </View>
        )}
      </View>
      {labelled && (
        <Text className={cn('flex-1 text-base', active ? 'text-rail-selected-foreground' : 'text-sidebar-foreground')} numberOfLines={1}>
          {item.label}
        </Text>
      )}
    </Pressable>
  );
});
