import { BackHandler } from 'react-native';
import { isTopLayer, pushLayer, removeLayer } from '../layer-stack';

// Android only: the top layer consumes back even when it refuses dismissal.
// Other layers return false so React Native tries the next listener.
export function listenBackDismiss(
  id: string,
  parent: string | undefined,
  dismiss: (event: KeyboardEvent) => void
): () => void {
  pushLayer(id, parent);
  const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
    if (!isTopLayer(id)) return false;
    // A back press carries only key, defaultPrevented and preventDefault().
    const event = {
      key: 'Escape',
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    dismiss(event as KeyboardEvent);
    return true;
  });
  return () => {
    subscription.remove();
    removeLayer(id);
  };
}
