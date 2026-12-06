import { globalShortcut } from 'electron';

import type { HotkeyConfig } from '../../shared/types';
import { hotkeyToAccelerator } from '../../shared/hotkeys';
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
    if (!accelerator) {
      return this.setListener({ active: false, mode: null, error: 'key-unsupported' });
    }

    try {
      console.log('[yap] registering global shortcut:', accelerator);
      const registered = globalShortcut.register(accelerator, () => {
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
    console.log('[yap] global shortcut registered:', accelerator);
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
    if (this.accelerator) globalShortcut.unregister(this.accelerator);
    this.accelerator = null;
  }

  private setListener(status: ListenerStatus): ListenerStatus {
    this.status = status;
    this.emit('listener', status);
    return status;
  }
}
