<p align="center">
  <img src="assets/cover.png" alt="Yap: a sculptural black Y on an ice-blue tile. Hold a key, speak, release." width="960" />
</p>

<h1 align="center">Your voice. Your apps. No subscription.</h1>

<p align="center">
  <strong>Yap is a free, open source alternative to Wispr Flow and other desktop dictation apps.</strong><br />
  Hold a key, speak naturally, and let your words land where your cursor is.<br />
  Fast Groq APIs when you want speed. Local Whisper, Parakeet and Cohere models when you want offline transcription.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-79b8ed?style=flat-square" alt="MIT license" /></a>
  <a href="https://github.com/nicremo/yap/actions/workflows/ci.yml"><img src="https://github.com/nicremo/yap/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/v/nicremo/yap?style=flat-square" alt="Source version" /></a>
  <img src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-24292f?style=flat-square" alt="macOS and Windows" />
  <img src="https://img.shields.io/badge/app_price-free-3a8d71?style=flat-square" alt="The app is free" />
</p>

<p align="center">
  <a href="#get-started">Get started</a> ·
  <a href="#why-yap">Why Yap</a> ·
  <a href="#fast-by-design">How it stays fast</a> ·
  <a href="docs/PRIVACY.md">Privacy</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

![Yap home screen, light appearance, with an empty demo profile](assets/screenshots/home-light.png)

<p align="center"><sub>The real app renderer, captured with a clean demo profile. No personal dictations, API keys or invented speed results.</sub></p>

## Why Yap

Dictation should be something you can use, inspect and make your own.

- **Free and open source.** MIT licensed. No Yap subscription, paid feature gate or Yap account.
- **Type with your voice across apps.** Hold your shortcut to talk and release to paste. Double tap for hands-free dictation. On Linux, press once to start and again to stop. The text is saved to History; with **Keep on clipboard** on, it also goes to the clipboard while Yap is in front for Ctrl+V.
- **Fast cloud transcription.** Groq runs Whisper Large v3 or Large v3 Turbo, with optional text cleanup through its language models.
- **An offline option.** Run local Whisper (ONNX), Parakeet primeLine (German GGUF) or Cohere Transcribe 2 (GGUF) models on your own computer after downloading or importing a model file. Leave cloud polishing off to keep dictation local.
- **Your words, your style.** Conversation and coding styles, custom instructions, a personal dictionary, corrections and per-app rules.
- **A clipboard that stays yours.** Automatic paste restores the previous clipboard by default. Keep dictated text on it only when you choose to.
- **English and German interface.** Light, dark and system appearance. Dictation language is configured separately from the interface.
- **Visible timing.** The app reports transcription, cleanup and delivery timing for your own dictations.

Yap is an independent project. It is not affiliated with Wispr Flow, Superwhisper or Groq. It offers the core desktop dictation workflow; it does not claim feature-for-feature parity with every competing product.

## Free means free software

**Yap itself costs nothing.** Every feature in this repository is included, and you can modify or redistribute the app under the MIT license.

| Mode | What you need | Cost and data flow |
| --- | --- | --- |
| Groq cloud | Your own Groq account and API key | Can run on Groq's free tier within its limits. Audio is sent directly to Groq. Paid API plans can incur charges. |
| Local models | Download a catalog model once, or import a local `.gguf` speech model | No API bill for transcription. Downloads come from Hugging Face (or your own HTTPS URL); inference runs offline in your storage folder. |
| Optional cloud polishing | Your Groq key | Sends the transcript and style instructions to Groq, including when enabled alongside local transcription. |

Groq controls its [free-tier limits](https://console.groq.com/docs/rate-limits), model availability and [speech-to-text pricing](https://console.groq.com/docs/speech-to-text). Those can change. Yap does not promise unlimited third-party API usage.

## Get started

Download the latest release from [GitHub Releases](https://github.com/nicremo/yap/releases/latest):

| Platform | Installer | Notes |
| --- | --- | --- |
| macOS (Apple Silicon) | `Yap-<version>-arm64.dmg` | Signed and Apple notarized; automatic updates enabled |
| macOS (Intel) | `Yap-<version>-x64.dmg` | Signed and Apple notarized; automatic updates enabled |
| Windows (x64) | `Yap-<version>-setup.exe` (or `Yap-<version>-win.zip`) | Per-user NSIS installer with Desktop/Start Menu shortcuts and automatic updates |

On Windows, the installer is currently unsigned, so Windows SmartScreen may ask for confirmation (**More info -> Run anyway**). Cloud transcription (Groq) and local Whisper models work immediately; local GGUF models (Parakeet, Cohere) require the Microsoft Visual C++ 2015-2022 Redistributable (x64) version 14.40 or newer (the installer checks for it and offers to open Microsoft's download page if needed).

Groq mode uses your own API key. Local transcription needs an initial model download. The app itself is free. You can also run Yap from source using the instructions below.

### Run from source

Install Node.js 22 and Git. For the native helper, macOS needs the Xcode Command Line Tools; Windows needs Visual Studio Build Tools with the C++ workload.

```bash
git clone https://github.com/nicremo/yap.git
cd yap
npm ci
npm run build:native
npm run dev
```

`npm ci` downloads the Electron runtime in its `postinstall` step, so the first install takes longer.

On Linux there is no native helper, so skip `npm run build:native`. The dictation key works as a toggle: press it once to start recording and press it again to stop. Linux does not let Yap paste into other apps, so each transcript is saved to History. With **Keep on clipboard** on, it is also copied to the clipboard while Yap is in front, so you can paste it with Ctrl+V. Yap reports a History-only dictation as saved only after that write reaches the disk. On Wayland the compositor only lets the focused app set the clipboard, so a dictation that finishes while Yap is in the background stays in History; bring Yap forward and copy it from History. GNOME asks once to allow the shortcut through the desktop portal (`org.freedesktop.portal.GlobalShortcuts`), and the development desktop entry must be installed once so the portal can resolve the `ai.yap.Yap` app id before starting the app:

```bash
npm run install:dev-desktop
npm run dev
```

The setup wizard guides you through choosing an engine, connecting Groq or downloading a local model, granting permissions and testing your shortcut. Create your own Groq key at [console.groq.com/keys](https://console.groq.com/keys). Never paste it into a GitHub issue.

![Yap welcome screen with the Y logo and first-run setup](assets/screenshots/welcome-light.png)

On macOS, development builds may attribute permissions to the terminal that launched them. A packaged app gets its own permission entry.

### Build an installer locally

```bash
npm run build:native
npm run build
npx electron-builder --mac --publish never
```

On Windows (PowerShell, with Node.js 22+ and Visual Studio Build Tools with the C++ workload; no administrator rights required):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-windows-installer.ps1
```

Or run the steps manually in a Developer Command Prompt:

```bash
npm run build:native
npm run build
npx electron-builder --win --x64 --publish never
```

The app and installers are written to `release/`. On macOS, the app is normally `release/mac-arm64/Yap.app` on Apple Silicon or `release/mac/Yap.app` on Intel. On Windows, the installer is `release/Yap-<version>-setup.exe` alongside `release/Yap-<version>-win.zip`, `release/Yap-<version>-setup.exe.blockmap`, and `release/latest.yml`.

The macOS helper is built for both arm64 and x86_64. Electron packages the app for the build machine's architecture unless you request another architecture. A Developer ID certificate is selected automatically when available; `YAP_SIGN_IDENTITY` can choose an identity explicitly. See [development and signing](CONTRIBUTING.md#packaging-and-signing).

**Local macOS builds from `electron-builder --mac` are not notarized by Apple.** Public releases use `npm run release:mac` for Apple notarization (see [the release guide](docs/RELEASING.md)). A valid code signature and notarization are separate things. Review [Apple's guidance on opening apps](https://support.apple.com/en-us/102445) if macOS blocks a locally built app.

## Fast by design

Yap does useful work while you are still speaking, so less is left to do after you release the key (or press it again on Linux).

```mermaid
flowchart LR
    A[Press or hold your shortcut] --> B[Record audio]
    B --> C[Release or press again]
    B -. Prepare connection .-> D[Groq]
    C --> E{Engine}
    E -->|Compact Opus upload| D
    E -->|Offline| F[Local Whisper]
    D --> G[Optional text polishing]
    F --> G
    G --> H[Paste into your app]
```

- **Recording starts on the first press.** It does not wait to decide between a hold and a double tap.
- **The Groq connection is prepared while you speak.** Requests reuse Chromium's connection pool.
- **Opus keeps uploads compact.** WAV is available as a fallback.
- **A persistent native helper handles shortcuts and paste.** No new helper process for every dictation.
- **History and audio save in the background.** Disk writes stay out of the delivery path on macOS and Windows. On Linux, a result that is only saved in History waits for that write to succeed before Yap reports it as saved.
- **You see your own results.** Timing is measured in the app, rather than promised as a universal benchmark.

Latency depends on the recording length, selected models, network, service load and computer. Local Whisper trades cloud speed for offline operation. See [Groq's speech-to-text documentation](https://console.groq.com/docs/speech-to-text) for its model capabilities.

## Built for everyday use

| Capability | What it does |
| --- | --- |
| Hold or double tap | Push-to-talk or hands-free recording. On Linux, press once to start and again to stop. |
| Automatic paste | Inserts text in the app you were using |
| Text polishing | Removes filler words and applies the selected writing style |
| Dictionary and corrections | Keeps recurring names and terms consistent |
| Per-app rules | Selects style and cleanup level for individual apps |
| History | Keeps recent dictations locally, with copy and retry actions |
| Copy last shortcut | Copies the latest result without opening Yap |
| Local models | Whisper (Transformers.js/ONNX), Parakeet and Cohere Transcribe 2 (GGUF via `transcribe-cpp`), plus custom `.gguf` import |
| Appearance | English/German UI, light/dark/system theme |

<details>
<summary>Dark appearance</summary>

![Yap home screen in dark appearance, with an empty demo profile](assets/screenshots/home-dark.png)

</details>

### Permissions and shortcuts

| Permission | Why Yap needs it |
| --- | --- |
| Microphone | Records only while dictation is active |
| Accessibility, macOS | Pastes into other apps and supports the global shortcut |
| Input Monitoring, macOS | May be needed if the shortcut does not respond |

For the default fn shortcut, set **System Settings → Keyboard → Press 🌐 key to → Do Nothing**. Otherwise macOS can also open the emoji picker or switch the input language.

On Linux there is no permission prompt for a helper, and Yap cannot paste into other apps because Wayland does not allow one app to type into another. The dictation shortcut is registered through the desktop portal (`org.freedesktop.portal.GlobalShortcuts`); GNOME may ask once to allow it. Each result is saved to History; while Yap is in front and **Keep on clipboard** is on, it is also copied to the clipboard for Ctrl+V. On Wayland a background Yap cannot write the clipboard.

Permission status is visible in Settings. **Repair permissions** resets Yap's macOS permission entries if an older build left them inconsistent. You will need to allow access again afterward.

### Clipboard and local storage

By default, automatic paste restores what you copied before. **Keep on clipboard** leaves the dictation available for reuse; **Copy last dictation** offers a separate shortcut. On Linux automatic paste is unavailable. **Keep on clipboard** is on by default for new Linux installs; existing settings stay as chosen. The text is saved to History. When **Keep on clipboard** is on and Yap is in front, it is also copied to the clipboard. On Wayland a dictation that finishes in the background stays in History; bring Yap forward and copy it from History. **Copy last dictation** needs Yap in front for the same reason.

History is stored locally. Audio is retained locally for retry and is cleaned up by the app after seven days. This is not a memory-only recorder. Read the [privacy guide](docs/PRIVACY.md) for network requests, local files and sharing diagnostics safely.

## For developers

Electron, React, TypeScript, a Swift helper on macOS and a C++ helper on Windows.

```text
src/main/          App lifecycle, dictation pipeline, APIs and local models
src/preload/       Typed bridge between main and renderer
src/renderer/      Setup, home, history, settings and recorder
src/shared/        Types, model options, shortcuts and translations
swift/             macOS native helper
windows/           Windows native helper
tests/             Unit tests and Linux end-to-end dictation test
```

```bash
npm run typecheck
npm test
npm run build
npm run build:native
npm run test:helper
```

The Linux end-to-end test uses a mock Groq server and Chromium's fake microphone. It does not use a real API key or produce a provider speed benchmark.

See [CONTRIBUTING.md](CONTRIBUTING.md) for development, screenshot capture and pull requests, [SUPPORT.md](SUPPORT.md) for help and [SECURITY.md](SECURITY.md) for vulnerability reports.

## Credits and license

Yap builds on [OpenWhisp](https://github.com/giusmarci/openwhisp). The original copyright notice is preserved in [LICENSE](LICENSE).

**MIT licensed. Free to use, study, modify and share.**

### Automatic updates

Installed builds check GitHub for stable releases at launch and every four hours. Updates download automatically and install when Yap quits. Settings also offers a manual check and a restart button once an update is ready. Development builds skip the updater.

See [the release guide](docs/RELEASING.md) for local Apple notarization and the required update assets.
