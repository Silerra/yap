import { en } from './i18n/en';
import type { Messages } from './i18n/en';
import type { HotkeyConfig } from './types';

export const MODIFIER_FLAGS = {
  command: 0x100000,
  option: 0x80000,
  shift: 0x20000,
  control: 0x40000,
} as const;

export const MODIFIER_LABELS: Record<string, string> = {
  command: '\u2318',
  option: '\u2325',
  shift: '\u21E7',
  control: '\u2303',
};

type KeyName = Exclude<keyof Messages['keys'], 'other'>;

/** Keys whose name depends on the language. */
const NAMED_KEYS: Record<number, KeyName> = {
  // Modifier-only keys (right-side variants)
  54: 'rightCommand',
  61: 'rightOption',
  60: 'rightShift',
  62: 'rightControl',
  // Modifier-only keys (left-side variants)
  55: 'leftCommand',
  58: 'leftOption',
  56: 'leftShift',
  59: 'leftControl',
  // Common keys
  36: 'return',
  48: 'tab',
  49: 'space',
  51: 'delete',
  53: 'escape',
};

/** Keys that read the same in every language. */
const LITERAL_KEYS: Record<number, string> = {
  63: 'Fn',
  122: 'F1',
  120: 'F2',
  99: 'F3',
  118: 'F4',
  96: 'F5',
  97: 'F6',
  98: 'F7',
  100: 'F8',
  101: 'F9',
  109: 'F10',
  103: 'F11',
  111: 'F12',
  105: 'F13',
  107: 'F14',
  113: 'F15',
  // Letters (a-z)
  0: 'A', 11: 'B', 8: 'C', 2: 'D', 14: 'E', 3: 'F', 5: 'G', 4: 'H',
  34: 'I', 38: 'J', 40: 'K', 37: 'L', 46: 'M', 45: 'N', 31: 'O',
  35: 'P', 12: 'Q', 15: 'R', 1: 'S', 17: 'T', 32: 'U', 9: 'V',
  13: 'W', 7: 'X', 16: 'Y', 6: 'Z',
  // Numbers
  29: '0', 18: '1', 19: '2', 20: '3', 21: '4',
  23: '5', 22: '6', 26: '7', 28: '8', 25: '9',
};

function keyName(keyCode: number, names: Messages['keys']): string {
  const named = NAMED_KEYS[keyCode];
  if (named) return names[named];
  return LITERAL_KEYS[keyCode] ?? names.other(keyCode);
}

/** Layout-aware characters mapped to the US-position key code the settings store. */
const KEY_CODE_BY_CHARACTER: Record<string, number> = {
  a: 0, b: 11, c: 8, d: 2, e: 14, f: 3, g: 5, h: 4, i: 34,
  j: 38, k: 40, l: 37, m: 46, n: 45, o: 31, p: 35, q: 12,
  r: 15, s: 1, t: 17, u: 32, v: 9, w: 13, x: 7, y: 16, z: 6,
  '0': 29, '1': 18, '2': 19, '3': 20, '4': 21, '5': 23,
  '6': 22, '7': 26, '8': 28, '9': 25,
  ' ': 49, Enter: 36, Tab: 48, Backspace: 51, Escape: 53,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97,
  F7: 98, F8: 100, F9: 101, F10: 109, F11: 103, F12: 111,
  F13: 105, F14: 107, F15: 113,
};

/**
 * The stored key code for a keyboard event on platforms whose global
 * shortcuts follow the active layout. `event.code` names the physical US
 * key, which on QWERTZ would turn the Z key into a Y shortcut; `event.key`
 * names the character the layout produced.
 */
export function keyCodeFromKeyEvent(event: Pick<KeyboardEvent, 'key' | 'code'>): number | undefined {
  if (event.key.length === 1) {
    const character = KEY_CODE_BY_CHARACTER[event.key.toLowerCase()];
    if (character !== undefined) return character;
  }
  const named = KEY_CODE_BY_CHARACTER[event.key];
  if (named !== undefined) return named;
  // Shifted digits and AltGr characters arrive as another symbol; keep the
  // physical digit so a modifier combination can still be recorded.
  if (event.code.startsWith('Digit')) return KEY_CODE_BY_CHARACTER[event.code.slice(5)];
  return undefined;
}

export const MODIFIER_ONLY_KEYCODES = new Set([54, 55, 56, 58, 59, 60, 61, 62, 63]);

/**
 * Electron accelerator names for the keys Yap lets the user pick, keyed by
 * the macOS virtual key code the settings store on every platform.
 */
const ACCELERATOR_KEYS: Record<number, string> = {
  0: 'A', 11: 'B', 8: 'C', 2: 'D', 14: 'E', 3: 'F', 5: 'G', 4: 'H',
  34: 'I', 38: 'J', 40: 'K', 37: 'L', 46: 'M', 45: 'N', 31: 'O',
  35: 'P', 12: 'Q', 15: 'R', 1: 'S', 17: 'T', 32: 'U', 9: 'V',
  13: 'W', 7: 'X', 16: 'Y', 6: 'Z',
  29: '0', 18: '1', 19: '2', 20: '3', 21: '4',
  23: '5', 22: '6', 26: '7', 28: '8', 25: '9',
  36: 'Enter', 48: 'Tab', 49: 'Space', 51: 'Backspace', 53: 'Escape',
  122: 'F1', 120: 'F2', 99: 'F3', 118: 'F4', 96: 'F5', 97: 'F6',
  98: 'F7', 100: 'F8', 101: 'F9', 109: 'F10', 103: 'F11', 111: 'F12',
  105: 'F13', 107: 'F14', 113: 'F15',
};

/**
 * The dictation key as an Electron accelerator, for platforms that register
 * global shortcuts instead of listening to raw key events.
 *
 * Modifier-only keys (including fn) have no accelerator: a global shortcut
 * needs a regular key to complete the combination. Null means the key cannot
 * be used this way.
 */
export function hotkeyToAccelerator(hotkey: Pick<HotkeyConfig, 'keyCode' | 'modifiers'>): string | null {
  if (MODIFIER_ONLY_KEYCODES.has(hotkey.keyCode)) return null;

  const key = ACCELERATOR_KEYS[hotkey.keyCode];
  if (!key) return null;

  const modifiers: string[] = [];
  if (hotkey.modifiers & MODIFIER_FLAGS.control) modifiers.push('Control');
  if (hotkey.modifiers & MODIFIER_FLAGS.option) modifiers.push('Alt');
  if (hotkey.modifiers & MODIFIER_FLAGS.shift) modifiers.push('Shift');
  if (hotkey.modifiers & MODIFIER_FLAGS.command) modifiers.push('Super');

  return [...modifiers, key].join('+');
}

/** The key's name in a language. English is what settings.json stores. */
export function buildHotkeyLabel(keyCode: number, modifiers: number, names: Messages['keys'] = en.keys): string {
  const parts: string[] = [];

  if (modifiers & MODIFIER_FLAGS.control) parts.push(MODIFIER_LABELS.control);
  if (modifiers & MODIFIER_FLAGS.option) parts.push(MODIFIER_LABELS.option);
  if (modifiers & MODIFIER_FLAGS.shift) parts.push(MODIFIER_LABELS.shift);
  if (modifiers & MODIFIER_FLAGS.command) parts.push(MODIFIER_LABELS.command);

  if (!MODIFIER_ONLY_KEYCODES.has(keyCode) || parts.length === 0) {
    parts.push(keyName(keyCode, names));
  }

  return parts.join('');
}

/** The dictation key as the UI shows it, in the current language. */
export function hotkeyLabel(config: Pick<HotkeyConfig, 'keyCode' | 'modifiers'>, names: Messages['keys']): string {
  return buildHotkeyLabel(config.keyCode, config.modifiers, names);
}

export const FN_KEY_CODE = 63;
export const FN_KEY_FLAG = 0x800000;

export const FN_HOTKEY: HotkeyConfig = {
  keyCode: FN_KEY_CODE,
  modifiers: 0,
  label: 'Fn',
};

export const RIGHT_ALT_HOTKEY: HotkeyConfig = {
  keyCode: 61,
  modifiers: 0,
  label: 'Right Option (\u2325)',
};

/** A real key combination: Linux global shortcuts cannot bind a lone modifier. */
export const DEFAULT_HOTKEY_LINUX: HotkeyConfig = {
  keyCode: 49,
  modifiers: MODIFIER_FLAGS.control | MODIFIER_FLAGS.option,
  label: '\u2303\u2325Space',
};

export const DEFAULT_HOTKEY: HotkeyConfig = FN_HOTKEY;
export const DEFAULT_HOTKEY_WINDOWS: HotkeyConfig = RIGHT_ALT_HOTKEY;
