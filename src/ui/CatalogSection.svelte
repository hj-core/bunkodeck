<script lang="ts">
  import { onMount } from 'svelte';
  import type { Catalog, SiteId, TermPair } from '@/domain/types';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import {
    addedTerm,
    type CatalogAnchor,
    editedNote,
    editedStyle,
    editedTerm,
    inheritsDefaultStyle,
    isCatalogValid,
    type Move,
    movedTerm,
    newCatalog,
    renamedCatalog,
    removedTerm,
  } from '@/ui/catalog-state';
  import { copy, fill } from '@/ui/copy';
  import { attempted } from '@/ui/options-state';
  import { failureMessage } from '@/ui/storage-section';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
    /** The work from the page anchor, or null. */
    anchor: CatalogAnchor | null;
  }

  let { send, anchor }: Props = $props();

  let catalogs: Catalog[] = $state([]);
  let work = $state<CatalogAnchor | null>(null);
  let draft: Catalog | null = $state(null);
  let issues: string[] = $state([]);
  let message: string | null = $state(null);
  let discardOnly = $state(false);
  let editorOpen = $state(false);
  let dialog: HTMLDialogElement | undefined = $state();
  let confirmDelete = $state(false);
  let confirmWork: CatalogAnchor | null = $state(null);
  let term: TermPair = $state(['', '']);

  /** Whether two catalog identities name the same work. */
  function sameWork(left: CatalogAnchor | null, right: CatalogAnchor): boolean {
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
  function marked(path: string): boolean {
    return issues.some((issue) => issue === path || issue.startsWith(`${path}:`));
  }

  /** Drops the marks of a path once it is edited. */
  function unmark(path: string): void {
    issues = issues.filter((issue) => issue !== path && !issue.startsWith(`${path}:`));
  }

  /** Reads the catalog list. */
  async function readCatalogs(): Promise<void> {
    const reply = await send({ type: 'listCatalogs' });
    catalogs = reply.type === 'catalogs' ? reply.catalogs : [];
  }

  /** Opens one work's catalog: the strict read first, then the repair read. */
  async function edit(site: SiteId, workId: string): Promise<void> {
    work = { site, workId };
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    confirmDelete = false;
    term = ['', ''];
    const reply = await send({ type: 'readCatalog', site, workId });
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
    confirmWork = null;
    const reply = await send({ type: 'deleteCatalog', site, workId });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await readCatalogs();
  }

  /** Closes the editor and drops its state. */
  function close(): void {
    editorOpen = false;
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    confirmDelete = false;
  }

  /** Whether the draft can be saved. */
  function isValid(): boolean {
    return draft !== null && isCatalogValid(draft);
  }

  /** Whether the draft is a stored catalog. */
  function isStored(): boolean {
    return (
      draft !== null &&
      catalogs.some((catalog) => catalog.site === draft?.site && catalog.workId === draft?.workId)
    );
  }

  /** Saves the draft and re-reads the list. */
  async function save(): Promise<void> {
    if (draft === null || !isCatalogValid(draft)) {
      return;
    }
    const record = { ...draft, updatedAtMs: Date.now() };
    const reply = await send({ type: 'saveCatalog', catalog: record });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await readCatalogs();
    close();
  }

  /** Deletes the open catalog after the confirmation. */
  async function removeDraft(): Promise<void> {
    if (work === null) {
      return;
    }
    const { site, workId } = work;
    confirmDelete = false;
    const reply = await send({ type: 'deleteCatalog', site, workId });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await readCatalogs();
    close();
  }

  function editName(name: string): void {
    if (draft !== null) {
      unmark('name');
      draft = renamedCatalog(draft, name, Date.now());
    }
  }

  function editStyle(value: string): void {
    if (draft !== null) {
      unmark('style');
      draft = editedStyle(draft, value, Date.now());
    }
  }

  function addTerm(): void {
    if (draft !== null) {
      draft = addedTerm(draft, term, Date.now());
      term = ['', ''];
    }
  }

  function editTerm(index: number, at: 0 | 1, text: string): void {
    if (draft === null) {
      return;
    }
    const pair = draft.terms[index];
    if (pair === undefined) {
      return;
    }
    unmark(`terms.${index}.${at}`);
    const next: TermPair = [pair[0], pair[1]];
    next[at] = text;
    draft = editedTerm(draft, index, next, Date.now());
  }

  function removeTerm(index: number): void {
    if (draft !== null) {
      issues = [];
      message = null;
      draft = removedTerm(draft, index, Date.now());
    }
  }

  function moveTerm(index: number, move: Move): void {
    if (draft !== null) {
      issues = [];
      message = null;
      draft = movedTerm(draft, index, move, Date.now());
    }
  }

  function editNote(text: string): void {
    if (draft !== null) {
      unmark('notes');
      draft = editedNote(draft, text, Date.now());
    }
  }

  onMount(() => {
    void (async () => {
      await readCatalogs();
      if (anchor !== null) {
        await edit(anchor.site, anchor.workId);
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
          onclick={() => void attempted(() => edit(catalog.site, catalog.workId))}
        >
          {copy.edit}
        </button>
        {#if sameWork(confirmWork, catalog)}
          <button onclick={() => void attempted(() => removeWork(catalog.site, catalog.workId))}>
            {copy.delete}
          </button>
          <button onclick={() => (confirmWork = null)}>{copy.cancel}</button>
        {:else}
          <button aria-label={copy.delete} onclick={() => (confirmWork = catalog)}>
            {copy.delete}
          </button>
        {/if}
      </div>
    {:else}
      <p></p>
    {/each}
  </div>
  {#if message !== null && !editorOpen}
    <p class="error">{message}</p>
  {/if}
</section>

<dialog
  bind:this={dialog}
  aria-labelledby="catalog-editor"
  oncancel={(event) => {
    event.preventDefault();
    close();
  }}
>
  <h2 id="catalog-editor">{copy.catalog}</h2>
  {#if message !== null}
    <p class="error">{message}</p>
  {/if}

  {#if discardOnly}
    <p></p>
  {:else if draft !== null}
    <input
      aria-label={copy.catalog}
      aria-invalid={marked('name')}
      class:invalid={marked('name')}
      required
      value={draft.name}
      oninput={(event) => editName((event.currentTarget as HTMLInputElement).value)}
    />

    <textarea
      aria-label={copy.style}
      aria-invalid={marked('style')}
      class:invalid={marked('style')}
      value={draft.style ?? ''}
      oninput={(event) => editStyle((event.currentTarget as HTMLTextAreaElement).value)}></textarea>
    {#if inheritsDefaultStyle(draft.style)}
      <p class="hint">{copy.inheritDefaultStyle}</p>
    {/if}

    <div class="scroll">
      {#each draft.terms as pair, index}
        <div class="row">
          <input
            aria-label={copy.catalog}
            aria-invalid={marked(`terms.${index}.0`)}
            class:invalid={marked(`terms.${index}.0`)}
            required
            value={pair[0]}
            oninput={(event) => editTerm(index, 0, (event.currentTarget as HTMLInputElement).value)}
          />
          <input
            aria-label={copy.catalog}
            aria-invalid={marked(`terms.${index}.1`)}
            class:invalid={marked(`terms.${index}.1`)}
            required
            value={pair[1]}
            oninput={(event) => editTerm(index, 1, (event.currentTarget as HTMLInputElement).value)}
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
        value={term[0]}
        oninput={(event) => (term[0] = (event.currentTarget as HTMLInputElement).value)}
      />
      <input
        aria-label={copy.catalog}
        required
        value={term[1]}
        oninput={(event) => (term[1] = (event.currentTarget as HTMLInputElement).value)}
      />
      <button onclick={addTerm} disabled={term[0].trim() === '' || term[1].trim() === ''}>
        {copy.addTerm}
      </button>
    </div>

    <textarea
      aria-label={copy.notes}
      aria-invalid={marked('notes')}
      class:invalid={marked('notes')}
      value={draft.notes ?? ''}
      oninput={(event) => editNote((event.currentTarget as HTMLTextAreaElement).value)}></textarea>
  {/if}

  <footer>
    <div>
      {#if discardOnly || isStored()}
        {#if confirmDelete}
          <button onclick={() => void attempted(removeDraft)}>{copy.delete}</button>
          <button onclick={() => (confirmDelete = false)}>{copy.cancel}</button>
        {:else}
          <button onclick={() => (confirmDelete = true)}>{copy.delete}</button>
        {/if}
      {/if}
    </div>
    <div>
      <button onclick={close}>{copy.cancel}</button>
      {#if !discardOnly}
        <button onclick={() => void attempted(save)} disabled={!isValid()}>{copy.save}</button>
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
