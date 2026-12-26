<script lang="ts">
  import { onMount } from 'svelte';
  import type { Catalog, CatalogFileRead } from '@/domain/catalog';
  import type { SiteId } from '@/domain/site';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import {
    type CatalogAnchor,
    type CatalogEditorHandle,
    canReadCatalogFile,
    catalogFileName,
    isReplacementReply,
  } from '@/ui/catalog-state';
  import CatalogEditor from '@/ui/CatalogEditor.svelte';
  import ConfirmDialog from '@/ui/ConfirmDialog.svelte';
  import { copy, fill } from '@/ui/copy';
  import { download } from '@/ui/download';
  import {
    type FailureCopyContext,
    failureCopy,
    reportAction,
    unexpectedFailureCopy,
  } from '@/ui/failure-copy';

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

  /** The copy context for catalog failures, with C-34 catalog as the resource fallback (TR-90). */
  const catalogFailureCopyCtx: FailureCopyContext = {
    translationSection: false,
    fallbackResource: copy.catalog,
  };

  let catalogs: Catalog[] = $state([]);
  let message: string | null = $state(null);
  let listFailed = $state(false);
  let deletionTarget: Catalog | null = $state(null);
  let editorOpen = $state(false);
  let editor = $state<CatalogEditorHandle>();

  /** Reads the catalog list, or reports why it cannot. */
  async function refreshList(): Promise<void> {
    try {
      const reply = await send({ type: 'listCatalogs' });
      if (reply.type === 'catalogs') {
        catalogs = reply.catalogs;
        listFailed = false;
        return;
      }
      if (reply.type === 'failure') {
        listFailed = true;
        message = failureCopy(reply.failure, catalogFailureCopyCtx);
      }
    } catch {
      listFailed = true;
      message = unexpectedFailureCopy(catalogFailureCopyCtx);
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
    if (reply.type === 'failure') {
      message = failureCopy(reply.failure, catalogFailureCopyCtx);
      return;
    }
    await refreshList();
  }

  /** Reads the chosen file and opens it in the editor, or reports why it cannot open (FR-CAT-10, FR-CAT-11). */
  async function openSelected(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (file === undefined) {
      return;
    }
    if (!canReadCatalogFile(file.size)) {
      message = fill(copy.catalogFileUnreadable, { detail: 'file: too_large' });
      return;
    }
    const read = parseFile(await file.text());
    if (read.kind === 'unreadable') {
      message = fill(copy.catalogFileUnreadable, { detail: read.detail });
      return;
    }
    const { site, workId } = read.catalog;
    const reply = await send({ type: 'readCatalog', site, workId });
    if (
      reply.type === 'failure' &&
      !(reply.failure.cause.source === 'storage' && reply.failure.cause.code === 'corrupt')
    ) {
      message = failureCopy(reply.failure, catalogFailureCopyCtx);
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
        await reportAction(
          () => editWork(target.site, target.workId),
          catalogFailureCopyCtx,
          (text) => (message = text),
        );
      }
    })();
  });
</script>

<section>
  <h2>{copy.catalog}</h2>
  <div class="scroll">
    <table class="list">
      <thead>
        <tr>
          <th scope="col">{copy.catalogName}</th>
          <th scope="col" class="action">
            <span class="action-measure" aria-hidden="true">
              <button disabled tabindex="-1">{copy.edit}</button>
              <button disabled tabindex="-1">{copy.delete}</button>
              <button disabled tabindex="-1">{copy.exportCatalog}</button>
            </span>
            {copy.actionHeader}
          </th>
        </tr>
      </thead>
      <tbody>
        {#if catalogs.length === 0 && !listFailed}
          <tr>
            <td colspan="2" class="empty">
              <p class="hint" role="status">{copy.noCatalogs}</p>
            </td>
          </tr>
        {:else}
          {#each catalogs as catalog (`${catalog.site}:${catalog.workId}`)}
            <tr>
              <td>
                <div class="identity">
                  <span class="muted">{catalog.site} / {catalog.workId}</span>
                  <span>{catalog.name}</span>
                </div>
              </td>
              <td class="action">
                <div class="actions">
                  <button
                    aria-label={`${copy.edit} ${catalog.name}`}
                    onclick={() =>
                      void reportAction(
                        () => editWork(catalog.site, catalog.workId),
                        catalogFailureCopyCtx,
                        (text) => (message = text),
                      )}
                  >
                    {copy.edit}
                  </button>
                  <button
                    aria-label={`${copy.delete} ${catalog.name}`}
                    onclick={() => (deletionTarget = catalog)}
                  >
                    {copy.delete}
                  </button>
                  <button
                    aria-label={`${copy.exportCatalog} ${catalog.name}`}
                    onclick={() => exportCatalog(catalog)}
                  >
                    {copy.exportCatalog}
                  </button>
                </div>
              </td>
            </tr>
          {/each}
        {/if}
      </tbody>
    </table>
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
          void reportAction(
            () => openSelected(event.currentTarget as HTMLInputElement),
            catalogFailureCopyCtx,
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

<ConfirmDialog
  open={deletionTarget !== null}
  question={fill(copy.deleteCatalogQuestion, { name: deletionTarget?.name ?? '' })}
  confirmLabel={copy.delete}
  onConfirm={() => {
    const target = deletionTarget;
    if (target !== null) {
      void reportAction(
        () => removeWork(target.site, target.workId),
        catalogFailureCopyCtx,
        (text) => (message = text),
      );
    }
  }}
  onCancel={() => (deletionTarget = null)}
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

  .scroll {
    max-height: 16rem;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  .list {
    border-collapse: collapse;
    width: 100%;
  }

  .list th,
  .list td {
    padding-block: var(--bd-space-xs);
    text-align: left;
  }

  .list th {
    background: var(--bd-background);
    position: sticky;
    top: 0;
  }

  .list .action {
    white-space: nowrap;
  }

  .actions,
  .action-measure {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
  }

  .action-measure {
    block-size: 0;
    overflow: hidden;
    visibility: hidden;
  }

  .action-measure button {
    flex: 0 0 auto;
  }

  .empty {
    padding-block: var(--bd-space-md);
    text-align: center;
  }

  .identity {
    display: grid;
    gap: var(--bd-space-xs);
  }

  .import {
    align-items: center;
    background: var(--bd-surface);
    border: 1px solid var(--bd-border);
    border-radius: var(--bd-radius);
    cursor: pointer;
    display: inline-flex;
    min-height: var(--bd-control-height);
    padding: 0 var(--bd-space-md);
  }

  .import:focus-within {
    outline: 2px solid var(--bd-accent);
    outline-offset: 2px;
  }

  .import:hover {
    background: var(--bd-background);
  }

  .import:active {
    background: var(--bd-border);
  }

  /* Visually hidden but focusable: the label is the only visible trigger. */
  .import input {
    block-size: 1px;
    border: 0;
    clip-path: inset(50%);
    inline-size: 1px;
    min-height: 0;
    overflow: hidden;
    padding: 0;
    position: absolute;
    white-space: nowrap;
  }
</style>
