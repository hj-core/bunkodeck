<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import type { ProviderId } from '@/domain/provider';
  import {
    type SessionReply,
    type SessionRequest,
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
    exportOutcome,
    hintOf,
    popupState,
    progressText,
    startLabel,
    storageHint,
    type PopupState,
  } from '@/ui/popup-state';

  const views = [
    ['bilingual', copy.bilingual],
    ['translation', copy.translationOnly],
    ['original', copy.originalOnly],
  ] as const;

  let popup: PopupState = $state({ kind: 'unsupported' });
  let loaded = $state(false);
  let tabId: number | undefined;
  let providers: ProviderId[] = $state([]);
  let providersLoaded = false;
  let selectedProvider = $state('');
  let models: string[] = $state([]);
  let modelsProvider: string | null = null;
  let busy = false;
  let rerun = false;
  let destroyed = false;
  let timer: ReturnType<typeof setInterval> | undefined;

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
    }
  }

  async function requestWorker(request: WorkerRequest): Promise<WorkerReply> {
    return WorkerReplySchema.parse(await browser.runtime.sendMessage(request));
  }

  /** Reads the models of one provider. */
  async function readModels(provider: string): Promise<string[]> {
    const reply = await requestWorker({ type: 'listModels', provider: provider as ProviderId });
    return reply.type === 'models' ? reply.models : [];
  }

  /** The provider of a popup state's tab model, or an empty string. */
  function providerOf(value: PopupState): string {
    return value.kind === 'episode' ? (value.session.activeModel?.provider ?? '') : '';
  }

  /** The provider of the tab's model, or an empty string. */
  let currentProvider = $derived(providerOf(popup));

  /** Reads one provider's models and applies them only if it is still selected. */
  async function syncModels(provider: string): Promise<void> {
    if (provider === '' || provider === modelsProvider) {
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
        models = [];
        modelsProvider = provider;
      }
    }
  }

  /** Selects a provider and, when it has models, its first model. */
  async function chooseProvider(event: Event): Promise<void> {
    const provider = (event.currentTarget as HTMLSelectElement).value;
    selectedProvider = provider;
    modelsProvider = null;
    models = [];
    if (provider === '') {
      return;
    }
    await syncModels(provider);
    if (selectedProvider !== provider) {
      return;
    }
    const first = models[0];
    if (first === undefined) {
      const fallback = currentProvider;
      selectedProvider = fallback;
      if (fallback !== '' && fallback !== modelsProvider) {
        const list = await readModels(fallback).catch(() => []);
        if (selectedProvider === fallback && list.length > 0) {
          models = list;
          modelsProvider = fallback;
        }
      }
      return;
    }
    await applyAction({
      type: 'setModel',
      model: { provider: provider as ProviderId, model: first },
    });
  }

  async function refreshState(): Promise<void> {
    if (busy) {
      rerun = true;
      return;
    }
    busy = true;
    rerun = false;
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      tabId = tab?.id;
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
        }
      }
      const session = popup.session;
      if (selectedProvider === '' && session.activeModel !== null) {
        selectedProvider = session.activeModel.provider;
      }
      await syncModels(selectedProvider);
    } catch {
      popup = popupState(null);
    } finally {
      busy = false;
      loaded = true;
      syncTimer(popup.kind === 'episode' && popup.session.running);
      if (rerun && !destroyed) {
        rerun = false;
        void refreshState();
      }
    }
  }

  /** Sends one action and re-reads the state it changed. */
  async function applyAction(request: SessionRequest): Promise<void> {
    await requestTab(request).catch(() => undefined);
    await refreshState();
  }

  let exportError = $state<string | null>(null);

  /** Exports the stored translation and downloads it, or reports why it cannot. */
  async function exportEpisode(format: 'html' | 'markdown'): Promise<void> {
    const reply = await requestTab({ type: 'exportEpisode', format }).catch(() => undefined);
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

<main>
  {#if !loaded}
    <p></p>
  {:else if popup.kind === 'unsupported'}
    <p>{copy.unsupportedPage}</p>
    <button onclick={() => openOptions()}>{copy.settings}</button>
  {:else}
    {@const session = popup.session}
    <p>{progressText(session)}</p>
    {#if storageHint(session) !== null}
      <p>{storageHint(session)}</p>
    {/if}
    {#if hintOf(session) !== null}
      <p>{hintOf(session)}</p>
    {/if}
    <div class="row">
      <button onclick={() => applyAction({ type: session.running ? 'stopRun' : 'startRun' })}>
        {startLabel(session.running)}
      </button>
      <button onclick={() => applyAction({ type: 'refreshRun' })}>{copy.refresh}</button>
    </div>
    <div class="row">
      {#each views as [view, label]}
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
    <p>{copy.personalUse}</p>
    {#if exportError !== null}
      <p>{exportError}</p>
    {/if}
    <label>
      {copy.provider}
      <select value={selectedProvider} onchange={chooseProvider}>
        <option value=""></option>
        {#each providers as provider}
          <option value={provider}>{provider}</option>
        {/each}
      </select>
    </label>
    <label>
      {copy.model}
      <select
        value={session.activeModel === null ? '' : session.activeModel.model}
        disabled={selectedProvider === '' || models.length === 0}
        onchange={(event) =>
          applyAction({
            type: 'setModel',
            model: {
              provider: selectedProvider as ProviderId,
              model: (event.currentTarget as HTMLSelectElement).value,
            },
          })}
      >
        {#if session.activeModel !== null && !models.includes(session.activeModel.model)}
          <option value={session.activeModel.model}>{session.activeModel.model}</option>
        {/if}
        {#each models as name}
          <option value={name}>{name}</option>
        {/each}
      </select>
    </label>
    <button onclick={() => openOptions(catalogAnchor(session.site, session.workId))}>
      {session.catalogName ?? copy.createCatalog}
    </button>
    <button onclick={() => openOptions()}>{copy.settings}</button>
  {/if}
</main>

<style>
  main {
    display: grid;
    gap: 0.5rem;
    min-width: 20rem;
    padding: 1rem;
  }

  .row {
    display: flex;
    gap: 0.5rem;
  }
</style>
