import { globalShortcut } from 'electron';

import type { ShortcutState } from '../shared/types';

let registered: string | null = null;
/**
 * Electron 43's Wayland portal path keeps the old callback after unregister().
 * A generation check makes a retired copy-last shortcut inert, so it cannot
 * write the newest transcript to the clipboard after the user turned it off.
 */
let generation = 0;

/**
 * Registers the shortcut that copies the last dictation, replacing the one
 * before. A system-wide shortcut through the OS hotkey API: it needs no
 * permission, and the keys never reach the app in front.
 */
export function applyCopyLastShortcut(accelerator: string, onPress: (isCurrent: () => boolean) => void): ShortcutState {
  const current = ++generation;
  if (registered) {
    globalShortcut.unregister(registered);
    registered = null;
  }
  if (!accelerator) return 'off';
  const isCurrent = () => current === generation;

  try {
    if (
      globalShortcut.register(accelerator, () => {
        if (isCurrent()) onPress(isCurrent);
      })
    ) {
      registered = accelerator;
      return 'active';
    }
  } catch (error) {
    console.warn('[yap] shortcut not registered:', accelerator, error instanceof Error ? error.message : error);
  }
  // Another app holds it, or the system reserves it.
  return 'taken';
}

export function releaseShortcuts(): void {
  generation += 1;
  registered = null;
  globalShortcut.unregisterAll();
}
