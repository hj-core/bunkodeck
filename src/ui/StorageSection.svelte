<script lang="ts">
  import { onMount } from 'svelte';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import { copy, fill } from '@/ui/copy';
  import { storageMessage, storageRanges, usageText } from '@/ui/storage-section';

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

  function messageOf(failure: {
    code: Parameters<typeof storageMessage>[0];
    recordKey: string;
    detail: string | null;
  }): string {
    return fill(storageMessage(failure.code), {
      record: failure.recordKey,
      detail: failure.detail ?? '',
    });
  }

  async function readUsage(): Promise<void> {
    const reply = await send({ type: 'readStorageUsage' });
    if (reply.type === 'storageUsage') {
      usedBytes = reply.usedBytes;
      allowedBytes = reply.allowedBytes;
    } else if (reply.type === 'storageError') {
      message = messageOf(reply.failure);
    }
  }

  async function clear(): Promise<void> {
    message = null;
    const cutoff = storageRanges(Date.now())[range]?.cutoff;
    const reply = await send({ type: 'clearTranslations', cutoff });
    if (reply.type === 'storageError') {
      message = messageOf(reply.failure);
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

<section>
  <h2>{copy.storage}</h2>
  {#if loaded}
    <p>{usageText(usedBytes, allowedBytes)}</p>
    {#if message !== null}
      <p class="error">{message}</p>
    {/if}
    <div class="row">
      <select aria-label={copy.storage} bind:value={range}>
        {#each ranges as option, index}
          <option value={index}>{option.label}</option>
        {/each}
      </select>
      <button onclick={() => void clear().catch(() => undefined)}>{copy.clearTranslations}</button>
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

  .error {
    color: #b00020;
  }
</style>
