import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { afterEach, describe, expect, it } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { DropdownMenu, DropdownMenuContent } from '../ui/dropdown-menu';
import { Text } from '../ui/text';

afterEach(cleanup);

// PortalHost renders a bare fragment, so a View with its own testID gives the portal's children one parent to inspect.
function menu(overlayTestID?: string, overlay?: boolean) {
  return render(
    <>
      <DropdownMenu defaultOpen>
        <DropdownMenuContent testID="plain-menu" overlay={overlay} overlayTestID={overlayTestID}>
          <Text>Menu body</Text>
        </DropdownMenuContent>
      </DropdownMenu>
      <View testID="host"><PortalHost /></View>
    </>,
  );
}

// The Content's node as a direct child of the portal host, walking up if its testID sits on an inner node.
function contentNode(): Element {
  const host = screen.getByTestId('host');
  let node: Element = screen.getByTestId('plain-menu');
  while (node.parentElement !== host) {
    expect(node.parentElement).not.toBeNull();
    node = node.parentElement as Element;
  }
  return node;
}

describe('DropdownMenuContent overlay (#2025)', () => {
  it('D1 renders no overlay beside the content with overlay={false}', () => {
    menu(undefined, false);
    const content = contentNode();
    expect(content.previousElementSibling).toBeNull();
    expect(content.nextElementSibling).toBeNull();
  });

  it('D2 renders the overlay right before the content in the portal host', () => {
    menu('scrim');
    const content = contentNode();
    const scrim = screen.getByTestId('scrim');
    expect(scrim.parentElement).toBe(screen.getByTestId('host'));
    expect(scrim.nextElementSibling).toBe(content);
  });

  it('D3 closes the menu on a press on the overlay', () => {
    menu('scrim');
    expect(screen.getByTestId('plain-menu')).toBeTruthy();
    fireEvent.click(screen.getByTestId('scrim'));
    expect(screen.queryByTestId('plain-menu')).toBeNull();
  });

  it('D4 the overlay is not a keyboard Tab stop', () => {
    menu('scrim');
    // Without tabIndex={-1}, react-native-web renders this Pressable with tabindex="0" even under accessible={false} (mutation s3).
    expect(screen.getByTestId('scrim').getAttribute('tabindex')).toBe('-1');
  });

  it('D5 the overlay Pressable gets focusable={false}, for Android TalkBack and hardware keyboards (#2042)', () => {
    menu('scrim');
    // react-native-web folds focusable into the tabindex D4 already pins, so the DOM cannot show it; read the props the
    // Overlay element was given instead: the outermost fiber above the node that carries the overlay's testID.
    const node = screen.getByTestId('scrim') as unknown as Record<string, unknown>;
    type Fiber = { memoizedProps?: Record<string, unknown>; return: Fiber | null };
    let fiber = node[Object.keys(node).find((key) => key.startsWith('__reactFiber$'))!] as Fiber | null;
    let overlayProps: Record<string, unknown> | undefined;
    for (; fiber; fiber = fiber.return) if (fiber.memoizedProps?.testID === 'scrim') overlayProps = fiber.memoizedProps;
    expect(overlayProps?.accessible).toBe(false);
    expect(overlayProps?.focusable).toBe(false);
  });

  it('D7 the overlay is hidden from screen readers on web', () => {
    menu('scrim');
    expect(screen.getByTestId('scrim').getAttribute('aria-hidden')).toBe('true');
  });

  it('D6 renders the overlay by default, and a press on it closes the menu (#2038)', () => {
    menu();
    const overlay = contentNode().previousElementSibling;
    expect(overlay).not.toBeNull();
    fireEvent.click(overlay as Element);
    expect(screen.queryByTestId('plain-menu')).toBeNull();
  });
});
