'use strict';

// Smoke test run with the installed Electron binary (ELECTRON_RUN_AS_NODE=1):
// verifies that packaged native modules (koffi, onnxruntime-node,
// @huggingface/transformers, transcribe-cpp + transcribe.dll) and yap-helper.exe
// load cleanly from the installed app without model weights or inference.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function main() {
  const installDir = process.argv[2];
  if (!installDir) {
    throw new Error('Usage: verify-windows-runtime.cjs <installDir>');
  }

  const resourcesDir = path.join(installDir, 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');
  const asarRequire = createRequire(path.join(asarPath, 'package.json'));
  const appPkg = asarRequire('./package.json');

  // 1. Verify native helper executes cleanly.
  const helperPath = path.join(resourcesDir, 'native', 'yap-helper.exe');
  const helperRaw = execFileSync(helperPath, ['permissions'], {
    encoding: 'utf8',
    timeout: 5000,
  }).trim();
  const helperPermissions = JSON.parse(helperRaw);
  if (helperPermissions.accessibility !== true || helperPermissions.postEvents !== true) {
    throw new Error(`Unexpected yap-helper.exe permissions output: ${helperRaw}`);
  }
  console.log('ok   yap-helper.exe permissions:', helperRaw);

  // 2. Verify onnxruntime-node native binding loads.
  const ort = asarRequire('onnxruntime-node');
  if (!ort || typeof ort.InferenceSession !== 'function') {
    throw new Error('onnxruntime-node did not export InferenceSession');
  }
  console.log('ok   onnxruntime-node loaded');

  // 3. Verify @huggingface/transformers loads from app.asar (same check as macOS CI).
  const transformersEntry = path.join(
    asarPath,
    'node_modules',
    '@huggingface',
    'transformers',
    'dist',
    'transformers.node.mjs',
  );
  const transformers = await import(pathToFileURL(transformersEntry).href);
  if (typeof transformers.pipeline !== 'function') {
    throw new Error('@huggingface/transformers pipeline export missing');
  }
  console.log('ok   @huggingface/transformers', transformers.env?.version ?? '', 'loaded');

  // 4. Verify koffi and transcribe-cpp (when present in dependencies).
  const hasTranscribeCpp = Boolean(appPkg.dependencies && appPkg.dependencies['transcribe-cpp']);
  if (!hasTranscribeCpp) {
    console.log('skip transcribe-cpp (not in package.json dependencies)');
    return;
  }

  const koffi = asarRequire('koffi');
  if (!koffi || typeof koffi.load !== 'function' || typeof koffi.version !== 'string') {
    throw new Error('koffi failed to load native binding');
  }
  console.log('ok   koffi', koffi.version, 'loaded');

  const providerPkg = '@transcribe-cpp/win32-x64-cpu-vulkan';
  const resolvedPkgDir = path.dirname(asarRequire.resolve(`${providerPkg}/package.json`));
  const asarSegment = `${path.sep}app.asar${path.sep}`;
  const providerUnpackedDir = resolvedPkgDir.includes(asarSegment)
    ? resolvedPkgDir.replace(asarSegment, `${path.sep}app.asar.unpacked${path.sep}`)
    : resolvedPkgDir;
  const dllPath = path.join(providerUnpackedDir, 'transcribe.dll');
  if (!fs.existsSync(dllPath)) {
    throw new Error(`Unpacked transcribe.dll not found at ${dllPath}`);
  }
  process.env.TRANSCRIBE_LIBRARY = dllPath;

  const transcribeEntry = path.join(asarPath, 'node_modules', 'transcribe-cpp', 'dist', 'index.js');
  const transcribe = await import(pathToFileURL(transcribeEntry).href);
  if (typeof transcribe.artifactDir !== 'function' || typeof transcribe.TranscribeModel?.load !== 'function') {
    throw new Error('transcribe-cpp exports missing');
  }

  const resolvedArtifactDir = transcribe.artifactDir();
  const normalizePath = (value) => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  if (normalizePath(resolvedArtifactDir) !== normalizePath(providerUnpackedDir)) {
    throw new Error(`Expected artifactDir ${providerUnpackedDir}, got ${resolvedArtifactDir}`);
  }
  const relFromUnpacked = path.relative(normalizePath(unpackedDir), normalizePath(resolvedArtifactDir));
  if (relFromUnpacked.startsWith('..') || path.isAbsolute(relFromUnpacked)) {
    throw new Error(`artifactDir is not under app.asar.unpacked: ${resolvedArtifactDir}`);
  }

  // version() calls loadLibrary() (koffi.load + ABI layout & version verification)
  // without initializing GPU backends or downloading/loading model weights.
  const info = transcribe.version();
  if (!info || typeof info.version !== 'string' || info.version.length === 0) {
    throw new Error(`transcribe-cpp version() returned invalid info: ${JSON.stringify(info)}`);
  }
  console.log('ok   transcribe-cpp', info.version, 'loaded from', resolvedArtifactDir);
}

main().catch((error) => {
  console.error('FAIL', error);
  process.exit(1);
});
