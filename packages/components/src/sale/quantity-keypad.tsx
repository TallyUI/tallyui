import { LinePopoverBody } from './line-popover';

export interface QuantityKeypadProps {
  /** What is counted, for the accessible names: "Edit quantity of {name}", "Quantity for {name}". */
  name: string;
  /** The stored count; may be below 0 when oversold. */
  value: number;
  /** Writes the new count. Resolve (or return) null once saved, or a refusal to show. */
  onCommit: (quantity: number) => string | null | Promise<string | null>;
  /** A refusal that arrives when the keypad is closed, for the host to show. */
  onRefused?: (message: string) => void;
  disabled?: boolean;
  /** For a store that takes part quantities: adds the decimal key, for at most six places. Default false: whole numbers only. */
  allowDecimal?: boolean;
  /** On the box, e.g. `w-full`. */
  className?: string;
}

export function QuantityKeypad(props: QuantityKeypadProps) {
  return <LinePopoverBody {...props} kind="count" />;
}
