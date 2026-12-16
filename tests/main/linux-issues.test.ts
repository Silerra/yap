import { describe, expect, it } from 'vitest';

import type { AppState } from '../../src/shared/types';
import { en } from '../../src/shared/i18n/en';
import { findIssues } from '../../src/renderer/lib/issues';

function linuxState(permissions: Partial<AppState['permissions']>): AppState {
  return {
    platform: 'linux',
    settings: { transcriptionMode: 'cloud' },
    engine: { groqKeySet: true, localModelReady: true },
    permissions: {
      microphone: 'granted',
      accessibility: true,
      inputMonitoring: true,
      hotkeyActive: true,
      hotkeyVerified: true,
      hotkeyError: null,
      nativePermissionsRequired: false,
      ...permissions,
    },
  } as AppState;
}

describe('Linux shortcut issues', () => {
  it('surfaces a failed shortcut on Linux even without native permissions', () => {
    const [issue] = findIssues(
      linuxState({ hotkeyActive: false, hotkeyVerified: false, hotkeyError: 'listener-failed' }),
      en,
    );

    expect(issue).toMatchObject({
      key: 'hotkey',
      title: en.issues.hotkey.title,
      detail: en.hotkey.errors['listener-failed'],
      page: 'settings',
    });
  });

  it('does not raise an issue for a pending binding before the timeout', () => {
    expect(findIssues(linuxState({ hotkeyVerified: false }), en)).toEqual([]);
  });

  it('asks to confirm the shortcut after the verification timeout', () => {
    const [issue] = findIssues(
      linuxState({ hotkeyVerified: false, hotkeyError: 'unverified' }),
      en,
    );

    expect(issue).toMatchObject({ key: 'hotkey', ...en.issues.hotkeyUnverified, page: 'settings' });
  });

  it('stays quiet once the shortcut is verified', () => {
    expect(findIssues(linuxState({}), en)).toEqual([]);
  });
});
