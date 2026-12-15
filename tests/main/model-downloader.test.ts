import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  downloadModelFile,
  getPartialDownloadSize,
  getPartPath,
  ModelDownloadError,
  type FetchLike,
} from '../../src/main/model-downloader';
import { validateGgufFile } from '../../src/main/model-validation';
import { buildSyntheticGguf } from '../fixtures/gguf';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function makeRangeFetch(payload: Buffer, options: { chunkSize?: number; abortAfterChunks?: number; controller?: AbortController; ignoreRange?: boolean } = {}): FetchLike {
  const chunkSize = options.chunkSize ?? 512;
  let calls = 0;

  return async (_input, init) => {
    calls += 1;
    const headersObj = (init?.headers ?? {}) as Record<string, string>;
    const range = headersObj.Range ?? headersObj.range;
    let start = 0;
    let status = 200;

    if (range && !options.ignoreRange) {
      const match = range.match(/bytes=(\d+)-/);
      if (match) {
        start = Number(match[1]);
        status = 206;
      }
    }

    const slice = payload.subarray(start);
    const responseHeaders = new Headers();
    responseHeaders.set('content-length', String(slice.byteLength));
    if (status === 206) {
      responseHeaders.set('content-range', `bytes ${start}-${payload.byteLength - 1}/${payload.byteLength}`);
    }

    let offset = 0;
    let emitted = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(streamController) {
        if (options.abortAfterChunks && calls === 1 && emitted >= options.abortAfterChunks) {
          options.controller?.abort();
          return;
        }
        if (offset >= slice.byteLength) {
          streamController.close();
          return;
        }
        const end = Math.min(offset + chunkSize, slice.byteLength);
        streamController.enqueue(slice.subarray(offset, end));
        offset = end;
        emitted += 1;
      },
    });

    return new Response(stream, { status, headers: responseHeaders });
  };
}

describe('downloadModelFile', () => {
  it('supports canceling mid-download and resuming from the partial file with SHA-256 verification', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-dl-test-'));
    tempDirs.push(dir);

    const payload = buildSyntheticGguf({ totalBytes: 4096 });
    const expectedSha256 = sha256Hex(payload);
    const destinationPath = path.join(dir, 'parakeet', 'parakeet.gguf');

    const abortController = new AbortController();
    const fetchImpl = makeRangeFetch(payload, {
      chunkSize: 512,
      abortAfterChunks: 2,
      controller: abortController,
    });

    await expect(
      downloadModelFile({
        url: 'https://huggingface.co/handy-computer/parakeet-primeline-gguf/resolve/main/parakeet-primeline-Q4_K_M.gguf',
        destinationPath,
        expectedSha256,
        expectedSizeBytes: payload.byteLength,
        signal: abortController.signal,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'download-canceled' });

    const partialBytes = await getPartialDownloadSize(destinationPath);
    expect(partialBytes).toBeGreaterThan(0);
    expect(partialBytes).toBeLessThan(payload.byteLength);
    expect(existsSync(destinationPath)).toBe(false);

    // Resume using the existing .part file.
    const progressEvents: number[] = [];
    const result = await downloadModelFile({
      url: 'https://huggingface.co/handy-computer/parakeet-primeline-gguf/resolve/main/parakeet-primeline-Q4_K_M.gguf',
      destinationPath,
      expectedSha256,
      expectedSizeBytes: payload.byteLength,
      fetchImpl,
      onProgress: ({ progress }) => progressEvents.push(progress),
      validateFile: async (partPath) => {
        const validation = await validateGgufFile(partPath, { requireExtension: false });
        if (!validation.valid) throw new Error('Invalid GGUF');
      },
    });

    expect(result.sizeBytes).toBe(payload.byteLength);
    expect(result.sha256).toBe(expectedSha256);
    expect(existsSync(destinationPath)).toBe(true);
    expect(existsSync(getPartPath(destinationPath))).toBe(false);
    expect(await readFile(destinationPath)).toEqual(payload);
    expect(progressEvents.at(-1)).toBe(1);
  });

  it('restarts cleanly if the server ignores Range and responds with 200 OK', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-dl-test-'));
    tempDirs.push(dir);

    const payload = buildSyntheticGguf({ totalBytes: 3072 });
    const destinationPath = path.join(dir, 'model.gguf');
    const abortController = new AbortController();
    const fetchImpl = makeRangeFetch(payload, {
      chunkSize: 512,
      abortAfterChunks: 2,
      controller: abortController,
      ignoreRange: true,
    });

    await expect(
      downloadModelFile({
        url: 'https://example.org/model.gguf',
        destinationPath,
        signal: abortController.signal,
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'download-canceled' });

    const completed = await downloadModelFile({
      url: 'https://example.org/model.gguf',
      destinationPath,
      expectedSha256: sha256Hex(payload),
      fetchImpl,
    });
    expect(completed.sizeBytes).toBe(payload.byteLength);
    expect(await readFile(destinationPath)).toEqual(payload);
  });

  it('removes the partial file and fails cleanly on SHA-256 mismatch', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-dl-test-'));
    tempDirs.push(dir);

    const payload = buildSyntheticGguf({ totalBytes: 2048 });
    const destinationPath = path.join(dir, 'bad-hash.gguf');
    const fetchImpl = makeRangeFetch(payload);

    await expect(
      downloadModelFile({
        url: 'https://example.org/bad-hash.gguf',
        destinationPath,
        expectedSha256: '0'.repeat(64),
        fetchImpl,
      }),
    ).rejects.toMatchObject({ code: 'checksum-mismatch' });

    expect(existsSync(destinationPath)).toBe(false);
    expect(existsSync(getPartPath(destinationPath))).toBe(false);
  });

  it('removes the partial file when post-download validation rejects the content', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-dl-test-'));
    tempDirs.push(dir);

    const htmlPayload = Buffer.from('<html>Not a GGUF file</html>'.repeat(60));
    const destinationPath = path.join(dir, 'not-gguf.gguf');

    await expect(
      downloadModelFile({
        url: 'https://example.org/not-gguf.gguf',
        destinationPath,
        fetchImpl: makeRangeFetch(htmlPayload),
        validateFile: async (partPath) => {
          const check = await validateGgufFile(partPath, { requireExtension: false });
          if (!check.valid) throw new ModelDownloadError('invalid-model', 'Invalid GGUF');
        },
      }),
    ).rejects.toMatchObject({ code: 'invalid-model' });

    expect(existsSync(destinationPath)).toBe(false);
    expect(existsSync(getPartPath(destinationPath))).toBe(false);
  });

  it('rejects non-HTTPS URLs by default', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'yap-dl-test-'));
    tempDirs.push(dir);

    await expect(
      downloadModelFile({
        url: 'http://example.org/model.gguf',
        destinationPath: path.join(dir, 'model.gguf'),
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
  });
});
