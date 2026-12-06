import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HOTKEY_LINUX,
  FN_HOTKEY,
  hotkeyToAccelerator,
  MODIFIER_FLAGS,
  RIGHT_ALT_HOTKEY,
} from '../../src/shared/hotkeys';

describe('hotkeyToAccelerator', () => {
  it('maps the Linux default to a real combination', () => {
    expect(hotkeyToAccelerator(DEFAULT_HOTKEY_LINUX)).toBe('Control+Alt+Space');
  });

  it('maps letters, digits and function keys', () => {
    expect(hotkeyToAccelerator({ keyCode: 0, modifiers: 0 })).toBe('A');
    expect(hotkeyToAccelerator({ keyCode: 29, modifiers: 0 })).toBe('0');
    expect(hotkeyToAccelerator({ keyCode: 122, modifiers: 0 })).toBe('F1');
    expect(hotkeyToAccelerator({ keyCode: 113, modifiers: 0 })).toBe('F15');
  });

  it('orders the modifiers the way Electron expects them', () => {
    const modifiers =
      MODIFIER_FLAGS.command | MODIFIER_FLAGS.shift | MODIFIER_FLAGS.option | MODIFIER_FLAGS.control;
    expect(hotkeyToAccelerator({ keyCode: 0, modifiers })).toBe('Control+Alt+Shift+Super+A');
  });

  it('has no accelerator for modifiers on their own', () => {
    expect(hotkeyToAccelerator(FN_HOTKEY)).toBeNull();
    expect(hotkeyToAccelerator(RIGHT_ALT_HOTKEY)).toBeNull();
    expect(hotkeyToAccelerator({ keyCode: 59, modifiers: 0 })).toBeNull();
  });

  it('has no accelerator for keys Yap does not know', () => {
    expect(hotkeyToAccelerator({ keyCode: 999, modifiers: 0 })).toBeNull();
  });
});
