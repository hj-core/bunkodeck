<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import { findSiteAdapterEntry } from '@/adapters/registry';
  import type { ProviderId } from '@/domain/provider';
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
  import {
    canExport,
    contextStorageHint,
    exportOutcome,
    hintOf,
    modelListErrorCopy,
    popupState,
    progressText,
    refreshDisabled,
    refusalText,
    startDisabled,
    startLabel,
    runStorageHint,
    unreachableText,
    type PopupState,
  } from '@/ui/popup-state';
  import { failureMessage } from '@/ui/storage-section';
  import { VIEW_OPTIONS } from '@/ui/view-options';

  let popup: PopupState = $state({ kind: 'unsupported' });

  // The popup's lifecycle: the first state read finished, and the component was destroyed.
  let loaded = $state(false);
  let destroyed = false;

  let exportError = $state<string | null>(null);
  let requestError = $state<string | null>(null);
  let tabSupported = $state(false);
  let notEpisode = $state(false);

  // The active tab, its poll timer, and the one refresh that runs at a time.
  let tabId: number | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let refreshQueued = false;

  // The provider list, the selected provider and its models.
  let providers: ProviderId[] = $state([]);
  let providersLoaded = false;
  let selectedProvider = $state<ProviderId | null>(null);
  let models: string[] = $state([]);
  let modelsProvider: ProviderId | null = null;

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

  /** Reads the models of one provider, or reports why it cannot. */
  async function readModels(provider: ProviderId): Promise<string[]> {
    const reply = await requestWorker({ type: 'listModels', provider });
    if (reply.type === 'models') {
      return reply.models;
    }
    if (reply.type === 'modelsError') {
      requestError = modelListErrorCopy(reply.code);
    }
    if (reply.type === 'storageError') {
      requestError = failureMessage(reply.failure);
    }
    return [];
  }

  /** The provider of a popup state's tab model, or null. */
  function providerOf(value: PopupState): ProviderId | null {
    return value.kind === 'episode' ? (value.session.activeModel?.provider ?? null) : null;
  }

  /** The provider of the tab's model, or null. */
  let currentProvider = $derived(providerOf(popup));

  /** Reads one provider's models and applies them only if it is still selected. */
  async function syncModels(provider: ProviderId | null): Promise<void> {
    if (provider === null || provider === modelsProvider) {
      return;
    }
    try {
      const list = await readModels(provider);
      if (selectedProvider === provider) {
        models = list;
        modelsProvider = provider;
      }
    } catch {
      if (selectedProvider === provider) {
        requestError = copy.translationFailed;
        models = [];
        modelsProvider = provider;
      }
    }
  }

  /** Selects a provider and, when it has models, its first model. */
  async function chooseProvider(event: Event): Promise<void> {
    const value = (event.currentTarget as HTMLSelectElement).value;
    const provider = value === '' ? null : (value as ProviderId);
    if (provider === null) {
      // 未選擇 is a display, not an action: restore the tab's provider at once.
      (event.currentTarget as HTMLSelectElement).value = currentProvider ?? '';
      selectedProvider = currentProvider;
      await syncModels(currentProvider);
      return;
    }
    selectedProvider = provider;
    modelsProvider = null;
    models = [];
    await syncModels(provider);
    if (selectedProvider !== provider) {
      return;
    }
    const first = models[0];
    if (first === undefined) {
      // No models: restore the tab's provider and say so instead of snapping back silently.
      requestError ??= copy.translationFailed;
      selectedProvider = currentProvider;
      await syncModels(currentProvider);
      return;
    }
    await applyAction({ type: 'setModel', model: { provider, model: first } });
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
          requestError = copy.translationFailed;
        }
      }
      const session = popup.session;
      if (selectedProvider === null && session.activeModel !== null) {
        selectedProvider = session.activeModel.provider;
      }
      await syncModels(selectedProvider);
    } catch {
      popup = popupState(null);
    } finally {
      busy = false;
      loaded = true;
      syncTimer(popup.kind === 'episode' && popup.session.phase !== 'idle');
      if (refreshQueued && !destroyed) {
        refreshQueued = false;
        void refreshState();
      }
    }
  }

  /** Sends one action and re-reads the state it changed. */
  async function applyAction(request: SessionRequest): Promise<void> {
    requestError = null;
    try {
      const reply = await requestTab(request);
      if (reply.type === 'storageError') {
        requestError = failureMessage(reply.failure);
      }
    } catch {
      requestError = copy.translationFailed;
    }
    await refreshState();
  }

  /** The episode session of a popup state, or null. */
  function sessionOf(state: PopupState): SessionState | null {
    return state.kind === 'episode' ? state.session : null;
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
      exportError = copy.translationFailed;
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

  /** Polls only while a run is in flight; the actions refresh the rest. */
  function syncTimer(running: boolean): void {
    if (destroyed) {
      return;
    }
    if (running && timer === undefined) {
      timer = setInterval(() => void refreshState(), 500);
    } else if (!running && timer !== undefined) {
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
    <p role="status">{progressText(session)}</p>
    {#if runStorageHint(session) !== null}
      <p class="error" role="alert">{runStorageHint(session)}</p>
    {/if}
    {#if contextStorageHint(session) !== null}
      <p class="error" role="alert">{contextStorageHint(session)}</p>
    {/if}
    {#if hintOf(session) !== null}
      <p
        class={session.error === null ? 'muted' : 'error'}
        role={session.error === null ? 'status' : 'alert'}
      >
        {hintOf(session)}
      </p>
    {/if}
    {#if refusalText(session) !== null}
      <p role="status">{refusalText(session)}</p>
    {/if}
    {#if requestError !== null}
      <p class="error" role="alert">{requestError}</p>
    {/if}
    <div class="row">
      <button
        disabled={startDisabled(session)}
        onclick={() => applyAction({ type: session.phase === 'running' ? 'stopRun' : 'startRun' })}
      >
        {startLabel(session.phase)}
      </button>
      <button
        disabled={refreshDisabled(session)}
        onclick={() => applyAction({ type: 'refreshRun' })}
      >
        {copy.refresh}
      </button>
    </div>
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
    <div class="row">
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
    <label>
      {copy.provider}
      <select value={selectedProvider ?? ''} onchange={chooseProvider}>
        <option value="">{copy.unset}</option>
        {#each providers as provider}
          <option value={provider}>{provider}</option>
        {/each}
      </select>
    </label>
    <label>
      {copy.model}
      <select
        value={session.activeModel === null ? '' : session.activeModel.model}
        disabled={selectedProvider === null || models.length === 0}
        onchange={(event) => {
          const model = (event.currentTarget as HTMLSelectElement).value;
          if (selectedProvider === null || model === '') {
            return;
          }
          void applyAction({
            type: 'setModel',
            model: { provider: selectedProvider, model },
          });
        }}
      >
        {#if session.activeModel === null}
          <option value="">{copy.unset}</option>
        {/if}
        {#if session.activeModel !== null && !models.includes(session.activeModel.model)}
          <option value={session.activeModel.model}>{session.activeModel.model}</option>
        {/if}
        {#each models as name}
          <option value={name}>{name}</option>
        {/each}
      </select>
    </label>
    <div class="row">
      <button onclick={() => openOptions(catalogAnchor(session.site, session.workId))}>
        {session.catalogName === null ? copy.createCatalog : copy.catalog}
      </button>
      {#if session.catalogName !== null}
        <span class="muted">{session.catalogName}</span>
      {/if}
    </div>
    <button onclick={() => openOptions()}>{copy.settings}</button>
  {/if}
</main>

<style>
  main {
    display: grid;
    gap: var(--bd-space-sm);
    max-width: 24rem;
    min-width: 20rem;
    padding: var(--bd-space-lg);
  }

  label {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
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
</style>
