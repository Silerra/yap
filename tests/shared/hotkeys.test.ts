import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HOTKEY_LINUX,
  FN_HOTKEY,
  hotkeyToAccelerator,
  keyCodeFromKeyEvent,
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

describe('keyCodeFromKeyEvent', () => {
  it('stores the typed character instead of the physical US position', () => {
    // QWERTZ: the key labelled Z sits on the US Y position and vice versa.
    expect(keyCodeFromKeyEvent({ key: 'z', code: 'KeyY' })).toBe(6);
    expect(keyCodeFromKeyEvent({ key: 'y', code: 'KeyZ' })).toBe(16);
    expect(keyCodeFromKeyEvent({ key: 'Z', code: 'KeyY' })).toBe(6);
    expect(hotkeyToAccelerator({ keyCode: 6, modifiers: 0 })).toBe('Z');
  });

  it('maps digits, named keys and function keys', () => {
    expect(keyCodeFromKeyEvent({ key: '7', code: 'Digit7' })).toBe(26);
    expect(keyCodeFromKeyEvent({ key: ' ', code: 'Space' })).toBe(49);
    expect(keyCodeFromKeyEvent({ key: 'Enter', code: 'Enter' })).toBe(36);
    expect(keyCodeFromKeyEvent({ key: 'F5', code: 'F5' })).toBe(96);
  });

  it('falls back to the digit when Shift turns it into a symbol', () => {
    expect(keyCodeFromKeyEvent({ key: '"', code: 'Digit2' })).toBe(19);
    expect(keyCodeFromKeyEvent({ key: 'Dead', code: 'KeyU' })).toBeUndefined();
  });
});
