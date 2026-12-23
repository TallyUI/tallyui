import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortalHost } from '@tallyui/primitives';
import { ContextMenu, ContextMenuContent } from '../ui/context-menu';
import { Select, SelectContent } from '../ui/select';
import { Text } from '../ui/text';

// A phone opens these menus as a bottom sheet (phone-sheet.test.tsx); this file is about the anchored panel.
vi.mock('react-native', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-native')>(),
  useWindowDimensions: () => ({ width: 1280, height: 800, scale: 1, fontScale: 1 }),
}));

afterEach(cleanup);

// The #2068 rows D1/D6 (dropdown-menu.test.tsx), repeated for Select and ContextMenu (#2071).
// PortalHost renders a bare fragment, so a View with its own testID gives the portal's children one parent to inspect.
function select(overlay?: boolean, overlayTestID?: string) {
  return render(
    <>
      <Select defaultOpen>
        <SelectContent testID="plain-menu" overlay={overlay} overlayTestID={overlayTestID}>
          <Text>Menu body</Text>
        </SelectContent>
      </Select>
      <View testID="host"><PortalHost /></View>
    </>,
  );
}

function contextMenu(overlay?: boolean, overlayTestID?: string) {
  return render(
    <>
      <ContextMenu defaultOpen>
        <ContextMenuContent testID="plain-menu" overlay={overlay} overlayTestID={overlayTestID}>
          <Text>Menu body</Text>
        </ContextMenuContent>
      </ContextMenu>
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

describe.each([
  ['SelectContent', select],
  ['ContextMenuContent', contextMenu],
])('%s overlay (#2071)', (_name, show) => {
  it('(a) renders the overlay by default, right before the content in the portal host', () => {
    show(undefined, 'scrim');
    const scrim = screen.getByTestId('scrim');
    expect(scrim.parentElement).toBe(screen.getByTestId('host'));
    expect(scrim.nextElementSibling).toBe(contentNode());
    expect(scrim.getAttribute('tabindex')).toBe('-1');
    expect(scrim.getAttribute('aria-hidden')).toBe('true');
  });

  it('(b) a press on the overlay closes the menu', () => {
    show();
    const overlay = contentNode().previousElementSibling;
    expect(overlay).not.toBeNull();
    fireEvent.click(overlay as Element);
    expect(screen.queryByTestId('plain-menu')).toBeNull();
  });

  it('(c) overlay={false} renders no overlay beside the content', () => {
    show(false);
    const content = contentNode();
    expect(content.previousElementSibling).toBeNull();
    expect(content.nextElementSibling).toBeNull();
  });
});
