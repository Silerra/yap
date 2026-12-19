import { globalShortcut } from 'electron';
import { beforeEach, describe, expect, it } from 'vitest';

import { applyCopyLastShortcut, releaseShortcuts } from '../../src/main/shortcuts';

const shortcuts = globalShortcut as typeof globalShortcut & {
  __trigger: (accelerator: string) => void;
  __registered: () => string[];
  __failRegistration: (fail: boolean) => void;
  __leakUnregister: (leak: boolean) => void;
  __reset: () => void;
};

beforeEach(() => {
  releaseShortcuts();
  shortcuts.__reset();
  shortcuts.__leakUnregister(true);
});

describe('copy-last shortcut', () => {
  it('fires only the current shortcut after a replacement', () => {
    let first = 0;
    let second = 0;

    expect(applyCopyLastShortcut('Control+Alt+C', () => first++)).toBe('active');
    expect(applyCopyLastShortcut('Control+Alt+K', () => second++)).toBe('active');

    shortcuts.__trigger('Control+Alt+C');
    shortcuts.__trigger('Control+Alt+K');

    expect(first).toBe(0);
    expect(second).toBe(1);
  });

  it('ignores a retired callback after the shortcut is turned off', () => {
    let presses = 0;

    expect(applyCopyLastShortcut('Control+Alt+C', () => presses++)).toBe('active');
    expect(applyCopyLastShortcut('', () => presses++)).toBe('off');

    shortcuts.__trigger('Control+Alt+C');

    expect(presses).toBe(0);
  });

  it('invalidates an in-flight activation when the shortcut is replaced', () => {
    let active!: () => boolean;
    expect(applyCopyLastShortcut('Control+Alt+C', (isCurrent) => {
      active = isCurrent;
    })).toBe('active');

    shortcuts.__trigger('Control+Alt+C');
    expect(active()).toBe(true);

    expect(applyCopyLastShortcut('Control+Alt+K', () => undefined)).toBe('active');
    expect(active()).toBe(false);
  });

  it('keeps the previous callback inert after a failed replacement', () => {
    let first = 0;
    expect(applyCopyLastShortcut('Control+Alt+C', () => first++)).toBe('active');

    shortcuts.__failRegistration(true);
    expect(applyCopyLastShortcut('Control+Alt+K', () => first++)).toBe('taken');

    shortcuts.__trigger('Control+Alt+C');

    expect(first).toBe(0);
  });
});
