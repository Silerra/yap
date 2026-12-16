import { globalShortcut } from 'electron';

import type { HotkeyConfig } from '../../shared/types';
import { hotkeyToAccelerator } from '../../shared/hotkeys';
import { isValidAccelerator } from '../../shared/shortcuts';
import {
  ALL_NATIVE_PERMISSIONS_GRANTED,
  NativeBridge,
  type ListenerStatus,
  type NativePermissions,
  type PasteRequest,
  type PasteResult,
} from './bridge';

/**
 * Linux has no native helper. The dictation key is registered as a global
 * shortcut, which Electron binds through the desktop portal on Wayland.
 *
 * The portal reports an activation, not a key release, so this bridge emits a
 * 'toggle' signal per press: the first starts recording, the next stops it.
 * Pasting stays unavailable and falls back to the clipboard, because Wayland
 * does not let an application type into another window.
 */
export class LinuxBridge extends NativeBridge {
  readonly kind = 'linux' as const;

  private accelerator: string | null = null;
  private hotkey: HotkeyConfig | null = null;
  private status: ListenerStatus = { active: false, mode: null, error: 'unsupported' };
  /**
   * Bumped whenever the binding is replaced or released. Electron 43's portal
   * path does not remove the old callback on unregister(), so a generation
   * check keeps a previous accelerator from still starting a recording.
   */
  private generation = 0;

  async start(): Promise<boolean> {
    // There is no helper process to start; listen() does the real work.
    return true;
  }

  dispose(): void {
    this.unregister();
    this.hotkey = null;
  }

  async restart(): Promise<boolean> {
    const hotkey = this.hotkey;
    this.unregister();
    if (!hotkey) return true;
    const status = await this.listen(hotkey);
    return status.active;
  }

  async listen(hotkey: HotkeyConfig): Promise<ListenerStatus> {
    this.unregister();
    this.hotkey = hotkey;

    const accelerator = hotkeyToAccelerator(hotkey);
    // A global shortcut takes its keys away from every other app. Reject lone
    // letters, Space and weak combinations here as well, even if a malformed
    // settings file or old client bypassed the recorder's validation.
    if (!accelerator || !isValidAccelerator(accelerator)) {
      return this.setListener({ active: false, mode: null, error: 'key-unsupported' });
    }

    try {
      console.log('[yap] requesting global shortcut bind:', accelerator);
      const generation = this.generation;
      const registered = globalShortcut.register(accelerator, () => {
        if (generation !== this.generation) return;
        this.emit('hotkey', { type: 'toggle' });
      });
      if (!registered) {
        console.warn('[yap] global shortcut not registered:', accelerator);
        return this.setListener({ active: false, mode: null, error: 'listener-failed' });
      }
    } catch (error) {
      console.warn('[yap] shortcut not registered:', accelerator, error instanceof Error ? error.message : error);
      return this.setListener({ active: false, mode: null, error: 'listener-failed' });
    }

    this.accelerator = accelerator;
    // Electron 43/45 return true once the bind request reaches the portal.
    // They cannot report whether the user or the compositor granted it, and
    // Electron 46's `registration-resolved` event is not available yet. The
    // optimistic status is the only signal we have; setup's try-it step shows
    // whether the key actually works.
    console.log('[yap] global shortcut bind requested:', accelerator);
    return this.setListener({ active: true, mode: 'listen-only', error: null });
  }

  getListenerStatus(): ListenerStatus {
    return this.status;
  }

  async getPermissions(): Promise<NativePermissions> {
    return ALL_NATIVE_PERMISSIONS_GRANTED;
  }

  async requestAccessibility(): Promise<NativePermissions> {
    return ALL_NATIVE_PERMISSIONS_GRANTED;
  }

  async requestInputMonitoring(): Promise<NativePermissions> {
    return ALL_NATIVE_PERMISSIONS_GRANTED;
  }

  async getFocus(): Promise<null> {
    // Wayland gives no portable way to read the focused window.
    return null;
  }

  prepareClipboard(): void {}

  async paste(_request: PasteRequest): Promise<PasteResult> {
    return { ok: false, reason: 'unavailable' };
  }

  async getFnUsage(): Promise<number | null> {
    return null;
  }

  private unregister(): void {
    // Electron 43's portal path ignores unregister(): the callback stays in
    // Chromium's command map and the binding stays reserved until the process
    // (and with it the portal session) ends. Electron 45 fixes that upstream
    // with ClearPortalCommand(). The generation bump keeps the stale callback
    // inert in the meantime.
    this.generation += 1;
    if (this.accelerator) globalShortcut.unregister(this.accelerator);
    this.accelerator = null;
  }

  private setListener(status: ListenerStatus): ListenerStatus {
    this.status = status;
    this.emit('listener', status);
    return status;
  }
}
