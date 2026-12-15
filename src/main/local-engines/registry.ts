import {
  buildLocalModelCatalog,
  findLocalModel,
  type CustomLocalModelEntry,
  type LocalModelDescriptor,
  type LocalModelEngine,
} from '../../shared/local-models';
import { t } from '../i18n';
import { TranscribeGgufEngine } from './gguf-engine';
import {
  LocalModelError,
  type LocalDownloadProgress,
  type LocalTranscriptionEngine,
  type ModelInspection,
  type RuntimeAvailability,
} from './types';
import { WhisperOnnxEngine } from './whisper-engine';

export class LocalEngineRegistry {
  private readonly engines = new Map<LocalModelEngine, LocalTranscriptionEngine>();

  constructor(engines?: readonly LocalTranscriptionEngine[]) {
    const list = engines ?? [new WhisperOnnxEngine(), new TranscribeGgufEngine()];
    for (const engine of list) {
      this.engines.set(engine.id, engine);
    }
  }

  getEngine(id: LocalModelEngine): LocalTranscriptionEngine {
    const engine = this.engines.get(id);
    if (!engine) {
      throw new LocalModelError('runtime-unavailable', t().local.runtimeUnavailable);
    }
    return engine;
  }

  resolveModel(modelId: string, customModels: readonly CustomLocalModelEntry[] = []): LocalModelDescriptor {
    const descriptor = findLocalModel(modelId, customModels);
    if (!descriptor) {
      throw new LocalModelError('missing', t().status.localModelMissingDetail);
    }
    return descriptor;
  }

  listCatalog(customModels: readonly CustomLocalModelEntry[] = []): LocalModelDescriptor[] {
    return buildLocalModelCatalog(customModels);
  }

  async isRuntimeAvailable(engineId: LocalModelEngine): Promise<RuntimeAvailability> {
    const engine = this.engines.get(engineId);
    if (!engine) return { available: false, reason: t().local.runtimeUnavailable };
    return engine.isRuntimeAvailable();
  }

  async inspectModel(
    modelsDirectory: string,
    model: LocalModelDescriptor,
  ): Promise<{ inspection: ModelInspection; runtime: RuntimeAvailability }> {
    const engine = this.getEngine(model.engine);
    const [inspection, runtime] = await Promise.all([
      engine.inspectModel(modelsDirectory, model),
      engine.isRuntimeAvailable(),
    ]);
    return { inspection, runtime };
  }

  async prepareModel(
    modelsDirectory: string,
    model: LocalModelDescriptor,
    options?: { signal?: AbortSignal; onProgress?: (progress: LocalDownloadProgress) => void },
  ): Promise<void> {
    const engine = this.getEngine(model.engine);
    await engine.prepareModel(modelsDirectory, model, options);
  }

  async deleteModel(modelsDirectory: string, model: LocalModelDescriptor): Promise<void> {
    const engine = this.getEngine(model.engine);
    await engine.deleteModel(modelsDirectory, model);
  }

  async warmUp(modelsDirectory: string, model: LocalModelDescriptor): Promise<void> {
    const engine = this.getEngine(model.engine);
    await engine.warmUp?.(modelsDirectory, model);
  }

  async transcribe(options: {
    wav: Uint8Array;
    modelsDirectory: string;
    modelId: string;
    customModels?: readonly CustomLocalModelEntry[];
    language: string;
  }): Promise<string> {
    const descriptor = this.resolveModel(options.modelId, options.customModels);
    const engine = this.getEngine(descriptor.engine);
    return engine.transcribe({
      wav: options.wav,
      modelsDirectory: options.modelsDirectory,
      model: descriptor,
      language: options.language,
    });
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.engines.values()].map((engine) => engine.dispose?.()));
  }
}

let defaultRegistry: LocalEngineRegistry | null = null;

export function getDefaultLocalEngineRegistry(): LocalEngineRegistry {
  defaultRegistry ??= new LocalEngineRegistry();
  return defaultRegistry;
}
