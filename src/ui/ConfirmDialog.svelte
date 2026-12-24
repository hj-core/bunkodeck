<script lang="ts">
  import { copy } from '@/ui/copy';

  interface Props {
    /** Whether the dialog is open. */
    open: boolean;
    /** The context question shown as the dialog body and accessible name. */
    question: string;
    /** The label of the confirming action. */
    confirmLabel: string;
    /** Runs the action after confirmation. */
    onConfirm: () => void;
    /** Closes the dialog without running the action. */
    onCancel: () => void;
  }

  let { open, question, confirmLabel, onConfirm, onCancel }: Props = $props();

  const questionId = `confirm-question-${Math.random().toString(36).slice(2)}`;
  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (!open || dialog === undefined) {
      return;
    }
    if (!dialog.open) {
      dialog.showModal();
    }
  });
</script>

{#if open}
  <dialog
    bind:this={dialog}
    aria-labelledby={questionId}
    oncancel={(event) => {
      event.preventDefault();
      onCancel();
    }}
  >
    <p id={questionId}>{question}</p>
    <footer>
      <button class="danger" onclick={onConfirm}>{confirmLabel}</button>
      <button onclick={onCancel}>{copy.cancel}</button>
    </footer>
  </dialog>
{/if}

<style>
  dialog[open] {
    background: var(--bd-surface);
    border: none;
    border-radius: var(--bd-radius);
    color: var(--bd-text);
    display: grid;
    gap: var(--bd-space-md);
    max-height: 90vh;
    overflow-y: auto;
    padding: var(--bd-space-lg);
    width: min(24rem, 90vw);
  }

  dialog::backdrop {
    background: rgb(0 0 0 / 0.4);
  }

  p {
    margin: 0;
  }

  footer {
    display: flex;
    gap: var(--bd-space-sm);
    justify-content: flex-end;
  }
</style>
