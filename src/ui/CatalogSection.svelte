<script lang="ts">
  import { onMount } from 'svelte';
  import type { Catalog, CatalogFileRead } from '@/domain/catalog';
  import type { SiteId } from '@/domain/site';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import {
    type CatalogAnchor,
    type CatalogEditorHandle,
    catalogFileName,
    isReplacementReply,
  } from '@/ui/catalog-state';
  import CatalogEditor from '@/ui/CatalogEditor.svelte';
  import { copy, fill } from '@/ui/copy';
  import { download } from '@/ui/download';
  import { runReporting } from '@/ui/options-state';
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
  let listFailed = $state(false);
  let deletionTarget: Catalog | null = $state(null);
  let editorOpen = $state(false);
  let editor = $state<CatalogEditorHandle>();

  /** Whether two catalog identities name the same work. */
  function isSameWork(left: CatalogAnchor | null, right: CatalogAnchor): boolean {
    return left?.site === right.site && left.workId === right.workId;
  }

  /** Reads the catalog list, or reports why it cannot. */
  async function refreshList(): Promise<void> {
    try {
      const reply = await send({ type: 'listCatalogs' });
      if (reply.type === 'catalogs') {
        catalogs = reply.catalogs;
        listFailed = false;
        return;
      }
      if (reply.type === 'storageError') {
        listFailed = true;
        message = failureMessage(reply.failure);
      }
    } catch {
      listFailed = true;
      message = copy.translationFailed;
    }
  }

  /** Opens one work's catalog in the editor. */
  async function editWork(site: SiteId, workId: string): Promise<void> {
    message = null;
    await editor?.openWork(site, workId);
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
    message = null;
    editor?.openImported(read, isReplacementReply(reply));
  }

  /** Downloads one catalog as a JSON file (FR-CAT-07). */
  function exportCatalog(catalog: Catalog): void {
    download(catalogFileName(catalog.site, catalog.workId), serializeFile(catalog));
  }

  onMount(() => {
    void (async () => {
      await refreshList();
      const target = anchor;
      if (target !== null) {
        await runReporting(
          () => editWork(target.site, target.workId),
          (text) => (message = text),
        );
      }
    })();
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
          onclick={() =>
            void runReporting(
              () => editWork(catalog.site, catalog.workId),
              (text) => (message = text),
            )}
        >
          {copy.edit}
        </button>
        <button onclick={() => exportCatalog(catalog)}>{copy.exportCatalog}</button>
        {#if isSameWork(deletionTarget, catalog)}
          <button
            onclick={() =>
              void runReporting(
                () => removeWork(catalog.site, catalog.workId),
                (text) => (message = text),
              )}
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
    {#if catalogs.length === 0 && !listFailed}
      <p class="hint" role="status">{copy.noCatalogs}</p>
    {/if}
  </div>
  {#if message !== null && !editorOpen}
    <p class="error" role="alert">{message}</p>
  {/if}
  <div class="row">
    <label class="import">
      {copy.importCatalog}
      <input
        type="file"
        accept="application/json,.json"
        onchange={(event) =>
          void runReporting(
            () => openSelected(event.currentTarget as HTMLInputElement),
            (text) => (message = text),
          )}
      />
    </label>
  </div>
</section>

<CatalogEditor
  bind:this={editor}
  {send}
  onChanged={refreshList}
  onOpenChange={(open) => (editorOpen = open)}
/>

<style>
  section {
    display: grid;
    gap: var(--bd-space-sm);
  }

  .row {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
  }

  .name {
    flex: 1;
  }

  .list {
    max-height: 16rem;
    overflow-y: auto;
  }

  .error {
    color: var(--bd-danger);
  }
</style>
