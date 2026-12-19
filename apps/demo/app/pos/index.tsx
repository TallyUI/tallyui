import { Text, Pressable, ScrollView } from 'react-native';
import { Link, Stack } from 'expo-router';
import { MUTED_FOREGROUND } from '../../lib/theme-colors';

const screens = [
  // App shell
  { href: '/pos/app-shell', label: 'AppShell' },
  { href: '/pos/connectivity-toast', label: 'ConnectivityToast' },
  { href: '/pos/resizable-split', label: 'ResizableSplit' },
  // Input
  { href: '/pos/quantity-stepper', label: 'QuantityStepper' },
  // Cart
  { href: '/pos/open-sale-tabs', label: 'OpenSaleTabs' },
  { href: '/pos/discount-badge', label: 'DiscountBadge' },
  { href: '/pos/cart-note-input', label: 'CartNoteInput' },
  { href: '/pos/customer-dropdown', label: 'CustomerDropdown' },
  { href: '/pos/guest-address', label: 'Guest address' },
  { href: '/pos/customers', label: 'Customers screen' },
  { href: '/pos/cart-panel', label: 'CartPanel' },
  { href: '/pos/sale-charges', label: 'Cart charges' },
  { href: '/pos/sale-note', label: 'Cart note' },
  { href: '/pos/add-fee', label: 'Add Fee' },
  { href: '/pos/add-discount', label: 'Add Discount (coupon)' },
  // Product
  { href: '/pos/category-nav', label: 'CategoryNav' },
  { href: '/pos/product-variant-picker', label: 'ProductVariantPicker' },
  { href: '/pos/products-screen', label: 'Products screen' },
  { href: '/pos/products-edit', label: 'Products edit' },
  { href: '/pos/phone-sale', label: 'Phone sale' },
  { href: '/pos/wide-sale', label: 'Wide sale' },
  { href: '/pos/split-sale', label: 'Split sale' },
  { href: '/pos/terminal-sale', label: 'Terminal sale' },
  // Checkout
  { href: '/pos/cash-tendered', label: 'CashTendered' },
  { href: '/pos/change-display', label: 'ChangeDisplay' },
  { href: '/pos/receipt-sheet', label: 'ReceiptSheet' },
  { href: '/pos/customer-display', label: 'Customer display' },
  // Order
  { href: '/pos/order-status-badge', label: 'OrderStatusBadge' },
  { href: '/pos/order-card', label: 'OrderCard' },
  { href: '/pos/order-detail', label: 'OrderDetail' },
  { href: '/pos/order-table', label: 'OrderTable' },
  { href: '/pos/needs-attention', label: 'Needs attention' },
  // Register
  { href: '/pos/cash-count-input', label: 'CashCountInput' },
  { href: '/pos/register-open-close', label: 'RegisterOpenClose' },
  { href: '/pos/register/picker', label: 'RegisterPicker' },
  { href: '/pos/register/open', label: 'OpenRegisterCard' },
  { href: '/pos/register/bar', label: 'RegisterBar' },
  { href: '/pos/register/cashier', label: 'CashierSheet' },
  { href: '/pos/register/movement', label: 'MovementSheet' },
  { href: '/pos/register/panel', label: 'RegisterPanel' },
  { href: '/pos/register/column', label: 'RegisterColumn' },
  { href: '/pos/register/blind', label: 'RegisterPanel (blind)' },
  { href: '/pos/register/count', label: 'RegisterCount' },
  { href: '/pos/register/count-blind', label: 'RegisterCount (blind)' },
  { href: '/pos/register/closure', label: 'ClosureSheet' },
  { href: '/pos/register/recount', label: 'RecountSheet' },
  { href: '/pos/tap-targets', label: 'Tap targets' },
  // Reports
  { href: '/pos/reports/sales', label: 'Sales room' },
  { href: '/pos/reports/closures', label: 'Closures room' },
  // Settings
  { href: '/pos/connector-status', label: 'ConnectorStatus' },
  { href: '/pos/settings-group', label: 'SettingsGroup' },
  { href: '/pos/display-settings', label: 'DisplaySettings' },
  { href: '/pos/printing-settings', label: 'PrintingSettings' },
  { href: '/pos/barcode-scanning-settings', label: 'BarcodeScanningSettings' },
  { href: '/pos/store-settings-choice', label: 'StoreSettingsChoiceScreen' },
] as const;

export default function POSIndex() {
  return (
    <>
      <Stack.Screen options={{ title: 'POS Components' }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: '#fff' }}
        contentContainerStyle={{ padding: 16, gap: 8 }}
      >
        <Text style={{ fontSize: 13, fontWeight: '600', color: MUTED_FOREGROUND, marginBottom: 4 }}>
          POS-specific components from @tallyui/components. Tap to see demos.
        </Text>
        {screens.map(({ href, label }) => (
          <Link key={href} href={href} asChild>
            <Pressable
              style={{
                backgroundColor: '#f3f4f6',
                padding: 16,
                borderRadius: 10,
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 16, fontWeight: '600', color: '#111827' }}>{label}</Text>
              <Text style={{ fontSize: 18, color: '#9ca3af' }}>&rsaquo;</Text>
            </Pressable>
          </Link>
        ))}
      </ScrollView>
    </>
  );
}
