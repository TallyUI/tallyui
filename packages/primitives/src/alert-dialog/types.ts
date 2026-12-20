import type {
  ForceMountable,
  SlottablePressableProps,
  SlottableTextProps,
  SlottableViewProps,
} from '../types';

interface RootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

interface TriggerProps extends SlottablePressableProps {}

interface PortalProps extends ForceMountable {
  hostName?: string;
  children?: React.ReactNode;
}

interface OverlayProps extends SlottableViewProps, ForceMountable {}

interface ContentProps extends SlottableViewProps, ForceMountable {
  /**
   * Called on web Escape and Android hardware back. The Android event carries only
   * `key`, `defaultPrevented` and `preventDefault()`. Calling `preventDefault()` keeps
   * the layer open on both platforms.
   */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
}

interface TitleProps extends SlottableTextProps {}

interface DescriptionProps extends SlottableTextProps {}

interface ActionProps extends SlottablePressableProps {}

interface CancelProps extends SlottablePressableProps {}

interface RootContext {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export type {
  ActionProps,
  CancelProps,
  ContentProps,
  DescriptionProps,
  OverlayProps,
  PortalProps,
  RootContext,
  RootProps,
  TitleProps,
  TriggerProps,
};
