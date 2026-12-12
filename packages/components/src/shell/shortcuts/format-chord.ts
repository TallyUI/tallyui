export type KeycapNames = { Alt: string; Ctrl: string; Shift: string; Meta: string };

export function chordKeycaps(chord: string, mac: boolean, names: KeycapNames = { Alt: 'Alt', Ctrl: 'Ctrl', Shift: 'Shift', Meta: 'Meta' }): string[] {
  const labels: Record<string, string> = {
    Alt: mac ? '⌥' : names.Alt, Ctrl: mac ? '⌃' : names.Ctrl, Shift: mac ? '⇧' : names.Shift, Meta: mac ? '⌘' : names.Meta,
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Slash: '/',
  };
  return chord.split('+').map(key => Object.hasOwn(labels, key) ? labels[key] : key);
}

export function isMacPlatform(): boolean {
  const mac = /Mac|iPhone|iPad|iPod/;
  return typeof navigator !== 'undefined' && (mac.test(navigator.platform) || mac.test(navigator.userAgent));
}
