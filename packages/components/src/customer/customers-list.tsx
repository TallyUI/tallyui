// Port of WCPOS v2 (monorepo main) screens/main/customers/index.tsx and row.tsx: the Customers screen's search and list; MIT, WCPOS.
import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, View, useWindowDimensions, type AccessibilityActionEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { Customer } from '@tallyui/core';
import { cn } from '@tallyui/theme';
import { useIntlLocale, useT } from '../i18n';
import { SearchInput } from '../input/search-input';
import { draws } from '../lib/draws';
import { usePreventedEnter } from '../lib/prevented-enter';
import { useIsPhone } from '../lib/use-is-phone';
import { MinTargetBand } from '../scale/min-target';
import { useRowChevronSize, useSortIconSize, useTableCaretSize } from '../scale/sort-icon-size';
import { Avatar, avatarInitials } from '../ui/avatar';
import { Button } from '../ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { EmptyState } from '../ui/empty-state';
import { ChevronDownIcon } from '../ui/icon/chevron-down-icon';
import { ChevronRightIcon } from '../ui/icon/chevron-right-icon';
import { RefreshIcon } from '../ui/icon/refresh-icon';
import { TrashIcon } from '../ui/icon/trash-icon';
import { IconButton } from '../ui/icon-button';
import { ListRow } from '../ui/list-row';
import { Loader } from '../ui/loader';
import { Skeleton } from '../ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { Text } from '../ui/text';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { addressLines } from './address-lines';
import { useFillView } from './use-customer-pages';

// v2's syncing row count (data-table/index.tsx:204).
const SYNCING_SKELETON_ROWS = 5;
// TallyUI's choice, not a v2 figure: Tailwind's `md` breakpoint, where 'auto' turns the rows into v2's table.
const TABLE_MIN_WIDTH = 768;
// v2's table: ui-settings gives avatar_url no width or flex, so getColumnStyle defaults flexGrow to 1.
const AVATAR_FLEX = 1;
// The actions column is fixed at 56; the rest share the width by these weights.
const OPEN_WIDTH = 56;
const COLUMNS = [
  ['common.first_name', 1, 'first_name'],
  ['common.last_name', 1, 'last_name'],
  ['common.email', 2, 'email'],
  ['common.billing_address', 2, undefined],
  ['common.date_created', 1, 'date_created'],
] as const;
/** Keeps an unparseable value as is, as OrdersList does, since `Intl` throws on an invalid date. */
const dayOf = (createdAt: string, day: Intl.DateTimeFormat) => {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? createdAt : day.format(date);
};
const CELL = 'justify-center px-3 py-2';

/** v2's customers sort: one field and a direction (v2 opens it at last name, ascending). Shaped like OrderTable's OrderTableSort. */
export type CustomersListSort = { field: 'first_name' | 'last_name' | 'email' | 'date_created'; dir: 'asc' | 'desc' };

export interface CustomersListProps {
  /** The rows, in the order the app's search returned them. */
  customers: Customer[];
  /** The search field's text. */
  query: string;
  /** Every edit of the search field, and `''` from Clear search. */
  onQueryChange: (query: string) => void;
  /** Absent: rows are not pressable and show no chevron (v2 without canEditCustomers). */
  onOpen?: (customer: Customer) => void;
  /** Called when the list scrolls within a tenth of its visible height of the end, as CustomerDropdown does, and once when the rows do not fill the list (#1881). */
  onEndReached?: () => void;
  /** Every customer the query matches, e.g. the connector's `CustomerPage.total`. Omitted, the caption reads 'Showing N'. */
  total?: number;
  /** Draws v2's sync button at the caption's end; a press calls it. Absent: no button. */
  onSync?: () => void;
  /** True while the app's sync of this list runs: the sync button's refresh glyph turns (v2's SyncButton `active`). Default false. */
  syncing?: boolean;
  /** v2's "Clear and Refresh": with it, a long press on the sync button (and a right-click on web) opens a menu of Sync and
   *  Clear and Refresh above the button, and the button's name reads "Press to sync, long press for more options". Needs `onSync`; ignored without it. */
  onClearAndSync?: () => void;
  /** With no rows and a blank query, draws skeleton rows; otherwise a loading row under the rows. */
  loading?: boolean;
  /** A sentence the app wants shown above the rows (a failed search). */
  error?: string;
  /** At the row's right end, after the search field, as v2's header icons (e.g. an Add button the app gates). */
  actions?: ReactNode;
  /** `'auto'` (default) measures the list and draws v2's table from 768 wide, else the rows; before its first layout it goes by the
   * window's width. `'table'` and `'list'` force one look. */
  layout?: 'auto' | 'table' | 'list';
  /** The Date created cell's text. Default: short weekday, day and month in the app's language and device time zone. The host passes its
   * own to use the store's time zone or format, as OrderTable leaves the day to the host. */
  formatCreated?: (createdAt: string) => string;
  /** The order the host sorted `customers` by. The sortable heads (First name, Last name, Email, Date created) carry
   * aria-sort, and the active one a chevron, up for ascending. Absent: plain heads. The list never reorders the rows. */
  sort?: CustomersListSort;
  /** With `sort`, the sortable heads are "Sort by {column}" buttons: the active head flips its direction, another head
   * sorts by its column ascending. Needs `sort`; ignored without it. */
  onSortChange?: (sort: CustomersListSort) => void;
  className?: string;
  /** Default `customers-list`; rows are `${testID}-row-${id}`. */
  testID?: string;
}

/** v2's Customers screen list: a search field, then one row per customer, drawn from props. The app owns the search,
 * paging, the route and the editor. */
export function CustomersList({ customers, query, onQueryChange, onOpen, onEndReached, total, onSync, syncing = false, onClearAndSync,
  loading = false, error, actions, layout = 'auto',
  formatCreated: formatCreatedProp, sort, onSortChange, className, testID = 'customers-list' }: CustomersListProps) {
  const t = useT();
  const locale = useIntlLocale();
  const day = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' }), [locale]);
  const formatCreated = formatCreatedProp ?? ((createdAt: string) => dayOf(createdAt, day));
  const [width, setWidth] = useState<number>();
  const [hoveredSort, setHoveredSort] = useState<CustomersListSort['field'] | null>(null);
  const sortIconSize = useSortIconSize();
  const rowChevronSize = useRowChevronSize();
  const tableCaretSize = useTableCaretSize();
  const phone = useIsPhone();
  const enter = usePreventedEnter();
  // The window seeds the first frame; once onLayout reports, the list's own width decides.
  const window = useWindowDimensions();
  const measured = width ?? window.width;
  const table = layout === 'table' || (layout === 'auto' && measured >= TABLE_MIN_WIDTH);
  // v2's onEndReachedThreshold={0.1}, CustomerDropdown's own test (customer-dropdown.tsx:113-116).
  const onScroll = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (contentSize.height - (contentOffset.y + layoutMeasurement.height) <= 0.1 * layoutMeasurement.height) onEndReached?.();
  };
  const fill = useFillView(onEndReached, customers.length > 0 && !loading);
  const empty = !customers.length && !loading;
  const blank = query.trim() === '';
  // v2's data-table footer: "Showing N of M", or "Showing N" when no total vouches for the rows drawn.
  const shown = customers.length.toLocaleString();
  const count = total !== undefined && Number.isFinite(total) && total >= customers.length
    ? t('common.showing_of', { shown, total: total.toLocaleString() }) : t('common.showing_n', { shown });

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

  const openLabel = (customer: Customer) => `${t('customers.open_customer')}: ${customer.name}`;
  const tableRow = (customer: Customer) => {
    const cells = <>
      <TableCell style={{ flex: AVATAR_FLEX }} className="items-start justify-center px-3 py-2">
        <Avatar tone="primary" fallback={avatarInitials(customer.name)} aria-hidden />
      </TableCell>
      <TableCell style={{ flex: 1 }} className={CELL}><Text numberOfLines={1}>{customer.firstName}</Text></TableCell>
      <TableCell style={{ flex: 1 }} className={CELL}><Text numberOfLines={1}>{customer.lastName}</Text></TableCell>
      <TableCell style={{ flex: 2 }} className={CELL}><Text numberOfLines={1}>{customer.email}</Text></TableCell>
      <TableCell style={{ flex: 2 }} className={CELL}><View testID={`${testID}-address-${customer.id}`}>
        {addressLines(customer.billing ?? {}, { showName: true }).map((line, index) => <Text key={index}>{line}</Text>)}
      </View></TableCell>
      <TableCell style={{ flex: 1 }} className={CELL}>
        <Text testID={`${testID}-created-${customer.id}`}>{customer.createdAt ? formatCreated(customer.createdAt) : ''}</Text>
      </TableCell>
    </>;
    if (!onOpen) return <TableRow key={customer.id} testID={`${testID}-row-${customer.id}`}>{cells}</TableRow>;
    // The row is a pointer target only (no tab stop on web, no a11y group on native); the chevron Button is the keyboard and screen-reader way in.
    // focusable={false}: RN Pressable defaults it to true on Android, where accessible={false} alone leaves a TalkBack and hardware-keyboard stop (#2013)
    return <Pressable key={customer.id} role="row" testID={`${testID}-row-${customer.id}`} tabIndex={-1} focusable={false} accessible={false}
      {...enter.rowProps} onPress={(event) => { if (enter.isPrevented(event)) return; onOpen(customer); }}
      className="flex flex-row border-b border-border web:transition-colors web:hover:bg-muted/50 active:bg-accent">
      {cells}
      <TableCell style={{ width: OPEN_WIDTH }} className="flex-none items-center justify-center px-0 py-2">
        <Button variant="ghost" size="icon" accessibilityLabel={openLabel(customer)} testID={`${testID}-open-${customer.id}`}
          onPress={() => onOpen(customer)}>
          <View className="text-muted-foreground"><ChevronRightIcon size={tableCaretSize} className="text-muted-foreground" /></View>
        </Button>
      </TableCell>
    </Pressable>;
  };

  return <View className={cn('flex-1', className)} testID={testID}
    onLayout={layout === 'auto' ? (event) => setWidth(event.nativeEvent.layout.width) : undefined}>
    <View className={cn('flex-row items-center gap-2', phone ? 'px-2 py-4' : 'p-3')}>
      {/* v2's search field: the magnifier, at most 640 wide at the row's left; the actions at its right end. */}
      <SearchInput className="max-w-[640px] flex-1" accessibilityLabel={t('common.search_customers')}
        placeholder={t('common.search_customers')} testID={`${testID}-search`} value={query} onChangeText={onQueryChange} />
      {draws(actions) ? <View className="ml-auto flex-row items-center gap-2">{actions}</View> : null}
    </View>
    {error ? <Text role="alert" testID={`${testID}-error`} className="px-3 py-2 text-sm text-destructive">{error}</Text> : null}
    {/* v2's TableSurface in surface.tsx uses mb-2 at every width and runs edge to edge on a phone. */}
    <View testID={`${testID}-card`} className={cn('mb-2 flex-1 overflow-hidden border-border bg-card', phone ? 'border-t' : 'mx-3 rounded-lg border')}>
    <ScrollView testID={`${testID}-scroll`} onScroll={onScroll} scrollEventThrottle={16}
      onLayout={fill.onLayout} onContentSizeChange={fill.onContentSizeChange}>
      {table ? <Table>
        <TableHeader testID={`${testID}-head`}><TableRow>
          <TableHead style={{ flex: AVATAR_FLEX }} className="h-11 px-3 py-0" />
          {COLUMNS.map(([label, flex, field]) => {
            const sortable = sort !== undefined && field !== undefined;
            const active = sortable && sort.field === field;
            const content = sortable ? <>
              <Text numberOfLines={1} className="shrink text-xs uppercase tracking-wide text-muted-foreground">{t(label)}</Text>
              {/* v2 sort-icon/index.tsx:21 uses the foreground color for the active sort. */}
              {active ? (
                <View testID={`${testID}-sort-${field}-${sort.dir}`} className="text-foreground"
                  style={sort.dir === 'asc' ? { transform: [{ rotate: '180deg' }] } : undefined}>
                  <ChevronDownIcon size={sortIconSize} className="text-foreground" />
                </View>
              ) : null}
            </> : null;
            return <TableHead key={label} style={{ flex }} className="h-11 justify-center px-3 py-0"
              {...(sortable ? { 'aria-sort': active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none' } : {})}>
              {!sortable ? <Text numberOfLines={1} className="text-xs uppercase tracking-wide text-muted-foreground">{t(label)}</Text>
                : onSortChange ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={t('customers.sort_by', { column: t(label) })}
                    testID={`${testID}-sort-${field}`} className="flex-1 flex-row items-center gap-1 self-stretch"
                    onHoverIn={() => setHoveredSort(field)}
                    onHoverOut={() => setHoveredSort((current) => (current === field ? null : current))}
                    onPress={() => onSortChange(sort.field === field
                      ? { field, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { field, dir: 'asc' })}>
                    {content}
                    {!active && hoveredSort === field ? (
                      <View testID={`${testID}-sort-${field}-hover`} className="text-muted-foreground"
                        style={{ transform: [{ rotate: '180deg' }] }}>
                        <ChevronDownIcon size={sortIconSize} className="text-muted-foreground" />
                      </View>
                    ) : null}
                  </Pressable>
                ) : <View className="flex-row items-center gap-1">{content}</View>}
            </TableHead>;
          })}
          {onOpen ? <TableHead style={{ width: OPEN_WIDTH }} className="flex-none" /> : null}
        </TableRow></TableHeader>
        <TableBody>{customers.map(tableRow)}</TableBody>
      </Table> : customers.map((customer) => {
        const location = [customer.billing?.city, customer.billing?.country].filter(Boolean).join(', ');
        return <ListRow key={customer.id} testID={`${testID}-row-${customer.id}`}
          onPress={onOpen ? () => onOpen(customer) : undefined}
          accessibilityLabel={onOpen ? openLabel(customer) : undefined}
          leading={<Avatar tone="primary" fallback={avatarInitials(customer.name)} aria-hidden />}
          trailing={<>
            {/* v2 row.tsx caps the location at max-w-1/3; RN-web's one-line Text sets maxWidth 100% above the class, so the third also goes inline. */}
            <Text numberOfLines={1} style={{ maxWidth: '33.333%' }} className="max-w-1/3 text-sm text-muted-foreground">{location}</Text>
            {onOpen ? <View className="text-muted-foreground"><ChevronRightIcon size={rowChevronSize} className="text-muted-foreground" /></View> : null}
          </>}>
          <Text numberOfLines={1}>{customer.name}</Text>
          {customer.email ? <Text numberOfLines={1} className="text-sm text-muted-foreground">{customer.email}</Text> : null}
        </ListRow>;
      })}
      {loading && customers.length === 0 && blank ? <View testID={`${testID}-skeleton`}
        accessibilityLabel={t('customers.loading_customers')} aria-busy className="gap-1 px-3">
        {Array.from({ length: SYNCING_SKELETON_ROWS }, (_, index) => <Skeleton key={index} shape="row" testID={`${testID}-skeleton-row`} />)}
      </View> : loading ? <View testID={`${testID}-loading`} className="items-center py-4"><Loader /></View> : null}
      {empty && blank ? <EmptyState testID={`${testID}-empty`} kind="empty" title={t('customers.no_customers_yet')}
        description={t('customers.no_customers_yet_description')} /> : null}
      {empty && !blank ? <EmptyState testID={`${testID}-no-results`} kind="no-results" title={t('customers.nothing_matches_search')}
        action={{ label: t('customers.clear_search'), onPress: () => onQueryChange(''), testID: `${testID}-clear-search` }} /> : null}
    </ScrollView>
    </View>
    {/* v2's CaptionRowInset has no top padding. The card's mb-2 leaves 8 px above the caption. */}
    {customers.length > 0 || onSync !== undefined ? <View testID={`${testID}-caption`}
      className={cn('flex-row items-center justify-end gap-1', phone ? 'px-4 pb-4' : 'px-6 pb-3')}>
      {customers.length > 0 ? <Text testID={`${testID}-count`} className="text-right text-sm text-muted-foreground">{count}</Text> : null}
      {onSync ? <View>
        {/* The hidden trigger comes first, at the button's top edge, so the menu opens above the button (v2 sync-button.tsx). */}
        {onClearAndSync ? <DropdownMenu>
          <DropdownMenuTrigger ref={syncTrigger} tabIndex={-1} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <DropdownMenuContent testID={`${testID}-sync-menu`} overlayTestID={`${testID}-sync-scrim`} side="top" align="end">
            <DropdownMenuItem testID={`${testID}-sync-menu-sync`} onPress={() => onSync()}>
              <RefreshIcon size={16} /><Text>{t('common.sync')}</Text>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem testID={`${testID}-sync-menu-clear`} onPress={() => onClearAndSync()}>
              <TrashIcon size={16} className="text-destructive" /><Text className="text-destructive">{t('common.clear_and_refresh')}</Text>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu> : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton variant="ghost" className="h-6 w-6" testID={`${testID}-sync`} accessibilityLabel={syncLabel} aria-busy={syncing}
              onPress={() => onSync()} {...(onClearAndSync ? {
                onLongPress: openSyncMenu, onContextMenu, onKeyDown,
                accessibilityActions: [{ name: 'clearAndRefresh', label: t('common.clear_and_refresh') }],
                onAccessibilityAction: ({ nativeEvent: { actionName } }: AccessibilityActionEvent) => {
                  if (actionName === 'clearAndRefresh') onClearAndSync();
                },
              } : {})}>
              <View testID={`${testID}-sync-glyph`} className={cn('text-muted-foreground', syncing && 'animate-spin')}>
                <RefreshIcon size={16} className="text-muted-foreground" />
              </View>
              <MinTargetBand square />
            </IconButton>
          </TooltipTrigger>
          <TooltipContent><Text>{syncLabel}</Text></TooltipContent>
        </Tooltip>
      </View> : null}
    </View> : null}
  </View>;
}
