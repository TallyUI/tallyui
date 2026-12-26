// The bottom sheet SelectContent and DropdownMenuContent open as on a phone, as v2's AnchoredOverlay does.
// Internal to the ui folder: only SheetInsetProvider leaves the package.
import * as React from 'react';
import { Animated, Dimensions, ScrollView, StyleSheet, View, type ViewProps } from 'react-native';
import { useIsPhone } from '../../lib/use-is-phone';
import { SHEET_MOTION, useOverlayMotion } from '../dialog/motion';

/** True for what is drawn inside a sheet: labels become captions and sub menus lie flat. */
export const SheetContext = React.createContext(false);

const SheetInsetContext = React.createContext(0);

/** Tells every phone sheet how much of the window's bottom edge the device keeps (the home indicator), so the last row stays clear of it. Wrap the app's root in it. */
export function SheetInsetProvider({ bottom, children }: { bottom: number; children: React.ReactNode }) {
  return <SheetInsetContext.Provider value={bottom}>{children}</SheetInsetContext.Provider>;
}

/** Merge it after the caller's class, so the sheet's geometry wins. */
export const SHEET_PANEL_CLASS =
  'fixed bottom-0 left-0 right-0 z-50 w-full max-w-full min-w-0 max-h-[92%] rounded-t-2xl rounded-b-none border-0 border-t border-border bg-card p-2 text-popover-foreground web:outline-none';
export const SHEET_LABEL_ROW_CLASS = 'h-9 justify-center px-2';
export const SHEET_CAPTION_CLASS = 'text-xs font-medium uppercase tracking-wide text-muted-foreground';
export const SHEET_SEPARATOR_CLASS = '-mx-2 my-1 h-px bg-border';

/** For the primitive's Overlay inside SheetScrim: no Tab stop and hidden from screen readers, as DialogContent's scrim. */
export const SHEET_OVERLAY_PROPS = {
  forceMount: true, className: 'absolute inset-0 bg-scrim', tabIndex: -1, focusable: false, accessible: false,
  importantForAccessibility: 'no', 'aria-hidden': true, accessibilityElementsHidden: true,
} as const;

export function useSheet(open: boolean) {
  const phone = useIsPhone();
  // A wide window counts as closed: a menu used there must not play a sheet's exit when the window turns into a phone's.
  const { mounted, scrim, panel } = useOverlayMotion(open && phone, true, SHEET_MOTION);
  const bottom = React.useContext(SheetInsetContext);
  const scrimRef = React.useRef<View>(null);
  return { open, phone, mounted, scrim, panel, bottom, scrimRef };
}

type Sheet = ReturnType<typeof useSheet>;

/** The dimmed area. It fades around the primitive's Overlay, and takes no presses while the sheet leaves. */
export function SheetScrim({ sheet, children }: { sheet: Sheet; children: React.ReactNode }) {
  return (
    <Animated.View ref={sheet.scrimRef} className="fixed inset-0 z-50" style={{ opacity: sheet.scrim }}
      pointerEvents={sheet.open ? 'auto' : 'none'}>
      {children}
    </Animated.View>
  );
}

// react-native-web's ScrollView base style (flexGrow 1) beats a grow-0 class, so the flex values go in its style, as DialogBody's.
const ROWS_FLEX = { flexGrow: 0, flexShrink: 1 } as const;

/** The one child of a primitive Content with `asChild`, which hands it the role, ref, class, style and handlers. */
export const SheetPanel = React.forwardRef<View, ViewProps & { sheet: Sheet; content?: 'rows' | 'scroll' | 'own' }>(function SheetPanel(
  { sheet, content = 'rows', style, onLayout, children, ...props }, ref,
) {
  const [height, setHeight] = React.useState(() => Dimensions.get('window').height);
  return (
    <Animated.View
      ref={ref}
      {...props}
      style={{
        ...StyleSheet.flatten(style),
        // A caller's width fits an anchored panel; a sheet is always as wide as the window.
        width: undefined, minWidth: undefined, maxWidth: undefined,
        height: undefined, maxHeight: undefined,
        paddingBottom: 8 + sheet.bottom,
        transform: [{ translateY: sheet.panel.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }],
      }}
      pointerEvents={sheet.open ? 'auto' : 'none'}
      onLayout={(event) => {
        if (event.nativeEvent.layout.height) setHeight(event.nativeEvent.layout.height);
        onLayout?.(event);
      }}
    >
      {/* -mx-2 and px-2 cancel out: the scroll area clips, and this lets a separator reach the panel's edges. */}
      {content === 'own' ? children : (
        <ScrollView style={ROWS_FLEX} className="-mx-2" contentContainerClassName="px-2" keyboardShouldPersistTaps="handled">
          {content === 'scroll' ? children : (
            <View className="gap-2">
              <SheetContext.Provider value={true}>{children}</SheetContext.Provider>
            </View>
          )}
        </ScrollView>
      )}
    </Animated.View>
  );
});
