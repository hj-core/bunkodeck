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

  const uid = $props.id();
  const questionId = `${uid}-question`;
  let dialog: HTMLDialogElement | undefined = $state();
  let cancelButton: HTMLButtonElement | undefined = $state();

  $effect(() => {
    if (dialog === undefined) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
      cancelButton?.focus();
    }
    if (!open && dialog.open) {
      dialog.close();
    }
  });
</script>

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
    <button type="button" class="danger" onclick={onConfirm}>{confirmLabel}</button>
    <button type="button" bind:this={cancelButton} onclick={onCancel}>{copy.cancel}</button>
  </footer>
</dialog>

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
