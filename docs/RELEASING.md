# Releasing Yap

Public releases contain a Developer ID signed and Apple notarized macOS app
(DMG installers and auto-update ZIP archives for Apple Silicon and Intel) and a
Windows x64 NSIS installer, portable ZIP, blockmap, and update manifest built
automatically by GitHub Actions. Stage all assets in a draft release and publish
only after checking signatures, notarization, manifests, and `SHA256SUMS`.

## Local macOS credentials

Install your Developer ID Application certificate in your local Keychain.
Create a notarytool Keychain profile using Apple's interactive command:

```sh
xcrun notarytool store-credentials Yap-notary
```

Enter credentials in the local terminal, never in an issue, a commit or a chat.
The release script uses the profile name and does not read or export credentials.
See [Apple's notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow).

## Build and notarize macOS locally

From a clean checkout with `npm ci` completed:

```sh
npm run release:mac -- --profile Yap-notary
```

The command verifies authentication and the Developer ID certificate first,
prepares the native dependencies for both CPU architectures, runs type checking
and tests, builds both architectures, submits each signed app to Apple and
staples its ticket before creating the ZIP and DMG artifacts. It then signs and
notarizes the DMGs, validates their tickets and Gatekeeper assessment, and
refreshes the manifest checksums after stapling. Local reports are written to
the ignored `work/notarization` directory.

Do not modify or re-sign the apps after notarization. Do not replace release
artifacts without updating their manifests and blockmaps.

## Windows installer builds

### Automated CI builds on release tags

Pushing a `vX.Y.Z` tag triggers [`.github/workflows/build.yml`](../.github/workflows/build.yml).
The `build-windows` job runs on `windows-latest` with Node 22 and MSVC, runs
`npm run typecheck` and `npm test`, compiles `windows/YapHelper.cpp` into
`build/native/yap-helper.exe`, packages the x64 NSIS installer and ZIP with
`electron-builder --win --x64 --publish never`, and executes a smoke test that:

1. Silently installs `release/Yap-<version>-setup.exe` (`/S /D=<temp>`)
2. Verifies `Yap.exe`, `Uninstall Yap.exe`, `resources/app.asar`,
   `resources/native/yap-helper.exe`, `resources/icons/appIcon.png`, and the
   unpacked win32-x64 native modules (`@transcribe-cpp/win32-x64-cpu-vulkan`,
   `@koromix/koffi-win32-x64`, and `onnxruntime-node`)
3. Loads `koffi`, `onnxruntime-node`, `@huggingface/transformers`, and
   `transcribe-cpp` (including `transcribe.dll` ABI verification via
   `version()`, without downloading models or running inference) using the
   installed `Yap.exe` (`ELECTRON_RUN_AS_NODE=1`)
4. Runs `yap-helper.exe permissions`
5. Silently uninstalls and confirms the installed files are removed

The `release` job then runs `scripts/attach-windows-release.sh` to upload:

- `Yap-<version>-setup.exe` (NSIS per-user installer)
- `Yap-<version>-setup.exe.blockmap` (differential update map for `electron-updater`)
- `Yap-<version>-win.zip` (portable ZIP archive)
- `latest.yml` (Windows auto-updater manifest pointing to `Yap-<version>-setup.exe`)
- `SHA256SUMS` (created with Windows entries, or merged if the release already contains macOS entries)

### Retroactively completing an existing release

If a release tag (such as `v1.1.3`) was published from a Mac without Windows
assets, run the manual workflow
[`.github/workflows/windows-release-backfill.yml`](../.github/workflows/windows-release-backfill.yml)
via **Actions -> Attach Windows Installer to Existing Release -> Run workflow**
and enter the existing tag (for example `v1.1.3`). It checks out that exact tag,
builds and smoke-tests the Windows installer, uploads the Windows artifacts with
`--clobber`, and merges their checksums into the existing `SHA256SUMS` without
modifying release notes, published state, or macOS files.

### Local Windows build

On a Windows x64 machine with Node.js 22+ and Visual Studio Build Tools
(**Desktop development with C++** workload, no administrator rights required):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-windows-installer.ps1
```

The script locates `cl.exe` via `vswhere.exe` if needed, runs `npm ci`,
typechecks, builds the app and native helper, cleans stale Windows outputs in
`release/`, runs `npx electron-builder --win --x64 --publish never`, verifies
`latest.yml`, and prints the full paths and SHA-256 checksums of every Windows
artifact. Pass `-SkipInstall` to reuse an existing `node_modules` directory.

## Windows SmartScreen and code signing

Yap does **not** currently have a Windows Authenticode code signing certificate.
Because `Yap-<version>-setup.exe` and `Yap.exe` are unsigned, Windows Defender
SmartScreen will usually display **"Windows protected your PC"** on first run.
Users can proceed by clicking **More info** and then **Run anyway**.

To eliminate SmartScreen warnings later, acquire an Authenticode code signing
certificate or cloud signing service (for example Azure Trusted Signing, SSL.com
eSigner, or DigiCert KeyLocker — standard OV/EV code signing certificates now
require hardware token or cloud HSM storage). Once available, wire signing into
the `build-windows` workflow either via `electron-builder`'s standard signing
environment variables (`CSC_LINK` and `CSC_KEY_PASSWORD` for a PFX certificate)
or via a custom `win.signtoolOptions.sign` hook for a cloud HSM / Trusted
Signing provider, and verify signed binaries with `signtool verify /pa /v`.
Never commit certificates, tokens, or passwords to the repository.

## Microsoft Visual C++ Runtime requirement

The prebuilt `transcribe-cpp` library (`@transcribe-cpp/win32-x64-cpu-vulkan`,
used for local GGUF models such as Parakeet primeLine and Cohere Transcribe 2)
requires the **Microsoft Visual C++ 2015-2022 Redistributable (x64) version
14.40 or newer**. Older runtimes (such as 14.29) can crash with an access
violation inside `std::mutex` during backend initialization.

Cloud transcription (Groq), local Whisper (ONNX), and the Windows native helper
(`yap-helper.exe`, compiled with `/MT`) do not require this redistributable.

To keep installation per-user (no UAC elevation prompt), offline-capable, and
safe for silent auto-updates, Yap does not bundle or silently elevate
`vc_redist.x64.exe`. Instead, [`build/installer.nsh`](../build/installer.nsh)
checks `HKLM\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64` (`Installed`,
`Major`, `Minor >= 40`) during interactive installs and offers to open Microsoft's
official download URL (`https://aka.ms/vs/17/release/vc_redist.x64.exe`) if the
runtime is missing or outdated. Silent installs (`/S`) and `electron-updater`
upgrades skip the prompt automatically.

## GitHub release flow

The CI workflow and the local macOS release process are designed not to conflict
regardless of which runs first:

1. Merge the version bump and release changes after CI passes.
2. Push the matching `vX.Y.Z` tag. The Build workflow builds and smoke-tests
   Windows, then stages `Yap-<version>-setup.exe`, its `.blockmap`,
   `Yap-<version>-win.zip`, `latest.yml`, and `SHA256SUMS` in a draft release.
   If a draft or published release for `vX.Y.Z` already exists, the workflow
   uploads only the Windows files and merges `SHA256SUMS` without touching macOS
   files or release notes.
3. Build and notarize the macOS artifacts locally (`npm run release:mac -- --profile Yap-notary`).
4. Upload the local DMGs, macOS ZIPs, blockmaps, and `latest-mac.yml` to the
   same draft release, and update `SHA256SUMS` so it includes both the macOS
   files and the Windows `Yap-<version>-setup.exe` and `Yap-<version>-win.zip`
   entries.
5. Verify both `latest-mac.yml` and `latest.yml` point to uploaded files with
   matching SHA-512 hashes and byte sizes.
6. Publish the draft only when all macOS and Windows assets are complete.

The macOS updater requires the signed ZIP archives; DMGs alone are insufficient.
The Windows updater requires `latest.yml`, `Yap-<version>-setup.exe`, and
`Yap-<version>-setup.exe.blockmap` on the same public GitHub release. See
[electron-builder's update documentation](https://www.electron.build/v26/docs/features/auto-update/).

Yap checks stable releases after launch and every four hours. Users can check
from Settings and restart to install a downloaded update after finishing their
dictation. Updates also install when the app quits. Development builds do not
contact the update feed. A signed build without a notarization ticket is not a
completed public macOS release.

The ONNX runtime is pinned to 1.23.2 because 1.24.3 omits Intel macOS binaries.
The local macOS build also prepares the locked Sharp, Koffi and transcribe.cpp
packages for both architectures. Package validation (`scripts/after-pack.cjs`)
checks the CPU architecture of unpacked native speech modules and rejects
unexpected archive files on both macOS and Windows and verifies required
unpacked Windows binaries before NSIS packaging.

## Testing the Windows installer on a clean machine

Before publishing a release that changes Windows packaging or native
dependencies, verify `Yap-<version>-setup.exe` on a clean Windows 10/11 x64
machine (or VM):

1. **SmartScreen and interactive install:** Double-click `Yap-<version>-setup.exe`.
   Confirm the SmartScreen prompt can be bypassed via **More info -> Run anyway**,
   that no UAC admin prompt is required (per-user install under
   `%LOCALAPPDATA%\Programs\Yap`), and that changing the install directory works.
2. **VC++ runtime check:** On a machine without VC++ 14.40+, verify the post-install
   prompt appears and links to `vc_redist.x64.exe`; on a machine with VC++ 14.40+,
   verify no prompt appears.
3. **Shortcuts and app launch:** Confirm both Desktop and Start Menu shortcuts
   are created with the Yap icon, launch Yap, and check that the system tray
   icon appears and the setup wizard renders cleanly.
4. **Native helper and runtime modules:** Run the packaged runtime smoke check
   against the installed directory:
   ```powershell
   $env:ELECTRON_RUN_AS_NODE = '1'
   & "$env:LOCALAPPDATA\Programs\Yap\Yap.exe" scripts/verify-windows-runtime.cjs "$env:LOCALAPPDATA\Programs\Yap"
   Remove-Item Env:ELECTRON_RUN_AS_NODE
   ```
   Confirm `yap-helper.exe`, `onnxruntime-node`, `@huggingface/transformers`,
   `koffi`, and `transcribe-cpp` all report `ok`.
5. **Upgrade over an older version:** Install an older release (for example
   `v1.1.1`) first, then run the new `Yap-<version>-setup.exe` over it. Confirm
   the old installation is replaced cleanly and existing settings in
   `%APPDATA%\yap` are preserved.
6. **Uninstall:** Uninstall Yap from Windows **Installed Apps** (or run
   `Uninstall Yap.exe`). Confirm `Yap.exe`, shortcuts, and the install folder
   are removed while user settings and models in `%APPDATA%\yap` remain intact.
