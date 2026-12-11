import { Children, isValidElement } from 'react';
import type { ComponentProps, JSX, ReactElement, ReactNode } from 'react';

function textContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textContent).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textContent(node.props.children);
  return '';
}

function childElements(children: ReactNode, tag: string) {
  return Children.toArray(children).filter(
    (node): node is ReactElement<{ children?: ReactNode }> => isValidElement(node) && node.type === tag,
  );
}

// Regions are landmarks, so each gets a name; header text tells most tables apart, but tables with the
// same header row on one page still share a name (axe landmark-unique, best-practice; heading-based names are a follow-up).
function tableLabel(children: ReactNode): string {
  const [head] = childElements(children, 'thead');
  const [row] = childElements(head?.props.children, 'tr');
  const headers = childElements(row?.props.children, 'th').map(cell => textContent(cell).trim()).filter(Boolean);
  return headers.length ? `Table: ${headers.join(', ')}` : 'Table';
}

// Replace fumadocs-ui 16.6.5's MDX table to make the sideways scroller keyboard reachable (axe scrollable-region-focusable), with the same classes.
export function DocsTable(props: ComponentProps<'table'>): JSX.Element {
  return (
    <div
      className="relative overflow-auto prose-no-margin my-6"
      tabIndex={0}
      role="region"
      aria-label={tableLabel(props.children)}
    >
      <table {...props} />
    </div>
  );
}
