import {
  ActivityHeartbeatIcon, CashRegisterIcon, ChartLineIcon, DiscountIcon, GiftIcon,
  MessageQuestionIcon, ReceiptIcon, SettingsIcon, UsersIcon, type ShellNavItem,
} from '@tallyui/components';

/**
 * v2's nine drawer routes in its order, with its icons (`DRAWER_ICONS` and the `Drawer.Screen` list in
 * apps/main/app/(app)/(drawer)/_layout.tsx): health starts the bottom group and carries v2's only count.
 * Icons are drawn at v2's rail size and stroke.
 * The AppShell and phone sale screens share these routes.
 */
export const DEMO_NAV: ShellNavItem[] = [
  { id: 'pos', label: 'POS', icon: <CashRegisterIcon size={24} strokeWidth={1.5} /> },
  { id: 'products', label: 'Products', icon: <GiftIcon size={24} strokeWidth={1.5} /> },
  { id: 'orders', label: 'Orders', icon: <ReceiptIcon size={24} strokeWidth={1.5} /> },
  { id: 'coupons', label: 'Coupons', icon: <DiscountIcon size={24} strokeWidth={1.5} /> },
  { id: 'customers', label: 'Customers', icon: <UsersIcon size={24} strokeWidth={1.5} /> },
  { id: 'reports', label: 'Reports', icon: <ChartLineIcon size={24} strokeWidth={1.5} /> },
  {
    id: 'health',
    label: 'Store health',
    icon: <ActivityHeartbeatIcon size={24} strokeWidth={1.5} />,
    badge: 2,
    group: 'bottom',
  },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon size={24} strokeWidth={1.5} />, group: 'bottom' },
  { id: 'support', label: 'Support', icon: <MessageQuestionIcon size={24} strokeWidth={1.5} />, group: 'bottom' },
];
