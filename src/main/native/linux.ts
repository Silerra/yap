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

/** How long a fresh portal bind waits for its first activation before asking the user to retry. */
export const LINUX_VERIFY_TIMEOUT_MS = 12_000;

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
  private verified = false;
  private verifyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly verifyTimeoutMs = LINUX_VERIFY_TIMEOUT_MS) {
    super();
  }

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
    return this.bind(hotkey, false);
  }

  /**
   * Asks the portal for a fresh binding even when the accelerator did not
   * change, so a failed or unverified shortcut can be retried.
   */
  async rebind(hotkey: HotkeyConfig): Promise<ListenerStatus> {
    return this.bind(hotkey, true);
  }

  private async bind(hotkey: HotkeyConfig, force: boolean): Promise<ListenerStatus> {
    const accelerator = hotkeyToAccelerator(hotkey);
    // A global shortcut takes its keys away from every other app. Reject lone
    // letters, Space and weak combinations here as well, even if a malformed
    // settings file or old client bypassed the recorder's validation.
    if (!accelerator || !isValidAccelerator(accelerator)) {
      // Keep the previous working binding intact and keep reporting it as
      // active; only add why the new key was refused.
      this.clearVerifyTimer();
      return this.setListener({
        active: this.status.active,
        mode: this.status.mode,
        error: 'key-unsupported',
        verified: this.verified,
      });
    }

    const previousAccelerator = this.accelerator;
    const previousHotkey = this.hotkey;
    const previousVerified = this.verified;
    const sameAccelerator = previousAccelerator === accelerator;

    if (!force && sameAccelerator && (this.status.active || this.status.error === 'unverified')) {
      // The portal already has this bind; do not disturb it.
      return this.status;
    }

    let generation: number;
    if (previousAccelerator && (!sameAccelerator || force || !this.status.active)) {
      if (!sameAccelerator) {
        // Register the replacement before dropping the old one. A synchronous
        // failure then leaves the last working shortcut in place.
        generation = this.generation + 1;
        if (!this.tryRegister(accelerator, generation)) {
          // Keep the previous binding and its verification state. The caller
          // sees the failure, but the bridge keeps reporting the shortcut
          // that still works instead of letting the old callback verify the
          // replacement. Retire the old pending timer so it cannot overwrite
          // the failure; an activation still verifies the retained binding.
          this.clearVerifyTimer();
          return this.setListener({
            active: this.status.active,
            mode: this.status.mode,
            error: 'listener-failed',
            verified: this.verified,
          });
        }
        this.clearVerifyTimer();
        this.generation = generation;
        this.accelerator = accelerator;
        this.hotkey = hotkey;
        this.verified = false;
        globalShortcut.unregister(previousAccelerator);
        return this.waitForActivation(accelerator, generation);
      }

      // Same accelerator needs a fresh portal request: release it first, then
      // restore it if the replacement fails synchronously.
      this.generation += 1;
      this.clearVerifyTimer();
      globalShortcut.unregister(previousAccelerator);
      this.accelerator = null;
      generation = this.generation + 1;
      if (!this.tryRegister(accelerator, generation)) {
        const restoreGeneration = this.generation + 1;
        if (this.tryRegister(previousAccelerator, restoreGeneration)) {
          this.generation = restoreGeneration;
          this.accelerator = previousAccelerator;
          this.hotkey = previousHotkey;
          this.verified = previousVerified;
          return previousVerified
            ? this.setListener({ active: true, mode: 'listen-only', error: null, verified: true })
            : this.waitForActivation(previousAccelerator, restoreGeneration);
        }
        return this.setListener({ active: false, mode: null, error: 'listener-failed', verified: false });
      }
      this.generation = generation;
      this.accelerator = accelerator;
      this.hotkey = hotkey;
      this.verified = false;
      return this.waitForActivation(accelerator, generation);
    }

    generation = this.generation + 1;
    if (!this.tryRegister(accelerator, generation)) {
      return this.setListener({ active: false, mode: null, error: 'listener-failed', verified: false });
    }
    this.clearVerifyTimer();
    this.generation = generation;
    this.accelerator = accelerator;
    this.hotkey = hotkey;
    this.verified = false;
    return this.waitForActivation(accelerator, generation);
  }

  private tryRegister(accelerator: string, generation: number): boolean {
    try {
      console.log('[yap] requesting global shortcut bind:', accelerator);
      const registered = globalShortcut.register(accelerator, () => {
        if (generation !== this.generation) return;
        if (!this.verified) {
          this.verified = true;
          this.clearVerifyTimer();
          this.setListener({ active: true, mode: 'listen-only', error: null, verified: true });
        }
        this.emit('hotkey', { type: 'toggle' });
      });
      if (!registered) {
        console.warn('[yap] global shortcut not registered:', accelerator);
        return false;
      }
      return true;
    } catch (error) {
      console.warn('[yap] shortcut not registered:', accelerator, error instanceof Error ? error.message : error);
      return false;
    }
  }

  /**
   * Electron 43/45 return true once the bind request reaches the portal. They
   * cannot report whether the user or the compositor granted it, and Electron
   * 46's `registration-resolved` event is not available yet, so the binding
   * stays unverified until the shortcut actually fires once.
   */
  private waitForActivation(accelerator: string, generation: number): ListenerStatus {
    console.log('[yap] global shortcut bind requested:', accelerator);
    this.clearVerifyTimer();
    this.verifyTimer = setTimeout(() => {
      this.verifyTimer = null;
      if (generation !== this.generation || this.verified) return;
      console.warn('[yap] global shortcut not verified:', accelerator);
      this.setListener({ active: true, mode: 'listen-only', error: 'unverified', verified: false });
    }, this.verifyTimeoutMs);
    (this.verifyTimer as { unref?: () => void }).unref?.();
    return this.setListener({ active: true, mode: 'listen-only', error: null, verified: false });
  }

  private clearVerifyTimer(): void {
    if (this.verifyTimer) {
      clearTimeout(this.verifyTimer);
      this.verifyTimer = null;
    }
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
    this.clearVerifyTimer();
    this.verified = false;
    if (this.accelerator) globalShortcut.unregister(this.accelerator);
    this.accelerator = null;
  }

  private setListener(status: ListenerStatus): ListenerStatus {
    this.status = status;
    this.emit('listener', status);
    return status;
  }
}
