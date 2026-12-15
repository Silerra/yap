# Local speech models

Yap supports offline transcription through a pluggable local engine interface (`src/main/local-engines/`). Cloud transcription on Groq remains the default when an API key is configured.

## Engines

| Engine ID | Format | Runtime | License | Scope |
| --- | --- | --- | --- | --- |
| `whisper-onnx` | Transformers.js ONNX | `@huggingface/transformers` + `onnxruntime-node` | Apache-2.0 / MIT | Built-in Whisper Base and Whisper Small |
| `transcribe-gguf` | GGUF v2/v3 | `transcribe-cpp` (v0.6.0) + `@transcribe-cpp/*` prebuilt libraries + `koffi` | MIT | Parakeet primeLine, Cohere Transcribe 2 / Nano, and user-imported GGUF speech models |

Models are never bundled in the installer or committed to Git. Catalog downloads are fetched directly from Hugging Face on user request, verified with SHA-256 and GGUF header checks, and saved under `<storageDirectory>/models/`.

## Runtime feasibility comparison for Parakeet GGUF

To support `parakeet-primeline-Q4_K_M.gguf` (as used by Vibe via its Rust `vibe-server` / `crates/parakeet-rs` sidecar on ggml) and future GGUF speech models, five integration paths were compared:

1. **`transcribe-cpp` (chosen, MIT):** Prebuilt ggml-based speech runtime with TypeScript N-API FFI bindings (`koffi`, MIT). Supports macOS Apple Silicon (Metal, ~2.7 MB compressed / ~9.9 MB unpacked), macOS Intel (CPU, ~1.8 MB compressed / ~4.3 MB unpacked), and Windows x64 (Vulkan + CPU, ~17.2 MB compressed / ~56.8 MB unpacked). Runs `parakeet-primeline-Q4_K_M.gguf` directly, runs Cohere Transcribe 2 / Nano GGUFs as well, and allows users to import existing local `.gguf` files. Trade-offs: `koffi` carries an npm `install` script (uses prebuilt binaries on macOS, Windows and Linux), Windows requires Microsoft Visual C++ 2015-2022 Redistributable 14.40+, and Electron packaging requires `asarUnpack` for `@transcribe-cpp/**` and `koffi/**`.
2. **ONNX Parakeet on bundled `onnxruntime-node` (MIT):** Zero new dependencies and zero installer growth, using `OpenVoiceOS-Model-Exports/primeline-parakeet-onnx` (CC-BY-4.0, ~672 MB across 4 files). Not chosen because it cannot load `.gguf` files, runs CPU-only without Metal acceleration for dynamic Conformer-TDT graphs, and requires maintaining a custom JS Mel-STFT frontend and TDT decoder.
3. **`sherpa-onnx-node` (Apache-2.0):** Duplicates ONNX Runtime (+25 to 50 MB), cannot load `.gguf` files, and has platform packaging gaps on Intel macOS and Windows ARM64.
4. **Custom C++ helper from `llama.cpp` or `transcribe.cpp` source:** `llama.cpp`'s `tools/mtmd/models/parakeet.cpp` only implements the FastConformer audio encoder for multimodal LLMs, not the TDT transducer decoder. Compiling `transcribe.cpp` from source adds CMake, Metal and Vulkan SDK maintenance to Yap's build chain when `transcribe-cpp` already publishes MIT prebuilds.
5. **Embedding Vibe's `vibe-server` (MIT):** Coupled to Vibe's Tauri app (~24.6 MB on macOS arm64) with no standalone library package and requires a Rust build toolchain.

## Catalog models and licenses

### General local models

- **Whisper Base** (`onnx-community/whisper-base`, ~140 MB, MIT): multilingual Whisper via Transformers.js/ONNX.
- **Whisper Small** (`onnx-community/whisper-small`, ~510 MB, MIT): multilingual Whisper via Transformers.js/ONNX.

### German-optimized models (shown when local mode and German are selected)

- **Parakeet primeLine** (`primeline/parakeet-primeline-q4-k-m`, 463 MB / 485,425,568 bytes): German fine-tune of NVIDIA `parakeet-tdt-0.6b-v3` by Florian Zimmermeister (`primeline/parakeet-primeline`), GGUF Q4_K_M conversion from `handy-computer/parakeet-primeline-gguf`. License: **CC-BY-4.0** (attribution shown in UI and here).
- **Cohere Transcribe 2 Nano** (`cohere/cohere-transcribe-2.0-nano-q4-k-m`, 319 MB / 334,728,224 bytes): 456M parameter 14-language ASR model by Cohere Labs (`CohereLabs/cohere-transcribe-2.0-nano`), GGUF Q4_K_M conversion from `handy-computer/cohere-transcribe-2.0-nano-gguf`. License: **Apache-2.0**.
- **Cohere Transcribe 2** (`cohere/cohere-transcribe-2.0-q4-k-m`, 1.31 GB / 1,404,711,296 bytes): 2.1B parameter 14-language ASR model by Cohere Labs (`CohereLabs/cohere-transcribe-2.0`), GGUF Q4_K_M conversion from `handy-computer/cohere-transcribe-2.0-gguf`. License: **Apache-2.0**.

## Validation of custom models

User-added `.gguf` files (imported from disk or downloaded via HTTPS URL / Hugging Face path) are validated before activation or execution:

- File extension (`.gguf`), size bounds (1 KB to 8 GB) and GGUF v2/v3 magic header with non-zero tensor count.
- Bounded metadata parsing checks `general.architecture` against supported speech recognition architectures (`parakeet`, `cohere_v2`, `whisper`, `moonshine`, `canary`, etc.) and rejects non-ASR chat models such as `llama` or `qwen2`.
- All downloaded and imported files are stored strictly inside `<storageDirectory>/models/` with sanitized filenames and path-traversal protection.
- Catalog downloads and optional custom checksums are verified with SHA-256 before replacing any target file; partial downloads use `.part` files and support HTTP Range resume.
