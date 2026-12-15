import { existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { formatNumber } from '../../shared/i18n';
import type { LocalModelDescriptor } from '../../shared/local-models';
import { currentLocale, t } from '../i18n';
import { decodePcm16Wav } from '../local-whisper';
import {
  downloadModelFile,
  getPartialDownloadSize,
  getPartPath,
  ModelDownloadError,
  type FetchLike,
} from '../model-downloader';
import { assertInsideModelsDirectory, validateGgufFile } from '../model-validation';
import {
  LocalModelError,
  type LocalDownloadProgress,
  type LocalTranscriptionEngine,
  type ModelInspection,
  type RuntimeAvailability,
} from './types';

export interface TranscribeCppModelHandle {
  capabilities?: { languages?: string[] };
  roles?: readonly string[];
  transcribe(pcm: Float32Array, opts?: { language?: string; timestamps?: string }): Promise<{ text: string }>;
  dispose(): void;
}

export interface TranscribeCppModule {
  artifactDir(): string;
  TranscribeModel: {
    load(modelPath: string, opts?: { backend?: string }): Promise<TranscribeCppModelHandle>;
  };
}

export type TranscribeCppLoader = () => Promise<TranscribeCppModule>;

/** One second of 16 kHz audio, enough to touch every weight and build the compute graphs. */
const WARM_UP_SAMPLES = 16_000;

const LIB_NAME =
  process.platform === 'darwin'
    ? 'libtranscribe.dylib'
    : process.platform === 'win32'
      ? 'transcribe.dll'
      : 'libtranscribe.so';

function platformProviderPackage(): string | null {
  if (process.platform === 'darwin') {
    if (process.arch === 'arm64') return '@transcribe-cpp/darwin-arm64-metal';
    if (process.arch === 'x64') return '@transcribe-cpp/darwin-x64-cpu';
  } else if (process.platform === 'win32' && process.arch === 'x64') {
    return '@transcribe-cpp/win32-x64-cpu-vulkan';
  } else if (process.platform === 'linux') {
    if (process.arch === 'x64') return '@transcribe-cpp/linux-x64-cpu-vulkan';
    if (process.arch === 'arm64') return '@transcribe-cpp/linux-arm64-cpu-vulkan';
  }
  return null;
}

/**
 * In packaged Electron apps, `require.resolve` points inside `app.asar`, while
 * `dlopen` needs the unpacked file under `app.asar.unpacked`. Pointing
 * `TRANSCRIBE_LIBRARY` at the unpacked library keeps `transcribe-cpp` working
 * without patching the dependency.
 */
function ensureUnpackedLibraryEnv(): void {
  if (process.env.TRANSCRIBE_LIBRARY) return;
  const provider = platformProviderPackage();
  if (!provider) return;
  try {
    const req = createRequire(import.meta.url);
    const pkgDir = path.dirname(req.resolve(`${provider}/package.json`));
    const asarSegment = `${path.sep}app.asar${path.sep}`;
    if (pkgDir.includes(asarSegment)) {
      const unpackedDir = pkgDir.replace(asarSegment, `${path.sep}app.asar.unpacked${path.sep}`);
      const candidate = path.join(unpackedDir, LIB_NAME);
      if (existsSync(candidate)) {
        process.env.TRANSCRIBE_LIBRARY = candidate;
      }
    }
  } catch {
    // Package not installed; handled cleanly by isRuntimeAvailable().
  }
}

export function resolveGgufModelPath(modelsDirectory: string, model: LocalModelDescriptor): string {
  if (!model.filePath) {
    throw new LocalModelError('invalid-model', t().local.invalidModelFile);
  }
  return assertInsideModelsDirectory(modelsDirectory, model.filePath);
}

function mapDownloadError(error: unknown): LocalModelError {
  if (error instanceof LocalModelError) return error;
  if (error instanceof ModelDownloadError) {
    switch (error.code) {
      case 'download-canceled':
        return new LocalModelError('download-canceled', t().local.downloadCanceled);
      case 'checksum-mismatch':
        return new LocalModelError('checksum-mismatch', t().local.checksumMismatch);
      case 'disk-full':
        return new LocalModelError('disk-full', t().local.diskFull);
      case 'invalid-model':
        return new LocalModelError('invalid-model', error.message || t().local.invalidModelFile);
      default:
        return new LocalModelError('download-failed', t().local.downloadFailed(error.detail ?? error.message));
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  return new LocalModelError('download-failed', t().local.downloadFailed(message));
}

function mapRuntimeError(error: unknown): LocalModelError {
  if (error instanceof LocalModelError) return error;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);

  if (name === 'ModelFileNotFound') {
    return new LocalModelError('missing', t().status.localModelMissingDetail);
  }
  if (name === 'ModelLoadError' || name === 'UnsupportedRole') {
    return new LocalModelError('corrupted', t().local.corruptedModel);
  }
  if (name === 'OutOfMemory') {
    return new LocalModelError('transcription-failed', t().local.outOfMemory);
  }
  if (name === 'BackendError' || name === 'AbiError' || name === 'VersionMismatch') {
    return new LocalModelError('runtime-unavailable', t().local.runtimeUnavailable);
  }
  return new LocalModelError('transcription-failed', t().local.transcriptionFailed(message));
}

export class TranscribeGgufEngine implements LocalTranscriptionEngine {
  readonly id = 'transcribe-gguf' as const;
  readonly supportedFormats = ['gguf'] as const;

  private readonly loadModule: TranscribeCppLoader;
  private readonly fetchImpl?: FetchLike;
  private readonly allowInsecureHttp: boolean;
  private cachedAvailability: RuntimeAvailability | null = null;
  private loaded: { filePath: string; identity: string; handle: TranscribeCppModelHandle } | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: { loadModule?: TranscribeCppLoader; fetchImpl?: FetchLike; allowInsecureHttp?: boolean } = {}) {
    this.loadModule = options.loadModule ?? (() => import('transcribe-cpp') as unknown as Promise<TranscribeCppModule>);
    this.fetchImpl = options.fetchImpl;
    this.allowInsecureHttp = options.allowInsecureHttp ?? false;
  }

  async isRuntimeAvailable(): Promise<RuntimeAvailability> {
    if (this.cachedAvailability) return this.cachedAvailability;
    ensureUnpackedLibraryEnv();
    try {
      const mod = await this.loadModule();
      const dir = mod.artifactDir();
      const libPath = process.env.TRANSCRIBE_LIBRARY ?? path.join(dir, LIB_NAME);
      if (!existsSync(libPath)) {
        this.cachedAvailability = { available: false, reason: t().local.runtimeUnavailable };
        return this.cachedAvailability;
      }
      this.cachedAvailability = { available: true };
      return this.cachedAvailability;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.cachedAvailability = {
        available: false,
        reason: detail ? `${t().local.runtimeUnavailable} (${detail})` : t().local.runtimeUnavailable,
      };
      return this.cachedAvailability;
    }
  }

  async inspectModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<ModelInspection> {
    const filePath = resolveGgufModelPath(modelsDirectory, model);
    const partialBytes = await getPartialDownloadSize(filePath);
    const canResume = partialBytes > 0 && Boolean(model.download?.url);

    if (!existsSync(filePath)) {
      return { status: 'not-downloaded', canResume, partialBytes };
    }

    const validation = await validateGgufFile(filePath, { requireExtension: false });
    if (!validation.valid) {
      return {
        status: 'corrupted',
        canResume,
        partialBytes,
        error: t().local.corruptedModel,
      };
    }

    return { status: 'ready', canResume: false, partialBytes: 0 };
  }

  async prepareModel(
    modelsDirectory: string,
    model: LocalModelDescriptor,
    options: { signal?: AbortSignal; onProgress?: (progress: LocalDownloadProgress) => void } = {},
  ): Promise<void> {
    const filePath = resolveGgufModelPath(modelsDirectory, model);
    const inspection = await this.inspectModel(modelsDirectory, model);
    if (inspection.status === 'ready') {
      return;
    }
    if (inspection.status === 'corrupted') {
      await rm(filePath, { force: true });
    }
    if (!model.download?.url) {
      throw new LocalModelError('missing', t().status.localModelMissingDetail);
    }

    const megabytes = (value: number) => formatNumber(Math.round(value / (1024 * 1024)), currentLocale());

    try {
      await downloadModelFile({
        url: model.download.url,
        destinationPath: filePath,
        expectedSha256: model.download.sha256,
        expectedSizeBytes: model.download.sizeBytes,
        signal: options.signal,
        fetchImpl: this.fetchImpl,
        allowInsecureHttp: this.allowInsecureHttp,
        onProgress: ({ progress, loadedBytes, totalBytes }) => {
          const detail =
            totalBytes > 0
              ? t().local.progress(megabytes(loadedBytes), megabytes(totalBytes))
              : t().local.progressUnknown(megabytes(loadedBytes));
          options.onProgress?.({ progress, detail, loadedBytes, totalBytes });
        },
        validateFile: async (partPath) => {
          const result = await validateGgufFile(partPath, { requireExtension: false });
          if (!result.valid) {
            const message =
              result.reason === 'unsupported-architecture'
                ? t().local.unsupportedArchitecture(result.architecture ?? 'unknown')
                : t().local.invalidModelFile;
            throw new ModelDownloadError('invalid-model', message);
          }
        },
      });
    } catch (error) {
      throw mapDownloadError(error);
    }
  }

  async deleteModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<void> {
    const filePath = resolveGgufModelPath(modelsDirectory, model);
    await this.runExclusive(async () => {
      if (this.loaded?.filePath === filePath) this.releaseLoadedModel();
      await rm(filePath, { force: true });
      await rm(getPartPath(filePath), { force: true });

      const parentDir = path.dirname(filePath);
      if (path.resolve(parentDir) !== path.resolve(modelsDirectory)) {
        const remaining = await readdir(parentDir).catch(() => null);
        if (remaining && remaining.length === 0) {
          await rm(parentDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    });
  }

  /** Called inside the queue so a replacement cannot dispose an in-flight model. */
  private async getLoadedModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<TranscribeCppModelHandle> {
    const filePath = resolveGgufModelPath(modelsDirectory, model);
    const info = await stat(filePath, { bigint: true }).catch(() => null);
    if (!info) throw new LocalModelError('missing', t().status.localModelMissingDetail);

    // Check both atomic replacements and in-place edits without parsing the tokenizer on every dictation.
    const identity = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
    if (this.loaded?.filePath === filePath && this.loaded.identity === identity) return this.loaded.handle;

    const inspection = await this.inspectModel(modelsDirectory, model);
    if (inspection.status === 'not-downloaded') {
      throw new LocalModelError('missing', t().status.localModelMissingDetail);
    }
    if (inspection.status !== 'ready') throw new LocalModelError('corrupted', t().local.corruptedModel);
    const availability = await this.isRuntimeAvailable();
    if (!availability.available) {
      throw new LocalModelError('runtime-unavailable', t().local.runtimeUnavailable);
    }

    this.releaseLoadedModel();
    ensureUnpackedLibraryEnv();
    const mod = await this.loadModule();
    const handle = await mod.TranscribeModel.load(filePath, { backend: 'auto' });
    this.loaded = { filePath, identity, handle };
    return handle;
  }

  /** Runs native calls one at a time; a model handle is not safe for concurrent use. */
  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * Loads the model and runs a one second silent clip so the first real dictation
   * does not pay for paging in the weights and building the GPU compute graphs.
   */
  async warmUp(modelsDirectory: string, model: LocalModelDescriptor): Promise<void> {
    await this.runExclusive(async () => {
      let handle: TranscribeCppModelHandle;
      try {
        handle = await this.getLoadedModel(modelsDirectory, model);
      } catch (error) {
        if (error instanceof LocalModelError && (error.code === 'missing' || error.code === 'corrupted')) return;
        throw mapRuntimeError(error);
      }
      try {
        await handle.transcribe(new Float32Array(WARM_UP_SAMPLES), { timestamps: 'none' });
      } catch {
        // The warm-up result is irrelevant. Real transcriptions report their own errors.
      }
    });
  }

  async transcribe(options: {
    wav: Uint8Array;
    modelsDirectory: string;
    model: LocalModelDescriptor;
    language: string;
  }): Promise<string> {
    return this.runExclusive(async () => {
      try {
        const handle = await this.getLoadedModel(options.modelsDirectory, options.model);
        const supportedLanguages = handle.capabilities?.languages ?? [];
        const language =
          options.language && (supportedLanguages.length === 0 || supportedLanguages.includes(options.language))
            ? options.language
            : undefined;
        const result = await handle.transcribe(decodePcm16Wav(options.wav), {
          timestamps: 'none',
          ...(language ? { language } : {}),
        });
        return (result.text ?? '').trim();
      } catch (error) {
        throw mapRuntimeError(error);
      }
    });
  }

  private releaseLoadedModel(): void {
    const current = this.loaded;
    this.loaded = null;
    current?.handle.dispose();
  }

  dispose(): Promise<void> {
    return this.runExclusive(async () => this.releaseLoadedModel());
  }
}
