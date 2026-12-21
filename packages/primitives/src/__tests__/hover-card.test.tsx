import { act, render, screen, fireEvent } from '@testing-library/react';
import { Dimensions } from 'react-native';
import { describe, it, expect, vi } from 'vitest';
import * as Dialog from '../dialog';
import * as HoverCard from '../hover-card';
import { PortalHost } from '../portal';

describe('HoverCard', () => {
  const renderHoverCard = (props = {}) =>
    render(
      <div>
        <PortalHost />
        <HoverCard.Root {...props}>
          <HoverCard.Trigger testID="trigger">Hover me</HoverCard.Trigger>
          <HoverCard.Portal>
            <HoverCard.Overlay testID="overlay" />
            <HoverCard.Content testID="content">Card content</HoverCard.Content>
          </HoverCard.Portal>
        </HoverCard.Root>
      </div>
    );

  it('re-measures the trigger on a window size change while open, and stops listening on close', ({ onTestFinished }) => {
    const remove = vi.fn();
    let change!: () => void;
    const listener = vi.spyOn(Dimensions, 'addEventListener').mockImplementation((_type, handler) => {
      change = () => handler({ window: Dimensions.get('window'), screen: Dimensions.get('screen') });
      return { remove } as unknown as ReturnType<typeof Dimensions.addEventListener>;
    });
    onTestFinished(() => listener.mockRestore());

    renderHoverCard();
    const trigger = screen.getByTestId('trigger');
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measureInWindow });
    fireEvent.click(trigger);
    expect(screen.getByTestId('content')).toBeTruthy();
    const before = measureInWindow.mock.calls.length;

    act(change);
    expect(measureInWindow.mock.calls.length).toBeGreaterThan(before);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(remove).toHaveBeenCalled();
  });

  it('trigger opens hover card', () => {
    renderHoverCard();
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('HE1: Escape closes an open hover card', () => {
    renderHoverCard({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('HE2: Escape over a hover card in an open Dialog closes the hover card first, then the Dialog', () => {
    render(
      <>
        <PortalHost />
        <Dialog.Root defaultOpen>
          <Dialog.Portal>
            <Dialog.Content testID="dialog-content">
              <HoverCard.Root>
                <HoverCard.Trigger testID="trigger">Open</HoverCard.Trigger>
                <HoverCard.Portal>
                  <HoverCard.Content testID="content">Card content</HoverCard.Content>
                </HoverCard.Portal>
              </HoverCard.Root>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
    fireEvent.click(screen.getByTestId('trigger'));
    expect(screen.getByTestId('content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('content')).toBeNull();
    expect(screen.getByTestId('dialog-content')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('dialog-content')).toBeNull();
  });

  it('HE3: onEscapeKeyDown runs on Escape, and preventDefault keeps the hover card open', () => {
    const spy = vi.fn((event: KeyboardEvent) => event.preventDefault());
    render(
      <>
        <PortalHost />
        <HoverCard.Root defaultOpen>
          <HoverCard.Portal>
            <HoverCard.Content testID="content" onEscapeKeyDown={spy} />
          </HoverCard.Portal>
        </HoverCard.Root>
      </>
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('content rendered when open', () => {
    renderHoverCard({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('content not rendered when closed', () => {
    renderHoverCard();
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('supports controlled mode', () => {
    const onOpenChange = vi.fn();
    renderHoverCard({ open: false, onOpenChange });
    fireEvent.click(screen.getByTestId('trigger'));
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('supports uncontrolled with defaultOpen', () => {
    renderHoverCard({ defaultOpen: true });
    expect(screen.getByTestId('content')).toBeTruthy();
  });

  it('trigger has button role', () => {
    renderHoverCard();
    expect(screen.getByTestId('trigger').getAttribute('role')).toBe('button');
  });

  it('asChild works on trigger', () => {
    render(
      <div>
        <PortalHost />
        <HoverCard.Root>
          <HoverCard.Trigger asChild>
            <div data-testid="custom-trigger">Custom</div>
          </HoverCard.Trigger>
          <HoverCard.Portal>
            <HoverCard.Content testID="content">Card content</HoverCard.Content>
          </HoverCard.Portal>
        </HoverCard.Root>
      </div>
    );
    const trigger = screen.getByTestId('custom-trigger');
    expect(trigger.getAttribute('role')).toBe('button');
  });

  it('overlay closes on click', () => {
    renderHoverCard({ defaultOpen: true });
    fireEvent.click(screen.getByTestId('overlay'));
    expect(screen.queryByTestId('content')).toBeNull();
  });

  it('on web measures the trigger with measureInWindow, not measure', () => {
    renderHoverCard();
    const trigger = screen.getByTestId('trigger');
    const measure = vi.fn();
    const measureInWindow = vi.fn();
    Object.assign(trigger, { measure, measureInWindow });
    fireEvent.click(trigger);
    expect(measureInWindow).toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });
});
