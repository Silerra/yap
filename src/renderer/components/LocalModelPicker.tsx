import { useState, type FormEvent } from 'react';

import {
  BUILTIN_LOCAL_MODELS,
  formatByteSize,
  type LocalModelDescriptor,
  type LocalModelEntryState,
} from '../../shared/local-models';
import { LANGUAGES } from '../../shared/models';
import type { AppState } from '../../shared/types';
import { useT } from '../lib/i18n';
import { useAction } from '../lib/store';
import { Button, Chip, Notice, Progress } from './ui';

function resolveEntries(state: AppState): LocalModelEntryState[] {
  if (Array.isArray(state.engine.localModels) && state.engine.localModels.length > 0) {
    return state.engine.localModels;
  }
  return BUILTIN_LOCAL_MODELS.map((descriptor) => ({
    descriptor,
    status: state.settings.localModel === descriptor.id && state.engine.localModelReady ? 'ready' : 'not-downloaded',
    active: state.settings.localModel === descriptor.id,
    runtimeAvailable: true,
    canResume: false,
    partialBytes: 0,
  }));
}

function languageName(code: string): string {
  return LANGUAGES.find((entry) => entry.code === code)?.label ?? code.toUpperCase();
}

function engineBadge(descriptor: LocalModelDescriptor, t: ReturnType<typeof useT>): string {
  if (descriptor.engine === 'whisper-onnx') return t.localModel.engineWhisper;
  if (descriptor.architecture === 'parakeet') return 'Parakeet · GGUF';
  if (descriptor.architecture === 'cohere_v2' || descriptor.architecture === 'cohere') return 'Cohere · GGUF';
  return t.localModel.engineGguf;
}

function languageBadge(descriptor: LocalModelDescriptor, t: ReturnType<typeof useT>): string {
  if (descriptor.primaryLanguage === 'de' || descriptor.recommendedForLanguages.includes('de')) {
    return t.localModel.languageGerman;
  }
  return t.localModel.languageMultilingual;
}

interface ModelRowProps {
  entry: LocalModelEntryState;
  state: AppState;
  busy: string | null;
  onSelect: (modelId: string) => void;
  onDownload: (modelId: string) => void;
  onCancel: () => void;
  onDelete: (modelId: string) => void;
}

function LocalModelRow({ entry, state, busy, onSelect, onDownload, onCancel, onDelete }: ModelRowProps) {
  const t = useT();
  const { descriptor, status, active, runtimeAvailable, canResume, partialBytes } = entry;
  const download = state.engine.localModelDownload;
  const isDownloading = download?.model === descriptor.id;
  const otherDownloading = download !== null && !isDownloading;
  const isCustom = descriptor.source !== 'catalog';
  const note = t.modelNotes[descriptor.id] ?? (descriptor.customOrigin ? descriptor.customOrigin : undefined);
  const canDelete = isCustom || status === 'ready' || status === 'corrupted' || status === 'runtime-unavailable' || canResume;
  const canDownload =
    !isDownloading &&
    (status === 'not-downloaded' || status === 'corrupted') &&
    (descriptor.engine === 'whisper-onnx' || Boolean(descriptor.download?.url));

  const partialMb = partialBytes > 0 ? String(Math.max(1, Math.round(partialBytes / (1024 * 1024)))) : '';

  return (
    <div className={`model-item${active ? ' model-item-active' : ''}`}>
      <div className="model-item-main">
        <button
          type="button"
          className="model-item-select"
          disabled={otherDownloading || isDownloading}
          aria-pressed={active}
          onClick={() => onSelect(descriptor.id)}
        >
          <span className="model-item-heading">
            <span className="model-item-title">{descriptor.label}</span>
            {descriptor.size && <span className="choice-meta">{descriptor.size}</span>}
            <span className="model-tag">{languageBadge(descriptor, t)}</span>
            <span className="model-tag">{engineBadge(descriptor, t)}</span>
            {isCustom && <span className="model-tag">{t.localModel.customBadge}</span>}
          </span>
          {note && <span className="model-item-note">{note}</span>}
        </button>

        <div className="model-item-meta">
          <div className="model-item-status">
            {isDownloading ? null : status === 'ready' ? (
              <Chip tone="success" icon="check">
                {t.localModel.ready}
              </Chip>
            ) : status === 'runtime-unavailable' ? (
              <Chip tone="warning" icon="alert">
                {t.localModel.runtimeUnavailable}
              </Chip>
            ) : status === 'corrupted' ? (
              <Chip tone="danger" icon="alert">
                {t.localModel.corrupted}
              </Chip>
            ) : canResume ? (
              <Chip tone="accent" icon="download">
                {t.localModel.partial(partialMb)}
              </Chip>
            ) : (
              <Chip tone="neutral">{t.localModel.notDownloaded}</Chip>
            )}

            {active && <Chip tone="accent">{t.localModel.selected}</Chip>}

            {descriptor.license && (
              <button
                type="button"
                className="inline-link model-license-link"
                onClick={() => void window.yap.openExternal(descriptor.license!.url)}
                title={descriptor.license.attribution}
              >
                {descriptor.license.id}
              </button>
            )}
          </div>

          <div className="model-item-actions">
            {!active && (
              <Button
                size="sm"
                variant="ghost"
                disabled={otherDownloading || isDownloading || busy !== null}
                onClick={() => onSelect(descriptor.id)}
              >
                {t.localModel.useModel}
              </Button>
            )}
            {canDownload && (
              <Button
                size="sm"
                variant={active ? 'primary' : 'secondary'}
                icon="download"
                busy={busy === `download:${descriptor.id}`}
                disabled={otherDownloading || (!runtimeAvailable && descriptor.engine !== 'whisper-onnx')}
                onClick={() => onDownload(descriptor.id)}
              >
                {canResume ? t.localModel.resume : t.localModel.download}
              </Button>
            )}
            {isDownloading && (
              <Button size="sm" variant="ghost" icon="x" onClick={onCancel}>
                {t.localModel.cancelDownload}
              </Button>
            )}
            {canDelete && !isDownloading && (
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                busy={busy === `delete:${descriptor.id}`}
                disabled={otherDownloading}
                onClick={() => onDelete(descriptor.id)}
              >
                {isCustom ? t.localModel.removeModel : t.localModel.deleteModel}
              </Button>
            )}
          </div>
        </div>
      </div>

      {isDownloading && download && (
        <div className="download">
          <div className="download-text">
            <span>{t.localModel.downloading(descriptor.label)}</span>
            <span className="mono">{download.detail}</span>
          </div>
          <Progress value={download.progress} />
        </div>
      )}

      {!runtimeAvailable && entry.runtimeReason && (
        <p className="model-item-warning">{entry.runtimeReason}</p>
      )}
    </div>
  );
}

function useLocalModelActions(onState: (next: AppState) => void) {
  const { busy, error, run, clearError } = useAction();

  const select = (modelId: string) =>
    run(`select:${modelId}`, async () => onState(await window.yap.updateSettings({ localModel: modelId })));

  const download = (modelId: string) =>
    run(`download:${modelId}`, async () => onState(await window.yap.downloadLocalModel(modelId)));

  const cancel = () =>
    run('cancel', async () => onState(await window.yap.cancelLocalModelDownload()));

  const remove = (modelId: string) =>
    run(`delete:${modelId}`, async () => onState(await window.yap.deleteLocalModel(modelId)));

  const importFile = () =>
    run('importFile', async () => onState(await window.yap.importLocalModelFile()));

  const addRemote = (input: string, label: string, sha256: string) =>
    run('addRemote', async () => {
      const added = await window.yap.addRemoteLocalModel({
        input,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(sha256.trim() ? { sha256: sha256.trim() } : {}),
      });
      onState(added.state);
      onState(await window.yap.downloadLocalModel(added.modelId));
    });

  return { busy, error, clearError, select, download, cancel, remove, importFile, addRemote };
}

/**
 * Data-driven list of models recommended for the currently selected concrete
 * dictation language (e.g. German). Renders nothing when language is auto-detect
 * or has no dedicated recommendations.
 */
export function LanguageRecommendedModels({
  state,
  onState,
}: {
  state: AppState;
  onState: (next: AppState) => void;
}) {
  const t = useT();
  const actions = useLocalModelActions(onState);
  const language = state.settings.language.toLowerCase();
  if (!language) return null;

  const entries = resolveEntries(state).filter((entry) =>
    entry.descriptor.recommendedForLanguages.includes(language),
  );
  if (entries.length === 0) return null;

  const label = languageName(language);

  return (
    <div className="local-model-recommended">
      <div className="local-model-section-head">
        <strong>{t.localModel.recommendedTitle(label)}</strong>
        <span className="muted">{t.localModel.recommendedHint(label)}</span>
      </div>
      <div className="model-list">
        {entries.map((entry) => (
          <LocalModelRow
            key={entry.descriptor.id}
            entry={entry}
            state={state}
            busy={actions.busy}
            onSelect={(id) => void actions.select(id)}
            onDownload={(id) => void actions.download(id)}
            onCancel={() => void actions.cancel()}
            onDelete={(id) => void actions.remove(id)}
          />
        ))}
      </div>
      {actions.error && <Notice tone="danger">{actions.error}</Notice>}
    </div>
  );
}

export function LocalModelPicker({
  state,
  onState,
  allowCustom = true,
  includeLanguageRecommended = false,
}: {
  state: AppState;
  onState: (next: AppState) => void;
  allowCustom?: boolean;
  includeLanguageRecommended?: boolean;
}) {
  const t = useT();
  const actions = useLocalModelActions(onState);
  const [showRemoteForm, setShowRemoteForm] = useState(false);
  const [remoteInput, setRemoteInput] = useState('');
  const [remoteLabel, setRemoteLabel] = useState('');
  const [remoteSha256, setRemoteSha256] = useState('');

  const language = state.settings.language.toLowerCase();
  const allEntries = resolveEntries(state);
  const recommendedIds = new Set(
    language
      ? allEntries
          .filter((entry) => entry.descriptor.recommendedForLanguages.includes(language))
          .map((entry) => entry.descriptor.id)
      : [],
  );

  // Show general models + custom models, plus any language-specific model that
  // is currently active, downloading or already downloaded when another language
  // is selected so downloaded models stay manageable.
  const mainEntries = allEntries.filter((entry) => {
    if (recommendedIds.has(entry.descriptor.id)) return false;
    if (entry.descriptor.recommendedForLanguages.length === 0) return true;
    return (
      entry.active ||
      entry.status === 'ready' ||
      entry.status === 'downloading' ||
      entry.status === 'corrupted' ||
      entry.canResume
    );
  });

  const submitRemote = (event: FormEvent) => {
    event.preventDefault();
    if (!remoteInput.trim()) return;
    void actions.addRemote(remoteInput, remoteLabel, remoteSha256).then(() => {
      setRemoteInput('');
      setRemoteLabel('');
      setRemoteSha256('');
      setShowRemoteForm(false);
    });
  };

  return (
    <div className="local-model">
      <div className="model-list">
        {mainEntries.map((entry) => (
          <LocalModelRow
            key={entry.descriptor.id}
            entry={entry}
            state={state}
            busy={actions.busy}
            onSelect={(id) => void actions.select(id)}
            onDownload={(id) => void actions.download(id)}
            onCancel={() => void actions.cancel()}
            onDelete={(id) => void actions.remove(id)}
          />
        ))}
      </div>

      {includeLanguageRecommended && <LanguageRecommendedModels state={state} onState={onState} />}

      {allowCustom && (
        <div className="local-model-add">
          <div className="local-model-add-header">
            <span className="field-label">{t.localModel.addTitle}</span>
            <div className="button-row">
              <Button
                size="sm"
                variant="secondary"
                icon="folder"
                busy={actions.busy === 'importFile'}
                disabled={state.engine.localModelDownload !== null}
                onClick={() => void actions.importFile()}
              >
                {t.localModel.addFile}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon="plus"
                disabled={state.engine.localModelDownload !== null}
                onClick={() => {
                  actions.clearError();
                  setShowRemoteForm((open) => !open);
                }}
              >
                {t.localModel.addRemote}
              </Button>
            </div>
          </div>

          {showRemoteForm && (
            <form className="local-model-remote-form" onSubmit={submitRemote}>
              <input
                type="text"
                className="input"
                value={remoteInput}
                onChange={(event) => setRemoteInput(event.target.value)}
                placeholder={t.localModel.remotePlaceholder}
                required
              />
              <div className="local-model-remote-row">
                <input
                  type="text"
                  className="input"
                  value={remoteLabel}
                  onChange={(event) => setRemoteLabel(event.target.value)}
                  placeholder={t.localModel.remoteLabelPlaceholder}
                />
                <input
                  type="text"
                  className="input mono"
                  value={remoteSha256}
                  onChange={(event) => setRemoteSha256(event.target.value)}
                  placeholder={t.localModel.remoteChecksumPlaceholder}
                />
              </div>
              <span className="field-hint">{t.localModel.remoteHint}</span>
              <div className="button-row">
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  icon="download"
                  busy={actions.busy === 'addRemote'}
                  disabled={!remoteInput.trim()}
                >
                  {t.localModel.remoteSubmit}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowRemoteForm(false)}>
                  {t.common.cancel}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}

      {actions.error && <Notice tone="danger">{actions.error}</Notice>}
    </div>
  );
}

export { formatByteSize };
