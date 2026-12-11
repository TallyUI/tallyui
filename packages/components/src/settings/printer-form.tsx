import { useRef, useState, type JSX } from 'react';
import { View } from 'react-native';
import type { EscPosCodePageName, PrinterProfile } from '@tallyui/pos';
import { cn } from '@tallyui/theme';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { ListRow } from '../ui/list-row';
import { Loader } from '../ui/loader';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';

/** What Save and Test Print hand over; the app assigns or keeps the id. */
export type PrinterFormDraft = Omit<PrinterProfile, 'id'>;

/** Receipt Language choices, labelled by language as in WCPOS v2. A Record over the encoder's pages, so a new page fails typecheck until it has a label. */
const CODE_PAGE_LABELS: Record<EscPosCodePageName, string> = { cp437: 'English', cp858: 'Western European' };

/** A way the host can reach a printer. */
export type PrinterConnection = PrinterProfile['connectionType'];
/** A printer the host found for a connection; choosing it fills the form. */
export interface DiscoveredPrinter { name: string; address: string; vendor?: PrinterProfile['vendor']; port?: number }

/** Connection choices in the order they are drawn, whatever order the app passes; Network and Print Dialog stay first. */
const CONNECTION_LABELS = [['network', 'Network'], ['system', 'Print Dialog'], ['bluetooth', 'Bluetooth'], ['usb', 'USB']] as const;
const DEFAULT_CONNECTIONS: readonly PrinterConnection[] = ['network', 'system'];
const DISCOVER_FAILED = 'Could not search for printers';

export interface PrinterFormProps {
  /** Given, edits this printer; absent, adds a new one. */
  printer?: PrinterProfile;
  /** Returns an inline refusal, or null once saved. A promise disables Save while pending. */
  onSave: (draft: PrinterFormDraft) => string | null | Promise<string | null>;
  onCancel: () => void;
  /** Given, a Test Print button passes the current draft. */
  onTest?: (draft: PrinterFormDraft) => void;
  /** Connections offered, drawn as Network, Print Dialog, Bluetooth, USB; an edited printer's own kind is always offered. Default network and system. */
  connections?: readonly PrinterConnection[];
  /** Given, Find Printers searches the chosen connection; called synchronously in the press so Web Bluetooth and WebUSB see the gesture. */
  onDiscover?: (connection: Exclude<PrinterConnection, 'system'>) => Promise<readonly DiscoveredPrinter[]>;
  className?: string;
}

export function PrinterForm({
  printer, onSave, onCancel, onTest, connections = DEFAULT_CONNECTIONS, onDiscover, className,
}: PrinterFormProps): JSX.Element {
  const offered = CONNECTION_LABELS.filter(([kind]) => connections.includes(kind) || printer?.connectionType === kind);
  const [name, setName] = useState(printer?.name ?? '');
  const [connectionType, setConnectionType] = useState<PrinterConnection>(printer?.connectionType ?? offered[0]?.[0] ?? 'network');
  /** The kind on screen now, read when a search settles so a result for an earlier kind is dropped. */
  const shownKind = useRef(connectionType);
  const [found, setFound] = useState<readonly DiscoveredPrinter[] | null>(null);
  /** The kind whose search is pending; Find Printers is busy only while that kind is shown. */
  const [searchingKind, setSearchingKind] = useState<PrinterConnection | null>(null);
  const [vendor, setVendor] = useState(printer?.vendor ?? 'generic');
  const [address, setAddress] = useState(printer?.address ?? '');
  const [port, setPort] = useState(String(printer?.port ?? 9100));
  const [language, setLanguage] = useState(printer?.language ?? 'esc-pos');
  const [codePage, setCodePage] = useState(printer?.codePage);
  const [columns, setColumns] = useState(String(printer?.columns ?? 42));
  const [autoCut, setAutoCut] = useState(printer?.autoCut ?? true);
  const [autoOpenDrawer, setAutoOpenDrawer] = useState(printer?.autoOpenDrawer ?? false);
  const [drawerConnector, setDrawerConnector] = useState(printer?.drawerConnector ?? 'pin2');
  const [isDefault, setIsDefault] = useState(printer?.isDefault ?? false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const draft = (): PrinterFormDraft | null => {
    const failure = !name.trim() ? 'Name is required'
      : connectionType === 'network' && !address.trim() ? 'Address is required'
      : connectionType === 'network' && (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535)
        ? 'Port must be 1 to 65535'
        : !Number.isInteger(Number(columns)) || Number(columns) < 1 ? 'Characters per line must be 1 or more' : null;
    setError(failure);
    if (failure) return null;
    return {
      name: name.trim(), connectionType, vendor, language, columns: Number(columns),
      autoCut, autoOpenDrawer, drawerConnector, isDefault,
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
      try { setError(await result); }
      finally { setSaving(false); }
    } else setError(result);
  };

  const changeConnection = (kind: PrinterConnection) => {
    shownKind.current = kind;
    setConnectionType(kind);
    setFound(null);
  };
  const discover = () => {
    const kind = connectionType;
    if (!onDiscover || kind === 'system') return;
    setSearchingKind(kind);
    setFound(null);
    setError((current) => (current === DISCOVER_FAILED ? null : current));
    // The executor runs now, inside the press, and turns a synchronous throw into a rejection.
    new Promise<readonly DiscoveredPrinter[]>((resolve) => { resolve(onDiscover(kind)); })
      .then((results) => { if (shownKind.current === kind) setFound(results); },
        () => { if (shownKind.current === kind) setError(DISCOVER_FAILED); })
      .finally(() => setSearchingKind((current) => (current === kind ? null : current)));
  };
  const choose = (result: DiscoveredPrinter) => {
    setAddress(result.address);
    if (connectionType === 'network' && result.port !== undefined) setPort(String(result.port));
    if (result.vendor) setVendor(result.vendor);
    if (!name.trim()) setName(result.name);
    setFound(null);
  };

  return (
    <View testID="printer-form" className={cn('gap-3', className)}>
      <View testID="printer-form-row-name" className="flex-row items-center gap-2"><Text className="w-32 shrink-0 text-base text-foreground">Name</Text>
        <View className="min-w-0 flex-1 gap-1"><Input><Input.Field testID="printer-form-name" accessibilityLabel="Name" value={name} onChangeText={setName} /></Input></View>
      </View>
      <View testID="printer-form-row-connection" className="flex-row items-start gap-2"><Text className="w-32 shrink-0 pt-2 text-base text-foreground">Connection</Text>
        <View className="min-w-0 flex-1 gap-1"><ToggleGroup type="single" variant="outline" value={connectionType} aria-label="Connection" className="flex-wrap justify-start"
          onValueChange={(value) => { if (value) changeConnection(value as PrinterConnection); }}>
          {offered.map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} testID={`printer-form-connection-${value}`}><Text>{label}</Text></ToggleGroupItem>
          ))}
        </ToggleGroup></View>
      </View>
      <View testID="printer-form-row-vendor" className="flex-row items-start gap-2"><Text className="w-32 shrink-0 pt-2 text-base text-foreground">Vendor</Text>
        <View className="min-w-0 flex-1 gap-1"><ToggleGroup type="single" variant="outline" value={vendor} aria-label="Vendor" className="flex-wrap justify-start"
          onValueChange={(value) => { if (value) setVendor(value as typeof vendor); }}>
          {([['epson', 'Epson'], ['star', 'Star'], ['generic', 'Generic']] as const).map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} testID={`printer-form-vendor-${value}`}><Text>{label}</Text></ToggleGroupItem>
          ))}
        </ToggleGroup></View>
      </View>
      {connectionType !== 'system' && <View testID="printer-form-row-address" className="flex-row items-start gap-2">
        <Text className="w-32 shrink-0 pt-2 text-base text-foreground">Address</Text>
        <View className="min-w-0 flex-1 gap-1">
          <Input><Input.Field testID="printer-form-address" accessibilityLabel="Address" value={address} onChangeText={setAddress} /></Input>
          {onDiscover && (
            <Button variant="outline" testID="printer-form-discover" className="self-start" onPress={discover}
              disabled={searchingKind === connectionType} aria-busy={searchingKind === connectionType}>
              {searchingKind === connectionType && <Loader size="sm" />}
              <Text>Find Printers</Text>
            </Button>
          )}
          {found !== null && found.length === 0 && (
            <Text testID="printer-form-found-empty" accessibilityLiveRegion="polite" className="text-muted-foreground">No printers found</Text>
          )}
          {found !== null && found.length > 0 && (
            <View testID="printer-form-found" className="gap-1">
              {found.map((result, index) => (
                <ListRow key={index} size="sm" testID={`printer-form-found-${index}`}
                  accessibilityLabel={`${result.name}, ${result.address}`} onPress={() => choose(result)}>
                  <Text>{result.name}</Text>
                  <Text className="text-sm text-muted-foreground">{result.address}</Text>
                </ListRow>
              ))}
            </View>
          )}
        </View>
      </View>}
      {connectionType === 'network' && (
        <View testID="printer-form-row-port" className="flex-row items-center gap-2"><Text className="w-32 shrink-0 text-base text-foreground">Port</Text>
          <View className="min-w-0 flex-1 gap-1"><Input><Input.Field testID="printer-form-port" accessibilityLabel="Port" keyboardType="number-pad"
            value={port} onChangeText={(text) => setPort(text.replace(/\D/g, ''))} /></Input></View>
        </View>
      )}
      <View testID="printer-form-row-language" className="flex-row items-start gap-2"><Text className="w-32 shrink-0 pt-2 text-base text-foreground">Printer Language</Text>
        <View className="min-w-0 flex-1 gap-1"><ToggleGroup type="single" variant="outline" value={language} aria-label="Printer Language" className="flex-wrap justify-start"
          onValueChange={(value) => { if (value) setLanguage(value as typeof language); }}>
          {([['esc-pos', 'ESC/POS'], ['star-prnt', 'StarPRNT'], ['star-line', 'Star Line']] as const).map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} testID={`printer-form-language-${value}`}><Text>{label}</Text></ToggleGroupItem>
          ))}
        </ToggleGroup></View>
      </View>
      {language === 'esc-pos' && (
        <View testID="printer-form-row-code-page" className="flex-row items-start gap-2"><Text className="w-32 shrink-0 pt-2 text-base text-foreground">Receipt Language</Text>
          <View className="min-w-0 flex-1 gap-1"><ToggleGroup type="single" variant="outline" value={codePage ?? 'auto'} aria-label="Receipt Language" className="flex-wrap justify-start"
            onValueChange={(value) => { if (value) setCodePage(value === 'auto' ? undefined : value); }}>
            <ToggleGroupItem value="auto" testID="printer-form-code-page-auto"><Text>Automatic</Text></ToggleGroupItem>
            {Object.entries(CODE_PAGE_LABELS).map(([value, label]) => (
              <ToggleGroupItem key={value} value={value} testID={`printer-form-code-page-${value}`}><Text>{label}</Text></ToggleGroupItem>
            ))}
          </ToggleGroup></View>
        </View>
      )}
      <View testID="printer-form-row-paper" className="flex-row items-start gap-2"><Text className="w-32 shrink-0 pt-2 text-base text-foreground">Paper Width</Text><View className="min-w-0 flex-1 gap-1">
        {/* Match the 32 / 42 / 48 values in resolve-printer.ts's templateColumns. */}
        <ToggleGroup type="single" variant="outline" value={columns === '32' ? '58' : columns === '42' || columns === '48' ? '80' : ''} aria-label="Paper Width" className="flex-wrap justify-start"
          onValueChange={(value) => { if (value) setColumns(value === '58' ? '32' : '42'); }}>
          {['58', '80'].map((value) => (
            <ToggleGroupItem key={value} value={value} testID={`printer-form-paper-${value}`}><Text>{value} mm</Text></ToggleGroupItem>
          ))}
        </ToggleGroup>
      </View></View>
      <View testID="printer-form-row-columns" className="flex-row items-center gap-2"><Text className="w-32 shrink-0 text-base text-foreground">Characters per Line</Text>
        <View className="min-w-0 flex-1 gap-1"><Input><Input.Field testID="printer-form-columns" accessibilityLabel="Characters per Line" keyboardType="number-pad"
          value={columns} onChangeText={(text) => setColumns(text.replace(/\D/g, ''))} /></Input></View>
      </View>
      <View className="flex-row items-center justify-between">
        <Text>Auto Cut</Text>
        <Switch testID="printer-form-auto-cut" accessibilityLabel="Auto Cut" checked={autoCut} onCheckedChange={setAutoCut} />
      </View>
      <View className="flex-row items-center justify-between">
        <Text>Open Cash Drawer</Text>
        <Switch testID="printer-form-open-drawer" accessibilityLabel="Open Cash Drawer" checked={autoOpenDrawer} onCheckedChange={setAutoOpenDrawer} />
      </View>
      {autoOpenDrawer && (
        <View testID="printer-form-row-drawer-connector" className="flex-row items-start gap-2"><Text className="w-32 shrink-0 pt-2 text-base text-foreground">Drawer Connector</Text>
          <View className="min-w-0 flex-1 gap-1"><ToggleGroup type="single" variant="outline" value={drawerConnector} aria-label="Drawer Connector" className="flex-wrap justify-start"
            onValueChange={(value) => { if (value) setDrawerConnector(value as typeof drawerConnector); }}>
            <ToggleGroupItem value="pin2" testID="printer-form-drawer-pin2"><Text>Pin 2</Text></ToggleGroupItem>
            <ToggleGroupItem value="pin5" testID="printer-form-drawer-pin5"><Text>Pin 5</Text></ToggleGroupItem>
          </ToggleGroup></View>
        </View>
      )}
      <View className="flex-row items-center justify-between">
        <Text>Set as Default</Text>
        <Switch testID="printer-form-default" accessibilityLabel="Set as Default" checked={isDefault} onCheckedChange={setIsDefault} />
      </View>
      {error !== null && <Text role="alert" testID="printer-form-error" className="text-destructive">{error}</Text>}
      <View className="flex-row justify-end gap-2">
        <Button variant="outline" testID="printer-form-cancel" onPress={onCancel}><Text>Cancel</Text></Button>
        {onTest && (
          <Button variant="outline" testID="printer-form-test" onPress={() => { const value = draft(); if (value) onTest(value); }}>
            <Text>Test Print</Text>
          </Button>
        )}
        <Button testID="printer-form-save" onPress={save} disabled={saving} aria-busy={saving}>
          {saving && <Loader size="sm" />}
          <Text>Save</Text>
        </Button>
      </View>
    </View>
  );
}
