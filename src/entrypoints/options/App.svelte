<script lang="ts">
  import { onMount } from 'svelte';
  import { browser } from 'wxt/browser';
  import {
    DEFAULT_SETTINGS,
    DEFAULT_TRANSLATION_STYLE,
    type KeyHint,
    type Settings,
    withDefaultModel,
    withDefaultStyle,
    withInitialView,
    withoutDefaultModel,
    withoutModelOfDeletedKey,
    withoutModelWithoutKey,
  } from '@/domain/settings';
  import type { ProviderId } from '@/domain/provider';
  import { parseCatalogFile, serializeCatalogFile } from '@/export/catalog-file';
  import { type WorkerReply, WorkerReplySchema, type WorkerRequest } from '@/messaging/protocol';
  import { parseCatalogAnchor } from '@/ui/catalog-state';
  import CatalogSection from '@/ui/CatalogSection.svelte';
  import ConfirmDialog from '@/ui/ConfirmDialog.svelte';
  import { copy, fill } from '@/ui/copy';
  import {
    isKeyDraftValid,
    keyDeleteOutcome,
    maskedKeyHint,
    runReporting,
    trimmedKey,
    mergedModels,
    modelKey,
    modelOptions,
    parseModelKey,
    settingsOutcome,
  } from '@/ui/options-state';
  import { modelListErrorCopy } from '@/ui/popup-state';
  import StorageSection from '@/ui/StorageSection.svelte';
  import { failureMessage } from '@/ui/storage-section';
  import { VIEW_OPTIONS } from '@/ui/view-options';

  let providers: ProviderId[] = $state([]);
  let hints: Partial<Record<ProviderId, KeyHint>> = $state({});
  let modelLists: Partial<Record<ProviderId, string[]>> = $state({});
  let settings: Settings = $state(DEFAULT_SETTINGS);
  let provider: ProviderId | null = $state(null);
  let styleDraft = $state('');
  let keyDraft = $state('');
  let keyMessage = $state<string | null>(null);
  let pageMessage = $state<string | null>(null);
  let modelMessage = $state<string | null>(null);
  let keyInput: HTMLInputElement | undefined = $state();
  let keyDeleteTarget = $state<ProviderId | null>(null);
  let loaded = $state(false);

  async function requestWorker(request: WorkerRequest): Promise<WorkerReply> {
    return WorkerReplySchema.parse(await browser.runtime.sendMessage(request));
  }

  /** Writes the next settings record, applying it only when it is saved. */
  async function writeSettings(next: Settings): Promise<void> {
    const reply = await requestWorker({ type: 'saveSettings', settings: next });
    if (reply.type === 'storageError') {
      pageMessage = failureMessage(reply.failure);
      return;
    }
    settings = next;
  }

  /** Runs an action and shows its failure message (TR-44). */
  async function report(action: () => Promise<void>): Promise<void> {
    pageMessage = null;
    await runReporting(action, (message) => (pageMessage = message));
  }

  /** Reads every provider's key hint. */
  async function readHints(): Promise<void> {
    const next: Partial<Record<ProviderId, KeyHint>> = {};
    for (const id of providers) {
      const reply = await requestWorker({ type: 'readKeyHint', provider: id });
      if (reply.type === 'keyHint') {
        next[id] = reply.hint;
      } else if (reply.type === 'storageError') {
        keyMessage = failureMessage(reply.failure);
      }
    }
    hints = next;
  }

  /** Reads one provider's models, or reports why it cannot. */
  async function readModels(id: ProviderId): Promise<string[]> {
    try {
      const reply = await requestWorker({ type: 'listModels', provider: id });
      if (reply.type === 'models') {
        return reply.models;
      }
      if (reply.type === 'modelsError') {
        modelMessage = modelListErrorCopy(reply.code);
      }
      if (reply.type === 'storageError') {
        modelMessage = failureMessage(reply.failure);
      }
    } catch {
      modelMessage = copy.translationFailed;
    }
    return [];
  }

  /** Reads the models of every provider that has a saved key. */
  async function readAllModels(): Promise<void> {
    modelMessage = null;
    const next: Partial<Record<ProviderId, string[]>> = {};
    for (const id of providers) {
      if (hints[id]?.present === true) {
        next[id] = await readModels(id);
      }
    }
    modelLists = next;
  }

  /** The merged model groups of the dropdown. */
  let modelGroups = $derived(
    modelOptions(mergedModels(providers, hints, modelLists), settings.activeModel),
  );

  /** The dropdown value of the active model. */
  let activeModelValue = $derived(
    settings.activeModel === null ? '' : modelKey(settings.activeModel),
  );

  function selectProvider(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value;
    provider = value === '' ? null : (value as ProviderId);
    keyDraft = '';
  }

  function editKey(id: ProviderId): void {
    provider = id;
    keyDraft = '';
    keyInput?.focus();
  }

  function selectModel(event: Event): void {
    const select = event.currentTarget as HTMLSelectElement;
    if (select.value === '') {
      void report(async () => writeSettings(withoutDefaultModel(settings)));
      return;
    }
    const choice = parseModelKey(select.value);
    if (choice === null) {
      return;
    }
    void report(async () =>
      writeSettings(withDefaultModel(settings, choice.provider, choice.model)),
    );
  }

  function selectView(view: Settings['view']): void {
    void report(async () => writeSettings(withInitialView(settings, view)));
  }

  /** Saves the default style draft, storing a blank value as null (FR-CAT-06). */
  async function saveDefaultStyle(): Promise<void> {
    await writeSettings(withDefaultStyle(settings, styleDraft));
    styleDraft = settings.defaultStyle ?? '';
  }

  /** Restores the shipped default style and saves it (FR-CAT-06). */
  async function resetDefaultStyle(): Promise<void> {
    await writeSettings(withDefaultStyle(settings, DEFAULT_TRANSLATION_STYLE));
    styleDraft = settings.defaultStyle ?? '';
  }

  async function saveKey(): Promise<void> {
    if (provider === null || !isKeyDraftValid(keyDraft)) {
      return;
    }
    keyMessage = null;
    const reply = await requestWorker({ type: 'saveKey', provider, key: trimmedKey(keyDraft) });
    if (reply.type === 'storageError') {
      keyMessage = failureMessage(reply.failure);
      return;
    }
    keyDraft = '';
    await readHints();
    await readAllModels();
  }

  async function deleteKey(id: ProviderId): Promise<void> {
    keyDeleteTarget = null;
    keyMessage = null;
    const reply = await requestWorker({ type: 'deleteKey', provider: id });
    const failure = keyDeleteOutcome(reply);
    if (failure !== null) {
      keyMessage = failure;
      return;
    }
    await readHints();
    const next = withoutModelOfDeletedKey(settings, id);
    if (next.activeModel !== settings.activeModel) {
      await writeSettings(next);
    }
    await readAllModels();
  }

  onMount(() => {
    void report(async () => {
      const reply = await requestWorker({ type: 'listProviders' });
      providers = reply.type === 'providers' ? reply.providers : [];
      const stored = await requestWorker({ type: 'readSettings' });
      const outcome = settingsOutcome(stored);
      if (outcome.kind === 'corrupt') {
        await writeSettings(DEFAULT_SETTINGS);
      } else {
        settings = outcome.kind === 'stored' ? outcome.settings : DEFAULT_SETTINGS;
        if (outcome.kind === 'failed') {
          pageMessage = outcome.message;
        }
      }
      styleDraft = settings.defaultStyle ?? '';
      await readHints();
      const reconciled = withoutModelWithoutKey(settings, hints);
      if (reconciled.activeModel !== settings.activeModel) {
        await writeSettings(reconciled);
      }
      await readAllModels();
      provider = settings.activeModel?.provider ?? providers[0] ?? null;
    }).finally(() => {
      loaded = true;
    });
  });
</script>

<main aria-busy={!loaded}>
  <h1>BunkoDeck</h1>
  {#if loaded}
    {#if pageMessage !== null}
      <p class="error" role="alert">{pageMessage}</p>
    {/if}
    <section>
      <h2>{copy.defaultView}</h2>
      <div class="row" role="group" aria-label={copy.viewMode}>
        {#each VIEW_OPTIONS as [view, label]}
          <button aria-pressed={settings.view === view} onclick={() => selectView(view)}>
            {label}
          </button>
        {/each}
      </div>
    </section>

    <section>
      <h2>{copy.defaultModel}</h2>
      <select aria-label={copy.defaultModel} value={activeModelValue} onchange={selectModel}>
        <option value="">{copy.unset}</option>
        {#each modelGroups as group}
          <optgroup label={group.provider}>
            {#each group.models as name}
              <option value={modelKey({ provider: group.provider, model: name })}>{name}</option>
            {/each}
          </optgroup>
        {/each}
      </select>
      {#if modelMessage !== null}
        <p class="error" role="alert">{modelMessage}</p>
      {/if}
    </section>

    <section>
      <h2>{copy.apiKey}</h2>
      {#if keyMessage !== null}
        <p class="error" role="alert">{keyMessage}</p>
      {/if}
      {#each providers as id}
        {#if maskedKeyHint(hints[id]) !== ''}
          <div class="key-row">
            <span>{id}</span>
            <code>{maskedKeyHint(hints[id])}</code>
            <button aria-label={`${copy.edit} ${id}`} onclick={() => editKey(id)}>
              {copy.edit}
            </button>
            <button aria-label={`${copy.delete} ${id}`} onclick={() => (keyDeleteTarget = id)}>
              {copy.delete}
            </button>
          </div>
        {/if}
      {/each}
      <div class="row">
        <label>
          {copy.provider}
          <select value={provider ?? ''} onchange={selectProvider}>
            {#each providers as id}
              <option value={id}>{id}</option>
            {/each}
          </select>
        </label>
        <label>
          {copy.apiKey}
          <input
            bind:this={keyInput}
            bind:value={keyDraft}
            type="password"
            autocomplete="off"
            spellcheck="false"
          />
        </label>
        <button
          onclick={() => void report(saveKey)}
          disabled={provider === null || !isKeyDraftValid(keyDraft)}
        >
          {copy.save}
        </button>
      </div>
    </section>

    <section>
      <h2>{copy.defaultStyle}</h2>
      <textarea aria-label={copy.defaultStyle} rows={6} bind:value={styleDraft}></textarea>
      <div class="row">
        <button onclick={() => void report(saveDefaultStyle)}>{copy.save}</button>
        <button onclick={() => void report(resetDefaultStyle)}>
          {copy.resetDefaultStyle}
        </button>
      </div>
    </section>

    <CatalogSection
      send={requestWorker}
      anchor={parseCatalogAnchor(location.hash)}
      parseFile={(text) => parseCatalogFile(text, Date.now())}
      serializeFile={serializeCatalogFile}
    />

    <StorageSection send={requestWorker} />
    <ConfirmDialog
      open={keyDeleteTarget !== null}
      question={fill(copy.deleteKeyQuestion, { provider: keyDeleteTarget ?? '' })}
      confirmLabel={copy.delete}
      onConfirm={() => {
        const target = keyDeleteTarget;
        if (target !== null) {
          void report(() => deleteKey(target));
        }
      }}
      onCancel={() => (keyDeleteTarget = null)}
    />
  {:else}
    <p class="muted" aria-hidden="true">…</p>
  {/if}
</main>

<style>
  main {
    display: grid;
    gap: var(--bd-space-lg);
    margin-inline: auto;
    max-width: 48rem;
    padding: var(--bd-space-lg);
  }

  section {
    display: grid;
    gap: var(--bd-space-sm);
  }

  .row {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
  }

  .key-row {
    align-items: center;
    display: grid;
    gap: var(--bd-space-sm);
    grid-template-columns: 6.5rem minmax(0, 1fr) auto auto;
  }

  .key-row code {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
