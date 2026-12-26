<script lang="ts">
  import { onMount } from 'svelte';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import ConfirmDialog from '@/ui/ConfirmDialog.svelte';
  import { copy, fill } from '@/ui/copy';
  import { type FailureCopyContext, failureCopy, unexpectedFailureCopy } from '@/ui/failure-copy';
  import { storageRanges, usageText } from '@/ui/storage-section';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
    /** Reports a successful clear after usage is re-read, so the surface can refresh its state. */
    onCleared?: () => void | Promise<void>;
    /** Whether the range select fills the remaining row width. */
    fillRange?: boolean;
  }

  let { send, onCleared, fillRange = false }: Props = $props();

  /** The copy context for storage failures, with C-50 storage as the resource fallback (TR-90). */
  const storageFailureCopyCtx: FailureCopyContext = {
    translationSection: false,
    fallbackResource: copy.storage,
  };

  const ranges = storageRanges(Date.now());

  let usedBytes = $state(0);
  let allowedBytes = $state(0);
  let range = $state(ranges.length - 1);
  let message = $state<string | null>(null);
  let usageUnreadable = $state(false);
  let confirmingClear = $state(false);
  let loaded = $state(false);

  async function readUsage(): Promise<void> {
    const reply = await send({ type: 'readStorageUsage' });
    if (reply.type === 'storageUsage') {
      usedBytes = reply.usedBytes;
      allowedBytes = reply.allowedBytes;
      usageUnreadable = false;
    } else if (reply.type === 'failure') {
      usageUnreadable = true;
      message = failureCopy(reply.failure, storageFailureCopyCtx);
    }
  }

  async function clear(): Promise<void> {
    message = null;
    const cutoffMs = storageRanges(Date.now())[range]?.cutoffMs;
    const reply = await send({ type: 'clearTranslations', cutoffMs });
    if (reply.type === 'failure') {
      message = failureCopy(reply.failure, storageFailureCopyCtx);
      return;
    }
    await readUsage();
    await onCleared?.();
  }

  /** Clears the chosen range after confirmation, reporting a rejected request (TR-44, TR-47, TR-82). */
  async function clearSafely(): Promise<void> {
    confirmingClear = false;
    try {
      await clear();
    } catch {
      message = unexpectedFailureCopy(storageFailureCopyCtx);
    }
  }

  onMount(() => {
    void readUsage()
      .catch(() => {
        usageUnreadable = true;
        message = unexpectedFailureCopy(storageFailureCopyCtx);
      })
      .finally(() => {
        loaded = true;
      });
  });
</script>

<section aria-busy={!loaded}>
  <h2>{copy.storage}</h2>
  {#if loaded}
    {#if !usageUnreadable}
      <p role="status">{usageText(usedBytes, allowedBytes)}</p>
    {/if}
    {#if message !== null}
      <p class="error" role="alert">{message}</p>
    {/if}
    <div class={{ row: true, 'fill-range': fillRange }}>
      <select aria-label={copy.clearRange} bind:value={range}>
        {#each ranges as option, index}
          <option value={index}>{option.label}</option>
        {/each}
      </select>
      <button onclick={() => (confirmingClear = true)}>{copy.clearTranslations}</button>
    </div>
  {:else}
    <p class="muted" aria-hidden="true">…</p>
  {/if}
</section>

<ConfirmDialog
  open={confirmingClear}
  question={fill(copy.clearScopeQuestion, {
    range: ranges[range]?.label ?? copy.rangeAll,
  })}
  confirmLabel={copy.clearTranslations}
  onConfirm={() => void clearSafely()}
  onCancel={() => (confirmingClear = false)}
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

  .row.fill-range select {
    flex: 1;
    min-width: 0;
  }
</style>
