export type LocalModelEngine = 'whisper-onnx' | 'transcribe-gguf';
export type LocalModelFormat = 'transformers-onnx' | 'gguf';
export type LocalModelSource = 'catalog' | 'custom-file' | 'custom-url' | 'custom-hf';
export type LocalModelStatus =
  | 'not-downloaded'
  | 'downloading'
  | 'ready'
  | 'corrupted'
  | 'runtime-unavailable';

export interface LocalModelLicense {
  id: string;
  url: string;
  attribution: string;
}

export interface LocalModelDownloadSpec {
  url: string;
  filename: string;
  sha256?: string;
  sizeBytes?: number;
  repoUrl?: string;
}

export interface LocalModelDescriptor {
  id: string;
  label: string;
  engine: LocalModelEngine;
  format: LocalModelFormat;
  source: LocalModelSource;
  /** Exact size in bytes when known. */
  sizeBytes: number | null;
  /** Human-readable size label, e.g. "463 MB". */
  size: string;
  /** Supported language codes, or 'multilingual'. */
  languages: readonly string[];
  /** Primary target language when fine-tuned for one language. */
  primaryLanguage?: string;
  /** Languages for which this model appears in the language-specific recommendations list. */
  recommendedForLanguages: readonly string[];
  /** Relative path inside the models directory for single-file models. */
  filePath?: string;
  download?: LocalModelDownloadSpec;
  license?: LocalModelLicense;
  /** Architecture reported in GGUF metadata (e.g. parakeet, cohere_v2). */
  architecture?: string;
  /** Original filename, URL or Hugging Face spec for custom models. */
  customOrigin?: string;
  addedAt?: string;
}

/** Persisted in settings.json for user-added models. */
export interface CustomLocalModelEntry {
  id: string;
  label: string;
  engine: LocalModelEngine;
  format: LocalModelFormat;
  source: Exclude<LocalModelSource, 'catalog'>;
  filePath: string;
  sizeBytes: number | null;
  languages: string[];
  architecture?: string;
  downloadUrl?: string;
  sha256?: string;
  customOrigin?: string;
  addedAt: string;
}

export interface LocalModelEntryState {
  descriptor: LocalModelDescriptor;
  status: LocalModelStatus;
  active: boolean;
  runtimeAvailable: boolean;
  runtimeReason?: string;
  canResume: boolean;
  partialBytes: number;
  error?: string;
}

export interface AddRemoteLocalModelInput {
  input: string;
  label?: string;
  sha256?: string;
}

export const DEFAULT_LOCAL_MODEL_ID = 'onnx-community/whisper-base';

export const BUILTIN_LOCAL_MODELS: readonly LocalModelDescriptor[] = [
  {
    id: 'onnx-community/whisper-base',
    label: 'Whisper Base',
    engine: 'whisper-onnx',
    format: 'transformers-onnx',
    source: 'catalog',
    sizeBytes: 140_000_000,
    size: '140 MB',
    languages: ['multilingual'],
    recommendedForLanguages: [],
    license: {
      id: 'MIT',
      url: 'https://huggingface.co/onnx-community/whisper-base',
      attribution: 'OpenAI Whisper, ONNX by onnx-community',
    },
  },
  {
    id: 'onnx-community/whisper-small',
    label: 'Whisper Small',
    engine: 'whisper-onnx',
    format: 'transformers-onnx',
    source: 'catalog',
    sizeBytes: 510_000_000,
    size: '510 MB',
    languages: ['multilingual'],
    recommendedForLanguages: [],
    license: {
      id: 'MIT',
      url: 'https://huggingface.co/onnx-community/whisper-small',
      attribution: 'OpenAI Whisper, ONNX by onnx-community',
    },
  },
  {
    id: 'primeline/parakeet-primeline-q4-k-m',
    label: 'Parakeet primeLine',
    engine: 'transcribe-gguf',
    format: 'gguf',
    source: 'catalog',
    sizeBytes: 485_425_568,
    size: '463 MB',
    languages: ['de', 'multilingual'],
    primaryLanguage: 'de',
    recommendedForLanguages: ['de'],
    architecture: 'parakeet',
    filePath: 'parakeet/primeline-parakeet-q4-k-m/parakeet-primeline-Q4_K_M.gguf',
    download: {
      url: 'https://huggingface.co/handy-computer/parakeet-primeline-gguf/resolve/main/parakeet-primeline-Q4_K_M.gguf',
      filename: 'parakeet-primeline-Q4_K_M.gguf',
      sha256: '8b01f1893fa1db166d8b08375f8300c140fc7f110af7e9b68480a27b145dad7d',
      sizeBytes: 485_425_568,
      repoUrl: 'https://huggingface.co/primeline/parakeet-primeline',
    },
    license: {
      id: 'CC-BY-4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'Florian Zimmermeister (primeline/parakeet-primeline), GGUF by handy-computer',
    },
  },
  {
    id: 'cohere/cohere-transcribe-2.0-nano-q4-k-m',
    label: 'Cohere Transcribe 2 Nano',
    engine: 'transcribe-gguf',
    format: 'gguf',
    source: 'catalog',
    sizeBytes: 334_728_224,
    size: '319 MB',
    languages: ['de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'el', 'zh', 'ja', 'ko', 'vi', 'ar'],
    recommendedForLanguages: ['de'],
    architecture: 'cohere_v2',
    filePath: 'cohere/cohere-transcribe-2.0-nano-q4-k-m/cohere-transcribe-2.0-nano-Q4_K_M.gguf',
    download: {
      url: 'https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/main/cohere-transcribe-2.0-nano-Q4_K_M.gguf',
      filename: 'cohere-transcribe-2.0-nano-Q4_K_M.gguf',
      sha256: '96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81',
      sizeBytes: 334_728_224,
      repoUrl: 'https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano',
    },
    license: {
      id: 'Apache-2.0',
      url: 'https://www.apache.org/licenses/LICENSE-2.0',
      attribution: 'Cohere Labs (cohere-transcribe-2.0-nano), GGUF by handy-computer',
    },
  },
  {
    id: 'cohere/cohere-transcribe-2.0-q4-k-m',
    label: 'Cohere Transcribe 2',
    engine: 'transcribe-gguf',
    format: 'gguf',
    source: 'catalog',
    sizeBytes: 1_404_711_296,
    size: '1.31 GB',
    languages: ['de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'el', 'zh', 'ja', 'ko', 'vi', 'ar'],
    recommendedForLanguages: ['de'],
    architecture: 'cohere_v2',
    filePath: 'cohere/cohere-transcribe-2.0-q4-k-m/cohere-transcribe-2.0-Q4_K_M.gguf',
    download: {
      url: 'https://huggingface.co/handy-computer/cohere-transcribe-2.0-gguf/resolve/main/cohere-transcribe-2.0-Q4_K_M.gguf',
      filename: 'cohere-transcribe-2.0-Q4_K_M.gguf',
      sha256: '27ce7f9d9a69bf00353e8d69a17a4a79f070fad993a3e836ab76514589da8890',
      sizeBytes: 1_404_711_296,
      repoUrl: 'https://huggingface.co/CohereLabs/cohere-transcribe-2.0',
    },
    license: {
      id: 'Apache-2.0',
      url: 'https://www.apache.org/licenses/LICENSE-2.0',
      attribution: 'Cohere Labs (cohere-transcribe-2.0), GGUF by handy-computer',
    },
  },
];

export function formatByteSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return '';
  const mib = bytes / (1024 * 1024);
  if (mib >= 1024) {
    return `${(mib / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(mib)} MB`;
}

export function customEntryToDescriptor(entry: CustomLocalModelEntry): LocalModelDescriptor {
  const filename = entry.filePath.split('/').pop() ?? entry.filePath;
  return {
    id: entry.id,
    label: entry.label,
    engine: entry.engine,
    format: entry.format,
    source: entry.source,
    sizeBytes: entry.sizeBytes,
    size: formatByteSize(entry.sizeBytes),
    languages: entry.languages.length > 0 ? entry.languages : ['multilingual'],
    recommendedForLanguages: [],
    filePath: entry.filePath,
    architecture: entry.architecture,
    customOrigin: entry.customOrigin,
    addedAt: entry.addedAt,
    ...(entry.downloadUrl
      ? {
          download: {
            url: entry.downloadUrl,
            filename,
            ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
            ...(entry.sizeBytes ? { sizeBytes: entry.sizeBytes } : {}),
          },
        }
      : {}),
  };
}

export function buildLocalModelCatalog(customModels: readonly CustomLocalModelEntry[] = []): LocalModelDescriptor[] {
  return [...BUILTIN_LOCAL_MODELS, ...customModels.map(customEntryToDescriptor)];
}

export function findLocalModel(
  modelId: string,
  customModels: readonly CustomLocalModelEntry[] = [],
): LocalModelDescriptor | undefined {
  return buildLocalModelCatalog(customModels).find((model) => model.id === modelId);
}

/** Models shown in the language-specific recommendation section when a concrete language is chosen. */
export function getRecommendedModelsForLanguage(
  language: string,
  catalog: readonly LocalModelDescriptor[] = BUILTIN_LOCAL_MODELS,
): LocalModelDescriptor[] {
  if (!language) return [];
  const normalized = language.toLowerCase();
  return catalog.filter((model) => model.recommendedForLanguages.includes(normalized));
}

const VALID_ENGINES: readonly LocalModelEngine[] = ['whisper-onnx', 'transcribe-gguf'];
const VALID_FORMATS: readonly LocalModelFormat[] = ['transformers-onnx', 'gguf'];
const VALID_CUSTOM_SOURCES: readonly Exclude<LocalModelSource, 'catalog'>[] = ['custom-file', 'custom-url', 'custom-hf'];
const SAFE_RELATIVE_PATH = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/;
const SAFE_MODEL_ID = /^custom:[a-z0-9][a-z0-9._-]{1,80}$/;
const SHA256_HEX = /^[a-f0-9]{64}$/i;

export function isValidRelativeModelPath(value: string): boolean {
  if (!value || value.includes('..') || value.startsWith('/') || value.includes('\\')) {
    return false;
  }
  return SAFE_RELATIVE_PATH.test(value);
}

export function sanitizeCustomLocalModels(raw: unknown): CustomLocalModelEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>(BUILTIN_LOCAL_MODELS.map((model) => model.id));
  const result: CustomLocalModelEntry[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== 'string' || !SAFE_MODEL_ID.test(candidate.id) || seen.has(candidate.id)) {
      continue;
    }
    if (typeof candidate.label !== 'string' || candidate.label.trim().length === 0) {
      continue;
    }
    if (!VALID_ENGINES.includes(candidate.engine as LocalModelEngine)) continue;
    if (!VALID_FORMATS.includes(candidate.format as LocalModelFormat)) continue;
    if (!VALID_CUSTOM_SOURCES.includes(candidate.source as Exclude<LocalModelSource, 'catalog'>)) continue;
    if (typeof candidate.filePath !== 'string' || !isValidRelativeModelPath(candidate.filePath)) continue;

    const sizeBytes =
      typeof candidate.sizeBytes === 'number' && Number.isFinite(candidate.sizeBytes) && candidate.sizeBytes > 0
        ? Math.floor(candidate.sizeBytes)
        : null;
    const languages = Array.isArray(candidate.languages)
      ? candidate.languages.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0).slice(0, 32)
      : ['multilingual'];
    const downloadUrl =
      typeof candidate.downloadUrl === 'string' && candidate.downloadUrl.startsWith('https://')
        ? candidate.downloadUrl
        : undefined;
    const sha256 =
      typeof candidate.sha256 === 'string' && SHA256_HEX.test(candidate.sha256.trim())
        ? candidate.sha256.trim().toLowerCase()
        : undefined;
    const architecture =
      typeof candidate.architecture === 'string' && candidate.architecture.trim().length > 0
        ? candidate.architecture.trim()
        : undefined;
    const customOrigin =
      typeof candidate.customOrigin === 'string' && candidate.customOrigin.trim().length > 0
        ? candidate.customOrigin.trim().slice(0, 300)
        : undefined;
    const addedAt =
      typeof candidate.addedAt === 'string' && candidate.addedAt.length > 0
        ? candidate.addedAt
        : new Date().toISOString();

    seen.add(candidate.id);
    result.push({
      id: candidate.id,
      label: candidate.label.trim().slice(0, 100),
      engine: candidate.engine as LocalModelEngine,
      format: candidate.format as LocalModelFormat,
      source: candidate.source as Exclude<LocalModelSource, 'catalog'>,
      filePath: candidate.filePath,
      sizeBytes,
      languages: languages.length > 0 ? languages : ['multilingual'],
      ...(architecture ? { architecture } : {}),
      ...(downloadUrl ? { downloadUrl } : {}),
      ...(sha256 ? { sha256 } : {}),
      ...(customOrigin ? { customOrigin } : {}),
      addedAt,
    });
  }

  return result;
}
