import { open, stat } from 'node:fs/promises';
import path from 'node:path';

/** GGUF magic bytes ("GGUF" in ASCII). */
const GGUF_MAGIC = 0x46554747;
const MIN_GGUF_VERSION = 2;
const MAX_GGUF_VERSION = 3;

export const MIN_GGUF_FILE_BYTES = 1024;
export const MAX_GGUF_FILE_BYTES = 8 * 1024 * 1024 * 1024; // 8 GB safety cap

/** Header window read during validation so untrusted files never cause huge allocations. */
const HEADER_READ_BYTES = 256 * 1024;
const MAX_KV_PAIRS_TO_SCAN = 256;
const MAX_STRING_BYTES = 64 * 1024;
const MAX_ARRAY_ITEMS_TO_READ = 64;

/**
 * Speech recognition architectures supported by transcribe.cpp.
 * Non-ASR chat LLM architectures (llama, qwen2, gemma, mistral, ...) are
 * intentionally excluded so users get an early validation error instead of
 * handing a chat model to the speech runtime.
 */
export const SUPPORTED_GGUF_ASR_ARCHITECTURES = new Set([
  'parakeet',
  'cohere',
  'cohere_v2',
  'whisper',
  'moonshine',
  'moonshine_streaming',
  'canary',
  'canary_qwen',
  'sensevoice',
  'gigaam',
  'granite_speech',
  'nemotron',
  'qwen3_asr',
  'voxtral',
  'voxtral_realtime',
  'medasr',
  'funasr_nano',
  'moss_transcribe',
]);

export interface ParsedGgufHeader {
  version: number;
  tensorCount: number;
  kvCount: number;
  architecture: string | null;
  name: string | null;
  license: string | null;
  languages: string[];
  variant: string | null;
  headKind: string | null;
}

export interface GgufValidationResult {
  valid: boolean;
  sizeBytes: number;
  header?: ParsedGgufHeader;
  reason?:
    | 'not-found'
    | 'not-a-file'
    | 'invalid-extension'
    | 'too-small'
    | 'too-large'
    | 'invalid-magic'
    | 'unsupported-version'
    | 'no-tensors'
    | 'corrupted-header'
    | 'unsupported-architecture';
  architecture?: string | null;
}

const GGUF_TYPE_UINT8 = 0;
const GGUF_TYPE_INT8 = 1;
const GGUF_TYPE_UINT16 = 2;
const GGUF_TYPE_INT16 = 3;
const GGUF_TYPE_UINT32 = 4;
const GGUF_TYPE_INT32 = 5;
const GGUF_TYPE_FLOAT32 = 6;
const GGUF_TYPE_BOOL = 7;
const GGUF_TYPE_STRING = 8;
const GGUF_TYPE_ARRAY = 9;
const GGUF_TYPE_UINT64 = 10;
const GGUF_TYPE_INT64 = 11;
const GGUF_TYPE_FLOAT64 = 12;

function scalarByteWidth(type: number): number | null {
  switch (type) {
    case GGUF_TYPE_UINT8:
    case GGUF_TYPE_INT8:
    case GGUF_TYPE_BOOL:
      return 1;
    case GGUF_TYPE_UINT16:
    case GGUF_TYPE_INT16:
      return 2;
    case GGUF_TYPE_UINT32:
    case GGUF_TYPE_INT32:
    case GGUF_TYPE_FLOAT32:
      return 4;
    case GGUF_TYPE_UINT64:
    case GGUF_TYPE_INT64:
    case GGUF_TYPE_FLOAT64:
      return 8;
    default:
      return null;
  }
}

/**
 * Safely parses the leading bytes of a GGUF v2/v3 file.
 * Stops cleanly if a huge array (such as a tokenizer table) extends past the
 * inspected header window, after capturing the leading metadata keys.
 */
export function parseGgufHeader(buffer: Uint8Array): { ok: true; header: ParsedGgufHeader } | { ok: false; reason: 'invalid-magic' | 'unsupported-version' | 'no-tensors' | 'corrupted-header' } {
  if (buffer.byteLength < 24) {
    return { ok: false, reason: 'corrupted-header' };
  }

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GGUF_MAGIC) {
    return { ok: false, reason: 'invalid-magic' };
  }

  const version = view.getUint32(4, true);
  if (version < MIN_GGUF_VERSION || version > MAX_GGUF_VERSION) {
    return { ok: false, reason: 'unsupported-version' };
  }

  const tensorCountBig = view.getBigUint64(8, true);
  const kvCountBig = view.getBigUint64(16, true);
  if (tensorCountBig === 0n) {
    return { ok: false, reason: 'no-tensors' };
  }
  if (tensorCountBig > BigInt(Number.MAX_SAFE_INTEGER) || kvCountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, reason: 'corrupted-header' };
  }

  const tensorCount = Number(tensorCountBig);
  const kvCount = Number(kvCountBig);
  const decoder = new TextDecoder('utf-8', { fatal: false });

  let offset = 24;
  const readString = (): string | null => {
    if (offset + 8 > buffer.byteLength) return null;
    const lenBig = view.getBigUint64(offset, true);
    offset += 8;
    if (lenBig > BigInt(MAX_STRING_BYTES)) return null;
    const len = Number(lenBig);
    if (offset + len > buffer.byteLength) return null;
    const value = decoder.decode(buffer.subarray(offset, offset + len));
    offset += len;
    return value;
  };

  const skipValue = (type: number): { done: boolean; value?: string | string[] } => {
    const width = scalarByteWidth(type);
    if (width !== null) {
      if (offset + width > buffer.byteLength) return { done: false };
      offset += width;
      return { done: true };
    }
    if (type === GGUF_TYPE_STRING) {
      const value = readString();
      if (value === null) return { done: false };
      return { done: true, value };
    }
    if (type === GGUF_TYPE_ARRAY) {
      if (offset + 12 > buffer.byteLength) return { done: false };
      const elemType = view.getUint32(offset, true);
      const countBig = view.getBigUint64(offset + 4, true);
      offset += 12;
      if (countBig > 10_000_000n) return { done: false };
      const count = Number(countBig);
      const elemWidth = scalarByteWidth(elemType);
      if (elemWidth !== null) {
        const bytes = count * elemWidth;
        if (offset + bytes > buffer.byteLength) return { done: false };
        offset += bytes;
        return { done: true };
      }
      if (elemType === GGUF_TYPE_STRING) {
        const items: string[] = [];
        for (let i = 0; i < count; i += 1) {
          const item = readString();
          if (item === null) return { done: false };
          if (items.length < MAX_ARRAY_ITEMS_TO_READ) {
            items.push(item);
          }
        }
        return { done: true, value: items };
      }
      return { done: false };
    }
    return { done: false };
  };

  let architecture: string | null = null;
  let name: string | null = null;
  let license: string | null = null;
  let languages: string[] = [];
  let variant: string | null = null;
  let headKind: string | null = null;

  const limit = Math.min(kvCount, MAX_KV_PAIRS_TO_SCAN);
  for (let index = 0; index < limit; index += 1) {
    const key = readString();
    if (key === null || offset + 4 > buffer.byteLength) break;
    const type = view.getUint32(offset, true);
    offset += 4;
    const skipped = skipValue(type);
    if (!skipped.done) break;

    if (key === 'general.architecture' && typeof skipped.value === 'string') {
      architecture = skipped.value.trim().toLowerCase();
    } else if (key === 'general.name' && typeof skipped.value === 'string') {
      name = skipped.value.trim();
    } else if (key === 'general.license' && typeof skipped.value === 'string') {
      license = skipped.value.trim();
    } else if (key === 'general.languages' && Array.isArray(skipped.value)) {
      languages = skipped.value.filter((code) => code.trim().length > 0);
    } else if (key === 'stt.variant' && typeof skipped.value === 'string') {
      variant = skipped.value.trim();
    } else if (key === 'stt.parakeet.head_kind' && typeof skipped.value === 'string') {
      headKind = skipped.value.trim().toLowerCase();
    }
  }

  return {
    ok: true,
    header: {
      version,
      tensorCount,
      kvCount,
      architecture,
      name,
      license,
      languages,
      variant,
      headKind,
    },
  };
}

export async function validateGgufFile(
  filePath: string,
  options: { requireExtension?: boolean; minBytes?: number; maxBytes?: number } = {},
): Promise<GgufValidationResult> {
  const requireExtension = options.requireExtension ?? true;
  const minBytes = options.minBytes ?? MIN_GGUF_FILE_BYTES;
  const maxBytes = options.maxBytes ?? MAX_GGUF_FILE_BYTES;

  if (requireExtension && !filePath.toLowerCase().endsWith('.gguf')) {
    return { valid: false, sizeBytes: 0, reason: 'invalid-extension' };
  }

  let info;
  try {
    info = await stat(filePath);
  } catch {
    return { valid: false, sizeBytes: 0, reason: 'not-found' };
  }

  if (!info.isFile()) {
    return { valid: false, sizeBytes: 0, reason: 'not-a-file' };
  }
  if (info.size < minBytes) {
    return { valid: false, sizeBytes: info.size, reason: 'too-small' };
  }
  if (info.size > maxBytes) {
    return { valid: false, sizeBytes: info.size, reason: 'too-large' };
  }

  const readSize = Math.min(info.size, HEADER_READ_BYTES);
  const buffer = Buffer.allocUnsafe(readSize);
  const handle = await open(filePath, 'r');
  try {
    const { bytesRead } = await handle.read(buffer, 0, readSize, 0);
    const parsed = parseGgufHeader(buffer.subarray(0, bytesRead));
    if (!parsed.ok) {
      return { valid: false, sizeBytes: info.size, reason: parsed.reason };
    }
    const arch = parsed.header.architecture;
    if (!arch || !SUPPORTED_GGUF_ASR_ARCHITECTURES.has(arch)) {
      return {
        valid: false,
        sizeBytes: info.size,
        header: parsed.header,
        architecture: arch,
        reason: 'unsupported-architecture',
      };
    }
    return { valid: true, sizeBytes: info.size, header: parsed.header, architecture: arch };
  } finally {
    await handle.close();
  }
}

export function sanitizeModelFilename(rawFilename: string): string {
  const base = path.basename(rawFilename).replace(/[^a-zA-Z0-9._-]/g, '-');
  const trimmed = base.replace(/^-+/, '').slice(0, 120);
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    return 'model.gguf';
  }
  return trimmed.toLowerCase().endsWith('.gguf') ? trimmed : `${trimmed}.gguf`;
}

/** Ensures a target path never escapes the configured models root directory. */
export function assertInsideModelsDirectory(modelsDirectory: string, candidatePath: string): string {
  const root = path.resolve(modelsDirectory);
  const resolved = path.resolve(root, candidatePath);
  const rel = path.relative(root, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Model path escapes the models directory.');
  }
  return resolved;
}

export interface ParsedRemoteModelSource {
  source: 'custom-url' | 'custom-hf';
  url: string;
  filename: string;
  suggestedLabel: string;
  origin: string;
}

const HF_SHORTHAND = /^(?:hf:)?([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\/(.+\.gguf)$/;

/**
 * Parses a user-entered HTTPS URL or Hugging Face model file reference
 * (e.g. `owner/repo/model.gguf` or `https://huggingface.co/owner/repo/blob/main/model.gguf`).
 */
export function parseRemoteModelSource(rawInput: string): ParsedRemoteModelSource | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const shorthandMatch = trimmed.match(HF_SHORTHAND);
  if (shorthandMatch) {
    const [, repo, filePath] = shorthandMatch;
    if (filePath.includes('..') || filePath.startsWith('/')) return null;
    const filename = sanitizeModelFilename(filePath);
    const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
    return {
      source: 'custom-hf',
      url: `https://huggingface.co/${repo}/resolve/main/${encodedPath}`,
      filename,
      suggestedLabel: filename.replace(/\.gguf$/i, ''),
      origin: `${repo}/${filePath}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  let normalizedUrl = parsed.toString();
  let source: 'custom-url' | 'custom-hf' = 'custom-url';

  if (host === 'huggingface.co' || host === 'www.huggingface.co') {
    source = 'custom-hf';
    // Convert browser /blob/<rev>/ links into direct /resolve/<rev>/ download URLs.
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 5 && (parts[2] === 'blob' || parts[2] === 'raw')) {
      parts[2] = 'resolve';
      parsed.pathname = `/${parts.join('/')}`;
      parsed.search = '';
      normalizedUrl = parsed.toString();
    }
  }

  const lastSegment = decodeURIComponent(parsed.pathname.split('/').pop() ?? '');
  if (!lastSegment.toLowerCase().endsWith('.gguf')) {
    return null;
  }

  const filename = sanitizeModelFilename(lastSegment);
  return {
    source,
    url: normalizedUrl,
    filename,
    suggestedLabel: filename.replace(/\.gguf$/i, ''),
    origin: trimmed,
  };
}
