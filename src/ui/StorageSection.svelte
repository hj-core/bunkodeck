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

  let usedBytes = $state(0);
  let allowedBytes = $state(0);
  let range = $state(0);
  let message = $state<string | null>(null);
  let loaded = $state(false);

  const ranges = storageRanges(Date.now());

  async function readUsage(): Promise<void> {
    const reply = await send({ type: 'readStorageUsage' });
    if (reply.type === 'storageUsage') {
      usedBytes = reply.usedBytes;
      allowedBytes = reply.allowedBytes;
    } else if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
    }
  }

  async function clear(): Promise<void> {
    message = null;
    const cutoffMs = storageRanges(Date.now())[range]?.cutoffMs;
    const reply = await send({ type: 'clearTranslations', cutoffMs });
    if (reply.type === 'storageError') {
      message = failureMessage(reply.failure);
      return;
    }
    await readUsage();
  }

  onMount(() => {
    void readUsage()
      .catch(() => undefined)
      .finally(() => {
        loaded = true;
      });
  });
</script>

<section aria-busy={!loaded}>
  <h2>{copy.storage}</h2>
  {#if loaded}
    <p role="status">{usageText(usedBytes, allowedBytes)}</p>
    {#if message !== null}
      <p class="error" role="alert">{message}</p>
    {/if}
    <div class="row">
      <select aria-label={copy.storage} bind:value={range}>
        {#each ranges as option, index}
          <option value={index}>{option.label}</option>
        {/each}
      </select>
      <button onclick={() => void clear().catch(() => undefined)}>{copy.clearTranslations}</button>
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
