import { rm } from 'node:fs/promises';

import type { LocalModelDescriptor } from '../../shared/local-models';
import { t } from '../i18n';
import {
  clearLoadedWhisperModel,
  isLocalModelReady,
  prepareLocalModel,
  transcribeLocally,
} from '../local-whisper';
import { assertInsideModelsDirectory } from '../model-validation';
import {
  LocalModelError,
  type LocalDownloadProgress,
  type LocalTranscriptionEngine,
  type ModelInspection,
  type RuntimeAvailability,
} from './types';

function isDiskFull(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOSPC' || code === 'EDQUOT';
}

export class WhisperOnnxEngine implements LocalTranscriptionEngine {
  readonly id = 'whisper-onnx' as const;
  readonly supportedFormats = ['transformers-onnx'] as const;

  async isRuntimeAvailable(): Promise<RuntimeAvailability> {
    return { available: true };
  }

  async inspectModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<ModelInspection> {
    const ready = await isLocalModelReady(modelsDirectory, model.id);
    return {
      status: ready ? 'ready' : 'not-downloaded',
      canResume: false,
      partialBytes: 0,
    };
  }

  async prepareModel(
    modelsDirectory: string,
    model: LocalModelDescriptor,
    options: { signal?: AbortSignal; onProgress?: (progress: LocalDownloadProgress) => void } = {},
  ): Promise<void> {
    if (options.signal?.aborted) {
      throw new LocalModelError('download-canceled', t().local.downloadCanceled);
    }

    try {
      await prepareLocalModel(modelsDirectory, model.id, (progress) => {
        if (options.signal?.aborted) return;
        options.onProgress?.(progress);
      });
    } catch (error) {
      if (options.signal?.aborted) {
        throw new LocalModelError('download-canceled', t().local.downloadCanceled);
      }
      if (isDiskFull(error)) {
        throw new LocalModelError('disk-full', t().local.diskFull);
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new LocalModelError('download-failed', t().local.downloadFailed(message));
    }

    if (options.signal?.aborted) {
      clearLoadedWhisperModel(modelsDirectory, model.id);
      throw new LocalModelError('download-canceled', t().local.downloadCanceled);
    }
  }

  async deleteModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<void> {
    clearLoadedWhisperModel(modelsDirectory, model.id);
    const targetDir = assertInsideModelsDirectory(modelsDirectory, model.id);
    await rm(targetDir, { recursive: true, force: true });
  }

  async warmUp(modelsDirectory: string, model: LocalModelDescriptor): Promise<void> {
    await prepareLocalModel(modelsDirectory, model.id);
  }

  async transcribe(options: {
    wav: Uint8Array;
    modelsDirectory: string;
    model: LocalModelDescriptor;
    language: string;
  }): Promise<string> {
    const ready = await isLocalModelReady(options.modelsDirectory, options.model.id);
    if (!ready) {
      throw new LocalModelError('missing', t().status.localModelMissingDetail);
    }
    try {
      return await transcribeLocally({
        wav: options.wav,
        modelsDirectory: options.modelsDirectory,
        model: options.model.id,
        language: options.language,
      });
    } catch (error) {
      if (error instanceof LocalModelError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      throw new LocalModelError('transcription-failed', t().local.transcriptionFailed(message));
    }
  }
}
