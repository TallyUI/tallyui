// Logging
export { createLogger, consoleSink, callbackSink, deriveStuckRecords, hasActor, matchesPresetFilters, presetFilters } from './logging';
export type {
  Logger, LogSink, LogEntry, LogLevel, LogActor, LogMeta, LogSyncRecord, SyncRecordOutcome, LogPreset, LogPresetFilters, StuckRecord,
} from './logging';

// CSV
export { csvCell, csvFromCells, toCsv } from './csv';
export type { CsvColumn } from './csv';

// Currency
export { CurrencyProvider, useCurrencyFormatter, useCurrencyCode } from './currency';
export type { CurrencyFormat, CurrencyProviderProps } from './currency';

// Tax
export { TaxProvider, useTax, taxLogger, taxSettingsForLocation, createTaxContext, saleTaxContexts, taxDerivation } from './tax';
export { MICROS_PER_MINOR, ratePpmFromPercent, taxMicros, roundMicrosToMinor, computeOrderTax, taxLinesByRate, taxedLinesFor } from './tax';
export type { TaxLineInput, OrderTaxTotals, RateTaxLine } from './tax';
export type { TaxProviderProps } from './tax';
export type { TaxRateMap, TaxContext, SaleTaxContext } from './tax';
export type { TaxDerivation, TaxDerivationClass, TaxDerivationRate, TaxRateWhy, SaleTaxLocation } from './tax';

// Store settings
export { resolveStoreSettings, useStoreSettings, withPricingContext, taxProviderProps } from './store-settings';
export type { StoreSettingsResolution, ResolveStoreSettingsOptions, StoreSettingsState } from './store-settings';

// Cashier permissions (v2 parity A12)
export { can, useCashier } from './cashier';
export type { CashierState } from './cashier';

// App settings
export {
  UI_SCALES, UI_THEMES, APP_SETTING_DEFINITIONS, DEFAULT_APP_SETTINGS, appSettingSchema,
  appSettingCollection, resolveAppSettings, readAppSettings, appSettings$, writeAppSetting, useAppSettings,
  CART_COLUMN_IDS, OPEN_ORDERS_POSITIONS,
} from './app-settings';
export type {
  UiScale, UiTheme, AppSettings, AppSettingKey, AppSettingDefinition, AppSettingDoc, AppSettingCollection,
  CartColumnId, CartColumnsSetting, OpenOrdersPosition,
} from './app-settings';

// RxDB reads past the query cache, and live lists that can't leave it stale (RxDB 16.21.1 bug 4)
export { readFresh, countFresh, watchFresh } from './rxdb';

// Repository
export { createRepository } from './repository';
export type { Repository } from './repository';

// Order
export { createOrderBuilder, createOrderManager, allocateOrderDiscount, taxFiguresForBasket, normalizeTaxExemptReason } from './order';
export { orderDraftSchema, writeOrderDraft, restoreOrderDraft, parkedOrderSummaries$ } from './order';
export type { RestartLegs } from './order/order-drafts';
export { useParkedSales, PARKED_PAYMENT_IN_MOTION, PARKED_PAYMENT_ENTERED, PARKED_SALE_SAVING, PARKED_SALE_SAVING_CASH, type EnteredPayment, ACTIVE_SALE_HAS_PAYMENT, draftHoldsPaymentInMotion } from './order';
export type { ParkedCashAnswer } from './order';
export { type ParkedCashOptions, type ParkedCashQuestion, PARKED_CASH_ANSWER_NEEDED, PARKED_CASH_CHANGED, PARKED_CASH_UNKNOWN_SESSION, PARKED_CASH_CLOSING, PARKED_CASH_NOT_RECORDED, PARKED_SALE_GONE, PARKED_CASH_PARTLY, PARKED_CASH_ALREADY_RECORDED } from './order';
export { PARKED_DISCARD_NEEDS_APPROVAL, PARKED_SALE_DISCARDED, discardedRecord, draftNeedsDiscardApproval, stampDiscarded, type ParkedDiscardApproval, type ParkedDiscardRecord } from './order';
export { parkedFor, openCartCounts } from './order';
export { salesRangeQuery, useOrderEdit, useStoreOrdersInRange, useStoreRefundsInRange } from './store-orders';
export type { OrderDownloadProgress, OrderEditFormRows, OrderEditRowProps, OrderEditSaveOutcome, OrderEditView, OtherCurrencyRefunds, StoreOrdersInRange, StoreOrdersRangeQuery, StoreRefundsInRange, StoreRefundsRangeQuery, UseOrderEditOptions, UseOrderEditResult } from './store-orders';
export type { BasketLine } from './order';
export { couponPricingBasis, displayLineOriginalMinor, displayLineTotalMinor } from './order';
export { hasUnresolvedPartial } from './order/types';
export { QUANTITY_PLACES, isValidQuantity, lineGrossMinor, addQuantities } from './order/quantity';
export type { OrderBuilder, OrderBuilderOptions, OrderCouponContext, StorePricedCoupon, StorePricedCouponContext } from './order';
export type { OrderManager, OrderManagerOptions, ParkedOrderSummary } from './order';
export type {
  Order,
  OrderCoupon,
  OrderCouponLine,
  SentOrder,
  LineItem,
  LineTaxLine,
  AddLineInput,
  ChargeLine,
  ChargeInput,
  FeeLine,
  ShippingLine,
  Discount,
  AppliedDiscount,
  DisplayTotals,
  DisplayLine,
  Payment,
  CashRounding,
  CustomerSummary,
  SaleAddresses, SaleAddressSource, SaleTaxInput,
  PaymentMethod,
} from './order';

// Receipt
export { buildReceiptData, buildReceiptDataFromPosOrder, buildReceiptDataFromStoreOrder, RECEIPT_SCHEMA_VERSION, isCarriedCouponLabel } from './receipt';
export { changeLeftMinor } from './receipt/cash-tender';
export type { ReceiptData, ReceiptLineItem, ReceiptConfig, ReceiptSoftware, ReceiptRegister, ReceiptFiscal } from './receipt';

// Receipt templates
export { parseXml, renderHtml, sanitizeHtml, renderReceiptTemplate, renderLogiclessTemplate, renderThermalPreview, receiptTemplateData, DEFAULT_RECEIPT_TEMPLATES, DEFAULT_RECEIPT_HTML_TEMPLATE, DEFAULT_REPORT_TEMPLATE, PAPER_COLUMNS, renderReceiptHtml } from './receipt-template';
export type { ThermalNode, ReceiptNode, SanitizeHtmlOptions, RenderSanitizeOptions, ReceiptTemplateRow, ReceiptTemplateLine, ReceiptTemplateData, ReceiptTemplateOptions, ReceiptPaper, RenderReceiptOptions } from './receipt-template';
export { wcposReceiptData, formatWcposReceiptData, formatWcposMoney, WCPOS_DEFAULT_I18N, WCPOS_TAX_ID_LABELS } from './receipt-template';
export { wcposSourceFromSentOrder, wcposSourceFromPosOrder, wcposSourceFromStoreOrder, wcposReceiptContext, renderStoreReceiptTemplate } from './receipt-template';
export type { PrintableSale, StoreTemplateContext } from './receipt-template';
export type { FormatWcposReceiptOptions, WcposMoneyOptions, WcposReceiptSource, WcposReceiptStore, WcposReceiptOptions, WcposReceiptData, WcposReceiptView, WcposTaxId, WcposReceiptDate, WcposReceiptLine, WcposLineView } from './receipt-template';

// Customer display
export { DISPLAY_PROTOCOL_VERSION, DISPLAY_ACTIONS, makeEnvelope, displayCart, decode as decodeDisplayMessage, encode as encodeDisplayMessage, messageBytes, MAX_MESSAGE_BYTES, displayReducer, initialDisplayState } from './customer-display';
export type { PaymentPhase, DisplayTemplate, DisplayCart, DisplayPayment, DisplayConfig, DisplayPayloads, DisplayAction, DisplayEnvelope, DecodeRefusal, DecodeResult, DisplayView, DisplayState } from './customer-display';
export { DISPLAY_CHANNEL, createBroadcastDisplayTransport, createDisplayLink, useCustomerDisplay, DISPLAY_TEMPLATE, HELLO_RETRY_MS } from './customer-display';
export type { DisplayTransport, BroadcastChannelLike, DisplayLink, DisplayClock } from './customer-display';
export { createSaleDisplayPublisher, derivePaymentEvent, useSaleDisplay } from './customer-display';
export type { SaleDisplayOptions, SaleDisplayInput, SaleDisplayPublisher } from './customer-display';
export { createTillPeerLink, createDisplayPeerLink } from './customer-display';
export type { SignalPort, PeerLink, PeerLinkState, PeerLinkOptions, PeerFactory, RTCPeerConnectionLike, RTCDataChannelLike, SessionDescriptionLike } from './customer-display';
export { createDisplayClient, COLLECT_POLL_MS, DISPLAY_SIGNAL_POLL_MS, OPEN_SIGNAL_POLL_MS, SNAPSHOT_POLL_MS, useDisplayClient } from './customer-display';
export type { DisplayClient, DisplayClientOptions, DisplayClientPhase, DisplayClientError, DisplayTokenStore, DisplayClientView } from './customer-display';
export { createTillDisplayService, SIGNAL_POLL_MS, LIST_POLL_MS, CONNECT_TIMEOUT_MS, createSnapshotSender, SNAPSHOT_MIN_INTERVAL_MS, SNAPSHOT_RESEND_MS, SNAPSHOT_LIFETIME_MS } from './customer-display';
export type { TillDisplayService, TillDisplayServiceOptions, TillDisplayStatus, TillDisplayPauseReason, TillDisplayEntry, ServiceClock, SnapshotSender, SnapshotSenderOptions, SnapshotBody } from './customer-display';
export { createTillPairing, PENDING_POLL_MS, useTillPairing, useTillDisplays } from './customer-display';
export type { TillPairing, TillPairingOptions, PairingPhase, PairingError, TillPairingView, TillDisplaysView } from './customer-display';
export { createTillDevice } from './customer-display';
export type { TillDeviceHandle, TillDeviceKeyStore, TillDeviceOptions } from './customer-display';

// Customer form values to a create input or an update patch
export { shipsToBilling, toCustomerInput, toCustomerPatch } from './customer/customer-patch';
export type { CustomerEditValues } from './customer/customer-patch';

// Product
export { searchProducts, searchMatcher, sortProducts, productSortValue, PRODUCT_SORT_FIELDS, type ProductSort, type ProductSortValue, catalogueViewReducer, normalizeCatalogueViewState, resolveGridColumns, DEFAULT_CATALOGUE_VIEW_STATE, type CatalogueView, type CatalogueGridColumns, type CatalogueViewState, type CatalogueViewAction, withStockOverlay, getProductStock, stockOverlay$, stockOverlayAsOf$, productCategories, listCategories, inCategory, productTerms, listTermGroups, hasTerm, type ProductTermGroup, TILE_FIELDS, DEFAULT_TILE_FIELDS, normalizeTileFields, type TileField, type TileFields, TABLE_COLUMN_CHOICES, UNDER_NAME_LINES, DEFAULT_CATALOGUE_TABLE_COLUMNS, normalizeCatalogueTableColumns, type TableColumnChoice, type UnderNameLine, type CatalogueTableColumns, useProductEdit, type ProductEditPhase, type ProductEditNotice, type ProductEditCell, type ProductEditValue, type ProductEditController, type UseProductEditOptions } from './product';

// Scanner
export { DEFAULT_WEDGE_SETTINGS, DEFAULT_MIN_SCAN_CHARS, WEDGE_END_OF_SCAN_MS, createWedgeState, foldWedgeKey, stripBoundary, replayWedgeDetector, createWedgeDetector, wedgeKeyTime, DEFAULT_COOLDOWN_MS, normalizeRetailCode, hasValidRetailCheckDigit, retailCodeTwin, createScanSession, useBarcodeScanner, useWedgeRule, wedgeRule, SCANNER_DEVICE_KEY_MAX_LENGTH, normalizeUuid, isCanonicalUuid, scannerDeviceKey, scannerTransport, createSerialLineDecoder, decodeHidPosReport, isWebSerialSupported, isWebHidSupported, isChooserCancel, SCANNER_PROFILES_COLLECTION, scannerProfileSchema, scannerProfileCollection, addScannerProfileCollection, scannerProfiles$, readScannerProfiles, saveScannerProfile, removeScannerProfile, createScanHub, createScanBus, inertScanHub, dedupeScans, SCAN_DEDUP_WINDOW_MS, analyzeScanTrace } from './scanner';
export { scannerProfileStore, createDeviceScannerStateCell, createSerialScanner, serialPortIdentity, DEFAULT_SERIAL_BAUD_RATE, STANDARD_SPP_SERVICE_CLASS_ID } from './scanner';
export type { WedgeSettings, WedgeState, TraceKey, WedgeReplayResult, WedgeDetectorOptions, WedgeDetector, ScanRejectReason, ScanOfferResult, ScanSessionOptions, ScanSession, UseBarcodeScannerOptions, UseWedgeRuleOptions, ScannerConnectionType, ScannerIdentity, ScannerTransport, SerialLineDecoderOptions, SerialLineDecoder, HidPosDecodeOptions, HidPosResult, ScannerProfile, ScannerProfileCollection, ScanSourceKind, ScanSource, ScanEvent, ScanBus, ScanHub, WedgeScanMeta, ScanTraceSettings, TraceSuggestion, TraceAnalysis } from './scanner';
export type { ScannerProfileStore, DeviceScannerSettings, DeviceScannerState, DeviceScannerErrorPhase, DeviceScannerErrorHandler, DeviceScannerStateCell, DeviceScanner, SerialPortInfoLike, SerialPortLike, SerialLike, SerialScannerOptions } from './scanner';
export { createHidScanner, HID_POS_USAGE_PAGE } from './scanner';
export type { HidInputReportEventLike, HidDeviceLike, HidLike, HidScannerOptions } from './scanner';
export { ScanHubProvider, useScanHub, useDeviceScanControls, inertDeviceScanControls, scanTimeOf } from './scanner';
export type { DeviceScanControl, DeviceScanControls, ScanHubProviderProps } from './scanner';
export { CAMERA_BARCODE_TYPES, DETECTOR_FORMATS, detectorFormatToSymbology, nativeBarcodeDetector, DEFAULT_DECODE_INTERVAL_MS, DECODER_ERROR_THRESHOLD, startDecodeLoop, cameraErrorStatus, CAMERA_CONSTRAINTS, useCameraScan } from './scanner';
export type { DetectedBarcode, CameraDecoder, ViewfinderStatus, DecodeLoopOptions, UseCameraScanOptions, CameraScan } from './scanner';

// Payment drivers
export { collectTerminalLeg, settleTerminalLeg, resolvePartialLeg, createPaymentDriverRegistry, driverForMethod, methodDrivers, methodForProvider, createSimulatedDriver, createServerTerminalDriver, SIMULATED_PROVIDER, SIMULATED_TIMING, PaymentStateUnknownError, PAYMENT_STATE_UNKNOWN } from './payment-driver';
export type {
  DriverCapabilities, ReaderInfo, DriverStatus, DriverAvailability, CollectInput,
  CollectOutcome, CollectResult, DriverStatusSource, DriverCaptureMode, PaymentDriver, PaymentDriverRegistry,
  SimulatedReaderId, SimulatedDriverOptions, ServerTerminalDriverOptions,
  TerminalLegSale, CollectTerminalLegInput, SettleTerminalLegInput, TerminalLegOutcome, TerminalLegResult,
  PartialLegSale, ResolvePartialLegInput, ResolvePartialOutcome, ResolvePartialLegResult, VoidInput, VoidResult, SettleInput,
} from './payment-driver';
export { ORDER_PAY_POLL_MS, ORDER_PAY_POLL_WINDOW_MS, orderPayGate, orderPayLocksTill, readOrderPayResult, createOrderPayLeg, applyOrderPayRecord, heldOrderPayCash, heldOrderPayCashMinor, bookHeldOrderPay, markStoreTotalDiffers, clearStoreTotalDiffers, orderPayBlocksCompletion } from './order-pay';
export { createOrderPayPush, orderPayCartLocked, orderPayTenderRefusal, ORDER_PAY_PUSH_SETTLE_MS } from './order-pay';
export { createPushedSettler, type OrderPayOutboxRoute } from './order-pay';
export type { OrderPayPushDeps, OrderPayPushInput, OrderPayPush, OrderPayPushRefusal, OrderPayPushOutcome, OrderPayBackOutcome, OrderPayTenderCheck } from './order-pay';
export { ORDER_PAY_JOURNAL_COLLECTION, addOrderPayJournalCollection, createOrderPayStore, OrderPayJournalNotReadyError, OrderPayLinkConflictError } from './order-pay';
export type { OrderPayJournalDoc, OrderPayStore, OrderPayLink, OrderPayLinkReader, OrderPayLinkWriter } from './order-pay';
export type { OrderPayRecordPayment, OrderPayRecord, OrderPayCheckReason, OrderPayJournalEntry, OrderPayJournal, OrderPayFrame, OrderPayGateRefusal, OrderPayLegRefusal, OrderPayLegState, OrderPayGateInput, OrderPayReadResult, OrderPayLegDeps, OrderPayOpenInput, OrderPayLeg, ApplyOrderPayOutcome } from './order-pay';

// Printing
export {
  PrintError, toPrintError, createPrintQueue, SYSTEM_PRINTER_ID, PRINTER_PROFILES_COLLECTION, printerProfileSchema,
  printerProfileCollection, addPrinterProfileCollection, createSystemPrintTransport, SYSTEM_PRINT_TIMING,
  PrinterProfileOpenClosedError, printerProfilesLogger,
  escpos, starPrnt, starLine, printerCommands, encodeEscPos, createEscPosTransport, createEpsonEposSink, createStarWebPrntSink, networkSinkFor, createWebUsbSink, createWebBluetoothSink,
  BLUETOOTH_PRINT_SERVICES, canOpenDrawer,
  openDrawerJob, ESCPOS_CODE_PAGES, resolvePrinter, templateColumns, renderEscpos, encodeThermalTemplate,
  rasterizeImage, maxImageDots, thermalImageKey, THERMAL_IMAGE_DOTS, prepareThermalImages, thermalTemplateImages,
} from './print';
export type {
  PrintJob, PrintJobKind, PrintErrorCode, PrintTransport, PrintQueue, PrintQueueOptions, PrintQueueState,
  PrinterProfile, PrinterProfileCollection, SystemPrintTransportOptions,
  EscPosCodePageName, EscPosBuilder, PrinterLanguage, EscPosBarcodeOptions, EscPosQrOptions, EncodeEscPosOptions, EscPosSink, EscPosTransportOptions, NetworkSinkOptions, WebUsbDevice, WebUsbSinkOptions,
  WebBluetoothDevice, WebBluetoothSinkOptions, ResolvePrinterOptions, RenderEscposOptions,
  RgbaPixels, ThermalBitmap, PrepareThermalImagesOptions,
} from './print';
export { createBrowserReceiptDrawer } from './print/browser-receipt-drawer';
export { encodeReceiptImage } from './print/escpos';
export type { DrawReceipt, EncodeReceiptImageOptions } from './print/escpos';

// Sale
export { PAYMENT_NOT_RELEASABLE, RELEASE_NEEDS_REASON, PAYMENT_RELEASE_NOT_RECORDED, PARTIAL_UNRESOLVED, enteredNotCompleted, enteredMoreThanDue } from './sale';
export { useSale, INVALID_QUANTITY, SALE_BELOW_ZERO, RETURN_WITH_COUPON, COUPON_WITH_RETURN, RETURN_LINES_UNAVAILABLE, DISCOUNTS_UNSUPPORTED, SALE_SAVING, REGISTER_CLOSING, PAYMENT_IN_MOTION, SALE_PARTLY_PAID, SALE_CARD_IN_PROGRESS, SALE_IN_TENDER, PARKED_SALE_SETTINGS_CHANGED, PARKED_SALE_SETTINGS_CHANGED_DISCARD, PARKED_PENDING_SETTINGS_CHANGED, SALE_SETTLE_ONLY, SALE_SETTLE_ONLY_PARK, settleOnlySentence, SALE_HAS_PAYMENT, REOPENED_SALE_HAS_PAYMENT, REOPEN_LAST_LINE, REOPEN_COUPON_LINES, REOPEN_SERVER_LEG, REOPEN_LEG_NOT_REFUNDABLE, reopenLegNotRefundable, REOPEN_SESSION_CLOSED, REOPEN_PAYMENT_NO_SESSION, REOPEN_ROUNDING_CHANGED, REOPEN_LINE_UNAVAILABLE, REOPEN_LINE_UNAVAILABLE_DISCARD, goneLineWayOut, type GoneLineWayOut, REOPEN_LINE_STILL_SOLD, SALE_FINISHED, openSales, isPartlyPaid, saleLogger, addEntryToCart, CartError, NOT_FOR_SALE, catalogueEntries, findEntryByCode, variantPriceLabel, woocommerceDiscountCodes, COUPONS_UNSUPPORTED, COUPONS_NEED_CONNECTION, COUPONS_REPRICING, COUPON_CODE_EMPTY, COUPON_SALE_CHANGED, COUPON_CARRIED, COUPON_CARRY_STALE, TENDER_GATE_FAILED, TENDER_GATE_NOT_ASKED, TENDER_SALE_CHANGED, createStorePricedDiscountCodes, cartQuantities, SPLIT_FIXED_DISCOUNT, SPLIT_PART_QUANTITY, variantFits, matchVariant, disabledOptions, orderFiltersQuery, REOPEN_DISCARD_PAY_BACK, REOPEN_DISCARD_PAY_BACK_UNAVAILABLE, DISCARD_SERVER_LEG, DISCARD_PAY_BACK_DONE, DISCARD_PAY_BACK_FAILED, PARKED_SALE_UNCHECKED, SALE_UNCHECKED, SALE_FINISHED_ELSEWHERE, SALE_FINISHED_ELSEWHERE_PAID, SALE_FINISHED_ELSEWHERE_READER, SALE_FINISHED_ELSEWHERE_IN_MOTION, SALE_FINISHED_ELSEWHERE_OPEN, SALE_FINISHED_ELSEWHERE_NOT_TAKEN, SALE_FINISHED_ELSEWHERE_STORE_ORDER, discardLegNotRefundable, overpaidOnReader, overpaidNotRefundable, overpaidSessionClosed, overpaidLateSale, overpaidCaptured, overpaidNewPayment, parkedTotalChanged } from './sale';
export { REOPEN_LINE_UNAVAILABLE_CANCEL } from './sale';
export type { SaleStage, SaleWarning, SalePaidBack, OpenSale, CatalogueEntry, CouponRefusal, SaleDiscountCodes, SaleDiscountState, StorePricedAccepted, StorePricedCodePricing, StorePricedDiscountCodesOptions, CartQuantityLine, OptionPicks, OrderFilterValue } from './sale';

export { uuidv7, AFTER_CLOSE_PAYMENTS_CHANGED, PART_QUANTITY_COUPONS, finalizeOrder, planPayBack, payBackDescriptor, payBackCuts, payBackPlan, newPaymentFirst, payBackOwedMinor, markPayBackCuts, toOrderCreateEnvelope, toOrderUpdateEnvelope, UnsupportedOrderVersionError, posOrderSchema, posOrderCollection, addPosOrderCollection, PosOrderOpenClosedError, posOrdersLogger, getDeviceId, needsAttention, storeOrderLeft, captureNotPaid, receiptHold, canCancelOnStore, canPayRestOnStore, canReverseOnStore, adminRejected, recordedLegs, settledOnStore, TILL_SESSION_CLOSED, unrecordedLegs, markAttentionHandled, moneyDivergence, UPDATE_UNSENDABLE, UPDATE_UNSENDABLE_MESSAGE, isReopened, replacedOrderIds, sameSale, OrderContentMismatchError, planDiscardPayBack, discardedWithPayBack, readHoldEndReason } from './pos-order';
export { REOPENABLE_CODES, ReopenRefusedOrderError, reopenRefusedOrder, type ReopenRefusal } from './pos-order';
export { captureStates } from './pos-order';
export { noteDelivery, type NoteDelivery } from './pos-order';
export { taxExemptReasonDelivery, type TaxExemptReasonDelivery } from './pos-order';
export { payBackSessionOf, saleFigures, type SaleFigures, settledAwayOnStore, tillPayments } from './pos-order';
export { extrasNotSent, type ExtrasNotSent } from './pos-order';
export { isTimeRefusal } from './pos-order';
export { refundDueOf, terminalRefundOwedMinor } from './pos-order';
export { lockedRefundDueMinor, tillLegsTheStoreRefuses } from './pos-order/refund-due';
export { ADDRESS_ZONE_UNKNOWN, addressClearAllowed, addressTenderRefusal } from './sale/address-zone';
export { type EarlierCash, EARLIER_CASH_NEEDS_RECORD, EARLIER_CASH_NOT_SET_UP, EARLIER_CASH_STILL_OPEN, EARLIER_CASH_OTHER_REGISTER, EARLIER_CASH_UNKNOWN_SESSION, EARLIER_CASH_NO_SESSION, EARLIER_CASH_NOT_RECORDED, EARLIER_CASH_ALREADY_RETURNED, EARLIER_CASH_CLOSING, EARLIER_CASH_UNPROVEN, EARLIER_CASH_SALE_FINISHED, EARLIER_CASH_SETTLE_ONLY } from './sale';
export { ADDRESS_CHANGE_REFUSED, NOTHING_DUE, NOTHING_TO_ROUND_AGAINST, CASH_NOT_PAYABLE, CASH_WAITS_FOR_PAYMENT, CASH_PICK_LIMIT, CASH_SETTLE_LIMIT, CASH_PICK_ENTRIES_MAX, VOID_LATER_CASH_FIRST, type VoidRefusal, PAYMENT_TAKEN, SERVER_LEG_BEFORE_UPDATE, SERVER_LEG_UNKNOWN, RESTART_PAYMENT_UNCHECKED, RESTART_LEG_UNCHECKED, RESTART_LOOKUP_FIRST, RESTART_CHECK_PAYMENT, RESTART_RELEASE_NOT_RECORDED, SERVER_AMOUNT_OVER, RESTART_AMOUNT_NOT_RECORDED, RESTART_REVERSAL_NOT_RECORDED, CARD_PAYMENT_ON_READER, CUSTOMER_RETAX_REFUSED, LINE_EDIT_REFUSED, META_CHANGE_REFUSED, META_INVALID, CUSTOM_FACT_REFUSED, RESTORE_STALE, TAX_IDS_CHANGE_REFUSED, TAX_IDS_INVALID, TAX_EXEMPT_UNAVAILABLE, TAX_EXEMPT_PAYMENT_TAKEN, TAX_EXEMPT_LOCKED, TAX_EXEMPT_COUPONS, TAX_EXEMPT_CONVERTED_LINE, TAX_EXEMPT_REMOVED, type SaleRemoval } from './sale/use-sale';
export { CASHIER_CHECK_ID_ORDER_CREATE_VERSION, DECIMAL_QUANTITY_ORDER_CREATE_VERSION, CUSTOM_LINE_FACTS_ORDER_CREATE_VERSION, INFORMATIONAL_EXTRAS_ORDER_CREATE_VERSION, ORDER_CREATE_MAX_VERSION, PAYMENT_SESSION_ORDER_CREATE_VERSION, TAX_ADDRESS_ORDER_CREATE_VERSION, TAX_EXEMPT_REASON_ORDER_CREATE_VERSION, UNTAXED_ADDRESS_ORDER_CREATE_VERSION } from './pos-order/command';
export { TAX_EXEMPT_REASON_LOCKED, TAX_EXEMPT_REASON_NEEDS_TEXT, TAX_EXEMPT_REASON_NOT_EXEMPT, TAX_EXEMPT_REASON_UNAVAILABLE, TAX_EXEMPT_REASON_REMOVED, TAX_EXEMPT_REASON_REQUIRED, TAX_EXEMPT_REASON_NOT_SENDABLE } from './sale/use-sale';
export type { PosOrderSyncStatus, PosOrderLine, PosOrderCoupon, PosOrderPayment, PosOrderTenderCorrection, PosOrderCorrectedTender, PosOrderLocalWarning, PosOrderReleasedPayment, PosOrderServerFailures, PosOrder, PosOrderStoreSettlement, FinalizeOptions, HoldEndReason, PayBackKind, PayBackCut, PayBackPlan, PayBackRefusal, MoneyDivergence, ReceiptHold, DiscardPayBackPlan } from './pos-order';
export type { PosOrderCouponLine } from './pos-order/types';
export { createHttpCommandTransport, createOrderOutbox, isRequeueable, isRequeueableOrder, useOrderOutbox, outboxLogger, cancelOnStore, payRestOnStore, reverseOnStore, type CancelOnStoreDeps, type PayRestOnStoreDeps } from './outbox';
export { checkTenderCorrection, correctTender, tenderCorrectionBlock, type CorrectTenderInput, type TenderCorrectionBlock, type TenderCorrectionDeps, type TillSession } from './outbox';
export { needsAdminReasonOf, NEEDS_ADMIN_RETRY_PREFIX, type NeedsAdminAnswer } from './outbox';
export { createRegisterOutbox, isRegisterRequeueable, REGISTER_COMMAND_DROPPED, useRegisterOutbox, summarizeOutboxHealth, watchOutboxHealth, useOutboxHealth } from './outbox';
export type { RegisterOutboxOptions, RegisterOutbox, UseRegisterOutboxOptions, UseRegisterOutboxResult } from './outbox';
export type { OutboxCounts, OutboxHealth, UseOutboxHealthOptions, UseOutboxHealthResult } from './outbox';
export { createBackendNotFound } from './outbox/backend-not-found';
export type { BackendNotFound } from './outbox/backend-not-found';
export { createPaymentSessions } from './outbox/payment-sessions';
export type { PaymentSessions } from './outbox/payment-sessions';
export type { HttpTransportOptions, OrderOutboxOptions, OrderOutbox, TransportOutcome, CommandTransport, OrderTransportContext, OutboxState, UseOrderOutboxOptions, UseOrderOutboxResult } from './outbox';
export { sendOrderRefund, type OrderRefundOutcome, posRefundSchema, posRefundCollection, posRefundCreator, addPosRefundCollection, PosRefundOpenClosedError, posRefundsLogger, POS_REFUND_MIGRATION_CLOSE_WAIT_MS, submitOrderRefund, RefundAnswerPendingError, type OrderRefundTransport, type PosRefund, type PosRefundStatus, type PosRefundCollection, refundableLines, priceRefund } from './refund';
export { refundNeedsAdminLine, refundRouteMissing } from './refund';
export { releaseRefund, type RefundReleaseRefusal, type RefundReleaseResult } from './refund';
export { refundPartsOf, type RefundParts } from './refund';
export { refundTaxOf, type PosRefundTax, type PosRefundTaxRate } from './refund';
export { refundSelectionKey, type RefundSelection, type RefundQuote, type RefundQuoteLine } from './refund';
export { sendOrderReopen, isOrderReopenInFlight, isReopenOffered, orderEditLock, type OrderEditLock, type OrderReopenOutcome, storeOrderForReopen, ReopenEntryError, TAX_EXEMPT_REOPEN_REFUSED, REOPEN_REFUSED_STATUSES, type ReopenEntryReason, reopenStoreOrder, REOPENED_NOT_LOADED, STORE_ORDER_OPEN_HERE, REOPEN_TAX_IDS_DROPPED, type ReopenStoreOrderOutcome } from './reopen';
export type { RefundableOrderLine, EarlierRefund, RefundableLine, PricedRefundLine, PricedRefund, UnroundedRefundBasis } from './refund';
export type { RefundQuantityOptions } from './refund/refundable-lines';
export { tenderReducer, initTenderState, initialTenderState, appliedMinor, changeMinor, quickTenderedAmounts, evenSplitShareMinor, percentOfMinor, activePlan, planLegs, MAX_TENDER_MINOR, tenderFigures, runsWholeOrder, tenderVoidSchema, tenderVoidCollection, legStatus, countsTowardPaid, isInMotion, capturedMinor, inMotionMinor, canMoveLeg, canVoidLeg, splitUnitLines, unitsMinor, unitAllocationsFromLegs, paidUnitsByLine, unpaidUnitsByLine, pickedUnitsMinor } from './tender';
export { heldUnitsByLine } from './tender';
export type { PaymentTransport, TenderView, TenderLineId, TenderPlan, SplitTab, TenderState, TenderKey, TenderAction, PlanLeg, TenderVoid, PaymentLegStatus, TenderFacts, TenderFigures, SplitUnitLine, UnitAllocations } from './tender';

// Register
export { cashReturnId, isCashReturnId, RegisterMovementLinkedError, findCashReturn, recordCashReturn } from './register';
export { toCheckLedgerRows } from './register';
export { terminalRefundsOwedRows } from './register';
export { normalizeAmount, isServerDecimal, movementFieldError, deriveExpected, deriveDrawerTerms, takingsByMethod, parseMinor, validAmount, countVariance, overThreshold, closeNeedsApproval, closureVariance, denominationTotal, varianceText, denominations } from './register';
export type { MovementType, LedgerRow, Movement, DrawerTerm, DrawerTerms } from './register';
export { registerSessionSchema, registerSessionCollection, cashMovementSchema, closureSchema } from './register';
export { addRegisterSessionCollection, RegisterSessionOpenClosedError, registerSessionsLogger, REGISTER_SESSION_MIGRATION_CLOSE_WAIT_MS } from './register';
export type { RegisterSession, CashMovement, Closure } from './register';
export { registerCommandSchema, registerCommandCollection, registerCommandsLogger, sessionOpenCommand, sessionTransitionCommand, movementCommand, closureCommand, reconcileRegisterCommands, adoptRegisterResults, adoptStoreTotals, takeOverSession, abandonSession, dropRegisterCommands, previewRegisterDrop, isLiveAtStore, closureApprovalStatus, reapproveClosure, RegisterReapproveError } from './register';
export type { RegisterCommand, RegisterCommandCollection, ClosureApprovalStatus, RegisterDropRefusal, RegisterDropRiskKind } from './register';
export { mintUuid, readRegister, ensureRegister, observeRegister$, getBoundRegisterId, readBoundRegister, bindRegister, unbindRegister, nextSaleCounter, mintClosureNumber, advancePerpetual, adoptStoreCounters, RegisterIdInvalidError, RegisterOtherCurrencyError } from './register';
export type { RegisterHost, StoreCounters, RegisterCounters, RegisterBucket, RegisterStore, RegisterDocument } from './register';
export { RegisterSessionRequiredError, RegisterSessionClosedError, RegisterNeedsUpgradeError, RegisterSessionConflictError, RegisterTakeOverError, isKnownSessionStatus, RegisterMovementAmountError, RegisterMovementReasonError, RegisterMovementStrandedError, openSessionSelector, requireOpenSession, stampSession, openSession, startCounting, backToSelling, closeSession, recordMovement, voidMovement, writeClosure } from './register';
export type { RegisterSessionCollection, CashMovementCollection, ClosureCollection } from './register';
export { deriveSettled, closureFigures, closureDrawerLedger, exportCsv, labelKeys, clampClosureScope, selectClosureRows, mergeClosureRows, storeClosureOf, useClosureRows, ENGLISH_CLOSURE_LABELS } from './register';
export { RECOUNT_REASON_LIMIT, settledOf, recountTenders, recountCounted, recountReason, recountApproval, useClosureRecount, useStoreClosure } from './register';
export type { ClosureRecount, RecountResult, StoreClosureState, StoreClosureTarget } from './register';
export type { Correction, RecordedFigures, ClosureScope, ClosureFigures, ClosureDrawerLedger, ClosureListRow, ClosureRows, ClosureRowsOptions, ClosureRowsStatus } from './register';
export { LATE_CARD_PAYMENTS_NOTE, lateCardUnknownNote } from './register';
export { formatClosureDate, buildClosureDocument, buildXReportDocument, TAX_ROUNDING_MIXED_NOTE, TAX_STORE_PAID_NOTE, REFUND_TAX_NOTE, LATE_REFUND_NOTE, notedLateRefundNote, registerFactsLogger, recordRegisterFact, type ClosureContext, type Actor, type RegisterFact, createClosureContext, formatDecimalMoney, type CreateClosureContextOptions } from './register';
import { minorToDecimal as registerMinorToDecimal } from './register';
/** @deprecated Use `minorToMajor(minor, digits)` from `@tallyui/core`, which also rejects an amount that is not a safe integer. */
export const minorToDecimal: (minor: number, exponent: number) => string = registerMinorToDecimal;
export { useRegisterSession, RegisterTenderInProgressError, RegisterSaleSavingError, RegisterSessionAlreadyOpenError, RegisterCloseIncompleteError, RegisterOpeningCountBelowHeldError, RegisterHeldCashChangedError, RegisterLateRefundsChangedError, RegisterPageSaleNotBookedError, type UnbookedPageSale, RegisterApprovalRequiredError, type ApprovalNeeded, type UseRegisterSessionOptions, type UnlistedRefund } from './register';
export { RegisterClockRefusedError, RegisterClockQuestionError, type OpeningClockQuestion } from './register';
export { cashToReturnMinor } from './tender';
export { cashVoidRefusal, type CashVoidRefusal, nearestPayableCash, roundedPickTarget, remainderEntriesMinor, writeOffLeg, roundedDue, tenderRounding } from './tender';
export type { TenderRounding } from './tender';
export { suggestFloat, type FloatSuggestion } from './register';
export { switchWarnings, handoverSlip } from './register';
export { takenOverSessions, markTakenOverHandled, type TakenOverSession } from './register';
export type { SwitchKind, SwitchWarning, SwitchWarningInput, SwitchWarnings, HandoverSlipInput, HandoverSlipData } from './register';

// Reports
export { refundRowAmount } from './reports';
export { salesFigures, marginOf, medianMinor, comparisonRange, daysOf, inRange, presetRange, DATE_PRESETS, reportOrderFromPosOrder, reportOrderFromStoreOrder, reportRefundFromPosRefund, buildReportDocument, salesSummaryTable } from './reports';
export type { StoreDay, DayRange, ReportCategory, ReportLine, ReportPayment, ReportTax, ReportOrder, ReportRefund, LineJoin, Margin, SalesTotals, PaymentRow, GroupRow, WhereSoldView, WhereSoldRow, CashierRow, TaxRow, DayPoint, HourPoint, SalesFiguresInput, SalesFigures, DatePreset, ReportTable, ReportDocumentMeta, ReportDocument, SalesSummaryLabels } from './reports';
export { HOLD_CANCEL_NOT_SAVED, HOLD_CANCEL_UNFINISHED, HOLD_RELEASE_UNCONFIRMED, HOLD_RELEASE_NOT_SAVED, type CancelReopenedHoldResult } from './sale/use-sale';
