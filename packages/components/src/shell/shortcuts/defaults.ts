import type { ShortcutDefinition } from './chords';

// Source: WCPOS v2 extensions/hotkeys.
export const DEFAULT_SHORTCUTS: readonly ShortcutDefinition[] = [
  { id: 'sale.search', label: 'Search products', chord: 'Alt+F' },
  { id: 'sale.checkout', label: 'Checkout', chord: 'Alt+P' },
  { id: 'cart.new', label: 'New cart', chord: 'Alt+N' },
  { id: 'cart.prev', label: 'Previous cart', chord: 'Alt+ArrowLeft' },
  { id: 'cart.next', label: 'Next cart', chord: 'Alt+ArrowRight' },
  { id: 'cart.discount', label: 'Add discount', chord: 'Alt+D' },
  { id: 'cart.void', label: 'Void order', chord: 'Alt+V' },
  { id: 'shortcuts.help', label: 'Keyboard shortcuts', chord: 'Alt+Slash' },
];
