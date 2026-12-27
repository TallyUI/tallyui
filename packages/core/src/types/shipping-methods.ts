/** A list of these options can be passed directly to `Cart` and `ChargeForm`. */
export interface ShippingMethodOption {
  /** The id the store files the shipping line under. */
  id: string;
  /** The label the till shows. */
  label: string;
}
