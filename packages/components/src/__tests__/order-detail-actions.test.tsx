import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { OrderDetailActions } from '../order/order-detail-actions';
import { Button } from '../ui/button';
import { findFiber, renderedClasses } from './fiber';

afterEach(cleanup);

describe('OrderDetailActions', () => {
  it('draws nothing with no action', () => {
    const { container } = render(<OrderDetailActions orderNumber="#1" />);
    expect(container.innerHTML).toBe('');
  });

  it('draws the row alone and calls each action', () => {
    const onRefund = vi.fn(), onSync = vi.fn(), onReceipt = vi.fn(), onClose = vi.fn(), onReopen = vi.fn();
    render(<OrderDetailActions orderNumber="#1" onRefund={onRefund} onSync={onSync} onReceipt={onReceipt}
      onClose={onClose} onReopen={onReopen} />);
    expect(screen.getByTestId('order-detail-actions')).toBeDefined();
    for (const [action, handler] of Object.entries({ refund: onRefund, sync: onSync, receipt: onReceipt, close: onClose, reopen: onReopen })) {
      fireEvent.click(screen.getByTestId(`order-detail-${action}`));
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it('Delete asks first and calls onDelete only on confirm', () => {
    const onDelete = vi.fn();
    render(<><OrderDetailActions orderNumber="#1042" onDelete={onDelete} /><PortalHost /></>);
    fireEvent.click(screen.getByTestId('order-detail-delete'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText('Delete order #1042')).toBeDefined();
    fireEvent.click(screen.getByTestId('order-detail-delete-dialog-cancel'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByText('Delete order #1042')).toBeNull();
    fireEvent.click(screen.getByTestId('order-detail-delete'));
    fireEvent.click(screen.getByTestId('order-detail-delete-dialog-confirm'));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('D1: Delete and Refund are 44 px with a red border and neutral labels', () => {
    render(<OrderDetailActions orderNumber="#1" onDelete={vi.fn()} onRefund={vi.fn()} />);
    for (const [action, label] of [['delete', 'Delete'], ['refund', 'Refund']]) {
      const button = renderedClasses(screen.getByTestId(`order-detail-${action}`));
      expect(button).toEqual(expect.arrayContaining(['h-11', 'border-destructive']));
      expect(button).not.toContain('bg-destructive');
      expect(findFiber(screen.getByTestId(`order-detail-${action}`), (fiber) => fiber.type === Button)?.memoizedProps?.variant).toBe('outline-destructive');
      const text = renderedClasses(screen.getByText(label));
      expect(text).toContain('text-foreground');
      expect(text).not.toContain('text-destructive');
    }
  });

  it('D2: Sync, Close, Receipt and Re-open are 44 px', () => {
    render(<OrderDetailActions orderNumber="#1" onSync={vi.fn()} onClose={vi.fn()} onReceipt={vi.fn()} onReopen={vi.fn()} />);
    for (const action of ['sync', 'close', 'receipt', 'reopen']) {
      expect(renderedClasses(screen.getByTestId(`order-detail-${action}`))).toContain('h-11');
    }
  });
});
