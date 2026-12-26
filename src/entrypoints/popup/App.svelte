<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { findSiteAdapterEntry } from '@/adapters/registry';
  import type { Failure } from '@/domain/failure';
  import type { ModelChoice, ProviderId } from '@/domain/provider';
  import {
    type SessionReply,
    type SessionRequest,
    type SessionState,
    SessionReplySchema,
    type WorkerReply,
    WorkerReplySchema,
    type WorkerRequest,
  } from '@/messaging/protocol';
  import { copy } from '@/ui/copy';
  import { catalogAnchor } from '@/ui/catalog-state';
  import { download } from '@/ui/download';
  import { type FailureCopyContext, failureCopy, unexpectedFailureCopy } from '@/ui/failure-copy';
  import {
    availableProviders,
    canExport,
    contextStorageHint,
    exportOutcome,
    hintIsError,
    hintOf,
    keyPromptOf,
    popupState,
    progressText,
    primaryLabel,
    refusalText,
    runStorageHint,
    startDisabled,
    unreachableText,
    type PopupState,
  } from '@/ui/popup-state';
  import StorageSection from '@/ui/StorageSection.svelte';
  import { VIEW_OPTIONS } from '@/ui/view-options';

  /** The copy context for translation-section failures, where generic fallbacks use C-12 (TR-90). */
  const translationFailureCopyCtx: FailureCopyContext = { translationSection: true };

  /** The copy context for popup model-list failures, with C-78 model list as the resource fallback (TR-90). */
  const modelFailureCopyCtx: FailureCopyContext = {
    translationSection: false,
    fallbackResource: copy.modelList,
  };

  let popup: PopupState = $state({ kind: 'unsupported' });

  // The popup's lifecycle: the first state read finished, and the component was destroyed.
  let loaded = $state(false);
  let destroyed = false;

  let exportError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let modelError = $state<string | null>(null);
  let modelErrorInvalidKey = $state(false);
  let tabSupported = $state(false);
  let notEpisode = $state(false);

  // The active tab, its poll timer, and the one refresh that runs at a time.
  let tabId: number | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let refreshQueued = false;

  // The provider list, the selected provider's model list and its state.
  let providers: ProviderId[] = $state([]);
  let providersLoaded = false;
  let models: string[] = $state([]);
  let modelsProvider: ProviderId | null = null;
  let modelsLoading = $state(false);
  let modelListFailed = $state(false);
  let autoSelectProvider: ProviderId | null = null;

  async function requestTab(request: SessionRequest): Promise<SessionReply> {
    if (tabId === undefined) {
      throw new Error('no active tab');
    }
    return SessionReplySchema.parse(await browser.tabs.sendMessage(tabId, request));
  }

  /** Reads the session state into the popup state. */
  async function readSessionState(): Promise<void> {
    const reply = await requestTab({ type: 'readSessionState' });
    if (reply.type === 'sessionState') {
      popup = popupState(reply.state);
    } else if (reply.type === 'pageUnsupported') {
      notEpisode = true;
      popup = popupState(null);
    }
  }

  async function requestWorker(request: WorkerRequest): Promise<WorkerReply> {
    return WorkerReplySchema.parse(await browser.runtime.sendMessage(request));
  }

  /** Clears the model-list error of the popup model section. */
  function clearModelError(): void {
    modelError = null;
    modelErrorInvalidKey = false;
  }

  /** Resets the local model-list state for a provider, or for no provider. */
  function resetModelList(provider: ProviderId | null): void {
    modelsProvider = provider;
    models = [];
    modelsLoading = false;
    modelListFailed = false;
    clearModelError();
  }

  /** Sends one nullable selection to the tab and records a tab failure. */
  async function sendSelection(
    selectedProvider: ProviderId | null,
    activeModel: ModelChoice | null,
  ): Promise<boolean> {
    actionError = null;
    try {
      const reply = await requestTab({
        type: 'setSelection',
        selectedProvider,
        activeModel,
      });
      if (reply.type === 'failure') {
        actionError = failureCopy(reply.failure, translationFailureCopyCtx);
        return false;
      }
      return true;
    } catch {
      actionError = unexpectedFailureCopy(translationFailureCopyCtx);
      return false;
    }
  }

  /** One provider's model-list reply outcome. */
  type ModelListOutcome =
    | { readonly kind: 'ok'; readonly models: string[] }
    | { readonly kind: 'failure'; readonly failure: Failure }
    | { readonly kind: 'unexpected' };

  /** Reads one provider's models from the worker. */
  async function fetchModels(provider: ProviderId): Promise<ModelListOutcome> {
    try {
      const reply = await requestWorker({ type: 'listModels', provider });
      if (reply.type === 'models') {
        return { kind: 'ok', models: reply.models };
      }
      if (reply.type === 'failure') {
        return { kind: 'failure', failure: reply.failure };
      }
    } catch {
      return { kind: 'unexpected' };
    }
    return { kind: 'unexpected' };
  }

  /** The episode session of a popup state, or null. */
  function sessionOf(state: PopupState): SessionState | null {
    return state.kind === 'episode' ? state.session : null;
  }

  /**
   * Syncs the selected provider's model list: failed lists keep the current
   * selection and show the error, empty lists stay enabled and blank, and a
   * successful list that omits the active model clears the active model while
   * keeping the provider (FR-KEY-12, FR-KEY-13, TR-64, TR-65, UI-15, UI-22).
   */
  async function syncModelsFor(session: SessionState): Promise<void> {
    const provider = session.selectedProvider;
    if (provider === null) {
      if (
        modelsProvider !== null ||
        models.length > 0 ||
        modelsLoading ||
        modelListFailed ||
        modelError !== null ||
        modelErrorInvalidKey
      ) {
        resetModelList(null);
      }
      autoSelectProvider = null;
      return;
    }
    if (modelsProvider === provider) {
      return;
    }
    modelsProvider = provider;
    models = [];
    modelsLoading = true;
    modelListFailed = false;
    clearModelError();
    const outcome = await fetchModels(provider);
    if (modelsProvider !== provider) {
      return;
    }
    modelsLoading = false;
    const current = sessionOf(popup);
    if (current === null || current.selectedProvider !== provider) {
      return;
    }
    if (outcome.kind !== 'ok') {
      modelListFailed = true;
      if (outcome.kind === 'failure') {
        modelError = failureCopy(outcome.failure, modelFailureCopyCtx);
        modelErrorInvalidKey =
          outcome.failure.cause.source === 'provider' &&
          outcome.failure.cause.code === 'invalid-key';
      } else {
        modelError = unexpectedFailureCopy(modelFailureCopyCtx);
        modelErrorInvalidKey = false;
      }
      if (autoSelectProvider === provider) {
        autoSelectProvider = null;
      }
      return;
    }
    models = outcome.models;
    modelListFailed = false;
    clearModelError();
    if (current.activeModel !== null && !outcome.models.includes(current.activeModel.model)) {
      autoSelectProvider = null;
      if (await sendSelection(provider, null)) {
        await readSessionState();
      }
      return;
    }
    if (current.activeModel === null && autoSelectProvider === provider) {
      autoSelectProvider = null;
      const first = outcome.models[0];
      if (first !== undefined && (await sendSelection(provider, { provider, model: first }))) {
        await readSessionState();
      }
    }
  }

  /** Selects a provider or clears the tab's selection, then syncs its models. */
  async function chooseProvider(event: Event): Promise<void> {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (value === '') {
      autoSelectProvider = null;
      resetModelList(null);
      await sendSelection(null, null);
      await refreshState();
      return;
    }
    const provider = value as ProviderId;
    autoSelectProvider = provider;
    resetModelList(null);
    await sendSelection(provider, null);
    await refreshState();
  }

  /** Selects one model of the current provider for this tab. */
  async function chooseModel(event: Event): Promise<void> {
    const current = sessionOf(popup);
    const model = (event.currentTarget as HTMLSelectElement).value;
    if (current === null || current.selectedProvider === null || model === '') {
      return;
    }
    const ok = await sendSelection(current.selectedProvider, {
      provider: current.selectedProvider,
      model,
    });
    if (ok) {
      clearModelError();
    }
    await refreshState();
  }

  async function refreshState(): Promise<void> {
    if (busy) {
      refreshQueued = true;
      return;
    }
    busy = true;
    refreshQueued = false;
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      tabId = tab?.id;
      tabSupported = tab?.url !== undefined && findSiteAdapterEntry(tab.url) !== null;
      notEpisode = false;
      if (tabId === undefined) {
        popup = popupState(null);
        return;
      }
      try {
        await readSessionState();
      } catch {
        popup = popupState(null);
        return;
      }
      if (popup.kind !== 'episode') {
        return;
      }
      if (!providersLoaded) {
        try {
          const reply = await requestWorker({ type: 'listProviders' });
          providers = reply.type === 'providers' ? reply.providers : [];
          providersLoaded = true;
        } catch {
          providers = [];
          modelError = unexpectedFailureCopy(modelFailureCopyCtx);
          modelErrorInvalidKey = false;
        }
      }
      await syncModelsFor(popup.session);
    } catch {
      popup = popupState(null);
    } finally {
      busy = false;
      loaded = true;
      syncTimer(popup.kind === 'episode');
      if (refreshQueued && !destroyed) {
        refreshQueued = false;
        void refreshState();
      }
    }
  }

  /** Sends one action and re-reads the state it changed. */
  async function applyAction(request: SessionRequest): Promise<void> {
    actionError = null;
    try {
      const reply = await requestTab(request);
      if (reply.type === 'failure') {
        actionError = failureCopy(reply.failure, translationFailureCopyCtx);
      }
    } catch {
      actionError = unexpectedFailureCopy(translationFailureCopyCtx);
    }
    await refreshState();
  }

  /** The episode session, or null when the popup is not on an episode. */
  let session = $derived(sessionOf(popup));

  /** Whether the unsupported state is really an unresponsive episode page (C-12, not C-15). */
  let unreachableError = $derived(tabSupported && !notEpisode);

  /** Exports the stored translation and downloads it, or reports why it cannot. */
  async function exportEpisode(format: 'html' | 'markdown'): Promise<void> {
    exportError = null;
    let reply: SessionReply | undefined;
    try {
      reply = await requestTab({ type: 'exportEpisode', format });
    } catch {
      exportError = unexpectedFailureCopy(translationFailureCopyCtx);
      return;
    }
    const outcome = exportOutcome(reply);
    exportError = outcome.kind === 'error' ? outcome.message : null;
    if (outcome.kind === 'download') {
      download(outcome.name, outcome.text);
    } else if (outcome.kind === 'reread') {
      await refreshState();
    }
  }

  /** Polls the tab state while the popup is open; the actions refresh the rest. */
  function syncTimer(active: boolean): void {
    if (destroyed) {
      return;
    }
    if (active && timer === undefined) {
      timer = setInterval(() => void refreshState(), 500);
    } else if (!active && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  function openOptions(section = ''): void {
    void browser.tabs.create({ url: browser.runtime.getURL(`/options.html${section}`) });
  }

  onMount(() => {
    void refreshState();
    return () => {
      destroyed = true;
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  });
</script>

<main aria-busy={!loaded}>
  {#if !loaded}
    <p class="muted" aria-hidden="true">…</p>
  {:else if popup.kind === 'unsupported'}
    <p class={unreachableError ? 'error' : undefined} role={unreachableError ? 'alert' : 'status'}>
      {unreachableText(tabSupported, notEpisode)}
    </p>
    <button onclick={() => openOptions()}>{copy.settings}</button>
  {:else if session !== null}
    <section>
      <h2>{copy.viewMode}</h2>
      <div class="row" role="group" aria-label={copy.viewMode}>
        {#each VIEW_OPTIONS as [view, label]}
          <button
            aria-pressed={session.view === view}
            onclick={() => applyAction({ type: 'setView', view })}
          >
            {label}
          </button>
        {/each}
      </div>
    </section>

    <section>
      <h2>{copy.model}</h2>
      <label>
        <span class="field-label">{copy.provider}</span>
        <select value={session.selectedProvider ?? ''} onchange={chooseProvider}>
          <option value="">{copy.unset}</option>
          {#each availableProviders(providers, session.keyHints) as provider}
            <option value={provider}>{provider}</option>
          {/each}
        </select>
      </label>
      <label>
        <span class="field-label">{copy.model}</span>
        <select
          value={session.activeModel === null ? '' : session.activeModel.model}
          disabled={session.selectedProvider === null || modelsLoading || modelListFailed}
          onchange={chooseModel}
        >
          {#if session.activeModel === null}
            <option value=""></option>
          {:else if !models.includes(session.activeModel.model)}
            <option value={session.activeModel.model}>{session.activeModel.model}</option>
          {/if}
          {#each models as name}
            <option value={name}>{name}</option>
          {/each}
        </select>
      </label>
      {#if modelError !== null}
        <p class="error" role="alert">{modelError}</p>
      {/if}
      {#if keyPromptOf(session) !== null}
        <p class="muted" role="status">{keyPromptOf(session)}</p>
      {/if}
    </section>

    <section>
      <h2>{copy.translation}</h2>
      <p role="status">{progressText(session)}</p>
      {#if hintOf(session) !== null}
        <p
          class={hintIsError(session) ? 'error' : 'muted'}
          role={hintIsError(session) ? 'alert' : 'status'}
        >
          {hintOf(session)}
        </p>
      {/if}
      {#if refusalText(session) !== null}
        <p role="status">{refusalText(session)}</p>
      {/if}
      {#if runStorageHint(session) !== null}
        <p class="error" role="alert">{runStorageHint(session)}</p>
      {/if}
      {#if contextStorageHint(session) !== null}
        <p class="error" role="alert">{contextStorageHint(session)}</p>
      {/if}
      {#if actionError !== null}
        <p class="error" role="alert">{actionError}</p>
      {/if}
      <button
        class="full"
        disabled={startDisabled(session, modelErrorInvalidKey)}
        onclick={() =>
          applyAction({
            type:
              session.phase === 'running'
                ? 'stopRun'
                : session.hasStoredTranslation
                  ? 'refreshRun'
                  : 'startRun',
          })}
      >
        {primaryLabel(session)}
      </button>
      <div class="export-row">
        <button disabled={!canExport(session)} onclick={() => exportEpisode('html')}>
          {copy.exportHtml}
        </button>
        <button disabled={!canExport(session)} onclick={() => exportEpisode('markdown')}>
          {copy.exportMarkdown}
        </button>
      </div>
      {#if canExport(session)}
        <p class="muted">{copy.personalUse}</p>
      {/if}
      {#if exportError !== null}
        <p class="error" role="alert">{exportError}</p>
      {/if}
    </section>

    <section>
      <h2>{copy.catalog}</h2>
      {#if session.catalogName !== null}
        <p class="muted">{session.catalogName}</p>
      {/if}
      <button class="full" onclick={() => openOptions(catalogAnchor(session.site, session.workId))}>
        {session.catalogName === null ? copy.createCatalog : copy.edit}
      </button>
    </section>

    <StorageSection
      send={requestWorker}
      fillRange
      onCleared={() => {
        if (popup.kind === 'episode' && popup.session.phase === 'idle') {
          return refreshState();
        }
      }}
    />

    <section>
      <h2>{copy.settings}</h2>
      <button onclick={() => openOptions()}>{copy.settings}</button>
    </section>
  {/if}
</main>

<style>
  main {
    display: grid;
    gap: var(--bd-space-md);
    max-width: 24rem;
    min-width: 20rem;
    padding: var(--bd-space-lg);
  }

  section {
    display: grid;
    gap: var(--bd-space-sm);
  }

  label {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
  }

  .field-label {
    flex: 0 0 5.5rem;
  }

  label select {
    flex: 1;
    min-width: 0;
  }

  .row {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
  }

  .export-row {
    display: grid;
    gap: var(--bd-space-sm);
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .full {
    width: 100%;
  }
</style>
