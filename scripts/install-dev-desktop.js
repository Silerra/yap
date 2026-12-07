import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

if (process.platform !== 'linux') {
  console.log('[dev] the ai.yap.Yap desktop entry is only needed on Linux');
  process.exit(0);
}

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
const applications = path.join(dataHome, 'applications');
const desktopFile = path.join(applications, 'ai.yap.Yap.desktop');
const electron = path.join(projectRoot, 'node_modules', '.bin', 'electron');
const icon = path.join(projectRoot, 'build', 'icons', 'appIcon.png');

/* The desktop entry spec applies two escape layers to `Exec`: first quoting
   for each argument (`"`, `` ` ``, `$`, `\`), then the general string escape
   rule, which doubles every backslash that quoting introduced. `%` starts a
   field code, so a literal one becomes `%%`. */
function execArg(value) {
  const quoted = `"${value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/`/g, '\\`')
    .replace(/\$/g, '\\$')
    .replace(/%/g, '%%')}"`;
  return quoted.replace(/\\/g, '\\\\');
}

const entry = `[Desktop Entry]
Type=Application
Name=Yap (Dev)
Comment=Dictation from Yap's development checkout
Exec=${execArg(electron)} ${execArg(projectRoot)} %U
Icon=${icon}
Terminal=false
Categories=Utility;
NoDisplay=true
X-Yap-Dev=true
`;

mkdirSync(applications, { recursive: true });
if (existsSync(desktopFile)) {
  const existing = readFileSync(desktopFile, 'utf8');
  // An installed Yap already provides the portal identity. Overwriting it
  // would point the user's launcher at this checkout, so leave it alone.
  if (!existing.includes('X-Yap-Dev=true')) {
    console.log(`[dev] keeping the existing ${desktopFile}`);
    console.log('[dev] It already gives GNOME the portal app id ai.yap.Yap.');
    process.exit(0);
  }
}
writeFileSync(desktopFile, entry, 'utf8');
console.log(`[dev] wrote ${desktopFile}`);
console.log('[dev] GNOME can now resolve the portal app id ai.yap.Yap.');
