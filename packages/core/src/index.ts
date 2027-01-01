// Types
export type {
  TallyConnector,
  ConnectorAuth,
  ConnectorSchemas,
  ConnectorTraits,
  AuthField,
  CollectionSync,
  RemoteIdEntry,
  ReplicationAdapter,
  StockReconcileAdapter,
  IdReconcileAdapter,
  FingerprintReconcileAdapter,
  SyncContext,
  ProductTraits,
  TraitContext,
  VariantSummary,
  VariantOptionGroup,
  ProductCategory,
  ProductBrand,
  ProductTerm,
  CustomerTraits,
  Money,
  ProductPrice,
  ResolvedPrice,
  StockLevel,
  StockStatus,
  StoreSettings,
  StoreSettingsChoice,
  StoreTaxClass,
  StoreTaxRate,
  StoreTaxRateLocation,
} from './types';
export type { SignInResult, ServerCapabilities, StoreClock, TaxRounding, SettleOutcome, SettleCancelRequest, SettlePayment, SettlePayRequest, SettlePayResult, SettleReverseLeg, SettleReverseRequest, SettleReverseResult, RefusedOrderSettlement, TenderCorrectionRequest, TenderCorrectionOutcome } from './types/connector';
export type {
  DisplaySignalling, DisplaySignallingContext, DisplaySignallingErrorCode, DisplayAdvertisement, IceServer,
  PendingPairing, DisplayRecord, SignalMessage, TillDevice,
} from './types';
export { DisplaySignallingError, DISPLAY_PAIR_CAPABILITY } from './types/display-signalling';
export { DEFAULT_ICE_SERVERS, parseDisplayAdvertisement, rateLimitSource } from './customer-display';
export type { CatalogueReconcileAdapter, CatalogueReconcileEntry } from './types/reconcile';
export { parseInfoCapabilities, parseTaxRounding, parseLineTax, resolveCapabilities } from './types/connector';
export { SignInError } from './sign-in';
export { ConnectorUnauthorizedError } from './unauthorized';
export { isRxdbRemoteVersionMismatch } from './rxdb-remote-version-mismatch';
export { errorKind, type ErrorKind, type SyncNotice } from './sync-notice';
export { classifyFailure, neutralFailureClass, noResponse, type ConnectivityState, type FailureClass, type UpdateRequired } from './connectivity';
export type { SignInErrorCode } from './sign-in';
export { StoreSettingsError } from './store-settings';
export { customerTraits, CustomerServiceError, CustomerTaxIdsChangedError, type Customer, type CustomerInput, type CustomerAddress, type CustomerTaxId, type CustomerPatch, type CustomerPage, type CustomerSortField, type CustomerSort, type StoreCashier, type StoreCashierPage } from './types/customers';
export { paymentMethodOf, defaultPaymentMethods, wireMethodOf, legMethodId } from './types/payment-methods';
export type {
  PaymentMethodDescriptor, PaymentKind, CaptureMode, CaptureModeEntry, PaymentHardware, PaymentTransport,
  PaymentOfflineMode, PaymentTipsMode, PaymentRounding,
} from './types/payment-methods';
export type { ShippingMethodOption } from './types/shipping-methods';
export type {
  ServerTerminalState, ServerTerminalRefusalCode, ServerTerminalCollectRequest, ServerTerminalRef, ServerTerminalAnswer, ServerTerminalClient,
} from './types/server-terminal';
export type { ReceiptTemplate, ReceiptTemplateKind } from './types/receipt-templates';
export type {
  StoreOrder, StoreOrderLine, StoreOrderCharge, StoreOrderPayment, StoreOrderRefund, StoreOrderRefundLine, ListOrdersQuery, StoreOrderPage, OrderFilterField,
  OrderSortKey, OrderSort,
  StoreRefund, StoreRefundOrphan, ListRefundsQuery, StoreRefundPage,
} from './types/orders';
export { ORDER_FILTER_FIELDS, UnsupportedOrderFilterError, StoreRefundsUnsupportedError, orderFilterFields, assertOrderFiltersSupported, assertOrderDateRange } from './order-filters';
export { ORDER_SORT_KEYS, UnsupportedOrderSortError } from './order-filters';
export type { RegisterInfo } from './types/registers';
export type { ApproverCredentials, Correction, StoreClosure, ClosureReads } from './types/closures';
export { decideProductEdit, ProductEditPricesChangedError, type ProductEdit, type ProductEditBasis, type ProductEditChange, type ProductEditField, type ProductEditPrice,
  type ProductEditResult, type ProductEditSnapshot, type ProductEditTarget, type ProductEditCatalogueField, type ProductEditCategoryOption,
  type ProductEditStatusOption } from './types/product-edit';
export { decideOrderEdit, isRefusedOrderEditStatus, ORDER_EDIT_REFUSED_STATUSES, sameOrderEditAddress, sameOrderEditTaxIds, type OrderEdit, type OrderEditAddress, type OrderEditChange,
  type OrderEditCustomer, type OrderEditField, type OrderEditResult, type OrderEditSnapshot, type OrderEditStatus, type OrderEditStatusOption,
  type OrderEditStatusUnavailable, type OrderEditValues } from './types/order-edit';
export type { OrderPay, OrderPayPage, OrderPayReading, OrderPayRefusal, OrderPushRequest, OrderPushResult } from './types/order-pay';
export { CASHIER_PERMISSIONS, cashierPermissions, isCashierPermission, type Cashier, type CashierPermission } from './types/cashier';
export type { StoreSettingsErrorCode, StoreSettingsChoices } from './store-settings';

export type {
  CommandType, CommandEnvelope, CommandStatus, CommandServerRefs,
  RegisterCommandType, RegisterCommandEnvelope, AnyCommandEnvelope,
  OrderRefundLine, OrderRefundPayload, OrderRefundEnvelope, OrderRefundWire, OrderRefundResult, OrderRefundReading, OrderRefundedSince, OrderRefundRejectionCode,
  OrderRefundQuantityExceedsData, OrderRefundAmountMismatchData, OrderRefundOrderStateData, OrderRefundNoOpenSessionData,
  OrderReopenPayload, OrderReopenEnvelope, OrderReopenResult, OrderReopenRejectionCode,
  OrderReopenPaymentInMotionData, OrderReopenOrderStateData,
  OrderUpdateLine, OrderUpdateFee, OrderUpdateShipping, OrderUpdatePayment, OrderUpdatePayload, OrderUpdateEnvelope, OrderUpdateRejectionCode, OrderUpdateReopenRequiredData,
  CommandWarning, CommandError, CommandResult, OrderCreateLine, OrderCreateTaxId, OrderCreateTaxExemptReason, OrderCreateMeta,
  PaymentMethodKind, OrderCreatePayment, OrderCreatePayload, OrderCreateEnvelope,
  OrderCreateDisplay, OrderCreateTaxRate,
  OrderCreateCoupon, OrderCreateCouponInvalidData, OrderCreateTotalMismatchData,
  CommandBatchRequest, CommandBatchResponse, BatchTooLargeBody,
  RegisterCommandResult, RegisterSessionOpenPayload, RegisterSessionAlreadyOpenData, RegisterSessionSupersededData,
  RegisterApprovalRequiredData, RegisterApprovalInvalidData,
  RegisterClosureNumberInvalidData, RegisterErrorDataMap, CommandErrorDataMap,
  RegisterSessionTransitionPayload,
  RegisterMovementRecordPayload, RegisterMovementVoidPayload, RegisterClosureSubmitPayload,
} from './types';
export type { OrderAddress, OrderCreateCouponLine, RegisterHeldPayment, RegisterLatePayment } from './types/commands';

export {
  COMMANDS_PATH, PROTOCOL_HEADER, PROTOCOL_VERSION, MAX_COMMANDS_PER_BATCH, ORDER_NOTE_MAX, NEEDS_ADMIN_MESSAGE_MAX,
  ORDER_TAX_IDS_MAX, ORDER_TAX_ID_TYPE_MAX, ORDER_TAX_ID_VALUE_MAX, ORDER_META_MAX, ORDER_META_KEY_MAX, ORDER_LINE_SKU_MAX,
  ORDER_CUSTOM_LINE_SKU_MAX, ORDER_NAME_MAX,
  ORDER_TAX_EXEMPT_REASON_MAX, ORDER_TAX_EXEMPT_CERTIFICATE_MAX,
  isCommandBatchResponse,
} from './commands';

// Money helpers
export { currencySymbol, formatMoney, type MoneyFormat, minorUnitDigits, moneyFromDecimalString, moneyFromMajor, moneyToMajor, normalizeMoneyText, resolvePrice, resolvePriceRange } from './money';
export { minorToMajor } from './server/money';
export { findVariantByCode } from './variants';
export { knownWarnings } from './known-warnings';
export { PAYMENT_OUTCOMES_MAX, parsePaymentOutcomes, type PaymentOutcome, type PaymentOutcomeQuery } from './payment-outcomes';
export { compareIds } from './utils/compare-ids';
export { fnv1a32 } from './fnv1a32';
export { STOCK_LEVELS_LAST_PASS, withStockOverlay, getProductStock } from './stock-overlay';
export { combinePullAdapters } from './replication/combine';
export { createReconcileFeed } from './replication/reconcile-feed';
export type { ReconcileFeed, ReconcileFeedEntry, ReconcileFetchEntry, KeyedReconcileFeedOptions } from './replication/reconcile-feed';

// Context & hooks
export {
  ConnectorProvider,
  useConnector,
  useOptionalConnector,
  useProductTraits,
  useCustomerTraits,
  useTraitContext,
  useProductStock,
  useStockOverlaid,
  useStockOverlayAsOf,
} from './context/connector-context';
export type { ConnectorProviderProps } from './context/connector-context';
export { MoneyFormatProvider, useCurrencySymbol, useFormatMoney, useFormatWholeMoney, useMoneyFormat, type MoneyFormatProviderProps } from './context/money-format-context';
export * as woocommerceTax from './tax/woocommerce';
export * as woocommerceCoupons from './coupons/woocommerce';

// Browser-safe: command-result.ts imports only types. @tallyui/core/server re-exports these too, but
// its barrel reaches node:crypto (fingerprint.ts), so browser packages import them from here.
export { parseCommandResult, CommandResultError } from './server/command-result';
// Browser-safe: register-figures.ts has no imports. The till and demo backends derive the same session figures.
export { deriveSessionFigures, deriveVariance } from './server/register-figures';
// Browser-safe: count-note.ts has no imports. The till, its count screen and the connectors clean and cap the count note the same way.
export { COUNT_NOTE_MAX_CODE_POINTS, countNoteOf } from './server/count-note';
// Browser-safe: tax-rate.ts has no imports. The till and servers convert percentages to the same integer ppm.
export { ratePpmFromPercent } from './server/tax-rate';
// Browser-safe: round-ratio.ts has no imports. The till and servers round exact ratios the same way.
export { roundRatio, type RoundingMode } from './server/round-ratio';
export { QUANTITY_PLACES, isValidQuantity, isReturnQuantity, isWireQuantity, formatQuantity, quantityUnits, lineGrossMinor, addQuantities } from './quantity';
// Browser-safe: refund-share.ts imports only types, money, quantity and round-ratio. The till and servers share one BigInt refund share (desk, 22 Nov).
export { refundableLines, priceRefund, type RefundableOrderLine, type EarlierRefund, type RefundableLine, type PricedRefundLine, type PricedRefund, type UnroundedRefundBasis, type RefundQuantityOptions } from './server/refund-share';
