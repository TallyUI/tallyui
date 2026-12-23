import { fireEvent, screen, within } from '@testing-library/react';

/** The box that shows a refund line's quantity and opens its keypad. */
export const quantityBox = (id: string) => within(screen.getByTestId(`refund-qty-${id}`)).getByRole('button');

/** Opens a line's keypad, presses − once and closes it with Done. Needs a PortalHost. */
export function minus(id: string) {
  fireEvent.click(quantityBox(id));
  fireEvent.click(screen.getByTestId('count-popover-step-down'));
  fireEvent.click(screen.getByTestId('count-popover-done'));
}

/** Opens a line's keypad, presses + once and closes it with Done. Needs a PortalHost. */
export function plus(id: string) {
  fireEvent.click(quantityBox(id));
  fireEvent.click(screen.getByTestId('count-popover-step-up'));
  fireEvent.click(screen.getByTestId('count-popover-done'));
}
