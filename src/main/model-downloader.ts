import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

export type DownloadErrorCode =
  | 'download-canceled'
  | 'checksum-mismatch'
  | 'disk-full'
  | 'invalid-model'
  | 'download-failed';

export class ModelDownloadError extends Error {
  constructor(
    public readonly code: DownloadErrorCode,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'ModelDownloadError';
  }
}

export interface FileDownloadProgress {
  progress: number;
  loadedBytes: number;
  totalBytes: number;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface DownloadFileOptions {
  url: string;
  destinationPath: string;
  expectedSha256?: string;
  expectedSizeBytes?: number;
  signal?: AbortSignal;
  onProgress?: (progress: FileDownloadProgress) => void;
  validateFile?: (partPath: string) => Promise<void>;
  fetchImpl?: FetchLike;
  /** Allow http:// URLs in isolated local tests only. Defaults to false (HTTPS only). */
  allowInsecureHttp?: boolean;
}

export function getPartPath(destinationPath: string): string {
  return `${destinationPath}.part`;
}

export async function getPartialDownloadSize(destinationPath: string): Promise<number> {
  try {
    const info = await stat(getPartPath(destinationPath));
    return info.isFile() ? info.size : 0;
  } catch {
    return 0;
  }
}

export async function computeFileSha256(filePath: string, signal?: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    const onAbort = () => {
      stream.destroy(new ModelDownloadError('download-canceled', 'Download canceled.'));
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    stream.on('end', () => {
      signal?.removeEventListener('abort', onAbort);
      resolve(hash.digest('hex'));
    });
  });
}

function isAbortError(error: unknown): boolean {
  if (error instanceof ModelDownloadError && error.code === 'download-canceled') return true;
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'CanceledError');
}

function isDiskFullError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOSPC' || code === 'EDQUOT';
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const match = header.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  if (!match || match[3] === '*') return null;
  const total = Number(match[3]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function parseContentRangeStart(header: string | null): number | null {
  if (!header) return null;
  const match = header.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  if (!match) return null;
  const start = Number(match[1]);
  return Number.isFinite(start) && start >= 0 ? start : null;
}

/**
 * Downloads a model file atomically to `destinationPath` using a `.part` file.
 * Supports HTTP Range resume, cooperative AbortSignal cancellation (preserving
 * `.part` for later resume), SHA-256 verification and post-download validation.
 */
export async function downloadModelFile(options: DownloadFileOptions): Promise<{ sizeBytes: number; sha256: string }> {
  const parsedUrl = new URL(options.url);
  if (parsedUrl.protocol !== 'https:' && !(options.allowInsecureHttp && parsedUrl.protocol === 'http:')) {
    throw new ModelDownloadError('download-failed', 'Only HTTPS model downloads are supported.');
  }

  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const partPath = getPartPath(options.destinationPath);
  await mkdir(path.dirname(options.destinationPath), { recursive: true });

  let existingBytes = await getPartialDownloadSize(options.destinationPath);
  let alreadyComplete =
    options.expectedSizeBytes !== undefined &&
    options.expectedSizeBytes > 0 &&
    existingBytes === options.expectedSizeBytes;

  if (options.expectedSizeBytes !== undefined && existingBytes > options.expectedSizeBytes) {
    await rm(partPath, { force: true });
    existingBytes = 0;
  }

  const requestOnce = async (startOffset: number): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (startOffset > 0) {
      headers.Range = `bytes=${startOffset}-`;
    }
    return fetchImpl(options.url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: options.signal,
    });
  };

  if (!alreadyComplete) {
    let response: Response;
    try {
      response = await requestOnce(existingBytes);
      if (response.status === 416 && existingBytes > 0) {
        if (options.expectedSizeBytes !== undefined && existingBytes === options.expectedSizeBytes) {
          alreadyComplete = true;
        } else {
          await rm(partPath, { force: true });
          existingBytes = 0;
          response = await requestOnce(0);
        }
      }
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) {
        throw new ModelDownloadError('download-canceled', 'Download canceled.');
      }
      throw new ModelDownloadError(
        'download-failed',
        error instanceof Error ? error.message : String(error),
      );
    }

    if (!alreadyComplete) {
      if (!response.ok && response.status !== 206) {
        throw new ModelDownloadError('download-failed', `HTTP ${response.status}`, `HTTP ${response.status}`);
      }

      let appendMode = false;
      let startBytes = 0;
      let totalBytes = options.expectedSizeBytes ?? 0;

      if (response.status === 206 && existingBytes > 0) {
        const rangeStart = parseContentRangeStart(response.headers.get('content-range'));
        const rangeTotal = parseContentRangeTotal(response.headers.get('content-range'));
        if (rangeStart === existingBytes) {
          appendMode = true;
          startBytes = existingBytes;
          if (rangeTotal) totalBytes = rangeTotal;
        }
      }

      if (!appendMode) {
        const contentLength = Number(response.headers.get('content-length') ?? '0');
        if (Number.isFinite(contentLength) && contentLength > 0) {
          totalBytes = contentLength;
        }
      } else if (totalBytes === 0) {
        const contentLength = Number(response.headers.get('content-length') ?? '0');
        if (Number.isFinite(contentLength) && contentLength > 0) {
          totalBytes = startBytes + contentLength;
        }
      }

      if (!response.body) {
        throw new ModelDownloadError('download-failed', 'Empty response body.');
      }

      let loadedBytes = startBytes;
      options.onProgress?.({
        progress: totalBytes > 0 ? Math.min(1, loadedBytes / totalBytes) : 0,
        loadedBytes,
        totalBytes,
      });

      const writer = createWriteStream(partPath, { flags: appendMode ? 'a' : 'w' });
      const nodeStream = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);

      try {
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = (err?: unknown) => {
            if (settled) return;
            settled = true;
            options.signal?.removeEventListener('abort', onAbort);
            if (err) reject(err);
            else resolve();
          };
          const onAbort = () => {
            const abortError = new ModelDownloadError('download-canceled', 'Download canceled.');
            nodeStream.destroy(abortError);
            writer.end(() => finish(abortError));
          };
          if (options.signal?.aborted) {
            onAbort();
            return;
          }
          options.signal?.addEventListener('abort', onAbort, { once: true });

          nodeStream.on('data', (chunk: Buffer) => {
            loadedBytes += chunk.byteLength;
            options.onProgress?.({
              progress: totalBytes > 0 ? Math.min(1, loadedBytes / totalBytes) : 0,
              loadedBytes,
              totalBytes,
            });
            if (!writer.write(chunk)) {
              nodeStream.pause();
              writer.once('drain', () => nodeStream.resume());
            }
          });
          nodeStream.on('error', (error) => {
            writer.end(() => finish(error));
          });
          writer.on('error', (error) => {
            nodeStream.destroy();
            finish(error);
          });
          nodeStream.on('end', () => {
            writer.end(() => finish());
          });
        });
      } catch (error) {
        if (isAbortError(error) || options.signal?.aborted) {
          // Keep .part on disk so the user can resume later.
          throw new ModelDownloadError('download-canceled', 'Download canceled.');
        }
        if (isDiskFullError(error)) {
          throw new ModelDownloadError('disk-full', 'Not enough disk space.');
        }
        throw new ModelDownloadError(
          'download-failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }

  const finalInfo = await stat(partPath);
  const sha256 = await computeFileSha256(partPath, options.signal);

  if (options.expectedSha256 && sha256.toLowerCase() !== options.expectedSha256.toLowerCase()) {
    await rm(partPath, { force: true });
    throw new ModelDownloadError(
      'checksum-mismatch',
      `SHA-256 mismatch: expected ${options.expectedSha256}, got ${sha256}.`,
    );
  }

  if (options.validateFile) {
    try {
      await options.validateFile(partPath);
    } catch (error) {
      await rm(partPath, { force: true });
      if (error instanceof ModelDownloadError) throw error;
      throw new ModelDownloadError(
        'invalid-model',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  try {
    await rename(partPath, options.destinationPath);
  } catch (error) {
    if (isDiskFullError(error)) {
      throw new ModelDownloadError('disk-full', 'Not enough disk space.');
    }
    throw error;
  }

  return { sizeBytes: finalInfo.size, sha256 };
}
