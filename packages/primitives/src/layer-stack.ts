// Shared stack of open dismissable layers (Dialog and Popover content) on web.
// Only the top layer reacts to Escape or an outside press, so one Escape closes
// one layer. Transient layers (Tooltip, HoverCard) take Escape when top but are
// skipped for outside presses and the focus trap. A layer may name its parent layer (the nearest enclosing one in the
// React tree). Effects run child-first, so a child that mounts in the same commit
// as its parent is pushed first; a push therefore goes just before the first
// layer already in the stack that descends from it, and otherwise on top.
const layers: string[] = [];
const parents = new Map<string, string>();
const transientLayers = new Set<string>();

function descendsFrom(layer: string, ancestor: string): boolean {
  let current = parents.get(layer);
  while (current !== undefined) {
    if (current === ancestor) return true;
    current = parents.get(current);
  }
  return false;
}

function pushLayer(id: string, parent?: string, transient = false): void {
  if (parent !== undefined) parents.set(id, parent);
  if (transient) transientLayers.add(id);
  const index = layers.findIndex((layer) => descendsFrom(layer, id));
  if (index === -1) layers.push(id);
  else layers.splice(index, 0, id);
}

function removeLayer(id: string): void {
  const index = layers.indexOf(id);
  if (index !== -1) layers.splice(index, 1);
  parents.delete(id);
  transientLayers.delete(id);
}

function isTopLayer(id: string): boolean {
  return layers[layers.length - 1] === id;
}

function isTopPressLayer(id: string): boolean {
  for (let i = layers.length - 1; i >= 0; i--) {
    if (!transientLayers.has(layers[i])) return layers[i] === id;
  }
  return false;
}

export { isTopLayer, isTopPressLayer, pushLayer, removeLayer };
