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
  import { copy } from '@/ui/copy';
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
  let confirmDelete = $state(false);
  let term: TermPair = $state({ source: '', target: '' });
  let note = $state('');

  /** Reads the catalog list. */
  async function readCatalogs(): Promise<void> {
    const reply = await send({ type: 'listCatalogs' });
    catalogs = reply.type === 'catalogs' ? reply.catalogs : [];
  }

  /** Opens a catalog into the draft, or only remembers the work. */
  function open(workId: string | null): void {
    work = workId;
    confirmDelete = false;
    const found = catalogs.find((catalog) => catalog.workId === workId);
    draft = found === undefined ? null : { ...found };
    term = { source: '', target: '' };
    note = '';
  }

  /** Starts an unsaved draft for the selected work. */
  function start(): void {
    if (work !== null) {
      draft = newCatalog(work, work, Date.now());
      confirmDelete = false;
    }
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
    await send({ type: 'saveCatalog', catalog: record });
    await readCatalogs();
    open(record.workId);
  }

  /** Deletes the selected catalog after the confirmation. */
  async function remove(): Promise<void> {
    if (work === null) {
      return;
    }
    confirmDelete = false;
    await send({ type: 'deleteCatalog', workId: work });
    await readCatalogs();
    open(catalogs[0]?.workId ?? null);
  }

  /** Drops the draft's changes. */
  function discard(): void {
    open(work);
  }

  function editName(name: string): void {
    if (draft !== null) {
      draft = renamedCatalog(draft, name, Date.now());
    }
  }

  function editStyle(value: string): void {
    if (draft !== null) {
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
    draft = editedTerm(draft, index, { ...pair, [side]: text }, Date.now());
  }

  function removeTerm(index: number): void {
    if (draft !== null) {
      draft = removedTerm(draft, index, Date.now());
    }
  }

  function moveTerm(index: number, move: Move): void {
    if (draft !== null) {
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
      draft = editedNote(draft, index, text, Date.now());
    }
  }

  function removeNote(index: number): void {
    if (draft !== null) {
      draft = removedNote(draft, index, Date.now());
    }
  }

  function moveNote(index: number, move: Move): void {
    if (draft !== null) {
      draft = movedNote(draft, index, move, Date.now());
    }
  }

  onMount(() => {
    void attempted(async () => {
      await readCatalogs();
      open(anchor ?? catalogs[0]?.workId ?? null);
    });
  });
</script>

<section>
  <h2>{copy.catalog}</h2>
  <div class="row">
    <select
      aria-label={copy.catalog}
      onchange={(event) => open((event.currentTarget as HTMLSelectElement).value || null)}
    >
      <option value=""></option>
      {#each catalogs as catalog}
        <option value={catalog.workId} selected={catalog.workId === work}>
          {catalog.name}
        </option>
      {/each}
    </select>
    {#if work !== null && draft === null}
      <button onclick={start}>{copy.createCatalog}</button>
    {/if}
  </div>

  {#if draft !== null}
    <input
      aria-label={copy.catalog}
      required
      value={draft.name}
      oninput={(event) => editName((event.currentTarget as HTMLInputElement).value)}
    />

    <textarea
      aria-label={copy.style}
      value={draft.style ?? ''}
      oninput={(event) => editStyle((event.currentTarget as HTMLTextAreaElement).value)}></textarea>

    {#each draft.terms as pair, index}
      <div class="row">
        <input
          aria-label={copy.catalog}
          required
          value={pair.source}
          oninput={(event) =>
            editTerm(index, 'source', (event.currentTarget as HTMLInputElement).value)}
        />
        <input
          aria-label={copy.catalog}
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
    <div class="row">
      <input aria-label={copy.catalog} required bind:value={term.source} />
      <input aria-label={copy.catalog} required bind:value={term.target} />
      <button onclick={addTerm} disabled={term.source.trim() === '' || term.target.trim() === ''}>
        {copy.addTerm}
      </button>
    </div>

    {#each draft.notes as value, index}
      <div class="row">
        <input
          aria-label={copy.notes}
          {value}
          oninput={(event) => editNote(index, (event.currentTarget as HTMLInputElement).value)}
        />
        <button aria-label={copy.moveUp} onclick={() => moveNote(index, -1)}>↑</button>
        <button aria-label={copy.moveDown} onclick={() => moveNote(index, 1)}>↓</button>
        <button aria-label={copy.delete} onclick={() => removeNote(index)}>✕</button>
      </div>
    {/each}
    <div class="row">
      <input aria-label={copy.notes} bind:value={note} />
      <button aria-label={copy.notes} onclick={addNote}>+</button>
    </div>

    <div class="row">
      {#if confirmDelete}
        <button onclick={() => void attempted(remove)}>{copy.delete}</button>
        <button onclick={() => (confirmDelete = false)}>{copy.cancel}</button>
      {:else}
        {#if isStored()}
          <button onclick={() => (confirmDelete = true)}>{copy.delete}</button>
        {/if}
        <button onclick={discard}>{copy.cancel}</button>
        <button onclick={() => void attempted(save)} disabled={!isValid()}>{copy.save}</button>
      {/if}
    </div>
  {/if}
</section>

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
</style>
