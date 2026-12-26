<script lang="ts">
  import { onMount, tick } from 'svelte';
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
  import { KEY_IDS, type KeyId, keyIdOf, type ProviderId } from '@/domain/provider';
  import { parseCatalogFile, serializeCatalogFile } from '@/export/catalog-file';
  import { type WorkerReply, WorkerReplySchema, type WorkerRequest } from '@/messaging/protocol';
  import { parseCatalogAnchor } from '@/ui/catalog-state';
  import CatalogSection from '@/ui/CatalogSection.svelte';
  import ConfirmDialog from '@/ui/ConfirmDialog.svelte';
  import { copy, fill } from '@/ui/copy';
  import {
    isKeyDraftValid,
    keyDeleteOutcome,
    keyHintText,
    mergedModels,
    modelKey,
    modelOptions,
    parseModelKey,
    settingsOutcome,
    trimmedKey,
  } from '@/ui/options-state';
  import StorageSection from '@/ui/StorageSection.svelte';
  import {
    type FailureCopyContext,
    failureCopy,
    reportAction,
    unexpectedFailureCopy,
  } from '@/ui/failure-copy';
  import { VIEW_OPTIONS } from '@/ui/view-options';

  /** The copy context for page-level failures, with C-08 settings as the resource fallback (TR-90). */
  const pageFailureCopyCtx: FailureCopyContext = {
    translationSection: false,
    fallbackResource: copy.settings,
  };

  /** The copy context for key-row failures, with C-09 API key as the resource fallback (TR-90). */
  const keyFailureCopyCtx: FailureCopyContext = {
    translationSection: false,
    fallbackResource: copy.apiKey,
  };

  /** The copy context for model-list failures, with C-78 model list as the resource fallback (TR-90). */
  const modelFailureCopyCtx: FailureCopyContext = {
    translationSection: false,
    fallbackResource: copy.modelList,
  };

  let providers: ProviderId[] = $state([]);
  let hints: Partial<Record<KeyId, KeyHint>> = $state({});
  let modelLists: Partial<Record<ProviderId, string[]>> = $state({});
  let settings: Settings = $state(DEFAULT_SETTINGS);
  let styleDraft = $state('');
  let keyDraft = $state('');
  let keyErrors: Partial<Record<KeyId, string>> = $state({});
  let listErrors: Partial<Record<KeyId, string>> = $state({});
  let pageMessage = $state<string | null>(null);
  let keyInput: HTMLInputElement | undefined = $state();
  let editingKey = $state<KeyId | null>(null);
  let keyDeleteTarget = $state<KeyId | null>(null);
  let loaded = $state(false);

  /** The row's provider-scoped error, or null (TR-55, TR-90, UI-14). */
  function rowErrorOf(id: KeyId): string | null {
    return keyErrors[id] ?? listErrors[id] ?? null;
  }

  /** Sets or clears one key row's key-management error. */
  function setKeyError(id: KeyId, message: string | null): void {
    const next = { ...keyErrors };
    if (message === null) {
      delete next[id];
    } else {
      next[id] = message;
    }
    keyErrors = next;
  }

  /** Records the first model-list failure for a provider's key row. */
  function recordListError(provider: ProviderId, message: string): void {
    const keyId = keyIdOf(provider);
    if (listErrors[keyId] === undefined) {
      listErrors = { ...listErrors, [keyId]: message };
    }
  }

  async function requestWorker(request: WorkerRequest): Promise<WorkerReply> {
    return WorkerReplySchema.parse(await browser.runtime.sendMessage(request));
  }

  /** Writes the next settings record, applying it only when it is saved. */
  async function writeSettings(next: Settings): Promise<void> {
    const reply = await requestWorker({ type: 'saveSettings', settings: next });
    if (reply.type === 'failure') {
      pageMessage = failureCopy(reply.failure, pageFailureCopyCtx);
      return;
    }
    settings = next;
  }

  /** Runs an action and shows its unexpected C-77 (C-12 inside translation) fallback (TR-90, UI-14). */
  async function report(action: () => Promise<void>): Promise<void> {
    pageMessage = null;
    await reportAction(action, pageFailureCopyCtx, (message) => (pageMessage = message));
  }

  /** Reads every key identity's hint into its row. */
  async function readHints(): Promise<void> {
    const next: Partial<Record<KeyId, KeyHint>> = {};
    const errors: Partial<Record<KeyId, string>> = {};
    for (const id of KEY_IDS) {
      const reply = await requestWorker({ type: 'readKeyHint', keyId: id });
      if (reply.type === 'keyHint') {
        next[id] = reply.hint;
      } else if (reply.type === 'failure') {
        errors[id] = failureCopy(reply.failure, keyFailureCopyCtx);
      }
    }
    hints = next;
    keyErrors = errors;
  }

  /** Reads one provider's models, or records its row error and returns null. */
  async function readModels(id: ProviderId, refresh: boolean): Promise<string[] | null> {
    try {
      const request: WorkerRequest = refresh
        ? { type: 'listModels', provider: id, refresh: true }
        : { type: 'listModels', provider: id };
      const reply = await requestWorker(request);
      if (reply.type === 'models') {
        return reply.models;
      }
      if (reply.type === 'failure') {
        recordListError(id, failureCopy(reply.failure, modelFailureCopyCtx));
      }
    } catch {
      recordListError(id, unexpectedFailureCopy(modelFailureCopyCtx));
    }
    return null;
  }

  /** Reads every keyed provider's models independently and clears an unavailable default. */
  async function readAllModels(refresh = false): Promise<void> {
    listErrors = {};
    const next: Partial<Record<ProviderId, string[]>> = {};
    for (const id of providers) {
      if (hints[keyIdOf(id)]?.present !== true) {
        continue;
      }
      const list = await readModels(id, refresh);
      if (list !== null) {
        next[id] = list;
      }
    }
    modelLists = next;
    const active = settings.activeModel;
    if (active === null) {
      return;
    }
    const list = next[active.provider];
    if (list !== undefined && !list.includes(active.model)) {
      await writeSettings(withoutDefaultModel(settings));
    }
  }

  /** The merged model groups of the dropdown. */
  let modelGroups = $derived(
    modelOptions(mergedModels(providers, hints, modelLists), settings.activeModel),
  );

  /** The dropdown value of the active model. */
  let activeModelValue = $derived(
    settings.activeModel === null ? '' : modelKey(settings.activeModel),
  );

  async function editKey(id: KeyId): Promise<void> {
    editingKey = id;
    keyDraft = '';
    await tick();
    keyInput?.focus();
  }

  function cancelKeyEdit(): void {
    editingKey = null;
    keyDraft = '';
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
    if (editingKey === null || !isKeyDraftValid(keyDraft)) {
      return;
    }
    const id = editingKey;
    setKeyError(id, null);
    const reply = await requestWorker({
      type: 'saveKey',
      keyId: id,
      key: trimmedKey(keyDraft),
    });
    if (reply.type === 'failure') {
      setKeyError(id, failureCopy(reply.failure, keyFailureCopyCtx));
      return;
    }
    editingKey = null;
    keyDraft = '';
    await readHints();
    await readAllModels();
  }

  async function deleteKey(id: KeyId): Promise<void> {
    keyDeleteTarget = null;
    setKeyError(id, null);
    const reply = await requestWorker({ type: 'deleteKey', keyId: id });
    const failure = keyDeleteOutcome(reply);
    if (failure !== null) {
      setKeyError(id, failure);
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
      <div class="row">
        <button onclick={() => void report(() => readAllModels(true))}>
          {copy.refreshModels}
        </button>
      </div>
    </section>

    <section>
      <h2>{copy.apiKey}</h2>
      {#each KEY_IDS as id}
        <div class="key-row">
          <span>{id}</span>
          <div class="key-hint">
            {#if editingKey === id}
              <input
                bind:this={keyInput}
                bind:value={keyDraft}
                type="password"
                autocomplete="off"
                spellcheck="false"
                aria-label={`${copy.apiKey} ${id}`}
              />
            {:else if keyErrors[id] === undefined || hints[id] !== undefined}
              <code>{keyHintText(hints[id])}</code>
            {/if}
            {#if rowErrorOf(id) !== null}
              <p class="error key-error" role="alert">{rowErrorOf(id)}</p>
            {/if}
          </div>
          {#if editingKey === id}
            <button onclick={() => void report(saveKey)} disabled={!isKeyDraftValid(keyDraft)}>
              {copy.save}
            </button>
            <button onclick={cancelKeyEdit}>{copy.cancel}</button>
          {:else}
            <button
              aria-label={`${copy.edit} ${id}`}
              disabled={editingKey !== null}
              onclick={() => void editKey(id)}
            >
              {copy.edit}
            </button>
            <button
              aria-label={`${copy.delete} ${id}`}
              disabled={editingKey !== null || hints[id]?.present !== true}
              onclick={() => (keyDeleteTarget = id)}
            >
              {copy.delete}
            </button>
          {/if}
        </div>
      {/each}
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
    grid-template-columns: 6.5rem minmax(0, 1fr) 5rem 5rem;
  }

  .key-row code,
  .key-row input {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .key-hint {
    display: grid;
    gap: var(--bd-space-xs);
    min-width: 0;
  }

  .key-row button {
    width: 100%;
  }
</style>
