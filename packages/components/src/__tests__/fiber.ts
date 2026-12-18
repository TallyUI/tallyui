/** The React fiber fields used by component tests. */
export type Fiber = {
  type: unknown;
  memoizedProps: Record<string, unknown> | null;
  stateNode: unknown;
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
};

/** The committed fibers from the node's host fiber up to the HostRoot, nearest first. */
export function fiberPath(node: Element): Fiber[] {
  const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'));
  const mounted = key && (node as unknown as Record<string, Fiber>)[key];
  if (!mounted) throw new Error('fiberPath: node has no React fiber');
  let top = mounted;
  while (top.return) top = top.return;
  const root = (top.stateNode as { current: Fiber }).current;

  const path: Fiber[] = [];
  function visit(fiber: Fiber): boolean {
    if (fiber.stateNode === node) {
      path.push(fiber);
      return true;
    }
    for (let child = fiber.child; child; child = child.sibling) {
      if (visit(child)) {
        path.push(fiber);
        return true;
      }
    }
    return false;
  }
  if (!visit(root)) throw new Error('fiberPath: node is not in the committed tree');
  return path;
}

/** The first fiber of fiberPath(node) that matches, or undefined. */
export function findFiber(node: Element, match: (fiber: Fiber) => boolean): Fiber | undefined {
  return fiberPath(node).find(match);
}

/** The nearest defined value of `prop`, skipping host fibers when skipHost is true. */
export function renderedProp(node: Element, prop: string, options?: { skipHost?: boolean }): unknown {
  const fiber = findFiber(node, (fiber) =>
    (!options?.skipHost || typeof fiber.type !== 'string') && fiber.memoizedProps?.[prop] !== undefined);
  return fiber?.memoizedProps?.[prop];
}

/** The nearest defined className on a non-host fiber. */
export function renderedClassName(node: Element): string | undefined {
  return renderedProp(node, 'className', { skipHost: true }) as string | undefined;
}

/** The rendered className split on whitespace. */
export function renderedClasses(node: Element): string[] {
  return (renderedClassName(node) ?? '').split(/\s+/);
}

/** The nearest non-host fiber's className, or ''. */
export function ownClassName(node: Element): string {
  const fiber = findFiber(node, (fiber) => typeof fiber.type !== 'string');
  return (fiber?.memoizedProps?.className ?? '') as string;
}
