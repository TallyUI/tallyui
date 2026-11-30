export function chordKeycaps(chord: string, mac: boolean): string[] {
  const labels: Record<string, string> = {
    Alt: mac ? '⌥' : 'Alt', Ctrl: mac ? '⌃' : 'Ctrl', Shift: mac ? '⇧' : 'Shift', Meta: mac ? '⌘' : 'Meta',
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Slash: '/',
  };
  return chord.split('+').map(key => Object.hasOwn(labels, key) ? labels[key] : key);
}

export function isMacPlatform(): boolean {
  const mac = /Mac|iPhone|iPad|iPod/;
  return typeof navigator !== 'undefined' && (mac.test(navigator.platform) || mac.test(navigator.userAgent));
}
