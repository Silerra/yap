import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertInsideModelsDirectory,
  parseGgufHeader,
  parseRemoteModelSource,
  sanitizeModelFilename,
  validateGgufFile,
} from '../../src/main/model-validation';
import { buildSyntheticGguf } from '../fixtures/gguf';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('GGUF header parsing and validation', () => {
  it('accepts valid Parakeet and Cohere v2 GGUF files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-gguf-test-'));
    tempDirs.push(dir);

    const parakeetPath = path.join(dir, 'parakeet-primeline-Q4_K_M.gguf');
    await writeFile(parakeetPath, buildSyntheticGguf());

    const parakeet = await validateGgufFile(parakeetPath);
    expect(parakeet.valid).toBe(true);
    expect(parakeet.architecture).toBe('parakeet');
    expect(parakeet.header?.name).toBe('Parakeet Test');
    expect(parakeet.header?.languages).toEqual(['de', 'en']);

    const coherePath = path.join(dir, 'cohere-transcribe-2.0-nano-Q4_K_M.gguf');
    await writeFile(
      coherePath,
      buildSyntheticGguf({
        kv: [
          { key: 'general.architecture', value: 'cohere_v2' },
          { key: 'general.name', value: 'Cohere Transcribe 2 Nano' },
        ],
      }),
    );

    const cohere = await validateGgufFile(coherePath);
    expect(cohere.valid).toBe(true);
    expect(cohere.architecture).toBe('cohere_v2');
  });

  it('rejects non-ASR chat LLM GGUF architectures', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-gguf-test-'));
    tempDirs.push(dir);

    const llamaPath = path.join(dir, 'llama-3.gguf');
    await writeFile(
      llamaPath,
      buildSyntheticGguf({
        kv: [{ key: 'general.architecture', value: 'llama' }],
      }),
    );

    const result = await validateGgufFile(llamaPath);
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('unsupported-architecture');
    expect(result.architecture).toBe('llama');
  });

  it('rejects wrong extensions, tiny files, bad magic, unsupported versions and empty tensors', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-gguf-test-'));
    tempDirs.push(dir);

    const wrongExt = path.join(dir, 'model.bin');
    await writeFile(wrongExt, buildSyntheticGguf());
    expect((await validateGgufFile(wrongExt)).reason).toBe('invalid-extension');

    const tinyPath = path.join(dir, 'tiny.gguf');
    await writeFile(tinyPath, Buffer.from('GGUF', 'ascii'));
    expect((await validateGgufFile(tinyPath)).reason).toBe('too-small');

    const badMagic = path.join(dir, 'bad-magic.gguf');
    await writeFile(badMagic, buildSyntheticGguf({ magic: 'NOPE' }));
    expect((await validateGgufFile(badMagic)).reason).toBe('invalid-magic');

    const badVersion = path.join(dir, 'bad-version.gguf');
    await writeFile(badVersion, buildSyntheticGguf({ version: 99 }));
    expect((await validateGgufFile(badVersion)).reason).toBe('unsupported-version');

    const noTensors = path.join(dir, 'no-tensors.gguf');
    await writeFile(noTensors, buildSyntheticGguf({ tensorCount: 0 }));
    expect((await validateGgufFile(noTensors)).reason).toBe('no-tensors');

    expect(parseGgufHeader(Buffer.alloc(10)).ok).toBe(false);
  });
});

describe('remote model source parsing and path safety', () => {
  it('parses direct HTTPS URLs, Hugging Face blob URLs and shorthand repo paths', () => {
    const direct = parseRemoteModelSource('https://example.org/models/parakeet-de.gguf');
    expect(direct).toEqual({
      source: 'custom-url',
      url: 'https://example.org/models/parakeet-de.gguf',
      filename: 'parakeet-de.gguf',
      suggestedLabel: 'parakeet-de',
      origin: 'https://example.org/models/parakeet-de.gguf',
    });

    const hfBlob = parseRemoteModelSource(
      'https://huggingface.co/handy-computer/parakeet-primeline-gguf/blob/main/parakeet-primeline-Q4_K_M.gguf',
    );
    expect(hfBlob?.source).toBe('custom-hf');
    expect(hfBlob?.url).toBe(
      'https://huggingface.co/handy-computer/parakeet-primeline-gguf/resolve/main/parakeet-primeline-Q4_K_M.gguf',
    );

    const shorthand = parseRemoteModelSource('handy-computer/parakeet-primeline-gguf/parakeet-primeline-Q4_K_M.gguf');
    expect(shorthand?.source).toBe('custom-hf');
    expect(shorthand?.url).toBe(
      'https://huggingface.co/handy-computer/parakeet-primeline-gguf/resolve/main/parakeet-primeline-Q4_K_M.gguf',
    );
  });

  it('rejects insecure, non-gguf and path-traversal inputs', () => {
    expect(parseRemoteModelSource('http://example.org/model.gguf')).toBeNull();
    expect(parseRemoteModelSource('file:///etc/passwd.gguf')).toBeNull();
    expect(parseRemoteModelSource('https://example.org/model.bin')).toBeNull();
    expect(parseRemoteModelSource('owner/repo/../escape.gguf')).toBeNull();
    expect(sanitizeModelFilename('../../weird name?.gguf')).toBe('weird-name-.gguf');
    expect(() => assertInsideModelsDirectory('/tmp/models', '../outside.gguf')).toThrow();
  });
});
