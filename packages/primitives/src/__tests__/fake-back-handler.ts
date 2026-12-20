import { BackHandler } from 'react-native';
import { vi } from 'vitest';

export function installFakeBackHandler() {
  const handlers: Array<() => boolean | null | undefined> = [];
  const add = vi.spyOn(BackHandler, 'addEventListener').mockImplementation((_name, handler) => {
    if (!handlers.includes(handler)) handlers.push(handler);
    return {
      remove() {
        const index = handlers.indexOf(handler);
        if (index !== -1) handlers.splice(index, 1);
      },
    };
  });
  const exit = vi.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});

  return {
    press() {
      for (let i = handlers.length - 1; i >= 0; i--) {
        if (handlers[i]?.()) return;
      }
      BackHandler.exitApp();
    },
    count: () => handlers.length,
    exits: () => exit.mock.calls.length,
    restore() {
      add.mockRestore();
      exit.mockRestore();
    },
  };
}
