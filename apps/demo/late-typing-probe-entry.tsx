/** Throwaway: the native build's only screen (`ENTRY_FILE` in probe-late-typing.yml), so no other demo screen has to run on a device. */
import './global.css';
import { registerRootComponent } from 'expo';
import LateTypingProbe from './app/pos/late-typing-probe';

registerRootComponent(LateTypingProbe);
