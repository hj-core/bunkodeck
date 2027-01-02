<script lang="ts">
  import { tick } from 'svelte';
  import {
    type Catalog,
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
    type CatalogFileDraft,
    catalogDefaultName,
    catalogFileName,
    isReplacementReply,
    repairDetail,
    saveControlCopy,
  } from '@/ui/catalog-state';
  import ConfirmDialog from '@/ui/ConfirmDialog.svelte';
  import { copy, fill } from '@/ui/copy';
  import { download } from '@/ui/download';
  import { failureCopy, reportAction } from '@/ui/failure-copy';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
    /** Called after a save or a delete, so the list re-reads. */
    onChanged: () => Promise<void>;
    /** Reports the dialog's open state to the section. */
    onOpenChange: (open: boolean) => void;
  }

  let { send, onChanged, onOpenChange }: Props = $props();

  const uid = $props.id();
  const titleId = `${uid}-title`;
  const messageId = `${uid}-message`;
  let message: string | null = $state(null);
  let draft: Catalog | null = $state(null);
  let newTerm: TermPair = $state(['', '']);
  let needConfirmDelete = $state(false);
  let dialog: HTMLDialogElement | undefined = $state();
  let termScroll: HTMLDivElement | undefined = $state();
  let editorOpen = $state(false);
  let editorTarget = $state<CatalogAnchor | null>(null);
  let issues: string[] = $state([]);
  let discardOnly = $state(false);
  let hasStoredCatalog = $state(false);
  let replacesStoredCatalog = $state(false);
  let openToken = 0;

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

  /** Shows the dialog and reports it to the section. */
  function showEditor(): void {
    editorOpen = true;
    onOpenChange(true);
  }

  /** Closes the editor and drops its state. */
  function closeEditor(): void {
    editorOpen = false;
    onOpenChange(false);
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    needConfirmDelete = false;
    hasStoredCatalog = false;
    replacesStoredCatalog = false;
  }

  /** Whether the catalog draft can be saved. */
  function isDraftValid(): boolean {
    return draft !== null && isCatalogValid(draft);
  }

  /** Opens one work's catalog: the strict read first, then the repair read. */
  export async function openWork(site: SiteId, workId: string, workTitle?: string): Promise<void> {
    const token = ++openToken;
    editorTarget = { site, workId };
    draft = null;
    issues = [];
    message = null;
    discardOnly = false;
    needConfirmDelete = false;
    replacesStoredCatalog = false;
    newTerm = ['', ''];
    const reply = await send({ type: 'readCatalog', site, workId });
    if (token !== openToken) {
      return;
    }
    hasStoredCatalog = isReplacementReply(reply);
    if (reply.type === 'failure') {
      if (!(reply.failure.cause.source === 'storage' && reply.failure.cause.code === 'corrupt')) {
        message = failureCopy(reply.failure);
        showEditor();
        return;
      }
      const repaired = await send({ type: 'salvageCatalog', site, workId });
      if (token !== openToken) {
        return;
      }
      if (repaired.type === 'failure') {
        message = failureCopy(repaired.failure);
        showEditor();
        return;
      }
      if (repaired.type !== 'salvagedCatalog' || repaired.repair === null) {
        discardOnly = true;
        message = failureCopy(reply.failure);
        showEditor();
        return;
      }
      draft = repaired.repair.catalog;
      issues = repaired.repair.issues;
      const cause = reply.failure.cause;
      message = fill(copy.catalogDamaged, {
        record: cause.source === 'storage' ? cause.recordKey : '',
        detail: cause.source === 'storage' ? repairDetail(repaired.repair.issues, cause) : '',
      });
      showEditor();
      return;
    }
    if (reply.type !== 'catalog') {
      return;
    }
    draft =
      reply.catalog === null
        ? newCatalog(site, workId, catalogDefaultName(workTitle, workId), Date.now())
        : { ...reply.catalog };
    showEditor();
  }

  /** Opens a parsed catalog file in the editor. */
  export function openImported(read: CatalogFileDraft, replaces: boolean): void {
    openToken += 1;
    const { site, workId } = read.catalog;
    hasStoredCatalog = replaces;
    replacesStoredCatalog = replaces;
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
    showEditor();
  }

  /** Downloads the stored value of the open catalog unchanged (FR-STOR-05, TR-52). */
  async function exportCatalogRaw(): Promise<void> {
    if (editorTarget === null) {
      return;
    }
    const { site, workId } = editorTarget;
    const reply = await send({ type: 'readCatalogRaw', site, workId });
    if (reply.type === 'failure') {
      message = failureCopy(reply.failure);
      return;
    }
    if (reply.type !== 'rawCatalog' || reply.text === null) {
      return;
    }
    download(catalogFileName(site, workId, true), reply.text);
  }

  /** Deletes the open catalog after the confirmation. */
  async function removeDraft(): Promise<void> {
    if (editorTarget === null) {
      return;
    }
    const { site, workId } = editorTarget;
    needConfirmDelete = false;
    const reply = await send({ type: 'deleteCatalog', site, workId });
    if (reply.type === 'failure') {
      message = failureCopy(reply.failure);
      return;
    }
    await onChanged();
    closeEditor();
  }

  /** Saves the catalog draft and re-reads the list. */
  async function saveDraft(): Promise<void> {
    if (draft === null || !isCatalogValid(draft)) {
      return;
    }
    const record = { ...draft, updatedAtMs: draft.updatedAtMs ?? Date.now() };
    const reply = await send({ type: 'saveCatalog', catalog: record });
    if (reply.type === 'failure') {
      message = failureCopy(reply.failure);
      return;
    }
    await onChanged();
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

  /** Clears a blank optional style on blur and drops its mark (FR-STOR-04, TR-121). */
  function clearBlankStyle(): void {
    if (draft !== null && draft.style !== null && draft.style.trim() === '') {
      editStyle('');
    }
  }

  /** Whether both new-term values are present for adding. */
  function isNewTermValid(): boolean {
    return newTerm[0].trim() !== '' && newTerm[1].trim() !== '';
  }

  async function addTerm(): Promise<void> {
    if (draft === null) {
      return;
    }
    draft = withTermAdded(draft, newTerm, Date.now());
    newTerm = ['', ''];
    await tick();
    if (termScroll !== undefined) {
      termScroll.scrollTop = termScroll.scrollHeight;
    }
  }

  /** Adds a valid new term on Enter from either new-term input. */
  function handleNewTermKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') {
      return;
    }
    event.preventDefault();
    if (isNewTermValid()) {
      void addTerm();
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
    // An edit unmarks only its own path; the issue paths stay numeric (TR-121, TR-51).
    const at = side === 'source' ? 0 : 1;
    unmarkIssue(`terms.${index}.${at}`);
    const next: TermPair = [pair[0], pair[1]];
    next[at] = text;
    draft = withTermReplaced(draft, index, next, Date.now());
  }

  /** Remaps the term marks; a null index drops the mark, the other marks stay (TR-121, TR-51). */
  function remapTermIssues(shift: (index: number) => number | null): void {
    issues = issues.flatMap((issue) => {
      const match = /^terms\.(\d+)(\..*)$/.exec(issue);
      if (match === null) {
        return [issue];
      }
      const next = shift(Number(match[1]));
      return next === null ? [] : [`terms.${next}${match[2]}`];
    });
  }

  function removeTerm(index: number): void {
    if (draft !== null) {
      // The term marks follow the shift; the other marks and the message stay (TR-121, TR-51).
      remapTermIssues((at) => (at === index ? null : at > index ? at - 1 : at));
      draft = withTermRemoved(draft, index, Date.now());
    }
  }

  function moveTerm(index: number, move: MoveDirection): void {
    if (draft !== null) {
      const target = index + move;
      if (target < 0 || target >= draft.terms.length) {
        return;
      }
      // The 2 moved rows swap their term marks; the other marks and the message stay.
      remapTermIssues((at) => (at === index ? target : at === target ? index : at));
      draft = withTermMoved(draft, index, move, Date.now());
    }
  }

  function editNote(text: string): void {
    if (draft !== null) {
      unmarkIssue('notes');
      draft = withNotes(draft, text, Date.now());
    }
  }

  /** Clears blank optional notes on blur and drops their mark (FR-STOR-04, TR-121). */
  function clearBlankNotes(): void {
    if (draft !== null && draft.notes !== null && draft.notes.trim() === '') {
      editNote('');
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby={titleId}
  oncancel={(event) => {
    event.preventDefault();
    closeEditor();
  }}
>
  <h2 id={titleId}>{copy.catalog}</h2>
  {#if editorTarget !== null}
    <p class="hint">{editorTarget.site} / {editorTarget.workId}</p>
  {/if}
  {#if message !== null}
    <p id={messageId} class="error" role="alert">{message}</p>
  {/if}

  {#if discardOnly}
    <!-- The discard-only editor holds no draft fields. -->
  {:else if draft !== null}
    <label class="field">
      {copy.catalogName}
      <input
        aria-invalid={hasIssue('name') || draft.name.trim() === ''}
        aria-describedby={message === null ? undefined : messageId}
        class={{ invalid: hasIssue('name') || draft.name.trim() === '' }}
        required
        value={draft.name}
        oninput={(event) => editName((event.currentTarget as HTMLInputElement).value)}
      />
    </label>

    <label class="field">
      {copy.style}
      <textarea
        aria-invalid={hasIssue('style')}
        aria-describedby={message === null ? undefined : messageId}
        class={{ invalid: hasIssue('style') }}
        rows={6}
        placeholder={copy.inheritDefaultStyle}
        value={draft.style ?? ''}
        oninput={(event) => editStyle((event.currentTarget as HTMLTextAreaElement).value)}
        onblur={() => clearBlankStyle()}></textarea>
    </label>

    <h3>{copy.termsHeader}</h3>
    <div class="scroll" bind:this={termScroll}>
      <table class="terms">
        <colgroup>
          <col />
          <col />
        </colgroup>
        <colgroup>
          <col class="action-column" />
          <col class="action-column" />
          <col class="action-column" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">{copy.sourceTerm}</th>
            <th scope="col">{copy.targetTerm}</th>
            <th scope="colgroup" colspan="3">{copy.actionHeader}</th>
          </tr>
        </thead>
        <tbody>
          {#each draft.terms as pair, index}
            <tr>
              <td>
                <input
                  aria-label={`${copy.sourceTerm} ${index + 1}`}
                  aria-invalid={hasIssue(`terms.${index}.0`) || pair[0].trim() === ''}
                  aria-describedby={message === null ? undefined : messageId}
                  class={{ invalid: hasIssue(`terms.${index}.0`) || pair[0].trim() === '' }}
                  required
                  value={pair[0]}
                  oninput={(event) =>
                    editTerm(index, 'source', (event.currentTarget as HTMLInputElement).value)}
                />
              </td>
              <td>
                <input
                  aria-label={`${copy.targetTerm} ${index + 1}`}
                  aria-invalid={hasIssue(`terms.${index}.1`) || pair[1].trim() === ''}
                  aria-describedby={message === null ? undefined : messageId}
                  class={{ invalid: hasIssue(`terms.${index}.1`) || pair[1].trim() === '' }}
                  required
                  value={pair[1]}
                  oninput={(event) =>
                    editTerm(index, 'target', (event.currentTarget as HTMLInputElement).value)}
                />
              </td>
              <td>
                <button
                  type="button"
                  aria-label={`${copy.moveUp} ${index + 1}`}
                  disabled={index === 0}
                  onclick={() => moveTerm(index, -1)}
                >
                  ↑
                </button>
              </td>
              <td>
                <button
                  type="button"
                  aria-label={`${copy.moveDown} ${index + 1}`}
                  disabled={index === draft.terms.length - 1}
                  onclick={() => moveTerm(index, 1)}
                >
                  ↓
                </button>
              </td>
              <td>
                <button
                  type="button"
                  aria-label={`${copy.delete} ${index + 1}`}
                  onclick={() => removeTerm(index)}
                >
                  ✕
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
        <tfoot>
          <tr>
            <td>
              <input
                aria-label={copy.sourceTerm}
                value={newTerm[0]}
                oninput={(event) => (newTerm[0] = (event.currentTarget as HTMLInputElement).value)}
                onkeydown={handleNewTermKeydown}
              />
            </td>
            <td>
              <input
                aria-label={copy.targetTerm}
                value={newTerm[1]}
                oninput={(event) => (newTerm[1] = (event.currentTarget as HTMLInputElement).value)}
                onkeydown={handleNewTermKeydown}
              />
            </td>
            <td colspan="3">
              <button type="button" onclick={() => void addTerm()} disabled={!isNewTermValid()}>
                {copy.addTerm}
              </button>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>

    <label class="field">
      {copy.notes}
      <textarea
        aria-invalid={hasIssue('notes')}
        aria-describedby={message === null ? undefined : messageId}
        class={{ invalid: hasIssue('notes') }}
        rows={4}
        value={draft.notes ?? ''}
        oninput={(event) => editNote((event.currentTarget as HTMLTextAreaElement).value)}
        onblur={() => clearBlankNotes()}></textarea>
    </label>
  {/if}

  <footer>
    <div class="row">
      {#if discardOnly || hasStoredCatalog}
        {#if discardOnly}
          <button
            type="button"
            onclick={() =>
              void reportAction(exportCatalogRaw, 'catalog', (text) => (message = text))}
          >
            {copy.exportCatalog}
          </button>
        {/if}
        <button type="button" onclick={() => (needConfirmDelete = true)}>{copy.delete}</button>
      {/if}
    </div>
    <div class="row">
      {#if !discardOnly}
        <button
          type="button"
          class={saveControlCopy(replacesStoredCatalog) === 'replace' ? 'danger' : undefined}
          onclick={() => void reportAction(saveDraft, 'catalog', (text) => (message = text))}
          disabled={!isDraftValid()}
        >
          {saveControlCopy(replacesStoredCatalog) === 'replace' ? copy.replace : copy.save}
        </button>
      {/if}
      <button type="button" onclick={closeEditor}>{copy.cancel}</button>
    </div>
  </footer>
</dialog>

<ConfirmDialog
  open={needConfirmDelete}
  question={discardOnly
    ? copy.deleteCatalogOnlyQuestion
    : fill(copy.deleteCatalogQuestion, { name: draft?.name ?? '' })}
  confirmLabel={copy.delete}
  onConfirm={() => void reportAction(removeDraft, 'catalog', (text) => (message = text))}
  onCancel={() => (needConfirmDelete = false)}
/>

<style>
  .row {
    align-items: center;
    display: flex;
    gap: var(--bd-space-sm);
  }

  h3 {
    font-size: inherit;
    font-weight: 600;
    margin: 0;
  }

  .terms {
    border-collapse: separate;
    border-spacing: 0;
    table-layout: fixed;
    width: 100%;
  }

  .terms th,
  .terms td {
    padding: var(--bd-space-xs);
    text-align: left;
    vertical-align: middle;
  }

  .terms thead th {
    background: var(--bd-surface);
    color: var(--bd-muted);
    position: sticky;
    top: 0;
    z-index: 1;
  }

  .terms tfoot td {
    background: var(--bd-surface);
    bottom: 0;
    position: sticky;
    z-index: 1;
  }

  .terms col.action-column {
    width: calc(var(--bd-control-height) + 2 * var(--bd-space-xs));
  }

  .terms input {
    min-width: 0;
    width: 100%;
  }

  .terms tbody button {
    padding: 0;
    width: 100%;
  }

  .terms tfoot button {
    width: 100%;
    white-space: nowrap;
  }

  .scroll {
    max-height: calc(
      5 * (var(--bd-control-height) + 2 * var(--bd-space-xs)) + var(--bd-control-height) + 4 *
        var(--bd-space-xs) + 1lh
    );
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  /* The open dialog only: the user agent hides a closed one, and this rule must not override it. */
  dialog[open] {
    background: var(--bd-surface);
    border: none;
    border-radius: var(--bd-radius);
    color: var(--bd-text);
    display: grid;
    gap: var(--bd-space-sm);
    max-height: 90vh;
    overflow-y: auto;
    padding: var(--bd-space-lg);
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
    border-color: var(--bd-danger);
    outline-color: var(--bd-danger);
  }

  .field {
    display: grid;
    font-size: inherit;
    font-weight: 600;
    gap: var(--bd-space-xs);
    margin: 0;
  }

  .field input,
  .field textarea {
    font-weight: 400;
  }
</style>
