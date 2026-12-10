// Shared stack of open dismissable layers (Dialog and Popover content) on web.
// Only the top layer reacts to Escape or an outside press, so one Escape closes
// one layer. A layer may name its parent layer (the nearest enclosing one in the
// React tree). Effects run child-first, so a child that mounts in the same commit
// as its parent is pushed first; a push therefore goes just before the first
// layer already in the stack that descends from it, and otherwise on top.
const layers: string[] = [];
const parents = new Map<string, string>();

function descendsFrom(layer: string, ancestor: string): boolean {
  let current = parents.get(layer);
  while (current !== undefined) {
    if (current === ancestor) return true;
    current = parents.get(current);
  }
  return false;
}

function pushLayer(id: string, parent?: string): void {
  if (parent !== undefined) parents.set(id, parent);
  const index = layers.findIndex((layer) => descendsFrom(layer, id));
  if (index === -1) layers.push(id);
  else layers.splice(index, 0, id);
}

function removeLayer(id: string): void {
  const index = layers.indexOf(id);
  if (index !== -1) layers.splice(index, 1);
  parents.delete(id);
}

function isTopLayer(id: string): boolean {
  return layers[layers.length - 1] === id;
}

export { isTopLayer, pushLayer, removeLayer };
