<script lang="ts">
  import { onMount } from 'svelte';
  import type { StoredTranslation } from '@/domain/types';
  import type { WorkerReply, WorkerRequest } from '@/messaging/protocol';
  import { newestFirst } from '@/ui/catalog-state';
  import { copy } from '@/ui/copy';
  import { attempted } from '@/ui/options-state';

  interface Props {
    /** Sends one request to the service worker. */
    send: (request: WorkerRequest) => Promise<WorkerReply>;
  }

  let { send }: Props = $props();

  let translations: StoredTranslation[] = $state([]);

  /** Reads the stored translations, newest first. */
  async function read(): Promise<void> {
    const reply = await send({ type: 'readTranslations' });
    translations = reply.type === 'translations' ? newestFirst(reply.translations) : [];
  }

  /** Clears every stored translation and checkpoint. */
  async function clear(): Promise<void> {
    await send({ type: 'clearTranslations' });
    await read();
  }

  onMount(() => {
    void attempted(read);
  });
</script>

<section>
  <div class="scroll">
    {#each translations as record}
      <p>
        {record.workId}:{record.episodeId} - {record.translatedBy.provider}/{record.translatedBy
          .model}
      </p>
    {/each}
  </div>
  <button onclick={() => void attempted(clear)}>{copy.clearTranslations}</button>
</section>

<style>
  section {
    display: grid;
    gap: 0.5rem;
  }

  .scroll {
    max-height: 12rem;
    overflow-y: auto;
  }
</style>
