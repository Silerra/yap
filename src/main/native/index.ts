import { NativeBridge, NullBridge } from './bridge';
import { LinuxBridge } from './linux';
import { MacHelperBridge } from './mac';
import { WindowsHelperBridge } from './windows';

export function createNativeBridge(): NativeBridge {
  if (process.platform === 'darwin') return new MacHelperBridge();
  if (process.platform === 'win32') return new WindowsHelperBridge();
  if (process.platform === 'linux') return new LinuxBridge();
  return new NullBridge();
}

export type { HotkeySignal, ListenerStatus, NativePermissions, PasteRequest, PasteResult } from './bridge';
export { NativeBridge } from './bridge';
