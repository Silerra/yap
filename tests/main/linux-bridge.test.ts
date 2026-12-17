import { globalShortcut } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LinuxBridge } from '../../src/main/native/linux';
import { DEFAULT_HOTKEY_LINUX, FN_HOTKEY, MODIFIER_FLAGS, RIGHT_ALT_HOTKEY } from '../../src/shared/hotkeys';
import type { HotkeySignal, ListenerStatus } from '../../src/main/native/bridge';

const shortcuts = globalShortcut as typeof globalShortcut & {
  __trigger: (accelerator: string) => void;
  __registered: () => string[];
  __failRegistration: (fail: boolean) => void;
  __leakUnregister: (leak: boolean) => void;
  __reset: () => void;
};

function collectSignals(bridge: LinuxBridge): HotkeySignal[] {
  const signals: HotkeySignal[] = [];
  bridge.on('hotkey', (signal) => signals.push(signal));
  return signals;
}

beforeEach(() => {
  shortcuts.__reset();
});

describe('LinuxBridge', () => {
  it('registers the default combination and reports it as active', async () => {
    const bridge = new LinuxBridge();
    const status = await bridge.listen(DEFAULT_HOTKEY_LINUX);

    expect(status).toEqual({ active: true, mode: 'listen-only', error: null, verified: false });
    expect(bridge.getListenerStatus()).toEqual(status);
    expect(shortcuts.__registered()).toEqual(['Control+Alt+Space']);
  });

  it('emits one toggle signal per activation', async () => {
    const bridge = new LinuxBridge();
    const signals = collectSignals(bridge);
    await bridge.listen(DEFAULT_HOTKEY_LINUX);

    shortcuts.__trigger('Control+Alt+Space');
    shortcuts.__trigger('Control+Alt+Space');

    expect(signals).toEqual([{ type: 'toggle' }, { type: 'toggle' }]);
  });

  it('stays unverified until the portal reports an activation', async () => {
    const bridge = new LinuxBridge();
    const updates: ListenerStatus[] = [];
    bridge.on('listener', (status) => updates.push(status));

    const status = await bridge.listen(DEFAULT_HOTKEY_LINUX);
    expect(status).toMatchObject({ active: true, error: null, verified: false });

    shortcuts.__trigger('Control+Alt+Space');
    expect(bridge.getListenerStatus()).toMatchObject({ active: true, error: null, verified: true });
    expect(updates.at(-1)).toMatchObject({ active: true, error: null, verified: true });
  });

  it('asks for a retry when no activation arrives during the verification window', async () => {
    vi.useFakeTimers();
    try {
      const bridge = new LinuxBridge(1_000);
      const updates: ListenerStatus[] = [];
      bridge.on('listener', (status) => updates.push(status));
      await bridge.listen(DEFAULT_HOTKEY_LINUX);

      vi.advanceTimersByTime(1_000);

      expect(bridge.getListenerStatus()).toEqual({
        active: true,
        mode: 'listen-only',
        error: 'unverified',
        verified: false,
      });
      expect(updates.at(-1)?.error).toBe('unverified');
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the verification timeout once the shortcut fires', async () => {
    vi.useFakeTimers();
    try {
      const bridge = new LinuxBridge(1_000);
      await bridge.listen(DEFAULT_HOTKEY_LINUX);
      shortcuts.__trigger('Control+Alt+Space');

      vi.advanceTimersByTime(1_000);

      expect(bridge.getListenerStatus()).toEqual({
        active: true,
        mode: 'listen-only',
        error: null,
        verified: true,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('replaces the previous accelerator when the key changes', async () => {
    const bridge = new LinuxBridge();
    await bridge.listen(DEFAULT_HOTKEY_LINUX);
    await bridge.listen({ keyCode: 40, modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.option, label: 'Ctrl+Alt+K' });

    expect(shortcuts.__registered()).toEqual(['Control+Alt+K']);
  });

  it('ignores activations from a binding Electron could not unbind', async () => {
    const bridge = new LinuxBridge();
    const signals = collectSignals(bridge);
    await bridge.listen(DEFAULT_HOTKEY_LINUX);

    // Electron 43 keeps portal callbacks on unregister(); the old key must not
    // keep starting recordings after the user picks a new one.
    shortcuts.__leakUnregister(true);
    await bridge.listen({ keyCode: 40, modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.option, label: 'Ctrl+Alt+K' });

    shortcuts.__trigger('Control+Alt+Space');
    expect(signals).toEqual([]);

    shortcuts.__trigger('Control+Alt+K');
    expect(signals).toEqual([{ type: 'toggle' }]);
  });

  it('rejects a lone modifier, which a global shortcut cannot bind', async () => {
    const bridge = new LinuxBridge();
    const status = await bridge.listen(FN_HOTKEY);

    expect(status).toEqual({ active: false, mode: null, error: 'key-unsupported', verified: false });
    expect(shortcuts.__registered()).toEqual([]);
  });

  it('rejects bare keys and weak combinations that would swallow typing', async () => {
    for (const candidate of [
      { keyCode: 0, modifiers: 0, label: 'A' },
      { keyCode: 49, modifiers: 0, label: 'Space' },
      { keyCode: 40, modifiers: MODIFIER_FLAGS.control, label: 'Ctrl+K' },
      { keyCode: 40, modifiers: MODIFIER_FLAGS.option | MODIFIER_FLAGS.shift, label: 'Alt+Shift+K' },
    ]) {
      const bridge = new LinuxBridge();
      const status = await bridge.listen(candidate);
      expect(status, candidate.label).toEqual({ active: false, mode: null, error: 'key-unsupported', verified: false });
      expect(shortcuts.__registered(), candidate.label).toEqual([]);
    }
  });

  it('accepts safe combinations and standalone function keys', async () => {
    for (const [hotkey, accelerator] of [
      [{ keyCode: 40, modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.shift, label: 'Ctrl+Shift+K' }, 'Control+Shift+K'],
      [{ keyCode: 40, modifiers: MODIFIER_FLAGS.command | MODIFIER_FLAGS.shift, label: 'Shift+Win+K' }, 'Shift+Super+K'],
      [{ keyCode: 105, modifiers: 0, label: 'F13' }, 'F13'],
    ] as const) {
      shortcuts.__reset();
      const bridge = new LinuxBridge();
      const status = await bridge.listen(hotkey);
      expect(status, accelerator).toEqual({ active: true, mode: 'listen-only', error: null, verified: false });
      expect(shortcuts.__registered(), accelerator).toEqual([accelerator]);
    }
  });

  it('reports a failed registration instead of pretending it works', async () => {
    shortcuts.__failRegistration(true);
    const bridge = new LinuxBridge();
    const status = await bridge.listen(DEFAULT_HOTKEY_LINUX);

    expect(status).toEqual({ active: false, mode: null, error: 'listener-failed', verified: false });
    expect(bridge.getListenerStatus().active).toBe(false);
  });

  it('keeps the last working shortcut when a replacement fails synchronously', async () => {
    const bridge = new LinuxBridge();
    const signals = collectSignals(bridge);
    await bridge.listen(DEFAULT_HOTKEY_LINUX);

    shortcuts.__failRegistration(true);
    const failed = await bridge.listen({
      keyCode: 40,
      modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.option,
      label: 'Ctrl+Alt+K',
    });

    // The previous shortcut stays bound, so the bridge keeps reporting it as
    // active and only flags the failed replacement.
    expect(failed).toEqual({ active: true, mode: 'listen-only', error: 'listener-failed', verified: false });
    expect(bridge.getListenerStatus()).toEqual({
      active: true,
      mode: 'listen-only',
      error: 'listener-failed',
      verified: false,
    });
    expect(shortcuts.__registered()).toEqual(['Control+Alt+Space']);
    shortcuts.__trigger('Control+Alt+Space');
    expect(signals).toEqual([{ type: 'toggle' }]);

    shortcuts.__failRegistration(false);
    const retried = await bridge.rebind({
      keyCode: 40,
      modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.option,
      label: 'Ctrl+Alt+K',
    });
    expect(retried).toEqual({ active: true, mode: 'listen-only', error: null, verified: false });
    expect(shortcuts.__registered()).toEqual(['Control+Alt+K']);
    shortcuts.__trigger('Control+Alt+Space');
    shortcuts.__trigger('Control+Alt+K');
    expect(signals).toEqual([{ type: 'toggle' }, { type: 'toggle' }]);
  });

  it('keeps the old shortcut when a replacement is refused as unsafe', async () => {
    const bridge = new LinuxBridge();
    const signals = collectSignals(bridge);
    await bridge.listen(DEFAULT_HOTKEY_LINUX);

    const status = await bridge.listen({ keyCode: 0, modifiers: 0, label: 'A' });

    expect(status).toEqual({ active: true, mode: 'listen-only', error: 'key-unsupported', verified: false });
    expect(shortcuts.__registered()).toEqual(['Control+Alt+Space']);
    shortcuts.__trigger('Control+Alt+Space');
    expect(signals).toEqual([{ type: 'toggle' }]);
  });

  it('rebinds the same shortcut for a retry after an unverified binding', async () => {
    vi.useFakeTimers();
    try {
      const bridge = new LinuxBridge(1_000);
      await bridge.listen(DEFAULT_HOTKEY_LINUX);
      vi.advanceTimersByTime(1_000);
      expect(bridge.getListenerStatus().error).toBe('unverified');

      const retried = await bridge.rebind(DEFAULT_HOTKEY_LINUX);
      expect(retried).toEqual({ active: true, mode: 'listen-only', error: null, verified: false });
      expect(shortcuts.__registered()).toEqual(['Control+Alt+Space']);

      shortcuts.__trigger('Control+Alt+Space');
      expect(bridge.getListenerStatus()).toMatchObject({ verified: true, error: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let the retained timer overwrite a failed replacement', async () => {
    vi.useFakeTimers();
    try {
      const bridge = new LinuxBridge(1_000);
      await bridge.listen(DEFAULT_HOTKEY_LINUX);
      shortcuts.__failRegistration(true);
      const failed = await bridge.listen({
        keyCode: 40,
        modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.option,
        label: 'Ctrl+Alt+K',
      });
      expect(failed.error).toBe('listener-failed');

      vi.advanceTimersByTime(5_000);
      expect(bridge.getListenerStatus()).toMatchObject({
        active: true,
        error: 'listener-failed',
        verified: false,
      });
      shortcuts.__trigger('Control+Alt+Space');
      expect(bridge.getListenerStatus()).toMatchObject({ active: true, error: null, verified: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('re-registers the same key on restart, so a failed portal bind can recover', async () => {
    const bridge = new LinuxBridge();
    await bridge.listen(DEFAULT_HOTKEY_LINUX);
    shortcuts.__reset();

    expect(await bridge.restart()).toBe(true);
    expect(shortcuts.__registered()).toEqual(['Control+Alt+Space']);
  });

  it('unregisters on dispose', async () => {
    const bridge = new LinuxBridge();
    await bridge.listen(DEFAULT_HOTKEY_LINUX);
    bridge.dispose();

    expect(shortcuts.__registered()).toEqual([]);
  });

  it('grants permissions and leaves pasting to the clipboard fallback', async () => {
    const bridge = new LinuxBridge();

    expect(await bridge.getPermissions()).toEqual({
      accessibility: true,
      inputMonitoring: true,
      postEvents: true,
    });
    expect(await bridge.getFocus()).toBeNull();
    expect(await bridge.paste({ text: 'hallo', restoreClipboard: true, selfEditable: false })).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });
});

// RIGHT_ALT_HOTKEY is the Windows default; on Linux it is a lone modifier.
it('has no accelerator for the Windows default', async () => {
  const bridge = new LinuxBridge();
  const status = await bridge.listen(RIGHT_ALT_HOTKEY);
  expect(status.error).toBe('key-unsupported');
});
