/* Minimal stand-in for the electron main-process module so that logic
   modules can be imported in Vitest. Only what our modules touch exists;
   anything else is absent so a test that needs more fails loudly. */

export const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf8'),
  decryptString: (value: Buffer) => value.toString('utf8').replace(/^enc:/, ''),
};

export const app = {
  getPath: (name: string) => `/tmp/yap-test/${name}`,
  isPackaged: false,
};

export const dialog = {
  showOpenDialog: async () => ({ canceled: true, filePaths: [] as string[] }),
};

export const shell = {
  showItemInFolder: () => undefined,
  openPath: async () => '',
  openExternal: async () => undefined,
};

let clipboardText = '';
export const clipboard = {
  writeText: (text: string) => {
    clipboardText = text;
  },
  readText: () => clipboardText,
  readHTML: () => '',
  readRTF: () => '',
  readImage: () => ({ isEmpty: () => true }),
  write: (data: { text?: string }) => {
    clipboardText = data.text ?? '';
  },
  clear: () => {
    clipboardText = '';
  },
};

export const net = {
  fetch: async () => {
    throw new Error('net.fetch is not available in tests; use setGroqTransport.');
  },
};

export const session = {
  defaultSession: {
    preconnect: () => undefined,
  },
};

export const systemPreferences = {
  getMediaAccessStatus: () => 'granted',
  askForMediaAccess: async () => true,
};

let shortcutHandlers = new Map<string, () => void>();
let shortcutRegistrationFails = false;
let shortcutUnregisterLeaks = false;

export const globalShortcut = {
  register: (accelerator: string, callback: () => void) => {
    if (shortcutRegistrationFails) return false;
    shortcutHandlers.set(accelerator, callback);
    return true;
  },
  unregister: (accelerator: string) => {
    // Electron 43's Wayland portal path keeps the old callback registered.
    if (!shortcutUnregisterLeaks) shortcutHandlers.delete(accelerator);
  },
  unregisterAll: () => {
    shortcutHandlers.clear();
  },
  isRegistered: (accelerator: string) => shortcutHandlers.has(accelerator),
  // Test hooks: not part of Electron's API.
  __trigger: (accelerator: string) => shortcutHandlers.get(accelerator)?.(),
  __registered: () => [...shortcutHandlers.keys()],
  __failRegistration: (fail: boolean) => {
    shortcutRegistrationFails = fail;
  },
  __leakUnregister: (leak: boolean) => {
    shortcutUnregisterLeaks = leak;
  },
  __reset: () => {
    shortcutHandlers = new Map();
    shortcutRegistrationFails = false;
    shortcutUnregisterLeaks = false;
  },
};
