import type { LocalModelDescriptor, LocalModelEngine, LocalModelFormat } from '../../shared/local-models';

export type LocalModelErrorCode =
  | 'missing'
  | 'corrupted'
  | 'checksum-mismatch'
  | 'disk-full'
  | 'download-canceled'
  | 'download-failed'
  | 'runtime-unavailable'
  | 'invalid-model'
  | 'transcription-failed';

export class LocalModelError extends Error {
  constructor(
    public readonly code: LocalModelErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LocalModelError';
  }
}

export interface LocalDownloadProgress {
  progress: number;
  detail: string;
  loadedBytes?: number;
  totalBytes?: number;
}

export interface RuntimeAvailability {
  available: boolean;
  reason?: string;
}

export interface ModelInspection {
  status: 'not-downloaded' | 'ready' | 'corrupted';
  canResume: boolean;
  partialBytes: number;
  error?: string;
}

export interface LocalTranscriptionEngine {
  readonly id: LocalModelEngine;
  readonly supportedFormats: readonly LocalModelFormat[];
  isRuntimeAvailable(): Promise<RuntimeAvailability>;
  inspectModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<ModelInspection>;
  prepareModel(
    modelsDirectory: string,
    model: LocalModelDescriptor,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: LocalDownloadProgress) => void;
    },
  ): Promise<void>;
  deleteModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<void>;
  transcribe(options: {
    wav: Uint8Array;
    modelsDirectory: string;
    model: LocalModelDescriptor;
    language: string;
  }): Promise<string>;
  warmUp?(modelsDirectory: string, model: LocalModelDescriptor): Promise<void>;
  dispose?(): Promise<void>;
}
