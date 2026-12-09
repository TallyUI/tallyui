// Web only. Calls `onOutsidePress(downEvent)` for a press outside. Mouse and pen are judged at the
// capture-phase pointerdown. Touch is judged at the click that follows, on the pointerdown's target
// (v2 / Radix DismissableLayer): a scroll sends pointercancel and no click, so it never dismisses.
// The press is never stopped or prevented, so it still reaches its target.
export function listenOutsidePress(onOutsidePress: (event: PointerEvent) => void): () => void {
  let pending: PointerEvent | null = null;
  function clearPending() {
    pending = null;
    document.removeEventListener('click', onClick, true);
  }
  function onClick(event: MouseEvent) {
    // A click with detail 0 comes from the keyboard or from `el.click()`, not from the touch.
    if (event.detail === 0) return;
    const down = pending;
    clearPending();
    if (down) onOutsidePress(down);
  }
  function onPointerDown(event: PointerEvent) {
    clearPending();
    if (event.pointerType !== 'touch') return onOutsidePress(event);
    pending = event;
    document.addEventListener('click', onClick, true);
  }
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('pointercancel', clearPending, true);
  return () => {
    clearPending();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointercancel', clearPending, true);
  };
}
