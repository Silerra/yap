import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * GNOME's GlobalShortcuts portal only binds shortcuts for a reverse-DNS app
 * id that has a matching .desktop file. Electron takes the id from the
 * `desktopName` field in package.json, so development builds need an entry
 * even though they are not installed.
 *
 * Run once per development machine: npm run install:dev-desktop
 */

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const applications = path.join(dataHome, 'applications');
const desktopFile = path.join(applications, 'ai.yap.Yap.desktop');
const electron = path.join(projectRoot, 'node_modules', '.bin', 'electron');
const icon = path.join(projectRoot, 'build', 'icons', 'appIcon.png');

const entry = `[Desktop Entry]
Type=Application
Name=Yap (Dev)
Comment=Dictation from Yap's development checkout
Exec=${electron} ${projectRoot} %U
Icon=${icon}
Terminal=false
Categories=Utility;
NoDisplay=true
X-Yap-Dev=true
`;

mkdirSync(applications, { recursive: true });
writeFileSync(desktopFile, entry, 'utf8');
console.log(`[dev] wrote ${desktopFile}`);
console.log('[dev] GNOME can now resolve the portal app id ai.yap.Yap.');
