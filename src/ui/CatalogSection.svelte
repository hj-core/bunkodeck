<script lang="ts">
  import { onMount } from 'svelte';
  import type { Catalog, TermPair } from '@/domain/types';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import {
    addedNote,
    addedTerm,
    isCatalogValid,
    editedNote,
    editedTerm,
    type Move,
    movedNote,
    movedTerm,
    newCatalog,
    renamedCatalog,
    removedNote,
    removedTerm,
    styledCatalog,
  } from '@/ui/catalog-state';
  import { copy, fill } from '@/ui/copy';
  import { attempted } from '@/ui/options-state';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
    /** The work ID from the page anchor, or null. */
    anchor: string | null;
  }

  let { send, anchor }: Props = $props();

  let catalogs: Catalog[] = $state([]);
  let work = $state<string | null>(null);
  let draft: Catalog | null = $state(null);
  let issues: string[] = $state([]);
  let message: string | null = $state(null);
  let discardOnly = $state(false);
  let editorOpen = $state(false);
  let dialog: HTMLDialogElement | undefined = $state();
  let confirmDelete = $state(false);
  let confirmWork: string | null = $state(null);
  let term: TermPair = $state({ source: '', target: '' });
  let note = $state('');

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

  /** The message of a storage failure. */
  function messageOf(failure: {
    code: 'unavailable' | 'quota' | 'corrupt' | 'unknown';
    recordKey: string;
    detail: string | null;
  }): string {
    if (failure.code === 'corrupt') {
      return fill(copy.storageUnreadable, {
        record: failure.recordKey,
        detail: failure.detail ?? '',
      });
    }
    if (failure.code === 'quota') {
      return fill(copy.storageFull, { record: failure.recordKey, detail: '' });
    }
    return copy.translationFailed;
  }

  /** Reads the catalog list. */
  async function readCatalogs(): Promise<void> {
    const reply = await send({ type: 'listCatalogs' });
    catalogs = reply.type === 'catalogs' ? reply.catalogs : [];
  }

  /** Opens one work's catalog: the strict read first, then the repair read. */
  async function edit(workId: string): Promise<void> {
    work = workId;
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    confirmDelete = false;
    term = { source: '', target: '' };
    note = '';
    const reply = await send({ type: 'readCatalog', workId });
    if (reply.type === 'storageError') {
      if (reply.failure.code !== 'corrupt') {
        message = messageOf(reply.failure);
        editorOpen = true;
        return;
      }
      const repaired = await send({ type: 'salvageCatalog', workId });
      if (repaired.type === 'storageError') {
        message = messageOf(repaired.failure);
        editorOpen = true;
        return;
      }
      if (repaired.type !== 'salvagedCatalog' || repaired.repair === null) {
        discardOnly = true;
        message = messageOf(reply.failure);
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
    draft = reply.catalog === null ? newCatalog(workId, workId, Date.now()) : { ...reply.catalog };
    editorOpen = true;
  }

  /** Deletes one listed catalog. */
  async function removeWork(workId: string): Promise<void> {
    confirmWork = null;
    const reply = await send({ type: 'deleteCatalog', workId });
    if (reply.type === 'storageError') {
      message = messageOf(reply.failure);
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
    return draft !== null && catalogs.some((catalog) => catalog.workId === draft?.workId);
  }

  /** Saves the draft and re-reads the list. */
  async function save(): Promise<void> {
    if (draft === null || !isCatalogValid(draft)) {
      return;
    }
    const record = { ...draft, updatedAtMs: Date.now() };
    const reply = await send({ type: 'saveCatalog', catalog: record });
    if (reply.type === 'storageError') {
      message = messageOf(reply.failure);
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
    confirmDelete = false;
    const reply = await send({ type: 'deleteCatalog', workId: work });
    if (reply.type === 'storageError') {
      message = messageOf(reply.failure);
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
      draft = styledCatalog(draft, value, Date.now());
    }
  }

  function addTerm(): void {
    if (draft !== null) {
      draft = addedTerm(draft, term, Date.now());
      term = { source: '', target: '' };
    }
  }

  function editTerm(index: number, side: 'source' | 'target', text: string): void {
    if (draft === null) {
      return;
    }
    const pair = draft.terms[index];
    if (pair === undefined) {
      return;
    }
    unmark(`terms.${index}.${side}`);
    draft = editedTerm(draft, index, { ...pair, [side]: text }, Date.now());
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

  function addNote(): void {
    if (draft !== null && note.trim() !== '') {
      draft = addedNote(draft, note, Date.now());
      note = '';
    }
  }

  function editNote(index: number, text: string): void {
    if (draft !== null) {
      unmark(`notes.${index}`);
      draft = editedNote(draft, index, text, Date.now());
    }
  }

  function removeNote(index: number): void {
    if (draft !== null) {
      issues = [];
      message = null;
      draft = removedNote(draft, index, Date.now());
    }
  }

  function moveNote(index: number, move: Move): void {
    if (draft !== null) {
      issues = [];
      message = null;
      draft = movedNote(draft, index, move, Date.now());
    }
  }

  onMount(() => {
    void (async () => {
      await readCatalogs();
      if (anchor !== null) {
        await edit(anchor);
      }
    })().catch(() => undefined);
  });
</script>

<section>
  <h2>{copy.catalog}</h2>
  <div class="list">
    {#each catalogs as catalog (catalog.workId)}
      <div class="row">
        <span class="name">{catalog.name}</span>
        <button aria-label={copy.edit} onclick={() => void attempted(() => edit(catalog.workId))}>
          {copy.edit}
        </button>
        {#if confirmWork === catalog.workId}
          <button onclick={() => void attempted(() => removeWork(catalog.workId))}>
            {copy.delete}
          </button>
          <button onclick={() => (confirmWork = null)}>{copy.cancel}</button>
        {:else}
          <button aria-label={copy.delete} onclick={() => (confirmWork = catalog.workId)}>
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

    <div class="scroll">
      {#each draft.terms as pair, index}
        <div class="row">
          <input
            aria-label={copy.catalog}
            aria-invalid={marked(`terms.${index}.source`)}
            class:invalid={marked(`terms.${index}.source`)}
            required
            value={pair.source}
            oninput={(event) =>
              editTerm(index, 'source', (event.currentTarget as HTMLInputElement).value)}
          />
          <input
            aria-label={copy.catalog}
            aria-invalid={marked(`terms.${index}.target`)}
            class:invalid={marked(`terms.${index}.target`)}
            required
            value={pair.target}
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
      <input aria-label={copy.catalog} required bind:value={term.source} />
      <input aria-label={copy.catalog} required bind:value={term.target} />
      <button onclick={addTerm} disabled={term.source.trim() === '' || term.target.trim() === ''}>
        {copy.addTerm}
      </button>
    </div>

    <div class="scroll">
      {#each draft.notes as value, index}
        <div class="row">
          <input
            aria-label={copy.notes}
            aria-invalid={marked(`notes.${index}`)}
            class:invalid={marked(`notes.${index}`)}
            {value}
            oninput={(event) => editNote(index, (event.currentTarget as HTMLInputElement).value)}
          />
          <button aria-label={copy.moveUp} onclick={() => moveNote(index, -1)}>↑</button>
          <button aria-label={copy.moveDown} onclick={() => moveNote(index, 1)}>↓</button>
          <button aria-label={copy.delete} onclick={() => removeNote(index)}>✕</button>
        </div>
      {/each}
    </div>
    <div class="row">
      <input aria-label={copy.notes} bind:value={note} />
      <button aria-label={copy.notes} onclick={addNote}>+</button>
    </div>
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

  .error {
    color: #b00020;
  }
</style>
