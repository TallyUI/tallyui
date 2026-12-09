// Web only. Calls `onOutsidePress(downEvent)` for a press outside, judged at the pointerdown.
// Mouse and pen call it at the capture-phase pointerdown. Touch waits for the click that follows
// (v2 / Radix DismissableLayer): a scroll sends pointercancel and no click, so it never dismisses.
// The press is never stopped or prevented, so it still reaches its target.
export function listenOutsidePress(onOutsidePress: (event: PointerEvent) => void): () => void {
  let pending: PointerEvent | null = null;
  function clearPending() {
    pending = null;
    document.removeEventListener('click', onClick, true);
  }
  function onClick() {
    const event = pending;
    clearPending();
    if (event) onOutsidePress(event);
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
