import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { IpcController } from '../../src/main/ipc';
import { DEFAULT_HOTKEY_LINUX } from '../../src/shared/hotkeys';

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

describe('main-window IPC', () => {
  const mainWindow = { id: 'main' };
  const recorder = { id: 'overlay' };
  const isMainWindow = (sender: unknown) => sender === mainWindow;

  beforeEach(() => {
    electron.handlers.clear();
  });

  it('only allows the interactive main window to retry the shortcut binding', async () => {
    const rebindHotkey = vi.fn(async () => ({}));
    registerIpcHandlers({ rebindHotkey, isMainWindow } as unknown as IpcController);

    const handler = electron.handlers.get('permissions:rebindHotkey');
    expect(handler).toBeDefined();

    expect(() => handler?.({ sender: recorder })).toThrow('only available in the main window');
    expect(rebindHotkey).not.toHaveBeenCalled();

    await handler?.({ sender: mainWindow });
    expect(rebindHotkey).toHaveBeenCalledTimes(1);
  });

  it('only allows the main window to change settings', async () => {
    const updateSettings = vi.fn(async () => ({}));
    registerIpcHandlers({ updateSettings, isMainWindow } as unknown as IpcController);
    const handler = electron.handlers.get('settings:update')!;
    const hotkeyUpdate = { hotkey: DEFAULT_HOTKEY_LINUX };

    expect(() => handler({ sender: recorder }, hotkeyUpdate)).toThrow('from the main window');
    expect(updateSettings).not.toHaveBeenCalled();

    await handler({ sender: mainWindow }, hotkeyUpdate);
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith(hotkeyUpdate);
  });

  it('only allows the main window to redeliver History text', async () => {
    const pasteHistoryEntry = vi.fn(async () => undefined);
    registerIpcHandlers({ pasteHistoryEntry, isMainWindow } as unknown as IpcController);
    const handler = electron.handlers.get('history:paste')!;

    await expect(handler({ sender: recorder }, 'entry-id', 'raw')).rejects.toThrow('in the main window');
    expect(pasteHistoryEntry).not.toHaveBeenCalled();

    await handler({ sender: mainWindow }, 'entry-id', 'raw');
    expect(pasteHistoryEntry).toHaveBeenCalledExactlyOnceWith('entry-id', 'raw');
  });
});
