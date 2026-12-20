import type { ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { AppShell, RegisterBar } from '@tallyui/components';
import { DEMO_NAV } from './demo-nav';
import { DEMO_ACTOR, useDemoRegister } from './use-demo-register';

export const DEMO_ROUTES: Record<string, Href> = {
  pos: '/pos',
  products: '/pos/products-screen',
  orders: '/pos/order-table',
  customers: '/pos/customers',
  reports: '/pos/reports/sales',
  settings: '/pos/display-settings',
};
const navItems = DEMO_NAV.filter(({ id }) => id in DEMO_ROUTES);

// v2 hides the header on these screens because its drawer layout draws the navigation.
export function DemoShell({ active, children }: { active: 'products' | 'customers' | 'settings'; children: ReactNode }) {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const phone = width < 768 || height < 480;
  const { register } = useDemoRegister({ enabled: false });
  const onNavigate = (id: string) => {
    if (id !== active) router.replace(DEMO_ROUTES[id]);
  };
  const registerBar = phone ? (
    <RegisterBar register={register} registerId="demo-register" online multiRegister
      storeName="Demo Store" registerName="Front counter" cashier={{ name: DEMO_ACTOR.name }}
      onOpenPanel={() => {}} />
  ) : undefined;
  return (
    <AppShell navItems={navItems} activeId={active} onNavigate={onNavigate} registerBar={registerBar}>
      {children}
    </AppShell>
  );
}
