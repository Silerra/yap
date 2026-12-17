import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { IpcController } from '../../src/main/ipc';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (event: { sender: unknown }, ...args: unknown[]) => unknown>(),
}));

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/yap-test' },
  ipcMain: {
    handle: (channel: string, listener: (event: { sender: unknown }, ...args: unknown[]) => unknown) => {
      electron.handlers.set(channel, listener);
    },
    on: () => undefined,
  },
  shell: {
    openExternal: async () => undefined,
    openPath: async () => '',
    showItemInFolder: () => undefined,
  },
}));

import { registerIpcHandlers } from '../../src/main/ipc';

describe('permissions:rebindHotkey', () => {
  beforeEach(() => {
    electron.handlers.clear();
  });

  it('only allows the interactive main window to retry the shortcut binding', async () => {
    const rebindHotkey = vi.fn(async () => ({}));
    const mainWindow = { id: 'main' };
    const recorder = { id: 'overlay' };
    registerIpcHandlers({
      rebindHotkey,
      isMainWindow: (sender: unknown) => sender === mainWindow,
    } as unknown as IpcController);

    const handler = electron.handlers.get('permissions:rebindHotkey');
    expect(handler).toBeDefined();

    expect(() => handler?.({ sender: recorder })).toThrow('only available in the main window');
    expect(rebindHotkey).not.toHaveBeenCalled();

    await handler?.({ sender: mainWindow });
    expect(rebindHotkey).toHaveBeenCalledTimes(1);
  });
});
