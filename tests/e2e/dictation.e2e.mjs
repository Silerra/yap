/* End-to-end dictation test.

   Launches the built app (dist/) in Electron with Chromium's fake microphone,
   points it at a mock Groq server and drives the hotkey the way the native
   helper would. Covers what the unit tests cannot: the recorder in the overlay
   window, the binary IPC, the Opus upload, the rewrite request, delivery and
   history.

   Linux only. There is no native helper there, so the app falls back to the
   clipboard instead of pasting; on macOS or Windows the real helper would
   paste into whichever app has focus on the developer's machine.

   Usage: npm run build && xvfb-run -a npm run test:e2e */

import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { _electron } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API_KEY = 'gsk_e2e_test_key';
const TRANSCRIPT = 'hallo welt das ist ein test';
const POLISHED = 'Hallo Welt, das ist ein Test.';
const WEBM_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const TEST_TIMEOUT_MS = 120_000;

/* ── Mock Groq ──────────────────────────────────────────────────────────── */

function parseMultipart(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType ?? '');
  const fields = {};
  let file = null;
  if (!match) return { fields, file };

  const parts = body.toString('latin1').split(`--${match[1] ?? match[2]}`).slice(1, -1);
  for (const part of parts) {
    const separator = part.indexOf('\r\n\r\n');
    const head = part.slice(0, separator);
    const value = part.slice(separator + 4).replace(/\r\n$/, '');
    const name = /name="([^"]+)"/.exec(head)?.[1];
    const filename = /filename="([^"]+)"/.exec(head)?.[1];
    if (filename) {
      file = { filename, type: /content-type:\s*([^\r\n]+)/i.exec(head)?.[1], bytes: Buffer.from(value, 'latin1') };
    } else if (name) {
      fields[name] = value;
    }
  }
  return { fields, file };
}

async function startMockGroq() {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const entry = { path: req.url, authorization: req.headers.authorization, at: Date.now() };
      requests.push(entry);

      const sendJson = (value) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(value));
      };

      switch (req.url) {
        case '/openai/v1/models':
          sendJson({ data: [{ id: 'whisper-large-v3' }, { id: 'whisper-large-v3-turbo' }, { id: 'openai/gpt-oss-20b' }] });
          return;
        case '/openai/v1/audio/transcriptions':
          Object.assign(entry, parseMultipart(body, req.headers['content-type']));
          res.setHeader('content-type', 'text/plain');
          res.end(`${TRANSCRIPT}\n`);
          return;
        case '/openai/v1/chat/completions':
          entry.body = JSON.parse(body.toString('utf8'));
          sendJson({ choices: [{ index: 0, message: { role: 'assistant', content: POLISHED }, finish_reason: 'stop' }] });
          return;
        default:
          res.statusCode = 404;
          res.end();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, requests, base: `http://127.0.0.1:${server.address().port}/openai/v1` };
}

/* ── Helpers ────────────────────────────────────────────────────────────── */

function expect(condition, message, detail) {
  if (!condition) {
    throw new Error(detail === undefined ? message : `${message}\n    got: ${JSON.stringify(detail)}`);
  }
  console.log(`  ok  ${message}`);
}

async function waitFor(what, probe, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

/* ── Test ───────────────────────────────────────────────────────────────── */

async function run(context) {
  const mock = await startMockGroq();
  context.cleanup.push(() => new Promise((resolve) => mock.server.close(resolve)));

  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'yap-e2e-'));
  context.cleanup.push(() => rm(sandbox, { recursive: true, force: true }));
  const home = path.join(sandbox, 'home');
  const userData = path.join(sandbox, 'user-data');
  const storage = path.join(sandbox, 'storage');
  await mkdir(home, { recursive: true });
  await mkdir(userData, { recursive: true });
  await writeFile(
    path.join(userData, 'settings.json'),
    JSON.stringify({ settingsVersion: 2, setupComplete: true, transcriptionMode: 'cloud', language: 'de', storageDirectory: storage }),
  );

  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    YAP_E2E: '1',
    YAP_GROQ_API_BASE: mock.base,
    // The language setting starts at System, so the system decides: English.
    LANGUAGE: 'en_US:en',
    LANG: 'en_US.UTF-8',
  };
  delete env.LC_ALL;
  delete env.LC_MESSAGES;
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [
      '--no-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--password-store=basic',
      `--user-data-dir=${userData}`,
      path.join(ROOT, 'dist/main/index.js'),
    ],
    cwd: ROOT,
    env,
  });
  context.cleanup.unshift(() => app.close().catch(() => undefined));
  app.process().stdout.on('data', (data) => context.logs.push(String(data)));
  app.process().stderr.on('data', (data) => context.logs.push(String(data)));

  const window = await waitFor('the main window', () => app.windows().find((page) => page.url() && !page.url().includes('#overlay')));
  await window.waitForSelector('.layout');
  console.log('app started');

  // CI has no keyring; Chromium's fallback encryption is enough for a test.
  await app.evaluate(({ safeStorage }) => safeStorage.setUsePlainTextEncryption?.(true));

  // Collect every status the main process publishes.
  await window.evaluate(() => {
    window.__statuses = [];
    window.yap.onStatus((status) => window.__statuses.push(status));
  });
  const statusCount = () => window.evaluate(() => window.__statuses.length);
  const waitForResult = (since) =>
    waitFor('the dictation result', () =>
      window.evaluate((from) => window.__statuses.slice(from).find((status) => status.phase === 'done' || status.phase === 'error'), since),
    );
  const hotkey = (type) => app.evaluate((_electron, signal) => globalThis.__yapE2E.hotkey(signal), type);
  const readClipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
  const readHistory = async () => JSON.parse((await readFile(path.join(userData, 'history.json'), 'utf8').catch(() => '[]')) || '[]');

  console.log('\nGroq key through the Engine page');
  await window.click('.nav-item:has-text("Engine")');
  await window.fill('input[placeholder="gsk_…"]', API_KEY);
  await window.click('button:has-text("Verify & save")');
  await window.waitForSelector('text=Connected', { timeout: 10_000 });
  const validation = mock.requests.find((request) => request.path === '/openai/v1/models');
  expect(validation?.authorization === `Bearer ${API_KEY}`, 'the key is verified against /models', validation);

  console.log('\nHold to dictate with Yap in front and no text field focused');
  await window.click('.nav-item:has-text("Home")');
  let since = await statusCount();
  await hotkey('down');
  await sleep(1_500);
  const releasedAt = Date.now();
  await hotkey('up');
  let result = await waitForResult(since);

  const uploads = mock.requests.filter((request) => request.path === '/openai/v1/audio/transcriptions');
  expect(uploads.length === 1, 'exactly one transcription request', uploads.length);
  const upload = uploads[0];
  expect(upload.authorization === `Bearer ${API_KEY}`, 'the upload carries the saved key');
  expect(upload.file?.filename === 'dictation.webm' && upload.file.type === 'audio/webm', 'the audio goes up as WebM', upload.file && { filename: upload.file.filename, type: upload.file.type });
  expect(upload.file.bytes.subarray(0, 4).equals(WEBM_MAGIC), 'the upload is a real WebM container');
  // 1.5 s of 16 kHz PCM is ~48 KB as WAV; Opus at 32 kbit/s is a fraction of that.
  expect(upload.file.bytes.length > 1_000 && upload.file.bytes.length < 24_000, 'the upload is compressed Opus, not WAV', upload.file.bytes.length);
  expect(upload.fields.model === 'whisper-large-v3' && upload.fields.language === 'de' && upload.fields.response_format === 'text', 'model, language and response format are sent', upload.fields);
  const uploadLatency = upload.at - releasedAt;
  console.log(`      release -> upload received: ${uploadLatency} ms`);
  expect(uploadLatency < 3_000, 'the upload starts right after the key is released', uploadLatency);

  const chats = mock.requests.filter((request) => request.path === '/openai/v1/chat/completions');
  expect(chats.length === 1, 'exactly one rewrite request', chats.length);
  const chat = chats[0].body;
  expect(chat.model === 'openai/gpt-oss-20b' && chat.reasoning_effort === 'low' && chat.include_reasoning === false, 'the rewrite uses gpt-oss with low reasoning', { model: chat.model, reasoning_effort: chat.reasoning_effort, include_reasoning: chat.include_reasoning });
  expect(chat.messages.some((message) => message.role === 'user' && message.content.includes(TRANSCRIPT)), 'the transcript is what gets polished');

  expect(
    result.phase === 'done' && result.title === 'Copied' && result.delivery === 'copied' && /clipboard/i.test(result.detail),
    'the text is copied while Yap is in front',
    result,
  );
  expect(result.preview === POLISHED, 'the polished text is shown', result.preview);
  expect((await readClipboard()) === POLISHED, 'the polished text is on the clipboard');

  const first = await waitFor('the history entry', async () => (await readHistory()).find((entry) => entry.finalText === POLISHED), 3_000);
  expect(first.status === 'success' && first.rawText === TRANSCRIPT && typeof first.latencyMs === 'number', 'history records the dictation', first);
  const audioFiles = await readdir(path.join(storage, 'audio')).catch(() => []);
  expect(audioFiles.includes(first.audioFilename), 'the recording is kept for retranscription', audioFiles);

  console.log('\nA focused text field in Yap itself is a valid target');
  const ownTextField = () => app.evaluate(() => globalThis.__yapE2E.ownTextFieldFocused());
  await window.click('.nav-item:has-text("Dictionary")');
  await window.focus('input[placeholder^="Kubernetes"]');
  expect((await ownTextField()) === true, 'the probe sees the focused input under the real CSP');
  since = await statusCount();
  await hotkey('down');
  await sleep(1_200);
  await hotkey('up');
  result = await waitForResult(since);
  // Linux has no native helper and no automatic paste; a focused Yap window
  // still gets the text on the clipboard for a manual paste.
  expect(result.title === 'Copied' && result.delivery === 'copied', 'Yap copies while its own text field has focus', result);
  await window.click('.nav-item:has-text("Dictionary")');
  expect((await ownTextField()) === false, 'a focused button is not a target');

  console.log('\nA quick tap is dropped without touching the network');
  const requestsBeforeTap = mock.requests.length;
  since = await statusCount();
  await hotkey('down');
  await sleep(80);
  await hotkey('up');
  await sleep(900);
  expect(mock.requests.length === requestsBeforeTap, 'no request was made', mock.requests.slice(requestsBeforeTap).map((request) => request.path));
  const tapStatuses = await window.evaluate((from) => window.__statuses.slice(from), since);
  expect(tapStatuses.at(-1)?.phase === 'idle', 'the app is idle again', tapStatuses.at(-1));

  console.log('\nWith "Keep on clipboard" off, the clipboard is left alone');
  await window.click('.nav-item:has-text("Settings")');
  expect(
    !(await window.getByRole('switch', { name: 'Paste automatically' }).isVisible()),
    'automatic paste is hidden on Linux',
  );
  const keepOnClipboard = window.getByRole('switch', { name: 'Keep on clipboard' });
  expect((await keepOnClipboard.getAttribute('aria-checked')) === 'true', '"Keep on clipboard" is on for a new Linux install');
  await keepOnClipboard.click();
  await waitFor('clipboard retention to turn off', async () => (await keepOnClipboard.getAttribute('aria-checked')) === 'false');
  await app.evaluate(({ clipboard }) => clipboard.writeText('something the user copied'));

  since = await statusCount();
  await hotkey('down');
  await sleep(1_200);
  await hotkey('up');
  result = await waitForResult(since);
  expect(result.phase === 'done' && result.title === 'Saved', 'the dictation is saved to history only', result);
  expect((await readClipboard()) === 'something the user copied', 'the clipboard still holds what the user copied');
  const history = await waitFor('every history entry', async () => {
    const entries = await readHistory();
    return entries.length >= 3 && entries;
  }, 3_000);
  expect(history.every((entry) => entry.status === 'success'), 'every dictation is in the history', history.map((entry) => entry.status));

  console.log('\nExplicit History redelivery works while Yap is in front');
  since = await statusCount();
  await window.evaluate((id) => window.yap.pasteHistoryEntry(id, 'raw'), first.id);
  result = await waitForResult(since);
  expect(result.delivery === 'copied' && result.preview === TRANSCRIPT, 'History redelivery copies the selected raw text with automatic copying off', result);
  expect((await readClipboard()) === TRANSCRIPT, 'the selected raw text is on the clipboard');

  console.log('\nA shortcut of your own copies the last dictation from anywhere');
  await window.getByRole('button', { name: 'Set shortcut' }).click();
  await window.keyboard.press('Control+Alt+Shift+Digit6');
  const shortcut = await waitFor('the shortcut to be saved', async () => {
    const saved = JSON.parse(await readFile(path.join(userData, 'settings.json'), 'utf8'));
    return saved.copyLastShortcut || false;
  });
  expect(shortcut === 'Control+Alt+Shift+6', 'the pressed combination is stored as an accelerator', shortcut);
  // Persistence completes before OS registration and the renderer state patch.
  await waitFor('the system to accept the shortcut', async () =>
    (await window.evaluate(() => window.yap.getState())).copyLastShortcut === 'active', 3_000);
  expect((await window.evaluate(() => window.yap.getState())).copyLastShortcut === 'active', 'the system accepted the shortcut');
  await window.getByRole('button', { name: 'Ctrl+Alt+Shift+6' }).waitFor({ state: 'visible' });
  expect(await window.getByRole('button', { name: 'Ctrl+Alt+Shift+6' }).isVisible(), 'Settings shows it as Ctrl+Alt+Shift+6');
  await app.evaluate(({ clipboard }) => clipboard.writeText('something else'));
  since = await statusCount();
  await app.evaluate(() => globalThis.__yapE2E.copyLast());
  result = await waitForResult(since);
  expect(result.title === 'Copied' && result.delivery === 'copied', 'the pill says Copied', result);
  expect((await readClipboard()) === POLISHED, 'the last dictation is on the clipboard');

  console.log('\nSwitching the language to German');
  expect((await window.evaluate(() => document.documentElement.lang)) === 'en', 'System on an English system means English');
  await window.getByRole('radio', { name: 'Deutsch' }).click();
  await window.waitForSelector('.nav-item:has-text("Einstellungen")', { timeout: 5_000 });
  expect((await window.evaluate(() => document.documentElement.lang)) === 'de', 'the main window speaks German');
  expect(await window.getByRole('switch', { name: 'In der Zwischenablage behalten' }).isVisible(), 'the settings are in German');
  const overlay = app.windows().find((page) => page.url().includes('#overlay'));
  expect((await overlay.evaluate(() => document.documentElement.lang)) === 'de', 'the dictation pill switches too');

  since = await statusCount();
  await hotkey('down');
  await sleep(1_200);
  await hotkey('up');
  result = await waitForResult(since);
  expect(result.phase === 'done' && result.title === 'Gespeichert' && /^Fertig in \d+,\d\d\u00a0s\./.test(result.detail), 'main words the result in German', result);
  const pillLabel = await waitFor('the German pill label', () =>
    overlay.evaluate(() => {
      const text = document.querySelector('.pill-measure .pill-label')?.textContent ?? '';
      return /^Gespeichert · \d+,\d\d\u00a0s$/.test(text) && text;
    }),
  );
  console.log(`      pill: ${pillLabel}`);
  const settingsFile = path.join(userData, 'settings.json');
  const stored = JSON.parse(await readFile(settingsFile, 'utf8'));
  expect(stored.uiLanguage === 'de', 'the choice is saved', stored.uiLanguage);

  console.log('\nClosing the window keeps Yap running in the menu bar');
  const mainWindowVisible = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .filter((candidate) => !candidate.webContents.getURL().includes('#overlay'))
        .map((candidate) => candidate.isVisible()),
    );
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((candidate) => !candidate.webContents.getURL().includes('#overlay'))
      ?.close(),
  );
  await sleep(200);
  const visibility = await mainWindowVisible();
  expect(visibility.length === 1 && visibility[0] === false, 'the window hides instead of closing', visibility);
  const clipboardBeforeRedelivery = await readClipboard();
  const redeliveryError = await window.evaluate((id) =>
    window.yap.pasteHistoryEntry(id, 'raw').then(() => null, (error) => error.message), first.id);
  expect(redeliveryError?.includes('Hol Yap in den Vordergrund'), 'History redelivery rejects a request while the window is hidden', redeliveryError);
  expect((await readClipboard()) === clipboardBeforeRedelivery, 'the background request leaves the clipboard unchanged');

  const uploadsBefore = mock.requests.filter((request) => request.path === '/openai/v1/audio/transcriptions').length;
  since = await statusCount();
  await hotkey('down');
  await sleep(1_200);
  await hotkey('up');
  result = await waitForResult(since);
  const uploadsAfter = mock.requests.filter((request) => request.path === '/openai/v1/audio/transcriptions').length;
  expect(result.phase === 'done' && uploadsAfter === uploadsBefore + 1, 'dictation keeps working with the window closed', result);

  console.log('\nA replacement dictation shortcut is saved only after registration accepts it');
  await app.evaluate(({ globalShortcut }, file) => {
    const { readFileSync } = process.getBuiltinModule('node:fs');
    const register = globalShortcut.register;
    const keyCodes = globalThis.__yapE2E.keyCodesAtRegistration = [];
    globalShortcut.register = (accelerator, callback) => {
      if (accelerator !== 'Control+Alt+1') return register.call(globalShortcut, accelerator, callback);
      keyCodes.push(JSON.parse(readFileSync(file, 'utf8')).hotkey.keyCode);
      // Simulate a refusal followed by an accepted registration request.
      if (keyCodes.length === 1) return false;
      globalShortcut.register = register;
      return true;
    };
  }, settingsFile);

  const replacement = { ...stored.hotkey, keyCode: 18 };
  const readStoredHotkey = async () => JSON.parse(await readFile(settingsFile, 'utf8')).hotkey;
  const refused = await window.evaluate((hotkey) => window.yap.updateSettings({ hotkey }).then(() => false, () => true), replacement);
  expect(refused, 'Yap reports the rejected registration');
  expect((await readStoredHotkey()).keyCode === stored.hotkey.keyCode, 'the previous shortcut remains saved after rejection');

  await window.evaluate((hotkey) => window.yap.updateSettings({ hotkey }), replacement);
  const keyCodes = await app.evaluate(() => globalThis.__yapE2E.keyCodesAtRegistration);
  expect(keyCodes.length === 2 && keyCodes.every((code) => code === stored.hotkey.keyCode), 'the previous shortcut is still on disk during both registration attempts', keyCodes);
  expect((await readStoredHotkey()).keyCode === replacement.keyCode, 'the replacement is saved after the request is accepted');

  console.log('\nA settings write failure leaves the displayed shortcut in sync with registration');
  await app.evaluate(({ globalShortcut }) => {
    const register = globalShortcut.register;
    globalShortcut.register = (accelerator, callback) => {
      if (accelerator !== 'Control+Alt+2') return register.call(globalShortcut, accelerator, callback);
      globalShortcut.register = register;
      return true;
    };
  });
  await window.evaluate(() => {
    window.yap.onStatePatch((patch) => {
      if (patch.settings) window.__patchedSettings = patch.settings;
    });
  });

  const unsavedHotkey = { ...replacement, keyCode: 19 };
  // Block the temporary write without modifying the saved settings file.
  const tempFile = `${settingsFile}.${app.process().pid}.tmp`;
  await mkdir(tempFile);
  try {
    const saveError = await window.evaluate((hotkey) =>
      window.yap.updateSettings({ hotkey, theme: 'dark' }).then(() => null, (error) => error.message), unsavedHotkey);
    expect(saveError?.includes('Die Einstellungen konnten nicht gespeichert werden'), 'Yap reports the localized save failure', saveError);
    const patched = await waitFor('the active shortcut in the settings window', () => window.evaluate(() => window.__patchedSettings));
    expect(patched.hotkey.keyCode === unsavedHotkey.keyCode && patched.theme === stored.theme, 'the window shows the accepted shortcut without applying the unrelated unsaved edit');
    expect((await readStoredHotkey()).keyCode === replacement.keyCode, 'the settings file still contains the last saved shortcut');
  } finally {
    await rmdir(tempFile);
  }

  await window.evaluate((hotkey) => window.yap.updateSettings({ hotkey }), unsavedHotkey);
  expect((await readStoredHotkey()).keyCode === unsavedHotkey.keyCode, 'saving the accepted shortcut can be retried');
}

async function main() {
  if (process.platform !== 'linux') {
    console.log('e2e: skipped. This test drives the Linux build, which has no native helper; it runs in CI.');
    return;
  }

  const context = { cleanup: [], logs: [] };
  const timeout = setTimeout(() => {
    console.error(`\nFAIL: the test did not finish within ${TEST_TIMEOUT_MS / 1000} s`);
    process.exit(1);
  }, TEST_TIMEOUT_MS);

  let failed = false;
  try {
    await run(context);
    console.log('\nAll end-to-end checks passed.');
  } catch (error) {
    failed = true;
    console.error(`\nFAIL: ${error instanceof Error ? error.message : error}`);
    const appLog = context.logs
      .join('')
      .split('\n')
      .filter((line) => line.trim() && !/dbus|Gtk|libva|vaapi|gpu|viz_main|ALSA|pulse|Fontconfig/i.test(line));
    if (appLog.length > 0) console.error(`\nApp output (last 40 lines):\n${appLog.slice(-40).join('\n')}`);
  } finally {
    for (const step of context.cleanup) await step();
    clearTimeout(timeout);
  }
  process.exit(failed ? 1 : 0);
}

await main();
