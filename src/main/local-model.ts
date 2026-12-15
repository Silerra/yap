import { createHash } from 'node:crypto';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import {
  DEFAULT_LOCAL_MODEL_ID,
  findLocalModel,
  type AddRemoteLocalModelInput,
  type CustomLocalModelEntry,
  type LocalModelDescriptor,
  type LocalModelEntryState,
  type LocalModelStatus,
} from '../shared/local-models';
import type { AppSettings, LocalModelDownload } from '../shared/types';
import { t } from './i18n';
import { getDefaultLocalEngineRegistry, type LocalEngineRegistry } from './local-engines/registry';
import { LocalModelError } from './local-engines/types';
import {
  assertInsideModelsDirectory,
  parseRemoteModelSource,
  sanitizeModelFilename,
  validateGgufFile,
} from './model-validation';
import { getStoragePaths } from './storage';

const SHA256_HEX = /^[a-f0-9]{64}$/i;

function makeCustomModelId(seed: string, filename: string): string {
  const base = filename
    .replace(/\.gguf$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const hash = createHash('sha256').update(seed).digest('hex').slice(0, 8);
  return `custom:${base || 'model'}-${hash}`;
}

function isDiskFull(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOSPC' || code === 'EDQUOT';
}

function validationErrorMessage(result: Awaited<ReturnType<typeof validateGgufFile>>): string {
  switch (result.reason) {
    case 'invalid-extension':
      return t().local.invalidExtension;
    case 'too-small':
    case 'too-large':
      return t().local.invalidFileSize;
    case 'unsupported-architecture':
      return t().local.unsupportedArchitecture(result.architecture ?? 'unknown');
    default:
      return t().local.invalidModelFile;
  }
}

/**
 * Tracks all catalog and custom local speech models, manages resumable
 * downloads with cancellation and checksum verification, validates imported
 * models, and coordinates engine readiness.
 */
export class LocalModelManager {
  private ready = false;
  private activeStatus: LocalModelStatus = 'not-downloaded';
  private entries: LocalModelEntryState[] = [];
  private download: LocalModelDownload | null = null;
  private downloadPromise: Promise<void> | null = null;
  private downloadController: AbortController | null = null;

  constructor(
    private readonly getSettings: () => AppSettings,
    private readonly onChange: () => void,
    private readonly registry: LocalEngineRegistry = getDefaultLocalEngineRegistry(),
  ) {}

  get isReady(): boolean {
    return this.ready;
  }

  get activeModelStatus(): LocalModelStatus {
    return this.activeStatus;
  }

  get modelEntries(): LocalModelEntryState[] {
    return this.entries;
  }

  get currentDownload(): LocalModelDownload | null {
    return this.download;
  }

  async refresh(): Promise<boolean> {
    const settings = this.getSettings();
    const modelsDirectory = getStoragePaths(settings).models;
    const catalog = this.registry.listCatalog(settings.customLocalModels);

    const nextEntries: LocalModelEntryState[] = await Promise.all(
      catalog.map(async (descriptor) => {
        const { inspection, runtime } = await this.registry.inspectModel(modelsDirectory, descriptor);
        let status: LocalModelStatus;
        if (this.download?.model === descriptor.id) {
          status = 'downloading';
        } else if (!runtime.available && inspection.status === 'ready') {
          status = 'runtime-unavailable';
        } else {
          status = inspection.status;
        }
        return {
          descriptor,
          status,
          active: settings.localModel === descriptor.id,
          runtimeAvailable: runtime.available,
          runtimeReason: runtime.reason,
          canResume: inspection.canResume,
          partialBytes: inspection.partialBytes,
          error: inspection.error,
        };
      }),
    );

    const activeEntry = nextEntries.find((entry) => entry.active);
    const nextReady = Boolean(activeEntry && activeEntry.status === 'ready' && activeEntry.runtimeAvailable);
    const nextActiveStatus: LocalModelStatus = activeEntry?.status ?? 'not-downloaded';

    const changed =
      nextReady !== this.ready ||
      nextActiveStatus !== this.activeStatus ||
      JSON.stringify(nextEntries) !== JSON.stringify(this.entries);

    this.entries = nextEntries;
    this.ready = nextReady;
    this.activeStatus = nextActiveStatus;

    if (changed) {
      this.onChange();
    }
    return nextReady;
  }

  /** Downloads a specific local model (or the currently selected one). */
  downloadModel(modelId?: string): Promise<void> {
    const settings = this.getSettings();
    const targetId = modelId ?? settings.localModel;

    if (this.downloadPromise) {
      if (this.download?.model === targetId) {
        return this.downloadPromise;
      }
      return Promise.reject(new Error(t().local.downloadInProgress));
    }

    const descriptor = findLocalModel(targetId, settings.customLocalModels);
    if (!descriptor) {
      return Promise.reject(new LocalModelError('missing', t().status.localModelMissingDetail));
    }

    const controller = new AbortController();
    this.downloadController = controller;
    this.download = { model: descriptor.id, progress: 0, detail: t().local.starting };
    this.onChange();

    let lastReported = 0;
    const modelsDirectory = getStoragePaths(settings).models;

    this.downloadPromise = this.registry
      .prepareModel(modelsDirectory, descriptor, {
        signal: controller.signal,
        onProgress: ({ progress, detail }) => {
          const now = Date.now();
          if (now - lastReported < 150 && progress < 1) return;
          lastReported = now;
          this.download = { model: descriptor.id, progress, detail };
          this.onChange();
        },
      })
      .then(async () => {
        this.download = null;
        this.downloadController = null;
        await this.refresh();
        this.onChange();
      })
      .catch(async (error: unknown) => {
        this.download = null;
        this.downloadController = null;
        await this.refresh();
        this.onChange();
        if (error instanceof LocalModelError && error.code === 'download-canceled') {
          return;
        }
        throw error instanceof Error ? error : new Error(String(error));
      })
      .finally(() => {
        this.downloadPromise = null;
        this.downloadController = null;
      });

    return this.downloadPromise;
  }

  /** Backwards-compatible alias for downloading the selected model. */
  downloadSelected(): Promise<void> {
    return this.downloadModel();
  }

  cancelDownload(): void {
    this.downloadController?.abort();
  }

  /**
   * Deletes model files (and any partial download) for `modelId`.
   * Returns a fallback model ID if the deleted model was the active selection.
   */
  async deleteModel(modelId: string): Promise<{ removedCustom: boolean; fallbackModelId?: string }> {
    const settings = this.getSettings();
    const descriptor = findLocalModel(modelId, settings.customLocalModels);
    if (!descriptor) {
      return { removedCustom: false };
    }

    if (this.download?.model === modelId && this.downloadPromise) {
      this.cancelDownload();
      await this.downloadPromise.catch(() => undefined);
    }

    const modelsDirectory = getStoragePaths(settings).models;
    await this.registry.deleteModel(modelsDirectory, descriptor);
    await this.refresh();

    const removedCustom = descriptor.source !== 'catalog';
    let fallbackModelId: string | undefined;
    if (settings.localModel === modelId && removedCustom) {
      const readyAlternative = this.entries.find(
        (entry) => entry.descriptor.id !== modelId && entry.status === 'ready' && entry.runtimeAvailable,
      );
      fallbackModelId = readyAlternative?.descriptor.id ?? DEFAULT_LOCAL_MODEL_ID;
    }

    return { removedCustom, fallbackModelId };
  }

  /** Validates a local GGUF file and copies it into Yap's structured models directory. */
  async importLocalFile(sourceFilePath: string, customLabel?: string): Promise<CustomLocalModelEntry> {
    const validation = await validateGgufFile(sourceFilePath, { requireExtension: true });
    if (!validation.valid || !validation.header) {
      throw new LocalModelError('invalid-model', validationErrorMessage(validation));
    }

    const settings = this.getSettings();
    const modelsDirectory = getStoragePaths(settings).models;
    const safeFilename = sanitizeModelFilename(path.basename(sourceFilePath));
    const id = makeCustomModelId(`file:${sourceFilePath}:${validation.sizeBytes}`, safeFilename);
    const relativePath = `custom/${id.slice('custom:'.length)}/${safeFilename}`;
    const destinationPath = assertInsideModelsDirectory(modelsDirectory, relativePath);

    try {
      await mkdir(path.dirname(destinationPath), { recursive: true });
      await copyFile(sourceFilePath, destinationPath);
    } catch (error) {
      await rm(path.dirname(destinationPath), { recursive: true, force: true }).catch(() => undefined);
      if (isDiskFull(error)) {
        throw new LocalModelError('disk-full', t().local.diskFull);
      }
      throw new LocalModelError(
        'invalid-model',
        error instanceof Error ? error.message : String(error),
      );
    }

    const label =
      customLabel?.trim() ||
      validation.header.name ||
      safeFilename.replace(/\.gguf$/i, '');

    return {
      id,
      label: label.slice(0, 100),
      engine: 'transcribe-gguf',
      format: 'gguf',
      source: 'custom-file',
      filePath: relativePath,
      sizeBytes: validation.sizeBytes,
      languages: validation.header.languages.length > 0 ? validation.header.languages : ['multilingual'],
      architecture: validation.header.architecture ?? undefined,
      customOrigin: path.basename(sourceFilePath),
      addedAt: new Date().toISOString(),
    };
  }

  /** Validates and creates a custom model entry from an HTTPS URL or Hugging Face reference. */
  createRemoteModelEntry(input: AddRemoteLocalModelInput): CustomLocalModelEntry {
    const parsed = parseRemoteModelSource(input.input);
    if (!parsed) {
      throw new LocalModelError('invalid-model', t().local.invalidRemoteSource);
    }

    const trimmedSha = input.sha256?.trim();
    if (trimmedSha && !SHA256_HEX.test(trimmedSha)) {
      throw new LocalModelError('invalid-model', t().local.invalidChecksumFormat);
    }

    const id = makeCustomModelId(`remote:${parsed.url}`, parsed.filename);
    const relativePath = `custom/${id.slice('custom:'.length)}/${parsed.filename}`;
    const label = (input.label?.trim() || parsed.suggestedLabel).slice(0, 100);

    return {
      id,
      label,
      engine: 'transcribe-gguf',
      format: 'gguf',
      source: parsed.source,
      filePath: relativePath,
      sizeBytes: null,
      languages: ['multilingual'],
      downloadUrl: parsed.url,
      ...(trimmedSha ? { sha256: trimmedSha.toLowerCase() } : {}),
      customOrigin: parsed.origin,
      addedAt: new Date().toISOString(),
    };
  }

  /** Loads the active Whisper model into memory when local mode will need it. */
  warmUp(): void {
    const settings = this.getSettings();
    if (settings.transcriptionMode !== 'local' || !this.ready || this.downloadPromise) {
      return;
    }
    const descriptor: LocalModelDescriptor | undefined = findLocalModel(
      settings.localModel,
      settings.customLocalModels,
    );
    if (!descriptor) return;
    void this.registry.warmUp(getStoragePaths(settings).models, descriptor).catch((error) => {
      console.warn('[yap] local model could not be loaded:', error instanceof Error ? error.message : error);
    });
  }

  async dispose(): Promise<void> {
    this.cancelDownload();
    await this.registry.dispose();
  }
}
