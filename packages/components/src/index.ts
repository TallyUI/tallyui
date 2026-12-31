/// <reference path="./uniwind-env.d.ts" />

// Generic UI components
export * from './ui';

// Scale
export {
  ScaleProvider, useScale, usePointer, MinTargetBand,
  type ScaleProviderProps, type ScaleScopeProps, type ScaleState, type MinTargetBandProps,
} from './scale';

// Product components
export {
  ProductTitle,
  ProductPrice,
  ProductImage,
  ProductSku,
  ProductStockBadge,
  ProductCard,
  ProductGrid,
  ProductTable,
  ViewToggle,
  type ViewToggleProps,
  defaultProductColumns,
  useDefaultProductColumns,
  productsScreenColumns,
  useProductsScreenColumns,
  ProductEditSheet,
  type ProductEditSheetProps,
  EntryKeypad,
  type EntryKeypadProps,
  KEYPAD_CELLS,
  posProductColumns, usePosProductColumns, type PosProductColumnId, type PosProductColumnsOptions,
  type ProductTableProps,
  type ProductTableColumn,
  type ProductTitleProps,
  type ProductPriceProps,
  type ProductImageProps,
  type ProductSkuProps,
  type ProductStockBadgeProps,
  type ProductCardProps,
  type ProductGridProps,
  ProductList,
  type ProductListProps,
  CategoryNav,
  type CategoryNavProps,
  type CategoryItem,
  ProductVariantPicker,
  type ProductVariantPickerProps,
  type VariantOption,
  InCartBadge,
  type InCartBadgeProps,
  CategoryTile,
  type CategoryTileProps,
  VariationPicker,
  type VariationPickerProps,
  CameraScanButton,
  type CameraScanButtonProps,
  CameraScannerPanel,
  FLASH_DURATION_MS,
  SCANNER_MIN_HEIGHT,
  SCANNER_MAX_HEIGHT,
  SCANNER_DEFAULT_HEIGHT,
  type CameraScannerPanelProps,
  ScannerViewfinder,
  type ViewfinderProps,
} from './product';

// Cart components
export {
  CartLine,
  CartChargeLine,
  CartTotal,
  CartPanel,
  DiscountBadge,
  CartNoteInput,
  type CartLineProps,
  type CartChargeLineProps,
  type CartTotalProps,
  type CartPanelProps,
  type DiscountBadgeProps,
  type CartNoteInputProps,
  CartLineActions,
  type CartLineActionsProps,
  type CartAction,
  CartColumnHeads,
  type CartColumnHeadsProps,
  CartColumnsForm,
  type CartColumnsFormProps,
  cartColumnIds,
  type CartColumnId,
  type CartColumnSettings,
  CartFoot,
  type CartFootProps,
  type CartFootAction,
  CartLineStrip,
  CartLineStripGroup,
  type CartLineStripProps,
} from './cart';

// Input components
export {
  SearchInput,
  type SearchInputProps,
  FilterChip,
  FilterChipGroup,
  type FilterChipProps,
  type FilterChipGroupProps,
  type ChipItem,
  QuantityStepper,
  type QuantityStepperProps,
  Keypad,
  DIGIT_ROWS,
  type KeypadKey,
  type KeypadProps,
} from './input';

// Customer components
export {
  CustomerCard,
  CustomerSelect,
  CUSTOMER_PAGE_SIZE,
  CustomerPicker,
  type CustomerPickerProps,
  type CustomerCardProps,
  type CustomerSelectProps,
  CustomerForm,
  type CustomerFormProps,
  type CustomerFormValues,
  CustomerEditor,
  type CustomerEditorProps,
  CustomerOrderHistory,
  type CustomerOrderHistoryProps,
  CustomerDropdown,
  type CustomerDropdownProps,
  CustomersList,
  type CustomersListProps,
  type CustomersListSort,
  AddressFields,
  ShippingAddressFields,
  type AddressFieldsProps,
  type ShippingAddressFieldsProps,
  AddressEditor,
  type AddressEditorProps,
  type AddressEditorValue,
} from './customer';
export { addressLines } from './customer/address-lines';

// Checkout components
export {
  PaymentMethodCard,
  PaymentSelector,
  type PaymentMethodCardProps,
  type PaymentSelectorProps,
  type PaymentMethod,
  type PaymentSelectorMethod,
  OrderSummaryLine,
  OrderSummary,
  type OrderSummaryLineProps,
  type OrderSummaryProps,
  type OrderSummaryPayment,
  ChangeDisplay,
  type ChangeDisplayProps,
  CashTendered,
  type CashTenderedProps,
  ReceiptPreview,
  type ReceiptPreviewProps,
  type ReceiptItem,
} from './checkout';

// Order components
export {
  OrderStatusBadge,
  type OrderStatusBadgeProps,
  type OrderStatus,
  OrderCard,
  type OrderCardProps,
  OrderList,
  type OrderListProps,
  OrderCustomer,
  type OrderCustomerProps,
  OrderDetail,
  type OrderDetailProps,
  type OrderDetailLineItem,
  type OrderDetailFeeLine,
  type OrderDetailMetaPart,
  OrderDetailActions,
  type OrderDetailActionsProps,
  OrderEditForm,
  type OrderEditFormProps,
  type OrderEditRowName,
  type OrderEditRow,
  type OrderEditChange,
  type OrderEditSaveResult,
  type OrderEditCustomer,
  type OrderEditStatusOption,
  type OrderEditStatusUnavailable,
  RefundForm,
  type RefundFormProps,
  type RefundFormValue,
  RefundModal,
  type RefundModalProps,
  RefundNeedsAdminNotice,
  type RefundNeedsAdminNoticeProps,
  RefundNotSentNotice,
  type RefundNotSentNoticeProps,
  SalePayments,
  type SalePaymentsProps,
  OrderFilterBar,
  type OrderFilterBarProps,
  type OrderFilterOption,
  type OrderFilterPill,
  type PaymentMethodKind,
  OrderTable,
  type OrderTableColumn,
  type OrderTableProps,
  type OrderTableSort,
  useStoreOrderColumns,
  DEFAULT_STORE_ORDER_COLUMNS,
  type StoreOrderColumnsOptions,
  useStoreOrderListRow,
  type StoreOrderListRowOptions,
  useRowKeyboard,
  type RowKeyboard,
} from './order';
export type { OrderDetailTaxLine } from './order';
export type { OrderDetailReleasedPayment } from './order/order-detail';

export {
  JsonTree,
  type JsonTreeProps,
  RecordTabs,
  type RecordTab,
  type RecordTabsProps,
} from './record';

// Register components
export {
  CashCountInput,
  type CashCountInputProps,
  type Denomination,
  RegisterSummary,
  type RegisterSummaryProps,
  type TransactionSummary,
  RegisterOpenClose,
  type RegisterOpenCloseProps,
  RegisterPicker,
  type RegisterPickerProps,
  type RegisterPickerRegister,
  OpenRegisterCard,
  type OpenRegisterCardProps,
  RegisterBar,
  type RegisterBarProps,
  describeRegisterBarPill,
  type RegisterBarPill,
  MovementSheet,
  type MovementSheetProps,
  RegisterPanel,
  type RegisterPanelProps,
  RegisterColumn,
  type RegisterColumnProps,
  RegisterCount,
  APPROVAL_REQUIRED_TEXT,
  tenderLabel,
  type RegisterCountProps,
  ClosureSheet,
  type ClosureSheetProps,
  RecountSheet,
  type RecountSheetProps,
  SwitchConfirm,
  type SwitchConfirmProps,
  HandoverSlip,
  type HandoverSlipProps,
  CashierSheet,
  type CashierSheetProps,
} from './register';
export type { CashierSheetCashier, CashierSheetDrawer, CashierSheetHandTo, CashierSheetPlace } from './register/cashier-sheet';

// Settings components
export {
  SettingsRow,
  type SettingsRowProps,
  SettingsGroup,
  type SettingsGroupProps,
  ConnectorStatus,
  type ConnectorStatusProps,
  type ConnectionStatus,
  DisplaySettings,
  type DisplaySettingsProps,
  TaxCalculationSettings,
  type TaxCalculationSettingsProps,
  CustomerDisplaySettings,
  type CustomerDisplaySettingsProps,
  PrintingSettings,
  type PrintingSettingsProps,
  PrinterForm,
  type PrinterFormProps,
  type PrinterFormDraft,
  type PrinterConnection,
  type DiscoveredPrinter,
  type PrinterSearch,
  type PrinterSearchProgress,
  type PrinterWebEndpoint,
  BarcodeScanningSettings,
  type BarcodeScanningSettingsProps,
  type BarcodeScanningValues,
  type BarcodeSoundTheme,
  type BarcodeSoundValues,
  type BarcodeSoundProps,
} from './settings';

// Tax components
export { TaxBasedOn, type TaxBasedOnProps } from './tax';

// Sale components
export {
  Cart, PickStepper, CartBar, Tender, SplitTender, TenderPane, type TenderPaneProps, PaidHeadline, type PaidHeadlineTender, DiscountForm, DiscountChips, parseDiscount, discountLabel,
  CheckoutTitle, type CheckoutTitleProps,
  PriceForm, parsePrice, LinePopover, type LinePopoverProps,
  QuantityKeypad, type QuantityKeypadProps,
  ChargeForm, type ChargeFormProps,
  OrderNoteSheet, type OrderNoteSheetProps,
  Catalogue, CatalogueSettingsForm, type CatalogueSettingsFormProps, formatStockSyncTime, Receipt, ReceiptSheet, ReceiptEmailForm, type ReceiptEmailFormProps, type ReceiptSheetProps, type ReceiptSheetEmail, type ReceiptSheetTemplate, injectPrintStyle, SyncStatus, syncStatusQuiet, OrdersList, OrderSyncNotices, type OrderSyncNoticesProps, type OrderHistoryRow, orderReference,
  ParkedSales, type ParkedSalesProps, OpenSaleTabs, type OpenSaleTabsProps, OpenSalesList, type OpenSalesListProps, CustomerDisplayScreen,
  CustomerDisplayPairing, type CustomerDisplayPairingProps,
  ReaderConnection, type ReaderConnectionProps, TerminalLegView, type TerminalLegViewProps, type TerminalLegPhase, useDriverStatus,
  ProductFilterBar, DEFAULT_PRODUCT_FILTERS, PRODUCT_FILTER_CHIPS, type ProductFilterBarProps, type ProductFilterChip, type FilterChipMenuItem, type ProductFilters, type ProductTermFilter, type FilterOption,
} from './sale';
export type { DiscountCoupon } from './sale/discount-form';
export { useTender, pickFigure, type TenderPicker } from './sale/use-tender';

// Layout components
export {
  POSLayout,
  type POSLayoutProps,
  CheckoutLayout,
  type CheckoutLayoutProps,
  SettingsLayout,
  type SettingsLayoutProps,
  LiveTabScreen,
  type LiveTabScreenProps,
  type LiveTabScreenState,
  StoreSettingsChoiceScreen,
  type StoreSettingsChoiceScreenProps,
  ResizableSplit,
  type ResizableSplitProps,
} from './layout';

// App shell
export {
  AppShell, type AppShellProps, NavRail, type NavRailProps, NavDrawer, type NavDrawerProps, type ShellNavItem,
  ConnectivityToast, type ConnectivityToastProps,
  AddedToCartToast, type AddedToCartToastProps, type AddedToCartEvent,
  SaleWarningToast, type SaleWarningToastProps,
  PaidBackToast, type PaidBackToastProps,
  ShortcutHelpSheet, type ShortcutHelpSheetProps,
  ShortcutProvider, useShortcut, useShortcutBlock, useShortcuts, type ShortcutProviderProps, type UseShortcutOptions, type ShortcutListing,
  resolveBindings, type ShortcutOverrides, type ResolvedShortcut, type ShortcutConflict,
  DEFAULT_SHORTCUTS, type ShortcutId, type BuiltInShortcutId, type ShortcutDefinition,
} from './shell';

// Column resizing, for a table the app draws itself
export {
  useColumnWidths,
  ColumnResizeHandle,
  type ColumnWidths,
  type ColumnWidthRange,
  type ColumnResizeHandleProps,
} from './lib/column-resize';

// Reports components
export {
  SalesRoom, type SalesRoomProps, SalesHero, type SalesHeroProps, SalesCards, type SalesCardsProps, type SalesCardId,
  SalesCardPanel, type SalesCardPanelProps, type SalesPanelId,
  ClosureList, type ClosureListProps, type ClosureFilter, type ClosureRow, type OpenSessionRow,
  ClosuresRoom, type ClosuresRoomProps, type ClosuresStatus,
  ClosureStats, type ClosureStatsProps,
  SessionCard, type SessionCardProps,
  ClosurePanel, type ClosurePanelProps,
  SalesFiltersBar, type SalesFiltersBarProps, type SalesFilters, type SalesOption,
  DateRangeMenu, type DateRangeMenuProps,
} from './reports';

// Fonts
export { FontProvider, useFontType, type FontProviderProps, type FontState, type FontStatus } from './fonts';

// i18n
export { I18nProvider, useT, type I18nProviderProps, type Catalogues } from './i18n';
export { saleErrorText } from './sale/sale-error-text';
