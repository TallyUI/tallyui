import { useEffect, useRef, useState, type JSX } from 'react';
import { View } from 'react-native';
import type { EscPosCodePageName, PrinterProfile } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { useT } from '../i18n';
import { Button } from '../ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible';
import { DialogBody, DialogFooter } from '../ui/dialog';
import { Input } from '../ui/input';
import { ListRow } from '../ui/list-row';
import { Loader } from '../ui/loader';
import { Progress } from '../ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';

/** What Save and Test Print hand over; the app assigns or keeps the id. */
export type PrinterFormDraft = Omit<PrinterProfile, 'id'>;

/** Receipt Language choices, labelled by language as in WCPOS v2. A Record over the encoder's pages, so a new page fails typecheck until it has a label. */
const CODE_PAGE_KEYS: Record<EscPosCodePageName, string> = { cp437: 'printer_form.code_page_cp437', cp858: 'printer_form.code_page_cp858', cp866: 'printer_form.code_page_cp866', cp737: 'printer_form.code_page_cp737' };

/** WCPOS v2's text widths. Each one must be in resolve-printer.ts's templateColumns, or no template picks that printer. */
const PRINTER_TEXT_WIDTHS = [32, 42, 48, 64] as const;

function FormSelect({ id, label, options, value, placeholder, onChange }: {
  id: string; label: string; options: { value: string; label: string }[];
  value: string; placeholder: string; onChange: (value: string) => void;
}) {
  return (
    <View testID={`printer-form-row-${id}`} className={cn('gap-1 sm:flex-row sm:items-center sm:gap-2', id === 'drawer-connector' && 'pl-4')}>
      <Text className="shrink-0 text-base text-foreground sm:w-32">{label}</Text>
      <View className="min-w-0 gap-1 sm:flex-1">
        <Select value={options.find((option) => option.value === value)}
          onValueChange={(option) => { if (option.value !== value) onChange(option.value); }}>
          <SelectTrigger testID={`printer-form-${id}`} accessibilityLabel={label} className="h-11 w-full gap-2">
            <SelectValue placeholder={placeholder} className="shrink text-base text-foreground" numberOfLines={1} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} label={option.label}
                testID={`printer-form-${id}-${option.value}`} className="min-h-11">
                <Text className="text-base">{option.label}</Text>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </View>
    </View>
  );
}

/** A way the host can reach a printer. */
export type PrinterConnection = PrinterProfile['connectionType'];
/** A printer the host found for a connection; choosing it fills the form. */
export interface DiscoveredPrinter { name: string; address: string; vendor?: PrinterProfile['vendor']; port?: number }
/** What a running search has tried so far. */
export interface PrinterSearchProgress { tested: number; total: number; addresses?: readonly string[] }
/** Handed to onDiscover with each search. */
export interface PrinterSearch {
  /** Aborted when the user presses Stop, starts another search or leaves the form. Resolve with what was found so far. */
  signal: AbortSignal;
  /** Network only: draws how many addresses were tried. */
  onProgress: (progress: PrinterSearchProgress) => void;
}
export interface PrinterWebEndpoint { url: string; explanation?: string }

/** Connection choices in the order they are drawn, whatever order the app passes; Network and Print Dialog stay first. */
const CONNECTION_LABELS = [['network', 'printer_form.connection_network'], ['system', 'printer_form.connection_system'], ['bluetooth', 'printer_form.connection_bluetooth'], ['usb', 'printer_form.connection_usb']] as const;
const VENDOR_LABELS = [['epson', 'Epson'], ['star', 'Star'], ['generic', 'printer_form.vendor_generic']] as const;
const DEFAULT_CONNECTIONS: readonly PrinterConnection[] = ['network', 'system'];
const DISCOVER_FAILED = 'printer_form.discover_failed';
type FormError = { key: string } | { text: string };

export interface PrinterFormProps {
  /** Given, edits this printer; absent, adds a new one. */
  printer?: PrinterProfile;
  /** Returns an inline refusal, or null once saved. A promise disables Save while pending. */
  onSave: (draft: PrinterFormDraft) => string | null | Promise<string | null>;
  /** With printer, saves edits one at a time. A refusal shows the returned text and a rejection
   * shows "Not saved". Close waits for pending writes before calling onCancel. */
  onAutosave?: (draft: PrinterFormDraft) => string | null | Promise<string | null>;
  onCancel: () => void;
  /** Given, a Test Print button passes the current draft. */
  onTest?: (draft: PrinterFormDraft) => void;
  /** The host's test print is running: Test Print is disabled and shows a loader. */
  testLoading?: boolean;
  /** Given, an Open drawer button passes the current draft, for a drawer kick without printing (v2's Open drawer). */
  onOpenDrawer?: (draft: PrinterFormDraft) => void;
  /** The host is opening the drawer: Open drawer is disabled and shows a loader. */
  drawerLoading?: boolean;
  /** Connections offered, drawn as Network, Print Dialog, Bluetooth, USB. Default network and system. The one in use is always offered,
   * as is the one an edited printer opened with. The Connection row is left out when there is only one to offer. */
  connections?: readonly PrinterConnection[];
  /** Makes offered, drawn as Epson, Star, Generic. Defaults to all three. The one in use is always offered,
   * as is the one an edited printer opened with. */
  vendors?: readonly NonNullable<PrinterProfile['vendor']>[];
  /** Starting make for a new printer. Defaults to Generic when offered, otherwise the first make drawn. */
  initialVendor?: NonNullable<PrinterProfile['vendor']>;
  /** Whether a new printer starts as the default. Defaults to false. */
  initialIsDefault?: boolean;
  /** Offer the image switch when the app can draw receipts. Pass this when the transport is given `drawReceipt`. Defaults to false. */
  receiptAsImage?: boolean;
  /** Given, Find Printers searches the chosen connection; called synchronously in the press so Web Bluetooth and WebUSB see the gesture.
   * A Stop button shows while it runs. Passing `search.signal` on and calling `search.onProgress` are both optional. */
  onDiscover?: (connection: Exclude<PrinterConnection, 'system'>, search: PrinterSearch) => Promise<readonly DiscoveredPrinter[]>;
  /** Called while drawing network printers, so it must be quick and have no side effects. The host supplies its own already translated explanation. */
  webEndpoint?: (printer: {
    vendor: NonNullable<PrinterProfile['vendor']>; address: string; port?: number;
  }) => PrinterWebEndpoint | undefined;
  /** Defaults to inline. In dialog mode the host caps the dialog's height and must not wrap the form in its own ScrollView. */
  layout?: 'inline' | 'dialog';
  className?: string;
}

export function PrinterForm(props: PrinterFormProps): JSX.Element {
  // One printer's edits must never be saved under another.
  return <PrinterFormFields key={props.printer ? `printer:${props.printer.id}` : 'new'} {...props} />;
}

function PrinterFormFields({
  printer, onSave, onAutosave, onCancel, onTest, testLoading = false, onOpenDrawer, drawerLoading = false,
  connections = DEFAULT_CONNECTIONS, vendors, initialVendor, initialIsDefault = false, receiptAsImage: canDrawReceipt = false,
  onDiscover, webEndpoint, layout = 'inline', className,
}: PrinterFormProps): JSX.Element {
  const t = useT();
  /** What an edited printer had when the form opened; it stays offered after an autosave changes the prop. */
  const [opened] = useState(printer && {
    connectionType: printer.connectionType, vendor: printer.vendor ?? 'generic', receiptAsImage: printer.receiptAsImage,
  });
  const [name, setName] = useState(printer?.name ?? '');
  const [connectionType, setConnectionType] = useState<PrinterConnection>(
    printer?.connectionType ?? CONNECTION_LABELS.find(([kind]) => connections.includes(kind))?.[0] ?? 'network');
  const offered = CONNECTION_LABELS.filter(([kind]) =>
    [...connections, printer?.connectionType, opened?.connectionType, connectionType].includes(kind));
  /** The kind on screen now, read when a search settles so a result for an earlier kind is dropped. */
  const shownKind = useRef(connectionType);
  const [found, setFound] = useState<readonly DiscoveredPrinter[] | null>(null);
  /** The kind whose search is pending; Find Printers is busy only while that kind is shown. */
  const [searchingKind, setSearchingKind] = useState<PrinterConnection | null>(null);
  /** The latest search until its promise settles, also after Stop; only this one may draw. */
  const latestSearch = useRef<AbortController | null>(null);
  /** What the latest network search last reported; it stays as "Checked …" once that search finishes. */
  const [progress, setProgress] = useState<PrinterSearchProgress | null>(null);
  const [vendor, setVendor] = useState<NonNullable<PrinterProfile['vendor']>>(() => {
    if (printer) return printer.vendor ?? 'generic';
    if (initialVendor) return initialVendor;
    if (!vendors || vendors.includes('generic')) return 'generic';
    return VENDOR_LABELS.find(([make]) => vendors.includes(make))?.[0] ?? 'generic';
  });
  const offeredVendors = VENDOR_LABELS.filter(([make]) =>
    !vendors || [...vendors, printer?.vendor, opened?.vendor, vendor].includes(make));
  const [address, setAddress] = useState(printer?.address ?? '');
  const [port, setPort] = useState(String(printer?.port ?? 9100));
  const [language, setLanguage] = useState(printer?.language ?? 'esc-pos');
  const [codePage, setCodePage] = useState(printer?.codePage);
  const [columns, setColumns] = useState(String(printer?.columns ?? 42));
  const [customWidth, setCustomWidth] = useState(() => !PRINTER_TEXT_WIDTHS.some((width) => String(width) === columns));
  const [autoCut, setAutoCut] = useState(printer?.autoCut ?? true);
  const [autoOpenDrawer, setAutoOpenDrawer] = useState(printer?.autoOpenDrawer ?? false);
  const [drawerConnector, setDrawerConnector] = useState(printer?.drawerConnector ?? 'pin2');
  const [isDefault, setIsDefault] = useState(printer ? printer.isDefault ?? false : initialIsDefault);
  const [receiptAsImage, setReceiptAsImage] = useState(printer?.receiptAsImage);
  const [error, setError] = useState<FormError | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<FormError | null>(null);
  const autosave = printer && onAutosave;
  const message = error ?? (autosave ? refusal : null);
  const mounted = useRef(true);
  const writes = useRef<Promise<boolean> | null>(null);
  const pending = useRef<{ key: string; timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);

  const draft = (): PrinterFormDraft | null => {
    const key = !name.trim() ? 'printer_form.name_required'
      : connectionType === 'network' && !address.trim() ? 'printer_form.address_required'
      : connectionType === 'network' && (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535)
        ? 'printer_form.port_range'
        : !Number.isInteger(Number(columns)) || Number(columns) < 1 ? 'printer_form.columns_min' : null;
    setError(key ? { key } : null);
    if (key) return null;
    return {
      name: name.trim(), connectionType, vendor, language, columns: Number(columns),
      autoCut, autoOpenDrawer, drawerConnector, isDefault,
      ...(receiptAsImage !== undefined ? { receiptAsImage } : {}),
      ...(connectionType !== 'system' ? { address: address.trim() } : {}),
      ...(connectionType === 'network' ? { port: Number(port) } : {}),
      ...(codePage !== undefined ? { codePage } : {}),
      ...(printer?.isBuiltIn !== undefined ? { isBuiltIn: printer.isBuiltIn } : {}),
    };
  };
  const save = async () => {
    const value = draft();
    if (!value) return;
    const result = onSave(value);
    if (result instanceof Promise) {
      setSaving(true);
      try {
        const text = await result;
        setError(text === null ? null : { text });
      }
      finally { setSaving(false); }
    } else setError(result === null ? null : { text: result });
  };

  const choices = JSON.stringify([connectionType, vendor, language, codePage, autoCut, autoOpenDrawer, drawerConnector, isDefault, receiptAsImage]);
  const key = JSON.stringify([choices, name, address, port, columns]);
  const handled = useRef({ key, choices, columns });
  useEffect(() => {
    // Keep the original deadline and callback when only the host props change.
    if (autosave && pending.current?.key === key) return;
    if (pending.current) {
      clearTimeout(pending.current.timer);
      pending.current = null;
    }
    if (!autosave) {
      handled.current = { key, choices, columns };
      return;
    }
    if (handled.current.key === key) return;
    const run = () => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = null;
      handled.current = { key, choices, columns };
      const value = draft();
      if (!value) return;
      const write = async () => {
        let failure: FormError | null;
        try {
          const text = await autosave(value);
          failure = text === null ? null : { text };
        } catch { failure = { key: 'printer_form.not_saved' }; }
        setRefusal(failure);
        return failure === null;
      };
      const tail = writes.current ? writes.current.then(write) : write();
      writes.current = tail;
      tail.then(() => { if (writes.current === tail) writes.current = null; });
    };
    // A paper preset changes columns through a select. Only Custom takes typed columns.
    if (choices !== handled.current.choices || (!customWidth && columns !== handled.current.columns)) run();
    else pending.current = { key, timer: setTimeout(run, 300), run };
  });
  /** Frees the form at once, whether or not the host heeds the signal. A finished search is left alone. */
  const stopSearch = () => {
    if (!latestSearch.current) return;
    latestSearch.current.abort();
    setSearchingKind(null);
    setProgress(null);
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.run();
      stopSearch();
    };
  }, []);

  const close = async () => {
    if (saving) return;
    pending.current?.run();
    let saved = true;
    while (writes.current) {
      setSaving(true);
      saved = await writes.current;
      pending.current?.run();
    }
    setSaving(false);
    if (saved && mounted.current) onCancel();
  };

  const changeConnection = (kind: PrinterConnection) => {
    shownKind.current = kind;
    setConnectionType(kind);
    setFound(null);
    // A search still running keeps its progress for when its connection is shown again.
    if (searchingKind === null) setProgress(null);
  };
  const discover = () => {
    const kind = connectionType;
    if (!onDiscover || kind === 'system') return;
    stopSearch();
    const search = new AbortController();
    latestSearch.current = search;
    setSearchingKind(kind);
    setProgress(null);
    setFound(null);
    setError((current) => (current && 'key' in current && current.key === DISCOVER_FAILED ? null : current));
    const onProgress = ({ tested, total, addresses }: PrinterSearchProgress) => {
      // The words speak of addresses, so only a network search draws them.
      if (kind !== 'network' || latestSearch.current !== search || search.signal.aborted) return;
      setProgress(Number.isFinite(total) && total > 0
        ? { tested: Math.min(Math.max(tested || 0, 0), total), total, addresses } : null);
    };
    /** False when a newer search has started; otherwise ends this one. */
    const settle = () => {
      if (latestSearch.current !== search) return false;
      latestSearch.current = null;
      setSearchingKind(null);
      return true;
    };
    // The executor runs now, inside the press, and turns a synchronous throw into a rejection.
    new Promise<readonly DiscoveredPrinter[]>((resolve) => { resolve(onDiscover(kind, { signal: search.signal, onProgress })); })
      .then((results) => {
        if (!settle()) return;
        // A stopped search did not finish: what it found is kept, but finding nothing says nothing.
        if (shownKind.current === kind && (!search.signal.aborted || results.length > 0)) setFound(results);
        if (shownKind.current !== kind) setProgress(null);
      }, () => {
        if (!settle() || search.signal.aborted) return;
        setProgress(null);
        if (shownKind.current === kind) setError({ key: DISCOVER_FAILED });
      });
  };
  const choose = (result: DiscoveredPrinter) => {
    setAddress(result.address);
    if (connectionType === 'network' && result.port !== undefined) setPort(String(result.port));
    if (result.vendor) setVendor(result.vendor);
    if (!name.trim()) setName(result.name);
    setFound(null);
    setProgress(null);
  };

  const searching = searchingKind === connectionType;
  const progressText = progress && t('printer_form.search_progress', { tested: progress.tested, total: progress.total });
  const checkedText = progress && (
    <Text className="text-muted-foreground text-xs font-medium">{t('printer_form.search_checked', { count: progress.total })}</Text>
  );

  const portNumber = Number(port);
  const endpointPort = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535 ? portNumber : undefined;
  const endpoint = connectionType === 'network' && address.trim()
    ? webEndpoint?.({ vendor, address: address.trim(), port: endpointPort }) : undefined;

  const fields = (
    <>
      <View testID="printer-form-row-name" className="gap-1 sm:flex-row sm:items-center sm:gap-2"><Text className="shrink-0 text-base text-foreground sm:w-32">{t('common.name')}</Text>
        <View className="min-w-0 gap-1 sm:flex-1"><Input><Input.Field testID="printer-form-name" accessibilityLabel={t('common.name')} value={name} onChangeText={setName} /></Input></View>
      </View>
      {/* v2's printer Connection and Vendor are full-width SegmentedControls. Below sm the label stacks above the control as in v2's PropertyRow on a phone. */}
      {offered.length >= 2 && <View testID="printer-form-row-connection" className="gap-1 sm:flex-row sm:items-center sm:gap-2"><Text className="shrink-0 text-base text-foreground sm:w-32">{t('printer_form.connection')}</Text>
        <View className="min-w-0 gap-1 sm:flex-1"><ToggleGroup type="single" attached value={connectionType} aria-label={t('printer_form.connection')}
          onValueChange={(value) => { if (value) changeConnection(value as PrinterConnection); }}>
          {offered.map(([value, labelKey]) => (
            <ToggleGroupItem key={value} value={value} testID={`printer-form-connection-${value}`}><Text>{t(labelKey)}</Text></ToggleGroupItem>
          ))}
        </ToggleGroup></View>
      </View>}
      <View testID="printer-form-row-vendor" className="gap-1 sm:flex-row sm:items-center sm:gap-2"><Text className="shrink-0 text-base text-foreground sm:w-32">{t('printer_form.vendor')}</Text>
        <View className="min-w-0 gap-1 sm:flex-1"><ToggleGroup type="single" attached value={vendor} aria-label={t('printer_form.vendor')}
          onValueChange={(value) => { if (value) setVendor(value as typeof vendor); }}>
          {offeredVendors.map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} testID={`printer-form-vendor-${value}`}><Text>{value === 'generic' ? t(label) : label}</Text></ToggleGroupItem>
          ))}
        </ToggleGroup></View>
      </View>
      {connectionType !== 'system' && <View testID="printer-form-row-address" className="gap-1 sm:flex-row sm:items-start sm:gap-2">
        <Text className="shrink-0 text-base text-foreground sm:w-32 sm:pt-2">{t('printer_form.address')}</Text>
        <View className="min-w-0 gap-1 sm:flex-1">
          <View testID="printer-form-network-line" className="flex-row items-center gap-3">
            <View className="min-w-0 flex-1">
              <Input><Input.Field testID="printer-form-address" accessibilityLabel={t('printer_form.address')} value={address} onChangeText={setAddress} /></Input>
            </View>
            {connectionType === 'network' && (
              <View testID="printer-form-port-field" className="flex-row items-center gap-2">
                <Text className="text-xs text-muted-foreground">{t('printer_form.port')}</Text>
                <View className="w-20"><Input><Input.Field testID="printer-form-port" accessibilityLabel={t('printer_form.port')} keyboardType="number-pad"
                  value={port} onChangeText={(text) => setPort(text.replace(/\D/g, ''))} /></Input></View>
              </View>
            )}
          </View>
          {endpoint && (
            <View testID="printer-form-endpoint" className="min-w-0 bg-muted/50 gap-0.5 rounded-md p-2">
              <Text className="text-muted-foreground text-xs font-medium">{t('printer_form.web_endpoint')}</Text>
              <Text className="min-w-0 wrap-anywhere text-xs">{endpoint.url}</Text>
              {endpoint.explanation && (
                <Text testID="printer-form-endpoint-explanation" className="text-muted-foreground text-xs">{endpoint.explanation}</Text>
              )}
            </View>
          )}
          {onDiscover && (
            <View className="flex-row flex-wrap items-center gap-2 self-start">
              <Button variant="outline" size="sm" testID="printer-form-discover" onPress={discover}
                disabled={searching} aria-busy={searching}>
                {searching && <Loader size="sm" />}
                <Text>{t('printer_form.find_printers')}</Text>
              </Button>
              {searching && (
                <Button variant="ghost" size="sm" testID="printer-form-discover-stop" onPress={stopSearch}>
                  <Text>{t('printer_form.stop_search')}</Text>
                </Button>
              )}
            </View>
          )}
          {/* WCPOS v2's scan box. No live region: it changes hundreds of times. */}
          {progress && connectionType === 'network' && (
            <View testID="printer-form-progress" className="bg-muted/50 gap-1 rounded-md p-3">
              {searching ? (
                <>
                  <Text className="text-muted-foreground text-xs font-medium">{progressText}</Text>
                  <Progress className="h-1" value={progress.tested} max={progress.total} aria-label={progressText ?? undefined} />
                </>
              ) : progress.addresses?.length ? (
                <Collapsible>
                  <CollapsibleTrigger testID="printer-form-progress-toggle">{checkedText}</CollapsibleTrigger>
                  <CollapsibleContent testID="printer-form-progress-addresses">
                    <Text className="text-muted-foreground text-xs">{progress.addresses.join(', ')}</Text>
                  </CollapsibleContent>
                </Collapsible>
              ) : checkedText}
              <Text className="text-muted-foreground text-xs">{t('printer_form.search_hint')}</Text>
            </View>
          )}
          {found !== null && found.length === 0 && (
            <Text testID="printer-form-found-empty" accessibilityLiveRegion="polite" className="text-muted-foreground">{t('printer_form.no_printers_found')}</Text>
          )}
          {found !== null && found.length > 0 && (
            <View testID="printer-form-found" className="gap-1">
              {found.map((result, index) => {
                const foundEndpoint = connectionType === 'network' && result.address.trim()
                  ? webEndpoint?.({ vendor: result.vendor ?? vendor, address: result.address.trim(), port: result.port ?? endpointPort }) : undefined;
                const line = foundEndpoint ? t('printer_form.web_endpoint_will_use', { url: foundEndpoint.url }) : undefined;
                const label = { name: result.name, address: result.address };
                return (
                  <ListRow key={index} size="sm" testID={`printer-form-found-${index}`}
                    accessibilityLabel={line ? t('printer_form.found_label_with_endpoint', { ...label, endpoint: line }) : t('printer_form.found_label', label)}
                    onPress={() => choose(result)}>
                    <Text>{result.name}</Text>
                    <Text className="text-sm text-muted-foreground">{result.address}</Text>
                    {line && <Text testID={`printer-form-found-${index}-endpoint`} className="min-w-0 wrap-anywhere text-muted-foreground text-xs">{line}</Text>}
                  </ListRow>
                );
              })}
            </View>
          )}
        </View>
      </View>}
      <FormSelect id="language" label={t('printer_form.printer_language')} placeholder={t('printer_form.select_language')}
        value={language} onChange={(value) => setLanguage(value as typeof language)}
        options={[{ value: 'esc-pos', label: 'ESC/POS' }, { value: 'star-prnt', label: 'StarPRNT' }, { value: 'star-line', label: 'Star Line' }]} />
      {language === 'esc-pos' && (
        <FormSelect id="code-page" label={t('printer_form.receipt_language')} placeholder={t('printer_form.select_receipt_language')}
          value={codePage === 'auto' ? '' : codePage ?? 'auto'} onChange={(value) => setCodePage(value === 'auto' ? undefined : value)}
          options={[{ value: 'auto', label: t('printer_form.automatic') },
            ...Object.entries(CODE_PAGE_KEYS).map(([value, key]) => ({ value, label: t(key) }))]} />
      )}
      <FormSelect id="paper" label={t('printer_form.paper_width')} placeholder={t('printer_form.select_paper_width')}
        value={customWidth ? 'custom' : columns} onChange={(value) => {
          setCustomWidth(value === 'custom');
          if (value !== 'custom') setColumns(value);
        }}
        options={[...PRINTER_TEXT_WIDTHS.map((width) => ({ value: String(width), label: t(`printer_form.width_${width}`) })),
          { value: 'custom', label: t('printer_form.width_custom') }]} />
      {customWidth && <View testID="printer-form-row-columns" className="gap-1 sm:flex-row sm:items-center sm:gap-2"><Text className="shrink-0 text-base text-foreground sm:w-32">{t('printer_form.characters_per_line')}</Text>
        <View className="min-w-0 gap-1 sm:flex-1"><Input><Input.Field testID="printer-form-columns" accessibilityLabel={t('printer_form.characters_per_line')} keyboardType="number-pad"
          value={columns} onChangeText={(text) => setColumns(text.replace(/\D/g, ''))} /></Input></View>
      </View>}
      {connectionType !== 'system' && (vendor === 'star' ? language === 'esc-pos' : language !== 'esc-pos') && (
        <Text testID="printer-form-drawer-warning" className="text-xs text-warning-text">{t('printer_form.drawer_warning')}</Text>
      )}
      <View className="flex-row items-center justify-between">
        <Text>{t('printer_form.auto_cut')}</Text>
        <Switch testID="printer-form-auto-cut" accessibilityLabel={t('printer_form.auto_cut')} checked={autoCut} onCheckedChange={setAutoCut} />
      </View>
      <View className="flex-row items-center justify-between">
        <Text>{t('printer_form.open_cash_drawer')}</Text>
        <Switch testID="printer-form-open-drawer" accessibilityLabel={t('printer_form.open_cash_drawer')} checked={autoOpenDrawer} onCheckedChange={setAutoOpenDrawer} />
      </View>
      {autoOpenDrawer && (
        <FormSelect id="drawer-connector" label={t('printer_form.drawer_connector')} placeholder={t('printer_form.select_drawer_connector')}
          value={drawerConnector} onChange={(value) => setDrawerConnector(value as typeof drawerConnector)}
          options={[{ value: 'pin2', label: t('printer_form.drawer_pin2') }, { value: 'pin5', label: t('printer_form.drawer_pin5') }]} />
      )}
      <View className="flex-row items-center justify-between">
        <Text>{t('printer_form.set_as_default')}</Text>
        <Switch testID="printer-form-default" accessibilityLabel={t('printer_form.set_as_default')} checked={isDefault} onCheckedChange={setIsDefault} />
      </View>
      {connectionType !== 'system' && (canDrawReceipt || receiptAsImage || opened?.receiptAsImage) && (
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text>{t('printer_form.receipt_as_image')}</Text>
            <Text testID="printer-form-receipt-image-help" className="text-muted-foreground text-xs">{t('printer_form.receipt_as_image_help')}</Text>
          </View>
          <Switch testID="printer-form-receipt-image" accessibilityLabel={t('printer_form.receipt_as_image')}
            checked={receiptAsImage ?? false} onCheckedChange={setReceiptAsImage} />
        </View>
      )}
    </>
  );
  const buttons = (
      <>
        {!autosave && <Button variant="outline" testID="printer-form-cancel" onPress={onCancel}><Text>{t('common.cancel')}</Text></Button>}
        {/* As @tallyui/pos canOpenDrawer: the system print dialog cannot fire a drawer. */}
        {onOpenDrawer && connectionType !== 'system' && (
          <Button variant="outline" testID="printer-form-drawer-kick" onPress={() => { const value = draft(); if (value) onOpenDrawer(value); }}
            disabled={drawerLoading} aria-busy={drawerLoading}>
            {drawerLoading && <Loader size="sm" />}
            <Text>{t('printer_form.open_drawer_now')}</Text>
          </Button>
        )}
        {onTest && (
          <Button variant="outline" testID="printer-form-test" onPress={() => { const value = draft(); if (value) onTest(value); }}
            disabled={testLoading} aria-busy={testLoading}>
            {testLoading && <Loader size="sm" />}
            <Text>{t('printer_form.test_print')}</Text>
          </Button>
        )}
        <Button testID={autosave ? 'printer-form-close' : 'printer-form-save'} onPress={autosave ? close : save} disabled={saving} aria-busy={saving}>
          {saving && <Loader size="sm" />}
          <Text>{autosave ? t('common.close') : t('common.save')}</Text>
        </Button>
      </>
  );
  const dialog = layout === 'dialog';
  return (
    <View testID="printer-form" className={cn('gap-3', dialog && 'min-h-0 shrink', className)}>
      {dialog ? <DialogBody testID="printer-form-body" contentContainerClassName="gap-3">{fields}</DialogBody> : fields}
      {message !== null && <Text role="alert" testID="printer-form-error" className="text-destructive">{'key' in message ? t(message.key) : message.text}</Text>}
      {dialog ? (
        <DialogFooter bordered testID="printer-form-footer" className="flex-row flex-wrap justify-end gap-2">{buttons}</DialogFooter>
      ) : <View className="flex-row justify-end gap-2">{buttons}</View>}
    </View>
  );
}
