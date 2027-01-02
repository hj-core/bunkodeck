<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { findSiteAdapterEntry } from '@/adapters/registry';
  import type { Failure } from '@/domain/failure';
  import { keyIdOf, type ModelChoice, type ProviderId } from '@/domain/provider';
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
  import { failureCopy, unexpectedFailureCopy } from '@/ui/failure-copy';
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

  let popup: PopupState = $state({ kind: 'unsupported' });

  // The popup's lifecycle: the first local state read finished, and the component was destroyed.
  let loaded = $state(false);
  let destroyed = false;

  let exportError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let modelError = $state<string | null>(null);
  let providerError = $state<string | null>(null);
  let modelErrorInvalidKey = $state(false);
  let tabSupported = $state(false);
  let notEpisode = $state(false);

  // The active tab resolved once on mount, its poll timer and local state serialization.
  let tabId: number | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let localRunning = false;
  let localAgain = false;
  let localWaiters: Array<() => void> = [];

  // The provider list, the selected provider's model list and its state.
  let providers: ProviderId[] = $state([]);
  let providersLoaded = false;
  let providersLoading = false;
  let providerToken = 0;
  let models: string[] = $state([]);
  let modelsProvider: ProviderId | null = null;
  let modelsKeyFingerprint: string | null = null;
  let modelsLoading = $state(false);
  let modelListFailed = $state(false);
  let modelToken = 0;
  let autoSelectProvider: ProviderId | null = null;
  let lastTriggerKey: string | undefined;
  let triggerPending = false;

  async function requestTab(request: SessionRequest): Promise<SessionReply> {
    if (tabId === undefined) {
      throw new Error('no active tab');
    }
    return SessionReplySchema.parse(await browser.tabs.sendMessage(tabId, request));
  }

  /** Reads the resolved tab's local session state into the popup state. */
  async function readSessionState(): Promise<void> {
    const reply = await requestTab({ type: 'readSessionState' });
    if (destroyed) {
      return;
    }
    if (reply.type === 'sessionState') {
      notEpisode = false;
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
    modelToken += 1;
    modelsProvider = provider;
    modelsKeyFingerprint = null;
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
    if (destroyed) {
      return false;
    }
    actionError = null;
    try {
      const reply = await requestTab({
        type: 'setSelection',
        selectedProvider,
        activeModel,
      });
      if (destroyed) {
        return false;
      }
      if (reply.type === 'failure') {
        actionError = failureCopy(reply.failure);
        return false;
      }
      return true;
    } catch {
      if (destroyed) {
        return false;
      }
      actionError = unexpectedFailureCopy('translation');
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

  /** The selected provider's key presence and last4 fingerprint. */
  function keyFingerprintOf(session: SessionState, provider: ProviderId): string {
    const hint = session.keyHints[keyIdOf(provider)];
    return `${hint.present ? 'present' : 'absent'}:${hint.last4}`;
  }

  /** The trigger signature of one session state: selected provider and its key fingerprint. */
  function triggerKeyOf(session: SessionState): string {
    const provider = session.selectedProvider;
    if (provider === null) {
      return 'null';
    }
    return `${provider}|${keyFingerprintOf(session, provider)}`;
  }

  /** Runs one provider discovery request outside the poll and its local lock. */
  async function discoverProviders(): Promise<void> {
    providersLoading = true;
    const token = ++providerToken;
    try {
      const reply = await requestWorker({ type: 'listProviders' });
      if (destroyed || token !== providerToken) {
        return;
      }
      if (reply.type === 'providers') {
        providers = reply.providers;
        providersLoaded = true;
        providerError = null;
        const current = sessionOf(popup);
        if (current !== null) {
          startModelSync(current);
        }
        return;
      }
      providers = [];
      providerError =
        reply.type === 'failure' ? failureCopy(reply.failure) : unexpectedFailureCopy('model-list');
    } catch {
      if (destroyed || token !== providerToken) {
        return;
      }
      providers = [];
      providerError = unexpectedFailureCopy('model-list');
    } finally {
      if (!destroyed && token === providerToken) {
        providersLoading = false;
        if (triggerPending) {
          queueMicrotask(() => {
            if (!destroyed) {
              flushRemote();
            }
          });
        }
      }
    }
  }

  /**
   * Fetches the selected provider's models: failed lists keep the current
   * selection and show the error, empty lists stay enabled and blank, and a
   * successful list that omits the active model clears the active model while
   * keeping the provider (FR-KEY-12, FR-KEY-13, TR-64, TR-65, UI-15, UI-22, UI-57).
   */
  async function fetchModelsFor(
    provider: ProviderId,
    fingerprint: string,
    token: number,
  ): Promise<void> {
    const outcome = await fetchModels(provider);
    if (destroyed || token !== modelToken) {
      return;
    }
    const current = sessionOf(popup);
    if (
      current === null ||
      current.selectedProvider !== provider ||
      keyFingerprintOf(current, provider) !== fingerprint
    ) {
      return;
    }
    modelsLoading = false;
    if (outcome.kind !== 'ok') {
      modelListFailed = true;
      if (outcome.kind === 'failure') {
        modelError = failureCopy(outcome.failure);
        modelErrorInvalidKey =
          outcome.failure.cause.source === 'provider' &&
          outcome.failure.cause.code === 'invalid-key';
      } else {
        modelError = unexpectedFailureCopy('model-list');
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
        if (!destroyed) {
          await refreshLocalState();
        }
      }
      return;
    }
    if (current.activeModel === null && autoSelectProvider === provider) {
      autoSelectProvider = null;
      const first = outcome.models[0];
      if (
        first !== undefined &&
        (await sendSelection(provider, { provider, model: first })) &&
        !destroyed
      ) {
        await refreshLocalState();
      }
    }
  }

  /** Starts model syncing for one session state outside the poll and its local lock. */
  function startModelSync(session: SessionState): void {
    const provider = session.selectedProvider;
    if (provider === null) {
      if (
        modelsProvider !== null ||
        models.length > 0 ||
        modelsLoading ||
        modelListFailed ||
        modelError !== null ||
        modelErrorInvalidKey ||
        modelsKeyFingerprint !== null
      ) {
        resetModelList(null);
      } else {
        modelToken += 1;
        modelsKeyFingerprint = null;
      }
      autoSelectProvider = null;
      return;
    }
    const fingerprint = keyFingerprintOf(session, provider);
    if (modelsProvider === provider && modelsKeyFingerprint === fingerprint) {
      return;
    }
    modelsProvider = provider;
    modelsKeyFingerprint = fingerprint;
    models = [];
    modelsLoading = true;
    modelListFailed = false;
    clearModelError();
    const token = ++modelToken;
    void fetchModelsFor(provider, fingerprint, token);
  }

  /** Starts the asynchronous provider and model sync for a changed trigger. */
  function flushRemote(): void {
    if (destroyed || !triggerPending) {
      return;
    }
    const session = sessionOf(popup);
    if (session === null) {
      return;
    }
    triggerPending = false;
    if (!providersLoaded && !providersLoading) {
      void discoverProviders();
    }
    startModelSync(session);
  }

  /** Detects a provider/key trigger from local session state and schedules sync outside the poll. */
  function scheduleRemoteSync(session: SessionState | null): void {
    if (destroyed || session === null) {
      return;
    }
    const key = triggerKeyOf(session);
    if (key !== lastTriggerKey) {
      lastTriggerKey = key;
      triggerPending = true;
    }
    if (triggerPending) {
      queueMicrotask(() => {
        if (!destroyed) {
          flushRemote();
        }
      });
    }
  }

  /** Selects a provider or clears the tab's selection, then syncs its models. */
  async function chooseProvider(event: Event): Promise<void> {
    if (destroyed) {
      return;
    }
    const select = event.currentTarget as HTMLSelectElement;
    const provider = select.value === '' ? null : (select.value as ProviderId);
    modelToken += 1;
    autoSelectProvider = provider;
    const ok = await sendSelection(provider, null);
    if (destroyed) {
      return;
    }
    if (!ok) {
      autoSelectProvider = null;
      if (modelsLoading) {
        resetModelList(modelsProvider);
      }
      lastTriggerKey = undefined;
      await refreshLocalState();
      if (!destroyed) {
        const current = sessionOf(popup);
        if (current !== null) {
          select.value = current.selectedProvider ?? '';
        }
      }
      return;
    }
    resetModelList(provider);
    await refreshLocalState();
  }

  /** Selects one model of the current provider for this tab. */
  async function chooseModel(event: Event): Promise<void> {
    if (destroyed) {
      return;
    }
    const current = sessionOf(popup);
    const model = (event.currentTarget as HTMLSelectElement).value;
    if (current === null || current.selectedProvider === null || model === '') {
      return;
    }
    const ok = await sendSelection(current.selectedProvider, {
      provider: current.selectedProvider,
      model,
    });
    if (destroyed) {
      return;
    }
    if (ok) {
      clearModelError();
    }
    await refreshLocalState();
  }

  /** Reads the resolved tab's local state into the popup; remote sync is scheduled after. */
  async function refreshLocalState(): Promise<void> {
    if (destroyed) {
      return;
    }
    localAgain = true;
    if (localRunning) {
      await new Promise<void>((resolve) => {
        localWaiters.push(resolve);
      });
      return;
    }
    localRunning = true;
    try {
      while (localAgain && !destroyed) {
        localAgain = false;
        if (tabId === undefined) {
          notEpisode = false;
          popup = popupState(null);
        } else {
          try {
            await readSessionState();
          } catch {
            if (destroyed) {
              break;
            }
            notEpisode = false;
            popup = popupState(null);
          }
        }
        if (destroyed) {
          break;
        }
        loaded = true;
        syncTimer(popup.kind === 'episode');
        scheduleRemoteSync(sessionOf(popup));
      }
    } finally {
      localRunning = false;
      const waiters = localWaiters;
      localWaiters = [];
      for (const resolve of waiters) {
        resolve();
      }
      if (localAgain && !destroyed) {
        void refreshLocalState();
      }
    }
  }

  /** Sends one action and re-reads the state it changed. */
  async function applyAction(request: SessionRequest): Promise<void> {
    if (destroyed) {
      return;
    }
    actionError = null;
    try {
      const reply = await requestTab(request);
      if (destroyed) {
        return;
      }
      if (reply.type === 'failure') {
        actionError = failureCopy(reply.failure);
      }
    } catch {
      if (destroyed) {
        return;
      }
      actionError = unexpectedFailureCopy('translation');
    }
    if (!destroyed) {
      await refreshLocalState();
    }
  }

  /** The episode session, or null when the popup is not on an episode. */
  let session = $derived(sessionOf(popup));

  /** Whether the unsupported state is really an unresponsive episode page (C-12, not C-15). */
  let unreachableError = $derived(tabSupported && !notEpisode);

  /** Exports the stored translation and downloads it, or reports why it cannot. */
  async function exportEpisode(format: 'html' | 'markdown'): Promise<void> {
    if (destroyed) {
      return;
    }
    exportError = null;
    let reply: SessionReply | undefined;
    try {
      reply = await requestTab({ type: 'exportEpisode', format });
    } catch {
      if (destroyed) {
        return;
      }
      exportError = unexpectedFailureCopy('translation');
      return;
    }
    if (destroyed) {
      return;
    }
    const outcome = exportOutcome(reply);
    exportError = outcome.kind === 'error' ? outcome.message : null;
    if (outcome.kind === 'download') {
      download(outcome.name, outcome.text);
    } else if (outcome.kind === 'reread') {
      await refreshLocalState();
    }
  }

  /** Polls the resolved tab's local state every 500 ms while the popup is open. */
  function syncTimer(active: boolean): void {
    if (destroyed) {
      return;
    }
    if (active && timer === undefined) {
      timer = setInterval(() => void refreshLocalState(), 500);
    } else if (!active && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }

  function openOptions(section = ''): void {
    void browser.tabs.create({ url: browser.runtime.getURL(`/options.html${section}`) });
  }

  /** Resolves the active tab once on mount, then reads its local state. */
  async function initialize(): Promise<void> {
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (destroyed) {
        return;
      }
      tabId = tab?.id;
      tabSupported = tab?.url !== undefined && findSiteAdapterEntry(tab.url) !== null;
    } catch {
      if (destroyed) {
        return;
      }
      tabId = undefined;
      tabSupported = false;
    }
    if (!destroyed) {
      await refreshLocalState();
    }
  }

  onMount(() => {
    void initialize();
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
  <h1>BunkoDeck</h1>
  {#if !loaded}
    <p class="muted" aria-hidden="true">…</p>
  {:else if popup.kind === 'unsupported'}
    <p class={unreachableError ? 'error' : undefined} role={unreachableError ? 'alert' : 'status'}>
      {unreachableText(tabSupported, notEpisode)}
    </p>
    <button type="button" onclick={() => openOptions()}>{copy.settings}</button>
  {:else if session !== null}
    <section>
      <h2>{copy.viewMode}</h2>
      <div class="row" role="group" aria-label={copy.viewMode}>
        {#each VIEW_OPTIONS as [view, label]}
          <button
            type="button"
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
      <div class="fields">
        <label>
          <span>{copy.provider}</span>
          <select value={session.selectedProvider ?? ''} onchange={chooseProvider}>
            <option value="">{copy.unset}</option>
            {#each availableProviders(providers, session.keyHints) as provider}
              <option value={provider}>{provider}</option>
            {/each}
          </select>
        </label>
        <label>
          <span>{copy.model}</span>
          <select
            value={session.activeModel === null ? '' : session.activeModel.model}
            disabled={session.selectedProvider === null || modelsLoading || modelListFailed}
            onchange={chooseModel}
          >
            {#if session.activeModel === null}
              <option value="" hidden disabled></option>
            {:else if !models.includes(session.activeModel.model)}
              <option value={session.activeModel.model}>{session.activeModel.model}</option>
            {/if}
            {#each models as name}
              <option value={name}>{name}</option>
            {/each}
          </select>
        </label>
      </div>
      {#if providerError !== null || modelError !== null}
        <p class="error" role="alert">{providerError ?? modelError}</p>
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
          class={hintIsError(session) ? 'error' : 'warning'}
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
        type="button"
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
        <button type="button" disabled={!canExport(session)} onclick={() => exportEpisode('html')}>
          {copy.exportHtml}
        </button>
        <button
          type="button"
          disabled={!canExport(session)}
          onclick={() => exportEpisode('markdown')}
        >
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
        <p class="muted catalog-name">{session.catalogName}</p>
      {/if}
      <button
        type="button"
        class="full"
        onclick={() => openOptions(catalogAnchor(session.site, session.workId, session.workTitle))}
      >
        {session.catalogName === null ? copy.createCatalog : copy.edit}
      </button>
    </section>

    <StorageSection
      send={requestWorker}
      fillRange
      onCleared={() => {
        if (popup.kind === 'episode' && popup.session.phase === 'idle') {
          return refreshLocalState();
        }
      }}
    />

    <section>
      <h2>{copy.settings}</h2>
      <button type="button" onclick={() => openOptions()}>{copy.settings}</button>
    </section>
  {/if}
</main>

<style>
  main {
    display: grid;
    gap: var(--bd-space-md);
    grid-template-columns: minmax(0, 1fr);
    max-width: 24rem;
    min-width: 20rem;
    padding: var(--bd-space-lg);
  }

  section {
    display: grid;
    gap: var(--bd-space-sm);
    grid-template-columns: minmax(0, 1fr);
  }

  .fields {
    display: grid;
    gap: var(--bd-space-sm);
    grid-template-columns: max-content minmax(0, 1fr);
  }

  .fields label {
    align-items: center;
    display: grid;
    gap: var(--bd-space-sm);
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }

  .fields select {
    min-width: 0;
  }

  .catalog-name {
    overflow-wrap: anywhere;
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
