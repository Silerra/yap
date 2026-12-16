import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);

interface FileMatcherLike {
  patterns: string[];
  createFilter(): (file: string, stat: { isDirectory(): boolean; isFile(): boolean }) => boolean;
}

interface AppBuilderConfigMod {
  doMergeConfigs(configs: Array<Record<string, unknown>>): Record<string, unknown>;
}

interface AppBuilderFileMatcherMod {
  getMainFileMatchers(
    appDir: string,
    destination: string,
    macroExpander: (s: string) => string,
    platformSpecificBuildOptions: Record<string, unknown>,
    platformPackager: { info: Record<string, unknown> },
    outDir: string,
    isElectronCompile: boolean,
  ): FileMatcherLike[];
  getNodeModuleFileMatcher(
    appDir: string,
    destination: string,
    macroExpander: (s: string) => string,
    platformSpecificBuildOptions: Record<string, unknown>,
    packager: Record<string, unknown>,
  ): FileMatcherLike;
  getFileMatchers(
    config: Record<string, unknown>,
    name: string,
    defaultDestination: string,
    options: Record<string, unknown>,
  ): FileMatcherLike[] | null;
}

const { doMergeConfigs } = require('app-builder-lib/out/util/config/config') as AppBuilderConfigMod;
const {
  getMainFileMatchers,
  getNodeModuleFileMatcher,
  getFileMatchers,
} = require('app-builder-lib/out/fileMatcher') as AppBuilderFileMatcherMod;

const fakeFileStat = { isDirectory: () => false, isFile: () => true };

function loadMergedBuildConfig(): Record<string, unknown> {
  const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
    build: Record<string, unknown>;
  };
  // Mirrors electron-builder's real startup pipeline (normalizes root build.files into FileSet objects).
  return doMergeConfigs([structuredClone(pkg.build)]);
}

function createMockPackager(config: Record<string, unknown>) {
  return {
    info: {
      projectDir: repoRoot,
      buildResourcesDir: 'build',
      isPrepackedAppAsar: false,
      config,
      debugLogger: { isEnabled: false, add: () => undefined },
    },
  };
}

function matchesAny(matchers: FileMatcherLike[], relPath: string): boolean {
  const fullPath = path.join(repoRoot, relPath);
  return matchers.some((matcher) => matcher.createFilter()(fullPath, fakeFileStat));
}

describe('electron-builder packaging file patterns', () => {
  for (const platform of ['win', 'mac', 'linux'] as const) {
    it(`packs only dist (without source maps) and package.json into app.asar on ${platform}`, () => {
      const config = loadMergedBuildConfig();
      const platformConfig = config[platform] as Record<string, unknown>;
      const packager = createMockPackager(config);
      const matchers = getMainFileMatchers(
        repoRoot,
        repoRoot,
        (s) => s,
        platformConfig,
        packager,
        path.join(repoRoot, 'release'),
        false,
      );

      // Required app files must be included.
      expect(matchesAny(matchers, 'package.json')).toBe(true);
      expect(matchesAny(matchers, 'dist/main/index.js')).toBe(true);
      expect(matchesAny(matchers, 'dist/preload/index.cjs')).toBe(true);
      expect(matchesAny(matchers, 'dist/renderer/index.html')).toBe(true);

      // Root repo files, docs, scripts, source maps, and secrets must never enter app.asar.
      for (const excluded of [
        'CONTRIBUTING.md',
        'README.md',
        'LICENSE',
        'SECURITY.md',
        'docs/RELEASING.md',
        'src/main/index.ts',
        'scripts/after-pack.cjs',
        'scripts/build-windows-installer.ps1',
        'build/installer.nsh',
        'windows/YapHelper.cpp',
        'dist/main/index.js.map',
        '.env',
        '.env.local',
      ]) {
        expect(matchesAny(matchers, excluded), `${platform} should exclude ${excluded}`).toBe(false);
      }
    });
  }

  it('filters node_modules per platform without dropping required Windows x64 binaries', () => {
    const config = loadMergedBuildConfig();
    const packager = createMockPackager(config);

    const winMatcher = getNodeModuleFileMatcher(
      repoRoot,
      repoRoot,
      (s) => s,
      config.win as Record<string, unknown>,
      packager.info,
    );
    const winFilter = winMatcher.createFilter();

    for (const included of [
      'node_modules/@transcribe-cpp/win32-x64-cpu-vulkan/transcribe.dll',
      'node_modules/@transcribe-cpp/win32-x64-cpu-vulkan/contract.json',
      'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
      'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll',
      'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node',
    ]) {
      expect(winFilter(path.join(repoRoot, included), fakeFileStat), `win should include ${included}`).toBe(true);
    }

    for (const excluded of [
      'node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/onnxruntime.dll',
      'node_modules/onnxruntime-node/bin/napi-v6/darwin/arm64/onnxruntime_binding.node',
      'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node',
      'node_modules/@transcribe-cpp/darwin-arm64-metal/libtranscribe.dylib',
      'node_modules/@transcribe-cpp/linux-x64-cpu-vulkan/libtranscribe.so',
      'node_modules/@koromix/koffi-darwin-arm64/darwin_arm64/koffi.node',
      'node_modules/@koromix/koffi-linux-x64/linux_x64/koffi.node',
      'node_modules/onnxruntime-web/dist/ort.min.js',
    ]) {
      expect(winFilter(path.join(repoRoot, excluded), fakeFileStat), `win should exclude ${excluded}`).toBe(false);
    }

    const macMatcher = getNodeModuleFileMatcher(
      repoRoot,
      repoRoot,
      (s) => s.replaceAll('${arch}', 'arm64'),
      config.mac as Record<string, unknown>,
      packager.info,
    );
    const macFilter = macMatcher.createFilter();

    expect(
      macFilter(path.join(repoRoot, 'node_modules/@transcribe-cpp/darwin-arm64-metal/libtranscribe.dylib'), fakeFileStat),
    ).toBe(true);
    expect(
      macFilter(path.join(repoRoot, 'node_modules/@koromix/koffi-darwin-arm64/darwin_arm64/koffi.node'), fakeFileStat),
    ).toBe(true);
    expect(
      macFilter(path.join(repoRoot, 'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll'), fakeFileStat),
    ).toBe(false);
    expect(
      macFilter(path.join(repoRoot, 'node_modules/@transcribe-cpp/win32-x64-cpu-vulkan/transcribe.dll'), fakeFileStat),
    ).toBe(false);
    expect(
      macFilter(path.join(repoRoot, 'node_modules/@transcribe-cpp/linux-x64-cpu-vulkan/libtranscribe.so'), fakeFileStat),
    ).toBe(false);
    expect(
      macFilter(path.join(repoRoot, 'node_modules/@koromix/koffi-linux-x64/linux_x64/koffi.node'), fakeFileStat),
    ).toBe(false);
    expect(
      macFilter(path.join(repoRoot, 'node_modules/onnxruntime-node/bin/napi-v6/linux/x64/onnxruntime_binding.node'), fakeFileStat),
    ).toBe(false);
  });

  it.each(['arm64', 'x64'])('ships only matching native modules in the %s Linux app', (arch) => {
    const config = loadMergedBuildConfig();
    const filter = getNodeModuleFileMatcher(
      repoRoot,
      repoRoot,
      (s) => s.replaceAll('${arch}', arch),
      config.linux as Record<string, unknown>,
      createMockPackager(config).info,
    ).createFilter();
    const other = arch === 'x64' ? 'arm64' : 'x64';

    for (const file of [
      `@transcribe-cpp/linux-${arch}-cpu-vulkan/libtranscribe.so`,
      `@transcribe-cpp/linux-${arch}-cpu-vulkan/contract.json`,
      `@koromix/koffi-linux-${arch}/linux_${arch}/koffi.node`,
      `onnxruntime-node/bin/napi-v6/linux/${arch}/onnxruntime_binding.node`,
      `onnxruntime-node/bin/napi-v6/linux/${arch}/libonnxruntime.so.1`,
      `@img/sharp-linux-${arch}/lib/sharp.node`,
      `@img/sharp-libvips-linux-${arch}/lib/libvips.so.42`,
    ]) {
      expect(filter(path.join(repoRoot, 'node_modules', file), fakeFileStat), file).toBe(true);
    }

    for (const file of [
      `@transcribe-cpp/linux-${other}-cpu-vulkan/libtranscribe.so`,
      `@koromix/koffi-linux-${other}/linux_${other}/koffi.node`,
      `onnxruntime-node/bin/napi-v6/linux/${other}/onnxruntime_binding.node`,
      'onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node',
      'onnxruntime-node/bin/napi-v6/darwin/arm64/onnxruntime_binding.node',
      '@transcribe-cpp/win32-x64-cpu-vulkan/transcribe.dll',
      '@transcribe-cpp/darwin-arm64-metal/libtranscribe.dylib',
      '@koromix/koffi-win32-x64/win32_x64/koffi.node',
      '@koromix/koffi-darwin-arm64/darwin_arm64/koffi.node',
      '@img/sharp-darwin-arm64/lib/sharp.node',
      '@img/sharp-win32-x64/lib/sharp.node',
      '@img/sharp-linuxmusl-x64/lib/sharp.node',
      '@img/sharp-libvips-linuxmusl-x64/lib/libvips.so.42',
      '@img/sharp-linux-arm/lib/sharp.node',
      'onnxruntime-web/dist/ort.min.js',
    ]) {
      expect(filter(path.join(repoRoot, 'node_modules', file), fakeFileStat), `linux/${arch} should exclude ${file}`).toBe(false);
    }
    expect(filter(path.join(repoRoot, 'node_modules/@img/colour/index.js'), fakeFileStat)).toBe(true);
  });

  it.each(['arm64', 'x64'])('ships only matching native modules in the %s Mac app', (arch) => {
    const config = loadMergedBuildConfig();
    const filter = getNodeModuleFileMatcher(
      repoRoot,
      repoRoot,
      (s) => s.replaceAll('${arch}', arch),
      config.mac as Record<string, unknown>,
      createMockPackager(config).info,
    ).createFilter();
    for (const cpu of ['arm64', 'x64']) {
      const backend = cpu === 'arm64' ? 'metal' : 'cpu';
      for (const file of [
        `@transcribe-cpp/darwin-${cpu}-${backend}/libtranscribe.dylib`,
        `@koromix/koffi-darwin-${cpu}/darwin_${cpu}/koffi.node`,
        `onnxruntime-node/bin/napi-v6/darwin/${cpu}/onnxruntime_binding.node`,
        `@img/sharp-darwin-${cpu}/lib/sharp.node`,
        `@img/sharp-libvips-darwin-${cpu}/lib/libvips.dylib`,
      ]) {
        expect(filter(path.join(repoRoot, 'node_modules', file), fakeFileStat), file).toBe(cpu === arch);
      }
    }
    expect(filter(path.join(repoRoot, 'node_modules/@img/colour/index.js'), fakeFileStat)).toBe(true);
  });

  it('grants the Snap build audio recording alongside the default plugs', () => {
    const config = loadMergedBuildConfig();
    const snap = config.snap as { plugs?: unknown } | undefined;
    expect(Array.isArray(snap?.plugs)).toBe(true);
    expect(snap?.plugs).toEqual(expect.arrayContaining(['default', 'audio-record']));
  });

  it('explicitly unpacks transcribe-cpp, koffi, @koromix, and onnxruntime-node binaries', () => {
    const config = loadMergedBuildConfig();
    const matchers = getFileMatchers(config, 'asarUnpack', repoRoot, {
      macroExpander: (s: string) => s,
      customBuildOptions: config.win as Record<string, unknown>,
      globalOutDir: path.join(repoRoot, 'release'),
      defaultSrc: repoRoot,
    });
    expect(matchers).not.toBeNull();
    const filter = matchers![0].createFilter();

    for (const unpacked of [
      'node_modules/@transcribe-cpp/win32-x64-cpu-vulkan/transcribe.dll',
      'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
      'node_modules/@img/sharp-libvips-linux-x64/lib/libvips-cpp.so.8.18.7',
      'node_modules/koffi/index.cjs',
      'node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll',
    ]) {
      expect(filter(path.join(repoRoot, unpacked), fakeFileStat), `asarUnpack should match ${unpacked}`).toBe(true);
    }
  });
});
