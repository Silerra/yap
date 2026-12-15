import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultSettings } from '../../src/main/defaults';
import { transcribe } from '../../src/main/dictation/pipeline';
import {
  TranscribeGgufEngine,
  type TranscribeCppModelHandle,
  type TranscribeCppModule,
} from '../../src/main/local-engines/gguf-engine';
import { LocalEngineRegistry } from '../../src/main/local-engines/registry';
import { LocalModelError, type LocalTranscriptionEngine } from '../../src/main/local-engines/types';
import { LocalModelManager } from '../../src/main/local-model';
import {
  BUILTIN_LOCAL_MODELS,
  DEFAULT_LOCAL_MODEL_ID,
  getRecommendedModelsForLanguage,
} from '../../src/shared/local-models';
import type { AppSettings } from '../../src/shared/types';
import { buildSyntheticGguf } from '../fixtures/gguf';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

/** Builds a valid 16 kHz mono 16-bit PCM WAV buffer with a few silent samples. */
function buildSilentWav(sampleCount = 160): Uint8Array {
  const dataBytes = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 4, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 4, 'ascii');
  buffer.write('fmt ', 12, 4, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(16_000, 24);
  buffer.writeUInt32LE(32_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 4, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  return new Uint8Array(buffer);
}

function makeFakeWhisperEngine(readyIds = new Set<string>()): LocalTranscriptionEngine {
  return {
    id: 'whisper-onnx',
    supportedFormats: ['transformers-onnx'],
    isRuntimeAvailable: async () => ({ available: true }),
    inspectModel: async (_dir, model) => ({
      status: readyIds.has(model.id) ? 'ready' : 'not-downloaded',
      canResume: false,
      partialBytes: 0,
    }),
    prepareModel: async (_dir, model) => {
      readyIds.add(model.id);
    },
    deleteModel: async (_dir, model) => {
      readyIds.delete(model.id);
    },
    transcribe: async ({ model }) => `whisper:${model.id}`,
  };
}

describe('language-specific catalog recommendations', () => {
  it('returns verified German models only when German is explicitly selected', () => {
    const german = getRecommendedModelsForLanguage('de');
    const ids = german.map((model) => model.id);
    expect(ids).toContain('primeline/parakeet-primeline-q4-k-m');
    expect(ids).toContain('cohere/cohere-transcribe-2.0-nano-q4-k-m');
    expect(ids).toContain('cohere/cohere-transcribe-2.0-q4-k-m');

    for (const model of german) {
      expect(model.license?.id).toBeTruthy();
      expect(model.download?.url.startsWith('https://huggingface.co/')).toBe(true);
      expect(model.download?.sha256).toMatch(/^[a-f0-9]{64}$/);
    }

    expect(getRecommendedModelsForLanguage('')).toEqual([]);
    expect(getRecommendedModelsForLanguage('en')).toEqual([]);
    expect(getRecommendedModelsForLanguage('fr')).toEqual([]);
  });
});

describe('TranscribeGgufEngine with mocked native runtime', () => {
  it('transcribes valid GGUF models, passes explicit German language and disposes on delete', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'yap-engine-test-'));
    tempDirs.push(root);
    const libName =
      process.platform === 'darwin'
        ? 'libtranscribe.dylib'
        : process.platform === 'win32'
          ? 'transcribe.dll'
          : 'libtranscribe.so';
    const fakeLibDir = path.join(root, 'native');
    await mkdir(fakeLibDir, { recursive: true });
    await writeFile(path.join(fakeLibDir, libName), 'stub');

    const parakeet = BUILTIN_LOCAL_MODELS.find((m) => m.id === 'primeline/parakeet-primeline-q4-k-m')!;
    const modelsDir = path.join(root, 'models');
    const modelFile = path.join(modelsDir, parakeet.filePath!);
    await mkdir(path.dirname(modelFile), { recursive: true });
    await writeFile(modelFile, buildSyntheticGguf());

    const dispose = vi.fn();
    const runTranscribe = vi.fn(async (_pcm: Float32Array, _opts?: { language?: string; timestamps?: string }) => ({
      text: '  Hallo Welt  ',
    }));
    const handle: TranscribeCppModelHandle = {
      capabilities: { languages: ['de', 'en'] },
      transcribe: runTranscribe,
      dispose,
    };
    const load = vi.fn(async () => handle);
    const mod: TranscribeCppModule = {
      artifactDir: () => fakeLibDir,
      TranscribeModel: { load },
    };

    const engine = new TranscribeGgufEngine({ loadModule: async () => mod });
    expect((await engine.isRuntimeAvailable()).available).toBe(true);
    expect((await engine.inspectModel(modelsDir, parakeet)).status).toBe('ready');

    const text = await engine.transcribe({
      wav: buildSilentWav(),
      modelsDirectory: modelsDir,
      model: parakeet,
      language: 'de',
    });
    expect(text).toBe('Hallo Welt');
    expect(load).toHaveBeenCalledWith(modelFile, { backend: 'auto' });
    expect(runTranscribe).toHaveBeenCalledWith(expect.any(Float32Array), {
      timestamps: 'none',
      language: 'de',
    });

    // Unsupported language falls back cleanly to auto (omitting language).
    await engine.transcribe({
      wav: buildSilentWav(),
      modelsDirectory: modelsDir,
      model: parakeet,
      language: 'sv',
    });
    expect(runTranscribe).toHaveBeenLastCalledWith(expect.any(Float32Array), {
      timestamps: 'none',
    });

    await engine.deleteModel(modelsDir, parakeet);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect((await engine.inspectModel(modelsDir, parakeet)).status).toBe('not-downloaded');
  });

  it('reuses a validated handle only while the same model file is present', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'yap-engine-test-'));
    tempDirs.push(root);
    const model = BUILTIN_LOCAL_MODELS.find((item) => item.architecture === 'parakeet')!;
    const file = path.join(root, model.filePath!);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, buildSyntheticGguf());
    const dispose = vi.fn();
    const load = vi.fn(async () => ({ transcribe: async () => ({ text: 'ok' }), dispose }));
    const engine = new TranscribeGgufEngine({
      loadModule: async () => ({ artifactDir: () => root, TranscribeModel: { load } }),
    });
    vi.spyOn(engine, 'isRuntimeAvailable').mockResolvedValue({ available: true });
    const run = () => engine.transcribe({ model, modelsDirectory: root, wav: buildSilentWav(), language: 'de' });
    await engine.warmUp(root, model);
    await run();
    expect(load).toHaveBeenCalledTimes(1);
    await writeFile(file + '.new', buildSyntheticGguf({ tensorCount: 11 }));
    await rename(file + '.new', file);
    await run();
    expect(load).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(1);
    await writeFile(file, buildSyntheticGguf({ magic: 'oops' }));
    await expect(run()).rejects.toMatchObject({ code: 'corrupted' });
    await rename(file, file + '.old');
    await expect(run()).rejects.toMatchObject({ code: 'missing' });
    expect(load).toHaveBeenCalledTimes(2);
    await engine.dispose();
  });

  it('waits for the last native call before disposing and retries a failed load', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'yap-engine-test-'));
    tempDirs.push(root);
    const model = BUILTIN_LOCAL_MODELS.find((item) => item.architecture === 'parakeet')!;
    const file = path.join(root, model.filePath!);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, buildSyntheticGguf());
    const dispose = vi.fn();
    let started!: () => void;
    let finish!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const transcribe = async () => {
      started();
      await pending;
      return { text: 'ok' };
    };
    const load = vi.fn(async () => ({ transcribe, dispose })).mockRejectedValueOnce(new Error('load failed'));
    const engine = new TranscribeGgufEngine({
      loadModule: async () => ({ artifactDir: () => root, TranscribeModel: { load } }),
    });
    vi.spyOn(engine, 'isRuntimeAvailable').mockResolvedValue({ available: true });
    const run = () => engine.transcribe({ model, modelsDirectory: root, wav: buildSilentWav(), language: 'de' });
    await expect(run()).rejects.toMatchObject({ code: 'transcription-failed' });
    const result = run();
    await entered;
    const closing = engine.dispose();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(dispose).not.toHaveBeenCalled();
    finish();
    await expect(result).resolves.toBe('ok');
    await closing;
    expect(load).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('warms up the model with one second of silence and never overlaps native calls', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'yap-engine-test-'));
    tempDirs.push(root);
    const libName =
      process.platform === 'darwin'
        ? 'libtranscribe.dylib'
        : process.platform === 'win32'
          ? 'transcribe.dll'
          : 'libtranscribe.so';
    const fakeLibDir = path.join(root, 'native');
    await mkdir(fakeLibDir, { recursive: true });
    await writeFile(path.join(fakeLibDir, libName), 'stub');

    const parakeet = BUILTIN_LOCAL_MODELS.find((m) => m.id === 'primeline/parakeet-primeline-q4-k-m')!;
    const modelsDir = path.join(root, 'models');
    const modelFile = path.join(modelsDir, parakeet.filePath!);
    await mkdir(path.dirname(modelFile), { recursive: true });
    await writeFile(modelFile, buildSyntheticGguf());

    let running = 0;
    let maxRunning = 0;
    const inputLengths: number[] = [];
    const runTranscribe = vi.fn(async (pcm: Float32Array) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      inputLengths.push(pcm.length);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running -= 1;
      return { text: 'Hallo' };
    });
    const handle: TranscribeCppModelHandle = {
      capabilities: { languages: ['de'] },
      transcribe: runTranscribe,
      dispose: vi.fn(),
    };
    const load = vi.fn(async () => handle);
    const engine = new TranscribeGgufEngine({
      loadModule: async () => ({ artifactDir: () => fakeLibDir, TranscribeModel: { load } }),
    });

    const warm = engine.warmUp(modelsDir, parakeet);
    const real = engine.transcribe({
      wav: buildSilentWav(),
      modelsDirectory: modelsDir,
      model: parakeet,
      language: 'de',
    });
    await Promise.all([warm, real]);

    expect(load).toHaveBeenCalledTimes(1);
    expect(inputLengths).toContain(16_000);
    expect(runTranscribe).toHaveBeenCalledTimes(2);
    expect(maxRunning).toBe(1);

    // Warm-up of a model that is not downloaded is a quiet no-op, not an error.
    const missing = BUILTIN_LOCAL_MODELS.find((m) => m.engine === 'transcribe-gguf' && m.id !== parakeet.id)!;
    await expect(engine.warmUp(modelsDir, missing)).resolves.toBeUndefined();
  });

  it('reports corrupted files and unavailable runtime cleanly without crashing', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'yap-engine-test-'));
    tempDirs.push(root);
    const modelsDir = path.join(root, 'models');
    const parakeet = BUILTIN_LOCAL_MODELS.find((m) => m.id === 'primeline/parakeet-primeline-q4-k-m')!;
    const modelFile = path.join(modelsDir, parakeet.filePath!);
    await mkdir(path.dirname(modelFile), { recursive: true });
    await writeFile(modelFile, Buffer.from('corrupted bytes'.repeat(120)));

    const unavailableEngine = new TranscribeGgufEngine({
      loadModule: async () => {
        throw new Error('native library missing');
      },
    });
    expect((await unavailableEngine.isRuntimeAvailable()).available).toBe(false);
    expect((await unavailableEngine.inspectModel(modelsDir, parakeet)).status).toBe('corrupted');

    await expect(
      unavailableEngine.transcribe({
        wav: buildSilentWav(),
        modelsDirectory: modelsDir,
        model: parakeet,
        language: 'de',
      }),
    ).rejects.toMatchObject({ code: 'corrupted' });

    // Valid GGUF file but runtime unavailable:
    await writeFile(modelFile, buildSyntheticGguf());
    await expect(
      unavailableEngine.transcribe({
        wav: buildSilentWav(),
        modelsDirectory: modelsDir,
        model: parakeet,
        language: 'de',
      }),
    ).rejects.toMatchObject({ code: 'runtime-unavailable' });
  });
});

describe('LocalModelManager and pipeline dispatch', () => {
  it('imports a valid local GGUF file, routes transcription by engine, and falls back when deleted', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'yap-mgr-test-'));
    tempDirs.push(root);

    const externalFile = path.join(root, 'parakeet-primeline-Q4_K_M.gguf');
    await writeFile(externalFile, buildSyntheticGguf());

    const whisperReady = new Set<string>([DEFAULT_LOCAL_MODEL_ID]);
    const whisperEngine = makeFakeWhisperEngine(whisperReady);

    const fakeLibDir = path.join(root, 'native');
    const libName =
      process.platform === 'darwin'
        ? 'libtranscribe.dylib'
        : process.platform === 'win32'
          ? 'transcribe.dll'
          : 'libtranscribe.so';
    await mkdir(fakeLibDir, { recursive: true });
    await writeFile(path.join(fakeLibDir, libName), 'stub');

    const ggufEngine = new TranscribeGgufEngine({
      loadModule: async () => ({
        artifactDir: () => fakeLibDir,
        TranscribeModel: {
          load: async () => ({
            capabilities: { languages: ['de'] },
            transcribe: async () => ({ text: 'Parakeet Ergebnis' }),
            dispose: () => undefined,
          }),
        },
      }),
    });

    const registry = new LocalEngineRegistry([whisperEngine, ggufEngine]);
    let settings: AppSettings = {
      ...createDefaultSettings(),
      storageDirectory: path.join(root, 'storage'),
      transcriptionMode: 'local',
      localModel: DEFAULT_LOCAL_MODEL_ID,
    };

    const onChange = vi.fn();
    const manager = new LocalModelManager(() => settings, onChange, registry);

    // Import valid GGUF into structured storage/models/custom/...
    const imported = await manager.importLocalFile(externalFile);
    expect(imported.id.startsWith('custom:')).toBe(true);
    expect(imported.architecture).toBe('parakeet');
    expect(imported.filePath.startsWith('custom/')).toBe(true);

    // Reject a chat LLM GGUF on import.
    const badFile = path.join(root, 'chat-llm.gguf');
    await writeFile(badFile, buildSyntheticGguf({ kv: [{ key: 'general.architecture', value: 'llama' }] }));
    await expect(manager.importLocalFile(badFile)).rejects.toBeInstanceOf(LocalModelError);

    // Activate imported custom model and verify pipeline routes to GGUF engine.
    settings = { ...settings, customLocalModels: [imported], localModel: imported.id };
    expect(await manager.refresh()).toBe(true);

    const ggufResult = await transcribe(settings, { wav: buildSilentWav(), opus: null }, [], [], {
      localRegistry: registry,
    });
    expect(ggufResult).toEqual({ text: 'Parakeet Ergebnis', source: 'local', uploadBytes: null });

    // Switching back to Whisper routes to Whisper engine.
    settings = { ...settings, localModel: DEFAULT_LOCAL_MODEL_ID };
    const whisperResult = await transcribe(settings, { wav: buildSilentWav(), opus: null }, [], [], {
      localRegistry: registry,
    });
    expect(whisperResult).toEqual({
      text: `whisper:${DEFAULT_LOCAL_MODEL_ID}`,
      source: 'local',
      uploadBytes: null,
    });

    // Deleting the active custom model suggests a ready fallback model.
    settings = { ...settings, localModel: imported.id };
    await manager.refresh();
    const deleted = await manager.deleteModel(imported.id);
    expect(deleted.removedCustom).toBe(true);
    expect(deleted.fallbackModelId).toBe(DEFAULT_LOCAL_MODEL_ID);
  });

  it('validates remote model URLs and optional SHA-256 format', () => {
    const settings = createDefaultSettings();
    const manager = new LocalModelManager(() => settings, () => undefined);

    const entry = manager.createRemoteModelEntry({
      input: 'handy-computer/parakeet-primeline-gguf/parakeet-primeline-Q4_K_M.gguf',
      label: 'Parakeet Remote',
      sha256: 'a'.repeat(64),
    });
    expect(entry.source).toBe('custom-hf');
    expect(entry.downloadUrl).toBe(
      'https://huggingface.co/handy-computer/parakeet-primeline-gguf/resolve/main/parakeet-primeline-Q4_K_M.gguf',
    );
    expect(entry.sha256).toBe('a'.repeat(64));

    expect(() =>
      manager.createRemoteModelEntry({
        input: 'http://insecure.example/model.gguf',
      }),
    ).toThrow(LocalModelError);

    expect(() =>
      manager.createRemoteModelEntry({
        input: 'https://example.org/model.gguf',
        sha256: 'not-hex',
      }),
    ).toThrow(LocalModelError);
  });
});
