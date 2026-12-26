import * as React from 'react';
import { Platform, StyleSheet, type View } from 'react-native';
import { composeRefs, Popover as PopoverPrimitive, TextClassContext } from '@tallyui/primitives';
import { cn } from '@tallyui/theme';
import { useShortcutBlock } from '../../shell/shortcuts';
import { SHEET_OVERLAY_PROPS, SHEET_PANEL_CLASS, SheetPanel, SheetScrim, useSheet } from '../sheet';

const Popover = PopoverPrimitive.Root;
const PopoverTrigger = PopoverPrimitive.Trigger;
// zIndex 50 as the panel and a Dialog's layer: without it the overlay stacks under an open Dialog, which then takes the press.
const overlayStyle = [StyleSheet.absoluteFill, { zIndex: 50 }];

const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & {
    /** Open as a bottom sheet on a phone. Pass false to keep the anchored panel. */
    sheet?: boolean;
    /** Scroll the sheet content by default. Pass false for a custom ScrollView above a fixed footer. */
    sheetScroll?: boolean;
    /** Add an invisible overlay behind the anchored panel to catch outside presses. */
    overlay?: boolean;
    /** The testID of the anchored overlay or the sheet's dimmed area. */
    overlayTestID?: string;
  }
>(function PopoverContent({
  className, align = 'center', sideOffset = 4, sheet: sheetEnabled = true, sheetScroll = true, overlay = false, overlayTestID, ...props
}, ref) {
  const { open } = PopoverPrimitive.useRootContext();
  useShortcutBlock(open); // #1545 ruling (a): a picker silences chords while open
  const sheet = useSheet(open && sheetEnabled);
  const { scrimRef } = sheet;
  const returnTarget = React.useRef<Element | null>(null);
  const [panel, setPanel] = React.useState<View | null>(null);
  const panelRef = React.useMemo(() => composeRefs<View>(ref, setPanel), [ref]);

  // Capture before a child can focus its own row, and keep the target across window resizes.
  React.useLayoutEffect(() => {
    if (Platform.OS === 'web' && open) returnTarget.current = document.activeElement;
  }, [open]);
  React.useEffect(() => {
    if (Platform.OS !== 'web' || !open || !panel) return;
    const node = panel as unknown as HTMLElement;
    const scrim = scrimRef.current as unknown as HTMLElement | null;
    const target = returnTarget.current;
    if (!node.contains(document.activeElement)) node.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (target instanceof HTMLElement && target !== document.body && target.isConnected &&
          (!active || active === document.body || node.contains(active) || scrim?.contains(active))) {
        target.focus({ preventScroll: true });
      }
    };
  }, [open, panel, scrimRef]);

  if (sheet.phone && sheetEnabled) {
    if (!sheet.mounted) return null;
    return (
      <PopoverPrimitive.Portal forceMount>
        <SheetScrim sheet={sheet}><PopoverPrimitive.Overlay {...SHEET_OVERLAY_PROPS} testID={overlayTestID} /></SheetScrim>
        <TextClassContext.Provider value="text-popover-foreground">
          <PopoverPrimitive.Content
            {...props}
            ref={Platform.OS === 'web' ? panelRef : ref}
            forceMount asChild disablePositioningStyle
            className={cn(className, SHEET_PANEL_CLASS)}
            {...(Platform.OS === 'web' && { tabIndex: -1 as const })}
          >
            <SheetPanel sheet={sheet} content={sheetScroll ? 'scroll' : 'own'}>{props.children}</SheetPanel>
          </PopoverPrimitive.Content>
        </TextClassContext.Provider>
      </PopoverPrimitive.Portal>
    );
  }
  return (
    <PopoverPrimitive.Portal>
      {overlay ? (
        <PopoverPrimitive.Overlay testID={overlayTestID} style={overlayStyle}
          tabIndex={-1} focusable={false} accessible={false} importantForAccessibility="no" aria-hidden accessibilityElementsHidden />
      ) : null}
      <TextClassContext.Provider value="text-popover-foreground">
        <PopoverPrimitive.Content
          ref={ref}
          align={align}
          sideOffset={sideOffset}
          className={cn(
            'z-50 w-72 rounded-lg border border-border bg-popover p-4 text-popover-foreground outline-none',
            className,
          )}
          {...props}
        />
      </TextClassContext.Provider>
    </PopoverPrimitive.Portal>
  );
});
PopoverContent.displayName = 'PopoverContent';

export { Popover, PopoverTrigger, PopoverContent };
