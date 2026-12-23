<script lang="ts">
  import { onMount } from 'svelte';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import { copy } from '@/ui/copy';
  import { failureMessage, storageRanges, usageText } from '@/ui/storage-section';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
  }

  let { send }: Props = $props();

  const ranges = storageRanges(Date.now());

  let usedBytes = $state(0);
  let allowedBytes = $state(0);
  let range = $state(ranges.length - 1);
  let message = $state<string | null>(null);
  let usageUnreadable = $state(false);
  let clearArmed = $state(false);
  let loaded = $state(false);

  async function readUsage(): Promise<void> {
    const reply = await send({ type: 'readStorageUsage' });
    if (reply.type === 'storageUsage') {
      usedBytes = reply.usedBytes;
      allowedBytes = reply.allowedBytes;
      usageUnreadable = false;
    } else if (reply.type === 'storageError') {
      usageUnreadable = true;
      message = failureMessage(reply.failure);
    }
  }

  async function clear(): Promise<void> {
    clearArmed = false;
    message = null;
    const cutoffMs = storageRanges(Date.now())[range]?.cutoffMs;
    const reply = await send({ type: 'clearTranslations', cutoffMs });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await readUsage();
  }

  /** Clears the chosen range, reporting a rejected request (TR-44, TR-47). */
  async function clearSafely(): Promise<void> {
    try {
      await clear();
    } catch {
      message = copy.translationFailed;
    }
  }

  onMount(() => {
    void readUsage()
      .catch(() => {
        usageUnreadable = true;
        message = copy.translationFailed;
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
    <div class="row">
      <select aria-label={copy.clearRange} bind:value={range}>
        {#each ranges as option, index}
          <option value={index}>{option.label}</option>
        {/each}
      </select>
      {#if clearArmed}
        <button class="danger" onclick={() => void clearSafely()}>{copy.clearTranslations}</button>
        <button onclick={() => (clearArmed = false)}>{copy.cancel}</button>
      {:else}
        <button onclick={() => (clearArmed = true)}>{copy.clearTranslations}</button>
      {/if}
    </div>
  {:else}
    <p class="muted" aria-hidden="true">…</p>
  {/if}
</section>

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

  .error {
    color: var(--bd-danger);
  }
</style>
