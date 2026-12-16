/* electron-builder afterPack hook (macOS): signs the app.

   macOS remembers privacy permissions (Accessibility, Input Monitoring,
   Microphone) per code signature. An ad-hoc signature changes with every
   build, so after an update System Settings still shows Yap as allowed while
   macOS no longer honours it. Signing every build with the same certificate
   keeps the permissions across updates.

   electron-builder's own signing is switched off (mac.identity: null),
   because on Apple Silicon it would fall back to an ad-hoc signature and
   overwrite this one. Identity, in order of preference:
     1. YAP_SIGN_IDENTITY
     2. A "Developer ID Application" certificate in the keychain
     3. "Yap Self-Signed" from scripts/create-signing-identity.sh
     4. Ad-hoc: valid, but permissions must be granted again after updates. */

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SELF_SIGNED_NAME = 'Yap Self-Signed';
const MACH_O_MAGICS = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca']);

function chooseIdentity() {
  if (process.env.YAP_SIGN_IDENTITY) return { name: process.env.YAP_SIGN_IDENTITY, developerId: process.env.YAP_SIGN_IDENTITY.startsWith('Developer ID Application:') };

  const valid = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }).stdout ?? '';
  const developerId = valid.match(/"(Developer ID Application: [^"]+)"/);
  if (developerId) return { name: developerId[1], developerId: true };

  const all = spawnSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' }).stdout ?? '';
  if (all.includes(`"${SELF_SIGNED_NAME}"`)) return { name: SELF_SIGNED_NAME, developerId: false };

  return { name: '-', developerId: false };
}

function isMachO(file) {
  try {
    const handle = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(4);
    fs.readSync(handle, buffer, 0, 4, 0);
    fs.closeSync(handle);
    return MACH_O_MAGICS.has(buffer.toString('hex'));
  } catch {
    return false;
  }
}

/** Loose binaries outside the standard bundle locations, which --deep does not reach. */
function findLooseBinaries(directory) {
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      found.push(...findLooseBinaries(full));
    } else if (entry.isFile() && isMachO(full)) {
      found.push(full);
    }
  }
  return found;
}

/** Nested .app and .framework bundles, deepest first, so each is sealed after its contents. */
function findNestedBundles(directory) {
  const found = [];
  const walk = (current, depth) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      const full = path.join(current, entry.name);
      walk(full, depth + 1);
      if (/\.(app|framework)$/.test(entry.name)) found.push({ full, depth });
    }
  };
  walk(directory, 0);
  return found.sort((a, b) => b.depth - a.depth).map((bundle) => bundle.full);
}

function codesign(target, identity, entitlements, extra = []) {
  execFileSync(
    'codesign',
    [
      '--force',
      '--options',
      'runtime',
      // Notarisation needs a secure timestamp; everything else must not wait for Apple's server.
      identity.developerId ? '--timestamp' : '--timestamp=none',
      '--entitlements',
      entitlements,
      ...extra,
      '--sign',
      identity.name,
      target,
    ],
    { stdio: 'inherit' },
  );
}

function assertCleanArchive(archive) {
  const asar = require('@electron/asar');
  const unexpected = asar
    .listPackage(archive)
    .map((file) => file.replace(/\\/g, '/'))
    .filter((file) => !/^\/(dist|node_modules)(\/|$)|^\/package\.json$/.test(file));
  if (unexpected.length > 0) {
    const sample = unexpected.slice(0, 20).join(', ');
    const more = unexpected.length > 20 ? ` (and ${unexpected.length - 20} more)` : '';
    throw new Error(`Unexpected files in public app archive (${unexpected.length}): ${sample}${more}`);
  }
}

function verifyWindowsPackage(context) {
  const resourcesDir = path.join(context.appOutDir, 'resources');
  assertCleanArchive(path.join(resourcesDir, 'app.asar'));

  const requiredFiles = [
    path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`),
    path.join(resourcesDir, 'app.asar'),
    path.join(resourcesDir, 'native', 'yap-helper.exe'),
    path.join(resourcesDir, 'icons', 'appIcon.png'),
    path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@transcribe-cpp', 'win32-x64-cpu-vulkan', 'transcribe.dll'),
    path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@transcribe-cpp', 'win32-x64-cpu-vulkan', 'contract.json'),
    path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', '@koromix', 'koffi-win32-x64', 'win32_x64', 'koffi.node'),
    path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64', 'onnxruntime_binding.node'),
    path.join(resourcesDir, 'app.asar.unpacked', 'node_modules', 'onnxruntime-node', 'bin', 'napi-v6', 'win32', 'x64', 'onnxruntime.dll'),
  ];

  for (const file of requiredFiles) {
    if (!fs.existsSync(file)) {
      throw new Error(`[afterPack] Missing required Windows package file: ${path.relative(context.appOutDir, file)}`);
    }
  }

  const unexpectedArm64Dir = path.join(
    resourcesDir,
    'app.asar.unpacked',
    'node_modules',
    'onnxruntime-node',
    'bin',
    'napi-v6',
    'win32',
    'arm64',
  );
  if (fs.existsSync(unexpectedArm64Dir)) {
    throw new Error('[afterPack] Unexpected win32/arm64 onnxruntime binaries found in x64 Windows package.');
  }

  console.log('[afterPack] Verified Windows app archive, native helper, and unpacked native modules.');
}

function verifyLinuxPackage(context) {
  const resourcesDir = path.join(context.appOutDir, 'resources');
  assertCleanArchive(path.join(resourcesDir, 'app.asar'));

  const arch = require('builder-util').Arch[context.arch];
  if (!['arm64', 'x64'].includes(arch)) throw new Error(`Unsupported Linux architecture: ${arch}`);

  const modules = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules');
  const provider = `linux-${arch}-cpu-vulkan`;
  const requiredFiles = [
    path.join(context.appOutDir, context.packager.executableName),
    path.join(resourcesDir, 'app.asar'),
    path.join(modules, '@transcribe-cpp', provider, 'libtranscribe.so'),
    path.join(modules, '@transcribe-cpp', provider, 'contract.json'),
    path.join(modules, '@koromix', `koffi-linux-${arch}`, `linux_${arch}`, 'koffi.node'),
    path.join(modules, 'onnxruntime-node', 'bin', 'napi-v6', 'linux', arch, 'onnxruntime_binding.node'),
    path.join(modules, 'onnxruntime-node', 'bin', 'napi-v6', 'linux', arch, 'libonnxruntime.so.1'),
  ];

  for (const file of requiredFiles) {
    if (!fs.existsSync(file)) {
      throw new Error(`[afterPack] Missing required Linux package file: ${path.relative(context.appOutDir, file)}`);
    }
  }

  const onnxRoot = path.join(modules, 'onnxruntime-node', 'bin', 'napi-v6');
  const otherArch = arch === 'x64' ? 'arm64' : 'x64';
  for (const unexpected of [
    path.join(onnxRoot, 'linux', otherArch),
    path.join(onnxRoot, 'win32'),
    path.join(onnxRoot, 'darwin'),
    path.join(modules, '@transcribe-cpp', `linux-${otherArch}-cpu-vulkan`),
    path.join(modules, '@koromix', `koffi-linux-${otherArch}`),
  ]) {
    if (fs.existsSync(unexpected)) {
      throw new Error(`[afterPack] Unexpected non-matching native binaries in ${arch} Linux package: ${path.relative(context.appOutDir, unexpected)}`);
    }
  }

  console.log('[afterPack] Verified Linux app archive and unpacked native modules.');
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName === 'win32') {
    verifyWindowsPackage(context);
    return;
  }
  if (context.electronPlatformName === 'linux') {
    verifyLinuxPackage(context);
    return;
  }
  if (context.electronPlatformName !== 'darwin') return;

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  assertCleanArchive(path.join(appPath, 'Contents', 'Resources', 'app.asar'));
  const arch = require('builder-util').Arch[context.arch];
  if (!['arm64', 'x64'].includes(arch)) throw new Error(`Unsupported Mac architecture: ${arch}`);
  const modules = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules');
  const provider = arch === 'arm64' ? 'darwin-arm64-metal' : 'darwin-x64-cpu';
  const nativeArch = arch === 'arm64' ? 'arm64' : 'x86_64';
  for (const file of [
    path.join(modules, '@transcribe-cpp', provider, 'libtranscribe.dylib'),
    path.join(modules, '@koromix', `koffi-darwin-${arch}`, `darwin_${arch}`, 'koffi.node'),
    path.join(modules, 'onnxruntime-node', 'bin/napi-v6/darwin', arch, 'onnxruntime_binding.node'),
  ]) {
    execFileSync('lipo', [file, '-verify_arch', nativeArch]);
  }
  const entitlements = path.resolve(__dirname, '..', 'build', 'entitlements.mac.plist');
  const identity = chooseIdentity();
  console.log(`[afterPack] signing with ${identity.name === '-' ? 'an ad-hoc signature' : `"${identity.name}"`}`);

  // Inside out: loose binaries first, then the bundles that contain them.
  // --deep does not reach the Electron Framework libraries (libffmpeg, libEGL, ...)
  // or Squirrel's ShipIt, and Apple rejects the app when they lack a Developer ID
  // signature, a secure timestamp or the hardened runtime.
  const contents = path.join(appPath, 'Contents');
  const depth = (file) => file.split(path.sep).length;
  const binaries = [...findLooseBinaries(path.join(contents, 'Frameworks')), ...findLooseBinaries(path.join(contents, 'Resources'))];
  // Every embedded executable must run natively on the target Mac.
  for (const binary of binaries) {
    execFileSync('lipo', [binary, '-verify_arch', nativeArch]);
  }
  // Deepest first: a framework's main binary is checked against its Helpers.
  for (const binary of binaries.sort((a, b) => depth(b) - depth(a))) {
    codesign(binary, identity, entitlements);
  }
  for (const bundle of findNestedBundles(path.join(contents, 'Frameworks'))) {
    codesign(bundle, identity, entitlements);
  }
  codesign(appPath, identity, entitlements, ['--deep']);
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });

  if (process.env.YAP_NOTARY_PROFILE) {
    if (!identity.developerId) throw new Error('Notarization requires a Developer ID Application certificate.');
    const { notarizeApp } = await import('./notarize.mjs');
    await notarizeApp(appPath, process.env.YAP_NOTARY_PROFILE, path.resolve(__dirname, '..', 'work', 'notarization'));
  }

  // The archive cache compares the output directory timestamp, not nested app files.
  // Refresh it after signing and stapling so update ZIPs contain the current app.
  const packedAt = new Date();
  fs.utimesSync(context.appOutDir, packedAt, packedAt);

  if (identity.name === '-') {
    console.log('[afterPack] Ad-hoc signed. Run scripts/create-signing-identity.sh once so permissions survive updates.');
  }
};
