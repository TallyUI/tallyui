import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import { cn } from '@tallyui/theme';
import { resolvePrice, useProductStock, useStockOverlaid, useStockOverlayAsOf, type ProductTraits, type ProductCategory, type VariantSummary } from '@tallyui/core';
import { catalogueEntries, findEntryByCode, searchProducts, variantPriceLabel, sortProducts, productSortValue, PRODUCT_SORT_FIELDS,
  catalogueViewReducer, normalizeCatalogueViewState, resolveGridColumns, DEFAULT_CATALOGUE_VIEW_STATE,
  listCategories, inCategory, productCategories, cartQuantities, listTermGroups, hasTerm, DEFAULT_TILE_FIELDS,
  type TileFields, type CatalogueEntry, type CatalogueViewState, type CatalogueViewAction, type CartQuantityLine } from '@tallyui/pos';
import { ProductGrid, ProductImage, ProductPrice, ProductStockBadge, ProductTitle, ProductTable, type ProductTableColumn, ViewToggle, CategoryNav } from '../product';
import { ProductVariantPicker } from '../product/product-variant-picker';
import { STOCK_STATUS_KEYS } from '../product/product-stock-badge';
import { VariationPicker } from '../product/variation-picker';
import { InCartBadge } from '../product/in-cart-badge';
import { POSTER_BAND, PosterWords } from '../product/poster-words';
import { PressVeil } from '../product/press-veil';
import { VariantParentTile, VariantTile } from '../product/variant-tile';
import { Popover } from '@tallyui/primitives';
import { CameraScanButton } from '../product/camera-scan-button';
import { CameraScannerPanel, type CameraScannerPanelProps } from '../product/camera-scanner-panel';
import { ProductFilterBar, DEFAULT_PRODUCT_FILTERS, type FilterChipMenuItem, type ProductFilterBarProps, type ProductFilterChip, type ProductFilters } from './product-filter-bar';
import { CategoryBrowseGrid } from './category-browse';
import { DealCell, DealStage } from './category-deal';
import { Breadcrumb } from './breadcrumb';
import { CategoryTile, TileStack } from '../product/category-tile';
import { useIntlLocale, useT } from '../i18n';
import { draws } from '../lib/draws';
import { useIsPhone } from '../lib/use-is-phone';
import { SearchInput } from '../input';
import { useShortcut, useShortcutBlock } from '../shell/shortcuts';
import { VStack, EmptyState, IconButton, PlusIcon, ChevronDownIcon, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { RefreshIcon } from '../ui/icon/refresh-icon';
import { TrashIcon } from '../ui/icon/trash-icon';
import { skeletonCount } from '../ui/skeleton';
import { Text as UiText } from '../ui/text';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { MinTargetBand, useMinTarget } from '../scale/min-target';
import { usePointer } from '../scale/use-pointer';

// ProductTable's add column (product-table.tsx ACTION_WIDTH), so a variant row's + sits under its parent row's +.
const VARIANT_ADD_WIDTH = 56;
// zIndex 50 matches the Content's z-50 and a Dialog's fixed z-50 layer, as the menus' overlay (dropdown-menu): without it the
// overlay stacks under an open Dialog, which then takes the press.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

// Reports kept for the query prop's echo check; a host that never echoes cannot grow the list past this.
const MAX_UNECHOED_QUERIES = 32;

// A loading tile in the grid tile's frame (the tile below, as ProductCard): its 80 px image, then the band under it,
// one gap-2 (8) above each row the tile draws for its fields. Title, price and stock badge with their gaps were 75 px
// at the regular scale, measured in the demo (a tile with no image is 101 px: 75 + p-3 + border). The title and price
// rows are text-sm's 20 px line, and the badge's 19 is what is left of the measured 75. A fact row (SKU, barcode,
// categories) is text-xs's 16 px line, from the type scale, not measured.
const TILE_IMAGE = 80;
// The stock statuses the In Stock filter drops; v2's pill keeps backorders only when asked. Module constants, so the
// memos that depend on them do not rerun on every render.
const IN_STOCK_HIDES: readonly string[] = ['out_of_stock', 'backorder'];
const IN_STOCK_KEEPS_BACKORDER_HIDES: readonly string[] = ['out_of_stock'];
const HIDES_NONE: readonly string[] = [];
const TILE_GAP = 8;
const TILE_ROW_HEIGHTS: [keyof TileFields, number][] = [['name', 20], ['price', 20], ['sku', 16], ['barcode', 16], ['categories', 16], ['stock', 19]];
function tileBand(fields: TileFields): number {
  return TILE_ROW_HEIGHTS.reduce((band, [field, height]) => band + (fields[field] ? TILE_GAP + height : 0), 0);
}
// One grid row: the tile's p-3 and border (12 + 1 each side) and the grid cell's p-1 (4 each side) around image and band.
// TallyUI difference: v2 counts rows at the tile's width plus its band, as its poster image is the tile's width; here the
// image is a fixed 80 px, so the row is a fixed height.
const tileRow = (fields: TileFields) => TILE_IMAGE + tileBand(fields) + 2 * (12 + 1 + 4);
// A level's first grid slot, its own category as a back poster (v2 browse/term-grid.tsx:271-272), as the drill's parent.
const LEVEL_PARENT = { id: 'level-parent' };

// locale/hour12/now are injected (rather than read from the device or the clock inside this
// function) so the formatting is testable without the device; callers default them to the
// device's own settings and the current moment.
export function formatStockSyncTime(time: Date, locale?: string, hour12?: boolean, now: Date = new Date()): string {
  // "Today" is decided in the device's own timezone: toDateString() reads the Date in local time,
  // the same timezone the device clock and toLocaleTimeString already use.
  if (time.toDateString() === now.toDateString()) {
    return time.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', hour12 });
  }
  // Format the date and time together so the locale supplies its own joiner.
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12 }).format(time);
}

// The later of a session's own catalogue sync and a persisted stock check from a previous session
// (or restart), so an old persisted time never shadows a fresher sync.
function laterOf(a: Date | null | undefined, b: Date | null | undefined): Date | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

function isOnSale<Doc>(doc: Doc, traits: ProductTraits<Doc>, currency: string): boolean {
  if (resolvePrice(traits.getPrices(doc, { currency }), currency)?.was) return true;
  return traits.getVariants?.(doc, { currency }).some((variant) => !!resolvePrice(variant.prices, currency)?.was) ?? false;
}

// Enter's lookup text: the scanner's prefix / suffix come off only at the ends, as pos's stripBoundary.
function stripCodeAffixes(text: string, prefix?: string, suffix?: string): string {
  let code = text;
  if (prefix && code.startsWith(prefix)) code = code.slice(prefix.length);
  if (suffix && code.endsWith(suffix)) code = code.slice(0, -suffix.length);
  return code.trim();
}

// #1545 ruling (a): the block lives inside the popover's root, so it ends when the root unmounts or closes.
function VariationPopoverBlock() {
  const { open } = Popover.useRootContext();
  useShortcutBlock(open);
  return null;
}

export function Catalogue<Doc>({ products, noResults, traits, currency, onSelect, statusText, statusAccessory, searchAccessory, lastSyncedAt, loading, pullError, lastStockCheckAt, hour12, minCodeLength, codePrefix, codeSuffix, onCodeMiss,
  viewState, defaultViewState, loadViewState, saveViewState, onViewStateError, onStateChange, showViewToggle = false, items, query: queryProp, onQueryChange, onResultsChange, showCategoryNav = false, categoryBrowse = 'chips', categories, pickAnyOptions = false,
  cartLines, showFilterBar = false, filterChips = ['inStock'], filterTerms, onFilterTermPress, inStockKeepsBackorder = false, termPills = false, termPicks: termPicksProp, onTermPicksChange,
  filterBarAccessory, filterBarWrap, filterBarOrder, filterChipIcon, filterGroupIcon, footer, onSync, syncing = false, onClearAndSync,
  filterChipMenu, filterGroupMenu,
  filters: filtersProp, onFiltersChange, variationsStyle = 'list', cameraScan = false, cameraScanner, tableRow, columns, resizableColumns = false, rowsSlot, tileFields, tileLayout = 'card', searchDebounceMs = 0, searchText }: {
  products: Doc[];
  /** Pass only while the host's own filters narrow `products`. Leave it out otherwise. */
  noResults?: { title: string; onClear?: () => void };
  traits: ProductTraits<Doc>;
  currency: string;
  /** Receives the chosen product and variant with the nearest ConnectorProvider's stock overlay applied (a copy). */
  onSelect: (entry: CatalogueEntry<Doc>) => void;
  statusText?: string;
  /** Rendered at the end of the status line, e.g. a register control at phone width; the row renders even without `statusText`. */
  statusAccessory?: ReactNode;
  /** v2's own controls beside the search field (its PageBar children, e.g. the Product settings button): rendered
   * at the end of the search row, after the camera scan button and the view toggle. Default none. */
  searchAccessory?: ReactNode;
  lastSyncedAt: Date | null;
  /** The catalogue's first pull is still running, so an empty grid says "Loading products…" rather than "No products yet.". Defaults to lastSyncedAt === null with no pullError; pass false
   * when a null lastSyncedAt doesn't mean a pull is running (e.g. offline on first start). */
  loading?: boolean;
  /** The product pull's last error (an Error, a SyncNotice, anything the app holds), or null/undefined when none. While it is
   * set, a catalogue that has never synced isn't treated as loading, so its empty grid says "No products yet." beside the app's error. */
  pullError?: unknown;
  /** The last completed stock reconcile pass, persisted across restarts. The "stock as of" time shown is the
   * latest of this, the provider's stockOverlayAsOf (when valid) and lastSyncedAt; null and omitted alike. */
  lastStockCheckAt?: Date | null;
  /** Whether to show a 12- or 24-hour clock in the stock-as-of time; undefined keeps the locale default. A platform
   * reads this off its own device APIs (e.g. expo-localization's getCalendars()) and passes it in. */
  hour12?: boolean;
  /** A till's scanner setting: below this length (after trimming and removing `codePrefix` / `codeSuffix`), Enter leaves the text as a plain
   * search instead of doing a code lookup. A scanner's timing threshold is the app's own concern,
   * in its unfocused wedge listener — not this prop's job. When affixes came off, the search shows the text without them. */
  minCodeLength?: number;
  /** A till's scanner setting, as v2's Barcode Scanner Prefix: removed from the start of the text before Enter's code lookup, when present there. When Enter selects nothing, the search box shows the text without them.
   * Typed text is treated like a scan: v2 strips only detected scanner bursts. */
  codePrefix?: string;
  /** A till's scanner setting, as v2's Barcode Scanner Suffix: removed from the end of the text before Enter's code lookup, when present there. When Enter selects nothing, the search box shows the text without them. */
  codeSuffix?: string;
  /** Enter in the search box found no product by that barcode or SKU: called with the trimmed text less `codePrefix` / `codeSuffix`; the search then shows that code when the affixes came off, and otherwise keeps the typed text.
   * A product `traits.isSellable` rejects, or a variant with no price in the sale currency, is handed to `onSelect`, where the cart refuses it with a notice.
   * Not called for empty text or text shorter than `minCodeLength`. Scans the app takes through useBarcodeScanner are its own. */
  onCodeMiss?: (code: string) => void;
  /** Controlled view state; changes are reported through onStateChange. */
  viewState?: CatalogueViewState;
  /** Uncontrolled initial state, merged over DEFAULT_CATALOGUE_VIEW_STATE. */
  defaultViewState?: Partial<CatalogueViewState>;
  /** App-owned stored state, read once on mount in uncontrolled mode. */
  loadViewState?: () => unknown | Promise<unknown>;
  /** Saves cashier changes, never loads; uncontrolled only. */
  saveViewState?: (state: CatalogueViewState) => void | Promise<void>;
  /** Load/save errors; swallowed when omitted. */
  onViewStateError?: (error: unknown) => void;
  /** Loaded state or a cashier's next state (requested state when controlled). */
  onStateChange?: (state: CatalogueViewState) => void;
  /** Show v2's single view-mode icon button (grid/table) in the search row, beside the search field as in v2. Default false. */
  showViewToggle?: boolean;
  /** Show the category nav in the header. Default false. */
  showCategoryNav?: boolean;
  /** How the categories show when showCategoryNav is set: 'chips' (default) is the CategoryNav row; 'tiles' is v2's
   * browse root, the categories as poster tiles with their product counts, opening one under a "Categories › name"
   * breadcrumb. A search typed at the root searches every product. */
  categoryBrowse?: 'chips' | 'tiles';
  /** Replaces the categories derived from the listed products. */
  categories?: ProductCategory[];
  /** App-filtered, sorted list shown as given; in an open category level of the tiles browse, only its items in that category. products still drives scanning, variant choices and the category tiles. */
  items?: Doc[];
  /** Sets the search from outside, e.g. a saved filter button that carries a search, or a scanned code the app caught outside the box.
   * When it changes to a value that is not an echo of `onQueryChange`, the box shows it and the search filters by it at once (no
   * debounce, a pending keystroke dropped, no `onQueryChange` call). A non-empty value leaves an open category level, as typing does, unless it arrives in the same render as a category change (a saved filter that sets both keeps the category open). A host that keeps the category and the search in separate stores, so that they reach Catalogue in two renders, gets the category first and then the search, which leaves the level. Setting the category that is already open is not a change, so a search set with it leaves the level.
   * An echo is a value Catalogue reported and the prop has not yet passed back. Echoes must arrive in report order, as a React state
   * setter delivers them: a host that reorders them, or skips some (useDeferredValue, startTransition), can have an outside set taken
   * for an echo. A report equal to the prop while nothing is in flight expects no echo, and without `onQueryChange` nothing is
   * reported, so every change of `query` is an outside set. Store every `onQueryChange` value in it verbatim: a host that trims or
   * maps the text fights the cashier, and one that never stores it cannot set the same search twice in a row, because an unchanged
   * prop is not a change. Undefined: Catalogue keeps its own search. */
  query?: string;
  /** Search text on every input change, and `''` when Enter selects a matching code, for apps that filter items themselves.
   * With `searchDebounceMs`, after the debounce; a cleared box and an Enter selection report at once. */
  onQueryChange?: (query: string) => void;
  /** Waits this many ms after the last keystroke before the search filters and `onQueryChange` fires, as v2 (250). Default 0: every keystroke. */
  searchDebounceMs?: number;
  /** Extra text a product is found by, e.g. the values of the store's added search fields (v2's search meta keys). Joins the word
   * search only, not the exact barcode/SKU lookup. */
  searchText?: (product: Doc) => ReadonlyArray<string | number | null | undefined>;
  /** The number of products shown after Catalogue's own search and filters (the status line's matching count), reported after mount and whenever it changes. Unsellable products are not counted, including with `items`. */
  onResultsChange?: (count: number) => void;
  /** Ask for a value for each of a variant's local "Any" option groups before onSelect (#495); set it only when the store accepts order.create version 6. */
  pickAnyOptions?: boolean;
  /** The open sale's lines (e.g. useSale's order.lineItems); each grid tile shows its product's summed quantity.
   * A line's optional `variantId`, which a sale line has, lets the drill count each variant. */
  cartLines?: readonly (CartQuantityLine & { variantId?: string })[];
  /** Show v2's filter chips under the search box. Default false. */
  showFilterBar?: boolean;
  /** Which chips the bar shows. Default ['inStock']; Catalogue applies In Stock, Featured and On Sale itself.
   * Featured is drawn only when the traits have getFeatured; On Sale is drawn only when salePrices is not false.
   * Category, Tag and Brand are drawn only with a `filterTerms` entry or `onFilterTermPress`, and Catalogue does not apply them.
   * In the tiles browse the Category pill is not drawn inside an open level unless the app's Category pick (`filterTerms.category.value`) is set. */
  filterChips?: readonly ProductFilterChip[];
  /** With showFilterBar, the app's Category, Tag and Brand pickers (ProductFilterBar `terms`): a chip listed in `filterChips`
   *  with an entry here opens a searchable single-select picker of the app's terms. Catalogue does not apply these picks;
   *  the app narrows `products` (or `items`) itself. */
  filterTerms?: ProductFilterBarProps['terms'];
  /** With showFilterBar, opens the app's own term picker for a Category, Tag or Brand chip listed in `filterChips` that
   *  has no `filterTerms` entry (ProductFilterBar `onTermPress`). */
  onFilterTermPress?: ProductFilterBarProps['onTermPress'];
  /** With showFilterBar, drawn at the end of the filter bar's chip row (ProductFilterBar `accessory`): e.g. the app's
   *  saved filter buttons, which it applies through `filters` and `termPicks`, and its Save as / Customise controls. */
  filterBarAccessory?: ReactNode;
  /** With showFilterBar, the bar's pills wrap onto more lines instead of scrolling (ProductFilterBar `wrap`), e.g. at phone width. Default false. */
  filterBarWrap?: boolean;
  /** With showFilterBar, one order across the chips (`filterChips`) and the term group pills (`termPills`), as ids
   *  (ProductFilterBar `order`): e.g. the app's saved filter bar order, passed whole. Which pills show still comes from
   *  `filterChips` and `termPills`. Absent: chips, then term groups. */
  filterBarOrder?: readonly string[];
  /** With showFilterBar, an app glyph before a chip's label (ProductFilterBar `chipIcon`). */
  filterChipIcon?: (chip: ProductFilterChip) => ReactElement | null;
  /** With showFilterBar and termPills, an app glyph before a term group pill's label (ProductFilterBar `groupIcon`), keyed by group id. */
  filterGroupIcon?: (groupId: string) => ReactElement | null;
  /** With showFilterBar, a chip's long-press / right-click menu items (ProductFilterBar `chipMenu`); absent or empty draws no menu. */
  filterChipMenu?: (chip: ProductFilterChip) => readonly FilterChipMenuItem[];
  /** With showFilterBar and termPills, a term group pill's long-press / right-click menu items (ProductFilterBar `groupMenu`), keyed by group id. */
  filterGroupMenu?: (groupId: string) => readonly FilterChipMenuItem[];
  /** With the In Stock pill on, keep 'backorder' products in the grid (only 'out_of_stock' is dropped). Default false: WCPOS v2's pill is stock_status 'instock' and drops backorders too. */
  inStockKeepsBackorder?: boolean;
  /** With showFilterBar, a term pill per term group (traits.getTerms) after the chips: `true` for every group the listed
   *  products carry, in listTermGroups order, or the group ids to show, in this order (a group with no terms is not drawn).
   *  Single select per group; groups AND together. With `items`, drawn only when onTermPicksChange is passed. Default off. */
  termPills?: boolean | readonly string[];
  /** Controlled term pill picks (term group id to term id); changes are reported through onTermPicksChange. */
  termPicks?: Readonly<Record<string, string>>;
  /** The cashier's next term picks (requested picks when controlled). With `items`, the pills are drawn only when this is
   *  passed, and the app applies the picks to its own list. Apply only picks whose term `listTermGroups(products, traits)`
   *  still holds; Catalogue keeps a vanished term's pick but does not apply it. */
  onTermPicksChange?: (picks: Readonly<Record<string, string>>) => void;
  /** Controlled filters; changes are reported through onFiltersChange. */
  filters?: ProductFilters;
  /** The cashier's next filters (requested filters when controlled). */
  onFiltersChange?: (filters: ProductFilters) => void;
  /** v2's Product settings › Variations. 'list' (default) opens the variant list chooser; 'popover' opens a grid tile's
   * VariationPicker in a popover for a product with option groups; 'drill' swaps the grid for the product's variant
   * tiles, with the product's tile first as Back, as v2's "Open in place". The table view keeps the list chooser. */
  variationsStyle?: 'list' | 'popover' | 'drill';
  /** Show v2's camera scan button beside the search box; it opens an inline CameraScannerPanel. Default false.
   * The button shows only when cameraScanner is passed too. */
  cameraScan?: boolean;
  /** Passed to the CameraScannerPanel. The app owns useCameraScan (inside its ScanHubProvider) and passes its wiring
   * here, { onDetected: camera.offer, onOpen: camera.reset, scanCount: camera.scanCount }, plus height, permission,
   * viewfinder, decoder and readiness; its useBarcodeScanner then handles camera scans like device scans. */
  cameraScanner?: Omit<CameraScannerPanelProps, 'onClose'>;
  /** v2's table row extras in table view: thumbnail leads the row, addButton ends it with the + (> for a product
   * with variants) that does what a row press does. With expand and thumbnail, a product with more than one variant
   * has its thumbnail show or hide its variants as rows under it: option chips, price, stock and a + that adds that
   * variant as the list chooser does; variationsButton adds v2's '{count} variations' button under the name, which shows
   * or hides the variants as expand does; it needs expand. Default: none. */
  tableRow?: { thumbnail?: boolean; addButton?: boolean; expand?: boolean; variationsButton?: boolean };
  /** Table view only: usePosProductColumns provides v2's POS table columns. Defaults to ProductTable's trait columns. */
  columns?: ProductTableColumn[];
  /** Table view only: passed to ProductTable, so a header's right edge drags (or arrow keys move) to resize its column, as in v2.
   * The thumbnail and add columns stay fixed; widths reset when the table unmounts, including on a switch to grid view and back. Default false. */
  resizableColumns?: boolean;
  /** v2's rows between the chips and the products (its ListColumn `rows`): notices such as "Price check only until
   * the register is open.", rendered under the header and above the grid, table or category tiles. Default none. */
  rowsSlot?: ReactNode;
  /** Drawn under the grid, table or category tiles, full width and outside the scrolling list (v2's "17 products ⟳" footer).
   *  In the category tiles browse, the supplied node starts the line and the tally follows it at the right, before
   *  the sync button, as in v2's caption row. The tally shows the category and product counts at the tiles
   *  ("2 categories · 3 products"), "{n} options" in a variations drill, or "Showing {drawn} of {all products, or all supplied items when items is set}" in a level or a search.
   *  A function receives the category count alone ("2 categories") at the tiles, the tally elsewhere in the tiles browse, and `undefined` outside it. Its result
   *  is the whole line so the host can join the tally into its own as v2's ProductsFooter `prefix` does.
   *  Default none. An empty node or result draws no host footer. */
  footer?: ReactNode | ((prefix: string | undefined) => ReactNode);
  /** v2's sync button (its ProductsFooter SyncButton): a muted refresh icon button at the end of the catalogue footer row; a press calls it.
   *  With no tally and no host footer, the footer row draws with the button alone at its right. Absent: no button and no extra row. */
  onSync?: () => void;
  /** True while the app's catalogue sync runs: the sync button's refresh glyph turns and the button is marked busy. Needs `onSync`. Default false. */
  syncing?: boolean;
  /** v2's "Clear and Refresh": with it, a long press on the sync button (and a right-click, Shift+F10 or the Menu key on web)
   *  opens a menu of Sync and Clear and Refresh above the button, and the button's name reads "Press to sync, long press for more options".
   *  Clear and Refresh first clears Catalogue's search and, with showFilterBar, puts the filter bar back to its defaults
   *  (In Stock on, the term picks and term chips cleared). It also leaves the open category (its level or its chip)
   *  or a stored category that has not loaded yet before calling `onClearAndSync`. Needs `onSync` and is ignored without it. */
  onClearAndSync?: () => void;
  /** v2's Product settings › Tile Fields: which words a grid tile shows. Merged over DEFAULT_TILE_FIELDS (today's tile:
   * name, price with its on-sale strike, stock status). Apps feed it from the `catalogue.tileFields` app setting. The grid
   * tiles, the drill's variant tiles and, in the card layout, the loading skeleton follow it; the table does not. */
  tileFields?: Partial<TileFields>;
  /** v2's poster tile: 'poster' draws each grid product tile as a square picture the tile's width, with its words over the
   * picture's foot and the price in the foreground colour; a product with no image gets its initial on a tinted square, so
   * every tile in a row is the same height. Default 'card' (the fixed 80 px image over centred words). The drill's
   * variant tiles and the table keep their own look. */
  tileLayout?: 'card' | 'poster';
}) {
  const [initial] = useState<{
    state: CatalogueViewState; loaded?: CatalogueViewState; pending?: Promise<unknown>; failed?: boolean; error?: unknown;
  }>(() => {
    const state = normalizeCatalogueViewState({ ...DEFAULT_CATALOGUE_VIEW_STATE, ...defaultViewState });
    if (viewState !== undefined || !loadViewState) return { state };
    try {
      const value = loadViewState();
      if (value instanceof Promise) return { state, pending: value };
      const loaded = normalizeCatalogueViewState(value, state);
      return { state: loaded, loaded };
    } catch (error) {
      return { state, failed: true, error };
    }
  });
  const [internalState, setInternalState] = useState(initial.state);
  const state = viewState ?? internalState;
  const fields: TileFields = { ...DEFAULT_TILE_FIELDS, ...tileFields };
  const cashierChanged = useRef(false);
  useEffect(() => {
    let mounted = true;
    if (initial.loaded) onStateChange?.(initial.loaded);
    if (initial.failed) onViewStateError?.(initial.error);
    initial.pending?.then((value) => {
      if (!mounted || cashierChanged.current) return;
      const loaded = normalizeCatalogueViewState(value, initial.state);
      setInternalState(loaded);
      onStateChange?.(loaded);
    }, (error) => { if (mounted) onViewStateError?.(error); });
    return () => { mounted = false; };
  }, [initial]);

  function changeState(action: CatalogueViewAction) {
    const next = catalogueViewReducer(state, action);
    if (next === state) return;
    cashierChanged.current = true;
    if (viewState !== undefined) { onStateChange?.(next); return; }
    setInternalState(next);
    onStateChange?.(next);
    try {
      Promise.resolve(saveViewState?.(next)).catch((error) => onViewStateError?.(error));
    } catch (error) {
      onViewStateError?.(error);
    }
  }

  const [internalFilters, setInternalFilters] = useState(DEFAULT_PRODUCT_FILTERS);
  const filters = filtersProp ?? internalFilters;
  function changeFilters(next: ProductFilters) {
    if (filtersProp === undefined) setInternalFilters(next);
    onFiltersChange?.(next);
  }
  const quantities = useMemo(() => cartQuantities(cartLines ?? []), [cartLines]);
  // The drill's per-variant count, by cartQuantities' rule: a custom line counts for no variant.
  const variantQuantities = useMemo(() => {
    const byVariant = new Map<string, number>();
    for (const line of cartLines ?? []) if (!line.custom && line.variantId) byVariant.set(line.variantId, (byVariant.get(line.variantId) ?? 0) + line.quantity);
    return byVariant;
  }, [cartLines]);

  const isLoading = loading ?? (lastSyncedAt === null && pullError == null);
  // Idempotent (the adapter's overlay returns just the fields the stock map sets), so an app that already
  // merges the overlay itself keeps working, and can drop its own merge.
  const overlaid = useStockOverlaid(products) as Doc[];
  // ProductGrid and ProductTable hide unsellable products, so Catalogue counts what they draw. The drill keeps the full list.
  const shown = useMemo(() => overlaid.filter((doc) => traits.isSellable(doc)), [overlaid, traits]);
  const categoryList = useMemo(() => categories ?? listCategories(shown, traits), [categories, shown, traits]);
  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const doc of shown) {
      for (const id of new Set(productCategories(doc, traits).map((category) => category.id))) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [shown, traits]);
  const activeCategory = showCategoryNav ? categoryList.find((category) => category.id === state.categoryId) : undefined;
  const overlaidItems = useStockOverlaid(items ?? products) as Doc[];
  const suppliedItems = useMemo(() => overlaidItems.filter((doc) => traits.isSellable(doc)), [overlaidItems, traits]);
  const overlayAsOf = useStockOverlayAsOf();
  const parsedOverlayAsOf = overlayAsOf ? new Date(overlayAsOf) : undefined;
  const validOverlayAsOf = parsedOverlayAsOf && !isNaN(parsedOverlayAsOf.getTime()) ? parsedOverlayAsOf : undefined;
  const stockAsOf = laterOf(laterOf(lastStockCheckAt, validOverlayAsOf), lastSyncedAt);
  const t = useT();
  const locale = useIntlLocale();
  const header = useRef<View>(null);
  function focusSearch() {
    if (Platform.OS === 'web') (header.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[role="searchbox"]')?.focus();
  }
  useShortcut('sale.search', focusSearch);
  // draft is the input's text; query is the committed search, searchDebounceMs after the last keystroke.
  const [draft, setDraft] = useState(queryProp ?? '');
  const [query, setQuery] = useState(queryProp ?? '');
  // Search text reported through onQueryChange that the query prop has not echoed yet, oldest first.
  const unechoed = useRef<string[]>([]);
  const reportQuery = (text: string) => {
    // Without a callback nothing is reported, so no echo will come.
    if (latestOnQueryChange.current === undefined) return;
    // With no report in flight, storing the current prop value won't change it.
    if (unechoed.current.length === 0 && text === seenQueryProp.current) return;
    unechoed.current = [...unechoed.current, text].slice(-MAX_UNECHOED_QUERIES);
  };
  // The query prop as last seen, so the effect below acts only on a change.
  const seenQueryProp = useRef(queryProp);
  const pendingQuery = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(pendingQuery.current), []);
  const [allOpen, setAllOpen] = useState(false);
  // Opening a category by its tile focuses the crumb (v2 focuses on mount); a stored category does not.
  const [crumbFocus, setCrumbFocus] = useState(false);
  const browsing = showCategoryNav && categoryBrowse === 'tiles';
  const level = browsing && (activeCategory || allOpen);
  const back = () => { setCrumbFocus(false); setAllOpen(false); changeState({ type: 'setCategory', categoryId: null }); };
  // The deal runs a back after its gather: the latest one, so a change made in the gather (the view) is kept.
  const latestBack = useRef(back);
  latestBack.current = back;
  const latestLevel = useRef(level);
  latestLevel.current = level;
  const latestCategoryId = useRef(state.categoryId);
  latestCategoryId.current = state.categoryId;
  const committedCategoryId = useRef(state.categoryId);
  useLayoutEffect(() => {
    if (queryProp === seenQueryProp.current) return;
    seenQueryProp.current = queryProp;
    if (queryProp === undefined) return;
    // Echoes arrive in report order: this one settles every older report too.
    const echoed = unechoed.current.indexOf(queryProp);
    if (echoed !== -1) { unechoed.current = unechoed.current.slice(echoed + 1); return; }
    clearTimeout(pendingQuery.current);
    setDraft(queryProp);
    setQuery(queryProp);
    // #2445 (desk 16 Dec 2026, v2 quickFilterHolds): a query that arrives with a category change, as a saved filter
    // applies both, keeps the level; a query on its own leaves it, as typing does.
    const withCategory = latestCategoryId.current !== committedCategoryId.current;
    if (latestLevel.current && queryProp.trim() !== '' && !withCategory) latestBack.current();
  }, [queryProp]);
  // The category of the last committed render, read by the effect above.
  useLayoutEffect(() => { committedCategoryId.current = latestCategoryId.current; });
  const rootCategoryCount = browsing && !activeCategory && !allOpen && !query.trim()
    ? categoryList.filter((category) => (counts.get(category.id) ?? 0) > 0).length : 0;
  const atRoot = rootCategoryCount > 0;
  const terms = atRoot ? t('pos_products.n_categories', { count: rootCategoryCount }) : '';
  const [scannerOpen, setScannerOpen] = useState(false);
  // The search row is shorter than a control's band at Compact: under a coarse pointer it is the band's height.
  const band = useMinTarget();
  const coarse = usePointer() === 'coarse';
  // v2's useIsPhone: under 768 wide or 480 tall (the layout viewport on web, so an on-screen keyboard does not flip it).
  // The search field is not capped on a phone: v2 caps it only at wide widths (packages/components/src/page-bar/index.tsx:138-139).
  const phone = useIsPhone();
  // The chooser is live (medusapos ADR 0007): it holds only the chosen product's id and derives its choices
  // from the current entries below, so an open chooser shows each reconcile pass as it lands.
  const [chooserId, setChooserId] = useState<string | null>(null);
  // The product ids whose table rows are expanded (local, never saved).
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  // An expanded row's option filters (product id to group name to value), dropped when the row collapses.
  const [variantFilters, setVariantFilters] = useState<Readonly<Record<string, Readonly<Record<string, string>>>>>({});
  function toggleExpanded(key: string) {
    const open = !expandedIds.has(key);
    setExpandedIds((current) => {
      const next = new Set(current);
      if (open) next.add(key); else next.delete(key);
      return next;
    });
    if (!open) setVariantFilters((current) => { const next = { ...current }; delete next[key]; return next; });
  }
  const rootRef = useRef<View>(null);
  const [width, setWidth] = useState(0);
  // On web, measure before the first paint so a remount never draws the grid at width 0 (TallyUI#2459); onLayout still tracks later changes.
  // Read offsetWidth because that is what onLayout reports on web.
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    const measuredWidth = (rootRef.current as unknown as HTMLElement | null)?.offsetWidth ?? 0;
    if (Number.isFinite(measuredWidth) && measuredWidth > 0) setWidth(measuredWidth);
  }, []);
  const [loadingHeight, setLoadingHeight] = useState(0);
  const gridColumns = resolveGridColumns(state.gridColumns, width);
  const entries = useMemo(() => catalogueEntries(overlaid, traits, { currency }), [overlaid, traits, currency]);
  // Scan sellable entries first so a draft sharing a code never hides the published product; other recognised codes still reach the cart.
  const scannable = useMemo(() => entries.filter((entry) => traits.isSellable(entry.product)), [entries, traits]);
  // v2's In Stock pill drops backorders unless inStockKeepsBackorder is set; a stock the backend did not report stays.
  const stockFiltered = showFilterBar && filters.inStock;
  const hiddenStock = stockFiltered ? (inStockKeepsBackorder ? IN_STOCK_KEEPS_BACKORDER_HIDES : IN_STOCK_HIDES) : HIDES_NONE;
  // Entries per product id: the drill stacks a tile that selectProduct would drill into (v2 product-tile.tsx:54,76).
  const entryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) counts.set(traits.getId(entry.product), (counts.get(traits.getId(entry.product)) ?? 0) + 1);
    return counts;
  }, [entries, traits]);
  const saleFiltered = showFilterBar && filters.onSale && traits.salePrices !== false;
  const featuredFiltered = showFilterBar && filters.featured && traits.getFeatured !== undefined;
  // Term picks are local unless controlled and reported through onTermPicksChange. A pick is kept but not applied
  // while no drawn group holds its term.
  const [internalTermPicks, setInternalTermPicks] = useState<Readonly<Record<string, string>>>({});
  const termPicks = termPicksProp ?? internalTermPicks;
  const reportsTermPicks = onTermPicksChange !== undefined;
  const allTermGroups = useMemo(() => (showFilterBar && termPills && (items === undefined || reportsTermPicks) ? listTermGroups(shown, traits) : []),
    [showFilterBar, termPills, items, reportsTermPicks, shown, traits]);
  const termGroups = useMemo(() => (termPills === true ? allTermGroups
    : termPills ? termPills.flatMap((id) => allTermGroups.filter((group) => group.id === id)) : []), [allTermGroups, termPills]);
  const activeTerms = useMemo(() => termGroups
    .filter((group) => group.terms.some((term) => term.id === termPicks[group.id]))
    .map((group) => [group.id, termPicks[group.id]] as const), [termGroups, termPicks]);
  function pickTerm(group: string, term: string | undefined) {
    const next = { ...termPicks };
    if (term === undefined) delete next[group]; else next[group] = term;
    if (termPicksProp === undefined) setInternalTermPicks(next);
    onTermPicksChange?.(next);
  }
  const results = useMemo(() => {
    // In the tiles browse an open category level draws only its supplied items; elsewhere they are drawn as given.
    if (items !== undefined) return browsing && activeCategory ? suppliedItems.filter((doc) => inCategory(doc, activeCategory.id, traits)) : suppliedItems;
    const matched = searchProducts(activeCategory
      ? shown.filter((doc) => inCategory(doc, activeCategory.id, traits)) : shown, query, traits, searchText);
    const stocked = stockFiltered
      ? matched.filter((doc) => !hiddenStock.includes(traits.getStock(doc).status)) : matched;
    const priced = saleFiltered ? stocked.filter((doc) => isOnSale(doc, traits, currency)) : stocked;
    const getFeatured = traits.getFeatured;
    const featured = featuredFiltered && getFeatured ? priced.filter((doc) => getFeatured(doc)) : priced;
    const filtered = activeTerms.length > 0
      ? featured.filter((doc) => activeTerms.every(([group, term]) => hasTerm(doc, group, term, traits))) : featured;
    if (!state.sort) return filtered;
    const field = state.sort.field;
    const sortValue = state.view === 'table' && !(PRODUCT_SORT_FIELDS as readonly string[]).includes(field)
      ? columns?.find((column) => column.id === field)?.sortValue : undefined;
    return sortProducts(filtered, state.sort, sortValue ?? ((doc, field) => productSortValue(doc, field, traits, { currency })));
  }, [items, suppliedItems, shown, query, traits, searchText, state.sort, state.view, columns, currency, showCategoryNav, browsing, activeCategory, stockFiltered, hiddenStock, saleFiltered, featuredFiltered, activeTerms]);
  const latestOnQueryChange = useRef(onQueryChange);
  useLayoutEffect(() => { latestOnQueryChange.current = onQueryChange; }, [onQueryChange]);
  const latestOnResultsChange = useRef(onResultsChange);
  useEffect(() => { latestOnResultsChange.current = onResultsChange; }, [onResultsChange]);
  const lastReportedCount = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!latestOnResultsChange.current || lastReportedCount.current === results.length) return;
    lastReportedCount.current = results.length;
    latestOnResultsChange.current(results.length);
  }, [results.length]);
  const choices = useMemo(() => (chooserId === null ? []
    : entries.filter((entry) => traits.getId(entry.product) === chooserId)), [entries, chooserId, traits]);
  // A product that leaves the catalogue (a resync, or no longer sellable) closes its chooser.
  useEffect(() => { if (chooserId !== null && choices.length === 0) setChooserId(null); }, [chooserId, choices]);
  // The drill ('drill' style, grid view) is live like the chooser: the product's id, its tiles from the current entries.
  const [drillId, setDrillId] = useState<string | null>(null);
  // v2 variations.mdx:46: In Stock hides the options that are out of stock inside the drill; with it off they show Sold out.
  // A product with every option hidden still opens with all of them, marked out of stock, so a tap on its tile is never lost.
  const drillEntries = useMemo(() => {
    if (drillId === null) return [];
    const all = entries.filter((entry) => traits.getId(entry.product) === drillId);
    const kept = all.filter((entry) => !hiddenStock.includes(entry.variant.stock.status));
    return kept.length ? kept : all;
  }, [entries, hiddenStock, drillId, traits]);
  // A product that leaves the catalogue leaves its drill; so do a new search, a category change and the table view.
  useEffect(() => { if (drillId !== null && drillEntries.length === 0) setDrillId(null); }, [drillId, drillEntries]);
  useEffect(() => { setDrillId(null); }, [query, activeCategory?.id, state.view]);
  // v2 products/footer.tsx: every browse view has a tally: the root's category count, a drill's options, else "Showing N of M". With `items`, M counts the supplied list.
  const tally = !browsing ? undefined : atRoot ? terms
    : state.view !== 'table' && drillEntries.length > 0 ? t('pos_products.n_options', { count: drillEntries.length })
    : t('common.showing_of', { shown: results.length.toLocaleString(), total: (items !== undefined ? suppliedItems : shown).length.toLocaleString() });
  const footerNode = typeof footer === 'function' ? footer(tally) : footer;
  const hasFooter = draws(footerNode);
  // v2 products/footer.tsx `prefix`: a footer function joins the browse tally into its own.
  const ownsTally = typeof footer === 'function' && hasFooter;
  const syncLabel = onClearAndSync ? t('common.press_to_sync_long_press_for') : t('common.sync');
  const syncTrigger = useRef<View & { open?: () => void }>(null);
  const openSyncMenu = () => syncTrigger.current?.open?.();
  const onContextMenu = Platform.OS === 'web' ? (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    openSyncMenu();
  } : undefined;
  const onKeyDown = Platform.OS === 'web' ? (event: KeyboardEvent) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault();
      openSyncMenu();
    }
  } : undefined;
  const syncButton = onSync ? (
    <View>
      {/* The hidden trigger comes first, at the button's top edge, so the menu opens above the button (v2 sync-button.tsx). */}
      {onClearAndSync ? <DropdownMenu>
        <DropdownMenuTrigger ref={syncTrigger} tabIndex={-1} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <DropdownMenuContent testID="catalogue-sync-menu" overlayTestID="catalogue-sync-scrim" side="top" align="end">
          <DropdownMenuItem testID="catalogue-sync-menu-sync" onPress={() => onSync()}>
            <RefreshIcon size={16} /><UiText>{t('common.sync')}</UiText>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem testID="catalogue-sync-menu-clear" onPress={() => clearAndRefresh()}>
            <TrashIcon size={16} className="text-destructive" /><UiText className="text-destructive">{t('common.clear_and_refresh')}</UiText>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu> : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton variant="ghost" className="h-6 w-6" testID="catalogue-sync" accessibilityLabel={syncLabel} aria-busy={syncing}
            onPress={() => onSync()} {...(onClearAndSync ? {
              onLongPress: openSyncMenu, onContextMenu, onKeyDown,
              accessibilityActions: [{ name: 'clearAndRefresh', label: t('common.clear_and_refresh') }],
              onAccessibilityAction: ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
                if (actionName === 'clearAndRefresh') clearAndRefresh();
              },
            } : {})}>
            <View testID="catalogue-sync-glyph" className={cn('text-muted-foreground', syncing && 'animate-spin')}>
              <RefreshIcon size={16} className="text-muted-foreground" />
            </View>
            <MinTargetBand square />
          </IconButton>
        </TooltipTrigger>
        <TooltipContent><UiText>{syncLabel}</UiText></TooltipContent>
      </Tooltip>
    </View>
  ) : null;
  // The variant's option values in the product's group order, then any other options; the title when it has none.
  function chipsOf(entry: CatalogueEntry<Doc>) {
    const options = entry.variant.options ?? {};
    const names = (traits.getVariantOptions?.(entry.product) ?? []).map(({ name }) => name)
      .filter((name) => Object.prototype.hasOwnProperty.call(options, name));
    const chips = [...names, ...Object.keys(options).filter((name) => !names.includes(name))].map((name) => options[name]);
    return chips.length > 0 ? chips : [entry.variant.title ?? traits.getName(entry.product)];
  }

  // The picker step (#495): the entry waiting for its "Any" picks, and the cashier's picks so far.
  const [pickEntry, setPickEntry] = useState<CatalogueEntry<Doc> | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  // A variant's local "Any" groups: no backend id (global pa_* attributes are #572), no fixed value on the variant.
  function anyGroupsOf(entry: CatalogueEntry<Doc>) {
    const fixed = entry.variant.options ?? {};
    return (traits.getVariantOptions?.(entry.product) ?? []).filter(({ id, name, values }) =>
      id === undefined && !Object.prototype.hasOwnProperty.call(fixed, name) && values.length > 0);
  }
  const anyGroups = pickEntry ? anyGroupsOf(pickEntry) : [];
  const allPicked = anyGroups.every(({ name }) => picks[name]);

  function closePicker() {
    setPickEntry(null);
    setPicks({});
  }
  // An entry that leaves the catalogue (a resync, or no longer sellable) closes its picker.
  useEffect(() => {
    if (pickEntry && !entries.some((entry) => traits.getId(entry.product) === traits.getId(pickEntry.product)
      && entry.variant.id === pickEntry.variant.id)) closePicker();
  }, [pickEntry, entries, traits]);

  function select(entry: CatalogueEntry<Doc>) {
    const picking = pickAnyOptions && anyGroupsOf(entry).length > 0;
    closePicker();
    if (picking) setPickEntry(entry);
    else onSelect(entry);
    setChooserId(null);
  }

  function selectProduct(product: Doc) {
    const variants = entries.filter((entry) => traits.getId(entry.product) === traits.getId(product));
    if (variants.length === 1) select(variants[0]);
    else if (variationsStyle === 'drill' && state.view !== 'table' && variants.length > 1) {
      closePicker(); setChooserId(null); setDrillId(traits.getId(product));
    } else { closePicker(); setChooserId(traits.getId(product)); }
  }

  function variantRows(product: Doc) {
    const id = traits.getId(product);
    const variants = entries.filter((entry) => traits.getId(entry.product) === id);
    if (variants.length === 0) return <Text className="px-3 py-1.5 text-sm text-muted-foreground">{t('pos_products.no_variants_to_show')}</Text>;
    const picked = variantFilters[id] ?? {};
    const groups = (traits.getVariantOptions?.(product) ?? []).filter(({ values }) => values.length > 1);
    // A variant leaving a group unset fits any value of it; a picked group that draws no select no longer filters.
    const matching = variants.filter(({ variant: { options } }) => groups.every(({ name }) => !picked[name]
      || options === undefined || !Object.prototype.hasOwnProperty.call(options, name) || options[name] === picked[name]));
    const pick = (group: string, value: string) => setVariantFilters((current) => {
      const next = { ...current[id] };
      if (value === '') delete next[group]; else next[group] = value;
      return { ...current, [id]: next };
    });
    // v2 variations/filters.tsx: a select per option group, then a chevron that folds the row.
    const bar = (
      <View key="filters" testID={`variation-filters-${id}`} className="flex-row items-center gap-2 border-t border-border px-3 py-1">
        <View className="min-w-0 flex-1 flex-row flex-wrap gap-2">
          {groups.map(({ name, values }) => (
            <Select key={name} value={{ value: picked[name] ?? '', label: picked[name] ? t('pos_products.variation_filter_label', { name, value: picked[name] }) : name }}
              onValueChange={(option) => { if (option) pick(name, option.value); }}>
              <SelectTrigger testID={`variation-filter-${id}-${name}`} accessibilityLabel={picked[name] ? t('pos_products.variation_filter_label', { name, value: picked[name] }) : name} className="h-9 w-auto">
                <SelectValue className="text-sm text-foreground" />
              </SelectTrigger>
              <SelectContent>
                {['', ...values].map((value) => (
                  <SelectItem key={value} value={value} label={value || name}>
                    <Text className="text-sm text-popover-foreground">{value || t('pos_products.variation_filter_all')}</Text>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
        </View>
        <IconButton size="sm" testID={`variation-filters-${id}-collapse`} accessibilityLabel={t('common.collapse')} onPress={() => toggleExpanded(id)}>
          <View className="text-muted-foreground" style={{ transform: [{ rotate: '180deg' }] }}><ChevronDownIcon size={18} className="text-muted-foreground" /></View>
        </IconButton>
      </View>
    );
    if (matching.length === 0) return [bar, <Text key="none" className="px-3 py-1.5 text-sm text-muted-foreground">{t('pos_products.no_variants_match')}</Text>];
    return [bar, ...matching.map((entry) => (
      <View key={entry.variant.id} testID={`variation-row-${entry.variant.id}`} className="flex-row items-center gap-3 border-t border-border px-3 py-1.5">
        <View testID={`variation-row-${entry.variant.id}-chips`} className="min-w-0 flex-1 flex-row flex-wrap gap-1">
          {chipsOf(entry).map((chip, index) => <Text key={index} className="rounded bg-foreground/12 px-1.5 text-xs font-bold text-foreground">{chip}</Text>)}
        </View>
        <Text className="text-sm text-foreground">{variantPriceLabel(entry.variant, currency) ?? '—'}</Text>
        <Text className="text-xs text-muted-foreground">{t(STOCK_STATUS_KEYS[entry.variant.stock.status] ?? STOCK_STATUS_KEYS.unknown)}</Text>
        <View style={{ width: VARIANT_ADD_WIDTH }} className="flex-none items-center">
          <IconButton testID={`variation-row-add-${entry.variant.id}`} accessibilityLabel={t('pos_products.add_to_cart')} onPress={() => select(entry)}>
            <View className="text-muted-foreground"><PlusIcon size={18} className="text-muted-foreground" /></View>
          </IconButton>
        </View>
      </View>
    ))];
  }

  // The variations popover (#719): the one open popover's product id, and each product's current entries in order.
  const [popoverId, setPopoverId] = useState<string | null>(null);
  const entriesById = useMemo(() => {
    const byId = new Map<string, CatalogueEntry<Doc>[]>();
    if (variationsStyle !== 'popover') return byId;
    for (const entry of entries) {
      const id = traits.getId(entry.product);
      const list = byId.get(id);
      if (list) list.push(entry); else byId.set(id, [entry]);
    }
    return byId;
  }, [entries, traits, variationsStyle]);
  // A product that leaves the catalogue closes its popover.
  useEffect(() => { if (popoverId !== null && !entriesById.has(popoverId)) setPopoverId(null); }, [popoverId, entriesById]);
  // The groups the popover asks for; none means the list chooser. Without pickAnyOptions a group no variant sets is
  // left out: a variant leaving it unset fits any value.
  function popoverGroupsOf(product: Doc) {
    const list = entriesById.get(traits.getId(product)) ?? [];
    if (list.length < 2 || list.every(({ variant }) => variant.options === undefined)) return [];
    return (traits.getVariantOptions?.(product) ?? []).filter(({ id, name, values }) => values.length > 0
      && (list.some(({ variant }) => variant.options !== undefined && Object.prototype.hasOwnProperty.call(variant.options, name))
        || (pickAnyOptions && id === undefined)));
  }
  function addFromPopover(productId: string, variant: VariantSummary, anyPicks: Record<string, string>) {
    const entry = entriesById.get(productId)?.find((candidate) => candidate.variant.id === variant.id);
    if (!entry) return;
    // Only the local "Any" groups the picker step would ask for (#495) travel as picks.
    const picked = Object.fromEntries(anyGroupsOf(entry).filter(({ name }) => anyPicks[name] !== undefined)
      .map(({ name }) => [name, anyPicks[name]]));
    onSelect(pickAnyOptions && Object.keys(picked).length > 0 ? { ...entry, picks: picked } : entry);
    setPopoverId(null);
  }

  const loadingText = t('pos_products.loading_products');
  const appTermPicked = showFilterBar && filterChips.some((chip) => (chip === 'category' || chip === 'tag' || chip === 'brand') && filterTerms?.[chip]?.value !== undefined);
  const pickedTerms = activeTerms.length > 0 || appTermPicked;
  const hasPicks = items === undefined && (pickedTerms || saleFiltered || featuredFiltered);
  const pickedFilters = hasPicks && (pickedTerms || shown.length > 0);
  const noStock = stockFiltered && items === undefined && shown.length > 0;
  const emptyCase: 'empty' | 'query' | 'filters' | 'other' = query.trim() ? 'query' : activeCategory ? 'other'
    : pickedFilters || noStock ? 'filters' : isLoading || (items !== undefined && shown.length > 0) ? 'other' : 'empty';
  const emptyText = noResults ? noResults.title : emptyCase === 'query' ? t('pos_products.no_products_match_query', { query: query.trim() }) : activeCategory ? t('pos_products.no_products_in_category', { category: activeCategory.name })
    : pickedFilters ? t('pos_products.no_products_match_filters') : noStock ? t('pos_products.no_products_in_stock')
    : isLoading ? loadingText : items !== undefined && shown.length > 0 ? t('pos_products.no_products_match_filters') : t('pos_products.catalogue_empty');
  // Where the text would say "Loading products…", v2 holds the screen in the shape of what is coming; the words stay
  // as the accessible label.
  const showLoading = isLoading && emptyCase === 'other' && !activeCategory;
  const emptyAnnouncement = !showLoading && !atRoot && (state.view === 'table' || drillEntries.length === 0) && results.length === 0 ? emptyText : '';
  useEffect(() => {
    if (emptyAnnouncement && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(emptyAnnouncement);
  }, [emptyAnnouncement]);
  const poster = tileLayout === 'poster';
  const parentOptions = variationsStyle === 'drill' && drillEntries.length > 0 ? entryCounts.get(traits.getId(drillEntries[0].product)) : undefined;
  // A poster row is the column's width (after the loading container's 16 px of horizontal padding) plus the band;
  // before the first layout (width 0) the card's row stands in.
  const loadingRow = poster && width > 0 ? Math.max(1, width - 16) / gridColumns + POSTER_BAND : tileRow(fields);
  const emptyStore = !noResults && emptyCase === 'empty';
  const hasSearch = draft !== '' || query !== '';
  const offerClearFilters = emptyCase === 'filters' || (noResults && (noResults.onClear || hasSearch || hasPicks));
  const emptyState = showLoading && state.view !== 'table' ? (
    <View accessibilityLabel={loadingText} aria-busy testID="catalogue-loading" className="flex-1 overflow-hidden px-2 py-1"
      onLayout={(event) => setLoadingHeight(event.nativeEvent.layout.height)}>
      {Array.from({ length: skeletonCount(loadingHeight, loadingRow) }, (_, row) => (
        <View key={row} className="flex-row">
          {Array.from({ length: gridColumns }, (_, column) => (
            <View key={column} style={{ width: `${100 / gridColumns}%` }} className="p-1">
              {poster ? <View testID="catalogue-loading-tile" aria-busy className="overflow-hidden rounded-lg bg-muted">
                <View className="aspect-square" />
                <View testID="catalogue-loading-poster-band" style={{ height: POSTER_BAND }} />
              </View> : (
              <View testID="catalogue-loading-tile" aria-busy className="items-center rounded-lg border border-transparent bg-muted p-3">
                <View style={{ width: TILE_IMAGE, height: TILE_IMAGE }} />
                <View testID="catalogue-loading-band" style={{ height: tileBand(fields) }} />
              </View>)}
            </View>
          ))}
        </View>
      ))}
    </View>
  ) : <EmptyState testID="catalogue-empty" title={emptyText} kind={emptyStore ? 'empty' : 'no-results'}
    description={emptyStore && pullError == null ? t('pos_products.catalogue_empty_description') : undefined}
    action={!noResults && emptyCase === 'query' ? { label: t('pos_products.clear_search'), testID: 'catalogue-clear-search', onPress: clearSearch }
      : offerClearFilters ? { label: t('pos_products.clear_filters'), testID: 'catalogue-clear-filters', onPress: clearFilters } : undefined} />;

  function resetSearch() {
    clearTimeout(pendingQuery.current);
    setDraft(''); setQuery(''); reportQuery(''); onQueryChange?.('');
  }
  function clearSearch() {
    resetSearch();
    focusSearch();
  }
  function clearAndRefresh() {
    if (draft !== '' || query !== '') resetSearch();
    if (showFilterBar) {
      if (filters.inStock !== DEFAULT_PRODUCT_FILTERS.inStock || filters.featured !== DEFAULT_PRODUCT_FILTERS.featured
        || filters.onSale !== DEFAULT_PRODUCT_FILTERS.onSale) changeFilters(DEFAULT_PRODUCT_FILTERS);
      if (Object.keys(termPicks).length > 0) {
        if (termPicksProp === undefined) setInternalTermPicks({});
        onTermPicksChange?.({});
      }
      for (const chip of filterChips) {
        const term = chip === 'category' || chip === 'tag' || chip === 'brand' ? filterTerms?.[chip] : undefined;
        if (term?.value !== undefined) term.onChange(undefined);
      }
    }
    // v2's resetFilters baseline has no category, so the open category falls away (data-table/footer.tsx:76),
    // also a stored one whose category list has not loaded yet.
    if (level || state.categoryId) back();
    onClearAndSync?.();
  }
  function clearFilters() {
    if (noResults && hasSearch) resetSearch();
    if (hasPicks) {
      if (filters.onSale || filters.featured) changeFilters({ ...filters, onSale: false, featured: false });
      if (activeTerms.length > 0) {
        if (termPicksProp === undefined) setInternalTermPicks({});
        onTermPicksChange?.({});
      }
      for (const chip of filterChips) {
        const term = chip === 'category' || chip === 'tag' || chip === 'brand' ? filterTerms?.[chip] : undefined;
        if (term?.value !== undefined) term.onChange(undefined);
      }
    } else if (emptyCase === 'filters') changeFilters({ ...filters, inStock: false });
    noResults?.onClear?.();
    focusSearch();
  }

  const searchInput = <SearchInput value={draft} onChangeText={(text) => {
    // A search typed inside a level leaves it and spans every product (v2 browse/use-browse-path.ts:521-534).
    if (browsing && level && text.trim() !== '') back();
    setDraft(text);
    clearTimeout(pendingQuery.current);
    // A cleared box never waits.
    if (!searchDebounceMs || text === '') { setQuery(text); reportQuery(text); onQueryChange?.(text); }
    else pendingQuery.current = setTimeout(() => { setQuery(text); reportQuery(text); latestOnQueryChange.current?.(text); }, searchDebounceMs);
  }} placeholder={t('pos_products.search_or_scan')} autoFocus
    onSubmitEditing={() => {
      const code = stripCodeAffixes(draft.trim(), codePrefix, codeSuffix);
      // Affixes came off and nothing gets selected: search for the stripped code, as v2's guardedSetSearch(code).
      const affixed = code !== draft.trim();
      const showCode = () => { clearTimeout(pendingQuery.current); setDraft(code); setQuery(code); reportQuery(code); onQueryChange?.(code); };
      if (minCodeLength && code.length < minCodeLength) { if (affixed) showCode(); return; }
      const match = findEntryByCode(scannable, code);
      const entry = match ?? findEntryByCode(entries, code);
      if (entry) { clearTimeout(pendingQuery.current);
        if (match) select(match); else { closePicker(); setChooserId(null); onSelect(entry); }
        setDraft(''); setQuery(''); reportQuery(''); onQueryChange?.(''); }
      else { if (affixed) showCode(); if (code) onCodeMiss?.(code); }
    }} />;
  const levelItems = level && results.length > 0 ? [LEVEL_PARENT, ...results] : results;
  // A level's slots are dealt out of the tapped tile (category-deal.tsx); any other grid renders as before.
  const dealt = (render: (product: Doc) => ReactNode) => (product: Doc, index: number) =>
    level ? <DealCell index={index} count={levelItems.length}>{render(product)}</DealCell> : render(product);

  return (
    <View ref={rootRef} className="flex-1" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View ref={header} testID="catalogue-header" className="gap-2 px-3 pb-3 pt-3">
        {(cameraScan && cameraScanner) || showViewToggle || draws(searchAccessory) ? (
          <View testID="catalogue-search-row" className="flex-row items-center gap-2" style={coarse ? { minHeight: band } : undefined}>
            <View className="min-w-0 flex-1 flex-row"><View testID="catalogue-search" className={cn('min-w-0 flex-1', !phone && 'max-w-160')}>{searchInput}</View></View>
            {cameraScan && cameraScanner ? <CameraScanButton open={scannerOpen} onPress={() => setScannerOpen((open) => !open)} /> : null}
            {showViewToggle ? <ViewToggle variant="icon" className="self-center" value={state.view} onChange={(view) => changeState({ type: 'setView', view })} /> : null}
            {draws(searchAccessory) ? searchAccessory : null}
          </View>
        ) : searchInput}
        {showFilterBar ? <ProductFilterBar value={filters} onChange={changeFilters}
          level={state.view !== 'table' && drillEntries.length > 0 ? 'variations' : 'products'}
          accessory={filterBarAccessory} terms={filterTerms} onTermPress={onFilterTermPress}
          wrap={filterBarWrap} order={filterBarOrder} chipIcon={filterChipIcon} groupIcon={filterGroupIcon}
          chipMenu={filterChipMenu} groupMenu={filterGroupMenu}
          chips={filterChips.filter((chip) => (chip !== 'featured' || traits.getFeatured !== undefined)
            && (chip !== 'onSale' || traits.salePrices !== false)
            // v2 filter-bar.tsx:511: the open level is the place, so its Category pill folds away; an app Category pick keeps it.
            && (chip !== 'category' || !level || filterTerms?.category?.value !== undefined))}
          termGroups={termGroups.length > 0 ? termGroups.map((group) => ({
            id: group.id, label: group.name, options: group.terms.map((term) => ({ value: term.id, label: term.name })),
            value: activeTerms.find(([id]) => id === group.id)?.[1], onChange: (term: string | undefined) => pickTerm(group.id, term),
          })) : undefined} /> : null}
        {cameraScan && cameraScanner && scannerOpen ?<CameraScannerPanel {...cameraScanner} onClose={() => setScannerOpen(false)} /> : null}
        {(statusText || draws(statusAccessory)) ? (
          <View testID="catalogue-status-row" className="flex-row items-center gap-2">
            {statusText ? <Text className="flex-1 text-xs text-muted-foreground" numberOfLines={draws(statusAccessory) ? 1 : undefined}>
              {query.trim() ? t('pos_products.status_matching', { status: statusText, matching: t('pos_products.matching_count', { matching: results.length.toLocaleString() }) }) : statusText}
            </Text> : null}
            {draws(statusAccessory) ? statusAccessory : null}
          </View>
        ) : null}
        {showCategoryNav && !browsing ? <CategoryNav categories={[{ id: '', name: t('pos_products.browse_all_products') }, ...categoryList]}
          selectedId={activeCategory?.id ?? ''}
          onSelect={(id) => changeState({ type: 'setCategory', categoryId: id === '' ? null : id })} /> : null}
        {pickEntry ? (
          <View accessibilityLabel={t('pos_products.choose_options')} className="gap-2">
            <Text className="font-semibold text-foreground">{pickEntry.variant.title ?? traits.getName(pickEntry.product)}</Text>
            <ProductVariantPicker options={anyGroups.map(({ name, values }) => ({ name, values }))} selected={picks} onSelect={setPicks} />
            <Pressable accessibilityRole="button" disabled={!allPicked} onPress={() => { onSelect({ ...pickEntry, picks }); closePicker(); }}
              className={`rounded-md border border-border bg-card px-4 py-3 ${allPicked ? '' : 'opacity-50'}`}>
              <Text className="text-center text-foreground">{t('pos_products.add_to_cart')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={closePicker} className="rounded-md border border-border bg-card px-4 py-3">
              <Text className="text-center text-foreground">{t('common.cancel')}</Text>
            </Pressable>
          </View>
        ) : choices.length > 0 ? (
          <View accessibilityLabel={t('pos_products.choose_variant')} className="gap-2">
            {choices.map((entry) => (
              <Pressable key={entry.variant.id} accessibilityRole="button" onPress={() => select(entry)}
                className="gap-1 rounded-md border border-border p-3">
                <Text className="font-semibold text-foreground">{entry.variant.title}</Text>
                <Text className="text-muted-foreground">{entry.variant.sku}</Text>
                <Text className="text-foreground">{variantPriceLabel(entry.variant, currency)}</Text>
                <Text className="text-muted-foreground">{t('pos_products.variant_stock_line', { stock: t(STOCK_STATUS_KEYS[entry.variant.stock.status] ?? STOCK_STATUS_KEYS.unknown), synced: stockAsOf ? t('pos_products.stock_as_of', { time: formatStockSyncTime(stockAsOf, locale, hour12) }) : t('pos_products.stock_not_yet_synced') })}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" onPress={() => setChooserId(null)} className="rounded-md border border-border bg-card px-4 py-3">
              <Text className="text-center text-foreground">{t('common.cancel')}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {/* Keep the live region mounted so screen readers announce changes to its text. */}
      <Text testID="catalogue-status" accessibilityLiveRegion="polite" pointerEvents="none"
        className="absolute h-px w-px overflow-hidden opacity-0">{emptyAnnouncement}</Text>
      {draws(rowsSlot) ? <View testID="catalogue-rows" className="gap-4 p-4">{rowsSlot}</View> : null}
      <DealStage>{(deal) => atRoot ? <CategoryBrowseGrid categories={categoryList} counts={counts} columns={gridColumns}
        onOpen={(id, node) => deal.open(node, () => { setCrumbFocus(true); if (id === null) setAllOpen(true); else changeState({ type: 'setCategory', categoryId: id }); }, id)} /> : <LevelWrap level={!!level} onBack={() => deal.back(() => latestBack.current())}>
      {level && drillEntries.length === 0 ? <Breadcrumb testID="category-crumb" phone={phone} autoFocus={crumbFocus}
        parents={[{ label: t('common.categories'), testID: 'category-crumb-root', onPress: () => deal.back(() => latestBack.current()) }]} here={activeCategory?.name ?? t('pos_products.browse_all_products')} /> : null}
      {state.view === 'table' ? (
        <ProductTable items={results} traits={traits} columns={columns} sort={state.sort} onSortChange={(sort) => changeState({ type: 'setSort', sort })}
          resizableColumns={resizableColumns} sortItems={false} onSelect={selectProduct} emptyState={emptyState} loading={showLoading}
          showThumbnail={tableRow?.thumbnail} showAddButton={tableRow?.addButton}
          isExpanded={tableRow?.expand ? (doc) => expandedIds.has(traits.getId(doc)) : undefined}
          onToggleExpand={tableRow?.expand ? (doc) => toggleExpanded(traits.getId(doc)) : undefined}
          renderExpanded={tableRow?.expand ? variantRows : undefined} variationsButton={tableRow?.variationsButton}
          cartQuantity={(doc) => quantities.get(traits.getId(doc)) ?? 0} />
      ) : drillEntries.length > 0 ? <LevelWrap level onBack={() => setDrillId(null)}>
        {/* v2 drill-in.tsx:45-56 defaults to Products; browse-stage.tsx:362-371 uses the category chain inside a level. */}
        <Breadcrumb testID="products-breadcrumb" phone={phone} autoFocus
          parents={level ? [
            { label: t('common.categories'), testID: 'products-breadcrumb-root', onPress: () => { setDrillId(null); latestBack.current(); } },
            { label: activeCategory?.name ?? t('pos_products.browse_all_products'), testID: 'products-breadcrumb-back', onPress: () => setDrillId(null) },
          ] : [{ label: t('pos_products.products_crumb'), testID: 'products-breadcrumb-back', onPress: () => setDrillId(null) }]}
          here={traits.getName(drillEntries[0].product)} />
        <ProductGrid numColumns={gridColumns} showUnsellable
        items={[{ id: 'parent' }, ...drillEntries.map((entry) => ({ id: `variant-${entry.variant.id}`, entry }))]}
        renderItem={({ entry }: { entry?: CatalogueEntry<Doc> }) => entry
          ? <VariantTile doc={entry.product} testID={`variation-tile-${entry.variant.id}`} name={traits.getName(entry.product)} chips={chipsOf(entry)}
            poster={poster} imageUrl={traits.getImageUrl(entry.product)}
            price={variantPriceLabel(entry.variant, currency)} stockStatus={entry.variant.stock.status} onPress={() => select(entry)}
            fields={fields} sku={entry.variant.sku} barcode={entry.variant.barcode}
            inCart={variantQuantities.get(entry.variant.id) ?? 0} />
          : <VariantParentTile doc={drillEntries[0].product} onPress={() => setDrillId(null)} poster={poster} stacked={(parentOptions ?? 0) > 1}>
            {poster
              ? <PosterFace doc={drillEntries[0].product} traits={traits} fields={fields} options={parentOptions} testID="variations-parent-tile" />
              : <TileWords doc={drillEntries[0].product} traits={traits} fields={fields} options={parentOptions} />}
          </VariantParentTile>} />
      </LevelWrap>
      : <ProductGrid items={levelItems} numColumns={gridColumns}
        renderItem={dealt((product: Doc) => {
          // v2's All products tile has no count, so its back tile has none either.
          if (product === LEVEL_PARENT) return <CategoryTile testID="category-level-parent" back stacked accessibilityLabel={t('common.back')}
            {...(activeCategory ? { tintKey: activeCategory.id } : { filled: true })}
            name={activeCategory?.name ?? t('pos_products.browse_all_products')} imageUrl={activeCategory?.imageUrl}
            mark={activeCategory ? 'folder' : 'all'} count={activeCategory ? results.length : undefined} onPress={() => deal.back(() => latestBack.current())} />;
          const id = traits.getId(product);
          const groups = variationsStyle === 'popover' ? popoverGroupsOf(product) : [];
          const tileTestID = `product-tile-${traits.getName(product)}`;
          const options = variationsStyle === 'drill' ? entryCounts.get(id) : undefined;
          const stacked = (options ?? 0) > 1;
          // TallyUI's ProductCard has no children slot, so the tile is composed directly here
          // (same structure/classes as ProductCard) to add the stock badge as a fourth child,
          // inside the card and centred with the rest, rather than adding a slot to ProductCard (out of scope for TV6b).
          const tile = (
            <Pressable accessibilityRole="button" testID={tileTestID}
              // v2 product-tile.tsx:81: with the name off, the name stays the tile's label.
              {...(fields.name ? {} : { accessibilityLabel: traits.getName(product) })}
              onPress={groups.length > 0 ? () => { closePicker(); setChooserId(null); } : () => selectProduct(product)}>
              {({ pressed }) => <>
              {stacked ? <TileStack id={tileTestID} /> : null}
              {poster ? (
                <PosterFace doc={product} traits={traits} fields={fields} options={options} testID={tileTestID} />
              ) : <VStack space="sm" className="items-center rounded-lg border border-border bg-card p-3">
                <ProductImage doc={product} size={80} className="rounded-md" />
                <TileWords doc={product} traits={traits} fields={fields} options={options} />
              </VStack>}
              <PressVeil pressed={pressed} className="rounded-lg" />
              <InCartBadge count={quantities.get(id) ?? 0} className="absolute right-2 top-2" testID={`in-cart-${id}`} />
              </>}
            </Pressable>
          );
          if (groups.length === 0) return tile;
          // ui's PopoverContent class, built on the primitive as LinePopover is so an Overlay in the same portal closes
          // it on a press outside (v2's outsidePress). Content takes only side 'top' | 'bottom', so v2's side="right" is left out.
          return (
            <Popover.Root open={popoverId === id} onOpenChange={(open) => setPopoverId((current) => open ? id : current === id ? null : current)}>
              <VariationPopoverBlock />
              <Popover.Trigger asChild>{tile}</Popover.Trigger>
              <Popover.Portal>
                {/* Hidden from keyboard and screen readers as the menu overlays (#2178): RN-web drops accessibilityElementsHidden, so aria-hidden; focusable={false} for Android. */}
                <Popover.Overlay testID="variation-popover-overlay" style={overlayStyle}
                  tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
                <Popover.Content align="center" sideOffset={4}
                  className="z-50 w-auto max-w-80 rounded-lg border border-border bg-popover p-2 outline-none">
                  <VariationPicker key={id} title={traits.getName(product)} groups={groups} currency={currency}
                    variants={(entriesById.get(id) ?? []).map(({ variant }) => variant)}
                    onAdd={(variant, anyPicks) => addFromPopover(id, variant, anyPicks)} />
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          );
        })}
        emptyState={emptyState} />}
      </LevelWrap>}</DealStage>
      {tally !== undefined && !ownsTally ? (
        <View testID="catalogue-footer" className={cn('flex-row items-center gap-1 px-4 py-2', !hasFooter && 'justify-end')}>
          {hasFooter ? <View className="min-w-0 flex-1">{footerNode}</View> : null}
          <Text testID="category-browse-footer" className="text-sm text-muted-foreground">
            {!atRoot ? tally : t('pos_products.root_tally', { terms, products: t('pos_products.n_products', { count: shown.length }) })}
          </Text>
          {syncButton}
        </View>
      ) : hasFooter && onSync ? (
        <View testID="catalogue-footer" className="flex-row items-center gap-1 px-4 py-2">
          <View className="min-w-0 flex-1">{footerNode}</View>
          {syncButton}
        </View>
      ) : onSync ? (
        <View testID="catalogue-footer" className="flex-row items-center justify-end gap-1 px-4 py-2">{syncButton}</View>
      ) : hasFooter ? <View testID="catalogue-footer" className="px-4 py-2">{footerNode}</View> : null}
    </View>
  );
}

function PosterFace<Doc>({ doc, traits, fields, options, testID }: {
  doc: Doc; traits: ProductTraits<Doc>; fields: TileFields; options?: number; testID: string;
}) {
  const stacked = (options ?? 0) > 1;
  const image = traits.getImageUrl(doc);
  return (
    // v2's poster, as CategoryTile, has a square picture or initial and a band under it, with words over the foot.
    <View testID={`${testID}-face`} className={cn('overflow-hidden rounded-lg border border-border', image ? 'bg-card' : 'bg-primary/10')}>
      <View testID={`${testID}-square`} className="aspect-square">
        {image ? (
          <ProductImage doc={doc} className="absolute inset-0 rounded-none border-0" style={{ width: '100%', height: '100%' }} />
        ) : (
          <View testID={`${testID}-fallback`} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="absolute inset-0 items-center justify-center">
            <Text className="text-3xl font-semibold text-primary">{traits.getName(doc).trim().charAt(0).toUpperCase() || '?'}</Text>
          </View>
        )}
      </View>
      <View testID={`${testID}-band`} style={{ height: POSTER_BAND }} />
      {/* Without words, leave the band uncovered. */}
      {fields.name || fields.price || fields.sku || fields.barcode || fields.categories || fields.stock || stacked ? (
        <PosterWords scrim={!!image} testID={`${testID}-words`}>
          <TileWords doc={doc} traits={traits} fields={fields} options={options} poster />
        </PosterWords>
      ) : null}
    </View>
  );
}

// The words under a grid tile's image, as v2's tile-words.tsx: a field that is off is not drawn; the facts (SKU,
// barcode, categories) come after the price, each one line, only when on and set (tile-words.tsx:110-162).
// With `poster`, the words sit left over the picture's foot and the price is bold in the foreground colour, as v2's
// tile-words.tsx; the struck was-price stays.
function TileWords<Doc>({ doc, traits, fields, options, poster = false }: { doc: Doc; traits: ProductTraits<Doc>; fields: TileFields; options?: number; poster?: boolean }) {
  const t = useT();
  const sku = traits.getSku(doc);
  const facts = [
    ['sku', fields.sku && sku ? t('pos_products.sku_value', { sku }) : ''],
    ['barcode', fields.barcode ? traits.getBarcode(doc) ?? '' : ''],
    ['categories', fields.categories ? traits.getCategoryNames(doc).join(', ') : ''],
  ].filter(([, text]) => text);
  return <>
    {fields.name ? <ProductTitle doc={doc} className={poster ? 'text-base leading-tight font-bold' : 'text-sm'} numberOfLines={2} /> : null}
    {fields.price ? <ProductPrice doc={doc} {...(fields.onSale ? {} : { showWas: false })} {...(poster ? { className: 'text-base font-bold text-foreground' } : {})} /> : null}
    {/* v2 pos/product-panel/variations.mdx: "from $60.00 and 15 options"; the count has no Tile Field. */}
    {options !== undefined && options > 1 ? <Text numberOfLines={1} className={cn(poster ? 'text-left' : 'text-center', 'text-xs text-muted-foreground')}>{t('pos_products.n_options', { count: options })}</Text> : null}
    {facts.map(([key, text]) => <Text key={key} numberOfLines={1} className={cn(poster ? 'text-left' : 'text-center', 'text-xs text-muted-foreground')}>{text}</Text>)}
    {fields.stock ? <ProductStockBadge doc={doc} showAsOf={false} className={poster ? 'self-start' : 'self-center'} />
      : fields.price ? <OutOfStockMark doc={doc} poster={poster} /> : null}
  </>;
}

// With stock off, an out-of-stock product still says so while its price shows (v2 tile-words.tsx:66-71). Its own
// component so useProductStock runs only on this path, never on the default tile.
// The mark reads "Sold out", as in v2.
function OutOfStockMark({ doc, poster }: { doc: unknown; poster: boolean }) {
  const t = useT();
  return useProductStock(doc).status === 'out_of_stock' ? <ProductStockBadge doc={doc} label={t('pos_products.sold_out')} showAsOf={false} className={poster ? 'self-start' : 'self-center'} /> : null;
}

// An open category is a level: on web, Escape inside it goes back (v2 packages/core/src/screens/main/pos/products/
// level-back.tsx:37-49, the web part only). Outside a level the children render as before, with no wrapper.
function LevelWrap({ level, onBack, children }: { level: boolean; onBack: () => void; children: ReactNode }) {
  if (!level) return <>{children}</>;
  return (
    // RN's View types lack onKeyDown; react-native-web passes it to the div (as open-sale-tabs.tsx does).
    <View className="flex-1" {...(Platform.OS === 'web' ? {
      onKeyDown: (event: { nativeEvent: { key: string }; stopPropagation: () => void }) => {
        if (event.nativeEvent.key === 'Escape') { event.stopPropagation(); onBack(); }
      },
    } : {})}>{children}</View>
  );
}
