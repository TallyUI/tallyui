import { type ViewProps } from 'react-native';

import { cn } from '@tallyui/theme';

import { useT } from '../i18n';
import { StatusBadge, type StatusBadgeProps } from '../ui/status-badge';

// 'canceled' is Medusa's spelling of 'cancelled'; both show as "Cancelled" (WCPOS v2's label).
// 'pos-open' and 'pos-partial' are WCPOS's own statuses (v2 labels: POS open, POS partial).
// 'trash' is WordPress's post status and 'checkout-draft' WooCommerce's (labels: Trash, Draft).
export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'refunded'
  | 'partially-refunded'
  | 'cancelled'
  | 'canceled'
  | 'on-hold'
  | 'failed'
  | 'pos-open'
  | 'pos-partial'
  | 'trash'
  | 'checkout-draft';

export interface OrderStatusBadgeProps extends Omit<ViewProps, 'children'> {
  status: OrderStatus;
  className?: string;
}

type Tone = NonNullable<StatusBadgeProps['variant']>;

const STATUS_CONFIG: Record<OrderStatus, { labelKey: string; tone: Tone }> = {
  pending: { labelKey: 'order_status.pending', tone: 'warning' }, processing: { labelKey: 'order_status.processing', tone: 'info' },
  completed: { labelKey: 'order_status.completed', tone: 'ok' }, refunded: { labelKey: 'order_status.refunded', tone: 'muted' },
  'partially-refunded': { labelKey: 'order_status.partially_refunded', tone: 'warning' },
  cancelled: { labelKey: 'order_status.cancelled', tone: 'muted' }, canceled: { labelKey: 'order_status.cancelled', tone: 'muted' },
  'on-hold': { labelKey: 'order_status.on_hold', tone: 'warning' }, failed: { labelKey: 'order_status.failed', tone: 'bad' },
  'pos-open': { labelKey: 'order_status.pos_open', tone: 'info' }, 'pos-partial': { labelKey: 'order_status.pos_partial', tone: 'warning' },
  trash: { labelKey: 'order_status.trash', tone: 'muted' }, 'checkout-draft': { labelKey: 'order_status.checkout_draft', tone: 'default' },
};

// As in WCPOS v2, a status not in the table shows its raw string in the default tone.
const statusConfig = (status: string) => Object.prototype.hasOwnProperty.call(STATUS_CONFIG, status) ? STATUS_CONFIG[status as OrderStatus] : undefined;

/** The badge's label for a platform status word; the raw word when the word is not one it knows. */
export function useOrderStatusLabel(): (status: string) => string {
  const t = useT();
  return (status) => {
    const config = statusConfig(status);
    return config ? t(config.labelKey) : status;
  };
}

export function OrderStatusBadge({ status, className, ...viewProps }: OrderStatusBadgeProps) {
  const orderStatusLabel = useOrderStatusLabel();
  const config = statusConfig(status);

  // As in WCPOS v2, a dot and a word with no tinted pill (removal R3); a caller's className still
  // lands on the row, so an app can add its own background.
  return <StatusBadge label={orderStatusLabel(status)} variant={config?.tone ?? 'default'} className={cn('self-start', className)} {...viewProps} />;
}
