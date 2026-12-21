<script lang="ts">
  import { onMount } from 'svelte';
  import {
    type Catalog,
    type CatalogFileRead,
    isCatalogStyleBlank,
    isCatalogValid,
    type MoveDirection,
    newCatalog,
    type TermPair,
    withName,
    withNotes,
    withStyle,
    withTermAdded,
    withTermMoved,
    withTermRemoved,
    withTermReplaced,
  } from '@/domain/catalog';
  import type { SiteId } from '@/domain/site';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import {
    type CatalogAnchor,
    catalogFileName,
    isReplacementReply,
    saveControlCopy,
  } from '@/ui/catalog-state';
  import { copy, fill } from '@/ui/copy';
  import { download } from '@/ui/download';
  import { runIgnoringFailure } from '@/ui/options-state';
  import { failureMessage } from '@/ui/storage-section';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
    /** The work from the page anchor, or null. */
    anchor: CatalogAnchor | null;
    /** Parses a catalog file (TR-51). */
    parseFile: (text: string) => CatalogFileRead;
    /** Serializes a catalog to its file (TR-51). */
    serializeFile: (catalog: Catalog) => string;
  }

  let { send, anchor, parseFile, serializeFile }: Props = $props();

  let catalogs: Catalog[] = $state([]);
  let message: string | null = $state(null);
  let draft: Catalog | null = $state(null);
  let newTerm: TermPair = $state(['', '']);
  let deletionTarget: Catalog | null = $state(null);
  let needConfirmDelete = $state(false);
  let dialog: HTMLDialogElement | undefined = $state();
  let editorOpen = $state(false);
  let editorTarget = $state<CatalogAnchor | null>(null);
  let issues: string[] = $state([]);
  let discardOnly = $state(false);
  let replacesStoredCatalog = $state(false);

  /** Whether two catalog identities name the same work. */
  function isSameWork(left: CatalogAnchor | null, right: CatalogAnchor): boolean {
    return left?.site === right.site && left.workId === right.workId;
  }

  $effect(() => {
    if (dialog === undefined) {
      return;
    }
    if (editorOpen && !dialog.open) {
      dialog.showModal();
    }
    if (!editorOpen && dialog.open) {
      dialog.close();
    }
  });

  /** Whether the issue list names this path. */
  function hasIssue(path: string): boolean {
    return issues.some((issue) => issue === path || issue.startsWith(`${path}:`));
  }

  /** Drops the marks of a path once it is edited. */
  function unmarkIssue(path: string): void {
    issues = issues.filter((issue) => issue !== path && !issue.startsWith(`${path}:`));
  }

  /** Reads the catalog list. */
  async function refreshList(): Promise<void> {
    const reply = await send({ type: 'listCatalogs' });
    catalogs = reply.type === 'catalogs' ? reply.catalogs : [];
  }

  /** Opens one work's catalog: the strict read first, then the repair read. */
  async function editWork(site: SiteId, workId: string): Promise<void> {
    editorTarget = { site, workId };
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    needConfirmDelete = false;
    newTerm = ['', ''];
    const reply = await send({ type: 'readCatalog', site, workId });
    replacesStoredCatalog = isReplacementReply(reply);
    if (reply.type === 'storageError') {
      if (reply.failure.code !== 'corrupt') {
        message = failureMessage(reply.failure);
        editorOpen = true;
        return;
      }
      const repaired = await send({ type: 'salvageCatalog', site, workId });
      if (repaired.type === 'storageError') {
        message = failureMessage(repaired.failure);
        editorOpen = true;
        return;
      }
      if (repaired.type !== 'salvagedCatalog' || repaired.repair === null) {
        discardOnly = true;
        message = failureMessage(reply.failure);
        editorOpen = true;
        return;
      }
      draft = repaired.repair.catalog;
      issues = repaired.repair.issues;
      message = fill(copy.catalogDamaged, {
        record: reply.failure.recordKey,
        detail: repaired.repair.issues.join('; '),
      });
      editorOpen = true;
      return;
    }
    if (reply.type !== 'catalog') {
      return;
    }
    draft =
      reply.catalog === null ? newCatalog(site, workId, workId, Date.now()) : { ...reply.catalog };
    editorOpen = true;
  }

  /** Deletes one listed catalog. */
  async function removeWork(site: SiteId, workId: string): Promise<void> {
    deletionTarget = null;
    const reply = await send({ type: 'deleteCatalog', site, workId });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await refreshList();
  }

  /** Closes the editor and drops its state. */
  function closeEditor(): void {
    editorOpen = false;
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    needConfirmDelete = false;
    replacesStoredCatalog = false;
  }

  /** Whether the catalog draft can be saved. */
  function isDraftValid(): boolean {
    return draft !== null && isCatalogValid(draft);
  }

  /** Saves the catalog draft and re-reads the list. */
  async function saveDraft(): Promise<void> {
    if (draft === null || !isCatalogValid(draft)) {
      return;
    }
    const record = { ...draft, updatedAtMs: draft.updatedAtMs || Date.now() };
    const reply = await send({ type: 'saveCatalog', catalog: record });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await refreshList();
    closeEditor();
  }

  /** Downloads one catalog as a JSON file (FR-CAT-07). */
  function exportCatalog(catalog: Catalog): void {
    download(catalogFileName(catalog.site, catalog.workId), serializeFile(catalog));
  }

  /** Downloads the stored value of the open catalog unchanged (FR-STOR-05). */
  async function exportCatalogRaw(): Promise<void> {
    if (editorTarget === null) {
      return;
    }
    const { site, workId } = editorTarget;
    const reply = await send({ type: 'readCatalogRaw', site, workId });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    if (reply.type !== 'rawCatalog' || reply.text === null) {
      return;
    }
    download(catalogFileName(site, workId, true), reply.text);
  }

  /** Reads the chosen file and opens it in the editor, or reports why it cannot open (FR-CAT-07). */
  async function openSelected(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) {
      return;
    }
    const read = parseFile(await file.text());
    if (read.kind === 'unreadable') {
      message = fill(copy.catalogFileUnreadable, { detail: read.detail });
      return;
    }
    const { site, workId } = read.catalog;
    const reply = await send({ type: 'readCatalog', site, workId });
    if (reply.type === 'storageError' && reply.failure.code !== 'corrupt') {
      message = failureMessage(reply.failure);
      return;
    }
    replacesStoredCatalog = isReplacementReply(reply);
    editorTarget = { site, workId };
    draft = read.catalog;
    issues = read.kind === 'repair' ? read.issues : [];
    message =
      read.kind === 'repair'
        ? fill(copy.catalogFileDamaged, { detail: read.issues.join('; ') })
        : null;
    discardOnly = false;
    needConfirmDelete = false;
    newTerm = ['', ''];
    editorOpen = true;
  }

  /** Deletes the open catalog after the confirmation. */
  async function removeDraft(): Promise<void> {
    if (editorTarget === null) {
      return;
    }
    const { site, workId } = editorTarget;
    needConfirmDelete = false;
    const reply = await send({ type: 'deleteCatalog', site, workId });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await refreshList();
    closeEditor();
  }

  function editName(name: string): void {
    if (draft !== null) {
      unmarkIssue('name');
      draft = withName(draft, name, Date.now());
    }
  }

  function editStyle(value: string): void {
    if (draft !== null) {
      unmarkIssue('style');
      draft = withStyle(draft, value, Date.now());
    }
  }

  function addTerm(): void {
    if (draft !== null) {
      draft = withTermAdded(draft, newTerm, Date.now());
      newTerm = ['', ''];
    }
  }

  /** The side of a term pair: the Japanese source or the Traditional Chinese target. */
  type TermSide = 'source' | 'target';

  function editTerm(index: number, side: TermSide, text: string): void {
    if (draft === null) {
      return;
    }
    const pair = draft.terms[index];
    if (pair === undefined) {
      return;
    }
    // An edit unmarks only its own path; the issue paths stay numeric (TR-46, TR-51).
    const at = side === 'source' ? 0 : 1;
    unmarkIssue(`terms.${index}.${at}`);
    const next: TermPair = [pair[0], pair[1]];
    next[at] = text;
    draft = withTermReplaced(draft, index, next, Date.now());
  }

  function removeTerm(index: number): void {
    if (draft !== null) {
      // A structural change shifts the issue paths, so every mark is cleared (TR-46, TR-51).
      issues = [];
      message = null;
      draft = withTermRemoved(draft, index, Date.now());
    }
  }

  function moveTerm(index: number, move: MoveDirection): void {
    if (draft !== null) {
      // A structural change shifts the issue paths, so every mark is cleared (TR-46, TR-51).
      issues = [];
      message = null;
      draft = withTermMoved(draft, index, move, Date.now());
    }
  }

  function editNote(text: string): void {
    if (draft !== null) {
      unmarkIssue('notes');
      draft = withNotes(draft, text, Date.now());
    }
  }

  onMount(() => {
    void (async () => {
      await refreshList();
      if (anchor !== null) {
        await editWork(anchor.site, anchor.workId);
      }
    })().catch(() => undefined);
  });
</script>

<section>
  <h2>{copy.catalog}</h2>
  <div class="list">
    {#each catalogs as catalog (`${catalog.site}:${catalog.workId}`)}
      <div class="row">
        <span class="name">{catalog.name}</span>
        <button
          aria-label={copy.edit}
          onclick={() => void runIgnoringFailure(() => editWork(catalog.site, catalog.workId))}
        >
          {copy.edit}
        </button>
        <button onclick={() => exportCatalog(catalog)}>{copy.exportCatalog}</button>
        {#if isSameWork(deletionTarget, catalog)}
          <button
            onclick={() => void runIgnoringFailure(() => removeWork(catalog.site, catalog.workId))}
          >
            {copy.delete}
          </button>
          <button onclick={() => (deletionTarget = null)}>{copy.cancel}</button>
        {:else}
          <button aria-label={copy.delete} onclick={() => (deletionTarget = catalog)}>
            {copy.delete}
          </button>
        {/if}
      </div>
    {/each}
  </div>
  {#if message !== null && !editorOpen}
    <p class="error">{message}</p>
  {/if}
  <div class="row">
    <label class="import">
      {copy.importCatalog}
      <input
        type="file"
        accept="application/json,.json"
        onchange={(event) =>
          void runIgnoringFailure(() => openSelected(event.currentTarget as HTMLInputElement))}
      />
    </label>
  </div>
</section>

<dialog
  bind:this={dialog}
  aria-labelledby="catalog-editor"
  oncancel={(event) => {
    event.preventDefault();
    closeEditor();
  }}
>
  <h2 id="catalog-editor">{copy.catalog}</h2>
  {#if message !== null}
    <p class="error">{message}</p>
  {/if}

  {#if discardOnly}
    <!-- The discard-only editor holds no draft fields. -->
  {:else if draft !== null}
    <input
      aria-label={copy.catalog}
      aria-invalid={hasIssue('name')}
      class:invalid={hasIssue('name')}
      required
      value={draft.name}
      oninput={(event) => editName((event.currentTarget as HTMLInputElement).value)}
    />

    <textarea
      aria-label={copy.style}
      aria-invalid={hasIssue('style')}
      class:invalid={hasIssue('style')}
      value={draft.style ?? ''}
      oninput={(event) => editStyle((event.currentTarget as HTMLTextAreaElement).value)}></textarea>
    {#if isCatalogStyleBlank(draft.style)}
      <p class="hint">{copy.inheritDefaultStyle}</p>
    {/if}

    <div class="scroll">
      {#each draft.terms as pair, index}
        <div class="row">
          <input
            aria-label={copy.catalog}
            aria-invalid={hasIssue(`terms.${index}.0`)}
            class:invalid={hasIssue(`terms.${index}.0`)}
            required
            value={pair[0]}
            oninput={(event) =>
              editTerm(index, 'source', (event.currentTarget as HTMLInputElement).value)}
          />
          <input
            aria-label={copy.catalog}
            aria-invalid={hasIssue(`terms.${index}.1`)}
            class:invalid={hasIssue(`terms.${index}.1`)}
            required
            value={pair[1]}
            oninput={(event) =>
              editTerm(index, 'target', (event.currentTarget as HTMLInputElement).value)}
          />
          <button aria-label={copy.moveUp} onclick={() => moveTerm(index, -1)}>↑</button>
          <button aria-label={copy.moveDown} onclick={() => moveTerm(index, 1)}>↓</button>
          <button aria-label={copy.delete} onclick={() => removeTerm(index)}>✕</button>
        </div>
      {/each}
    </div>
    <div class="row">
      <input
        aria-label={copy.catalog}
        required
        value={newTerm[0]}
        oninput={(event) => (newTerm[0] = (event.currentTarget as HTMLInputElement).value)}
      />
      <input
        aria-label={copy.catalog}
        required
        value={newTerm[1]}
        oninput={(event) => (newTerm[1] = (event.currentTarget as HTMLInputElement).value)}
      />
      <button onclick={addTerm} disabled={newTerm[0].trim() === '' || newTerm[1].trim() === ''}>
        {copy.addTerm}
      </button>
    </div>

    <textarea
      aria-label={copy.notes}
      aria-invalid={hasIssue('notes')}
      class:invalid={hasIssue('notes')}
      value={draft.notes ?? ''}
      oninput={(event) => editNote((event.currentTarget as HTMLTextAreaElement).value)}></textarea>
  {/if}

  <footer>
    <div>
      {#if discardOnly || replacesStoredCatalog}
        {#if discardOnly}
          <button onclick={() => void runIgnoringFailure(exportCatalogRaw)}>
            {copy.exportCatalog}
          </button>
        {/if}
        {#if needConfirmDelete}
          <button onclick={() => void runIgnoringFailure(removeDraft)}>{copy.delete}</button>
          <button onclick={() => (needConfirmDelete = false)}>{copy.cancel}</button>
        {:else}
          <button onclick={() => (needConfirmDelete = true)}>{copy.delete}</button>
        {/if}
      {/if}
    </div>
    <div>
      <button onclick={closeEditor}>{copy.cancel}</button>
      {#if !discardOnly}
        <button onclick={() => void runIgnoringFailure(saveDraft)} disabled={!isDraftValid()}>
          {saveControlCopy(replacesStoredCatalog) === 'replace' ? copy.replace : copy.save}
        </button>
      {/if}
    </div>
  </footer>
</dialog>

<style>
  section {
    display: grid;
    gap: 0.5rem;
  }

  .row {
    align-items: center;
    display: flex;
    gap: 0.5rem;
  }

  .name {
    flex: 1;
  }

  .list {
    max-height: 16rem;
    overflow-y: auto;
  }

  .scroll {
    max-height: 12rem;
    overflow-y: auto;
  }

  dialog {
    border: none;
    border-radius: 0.5rem;
    display: grid;
    gap: 0.5rem;
    width: min(40rem, 90vw);
  }

  dialog::backdrop {
    background: rgb(0 0 0 / 0.4);
  }

  footer {
    display: flex;
    justify-content: space-between;
  }

  .invalid {
    border-color: #b00020;
    outline-color: #b00020;
  }

  .hint {
    color: #6b6b6b;
    font-size: 0.875rem;
  }

  .error {
    color: #b00020;
  }
</style>
