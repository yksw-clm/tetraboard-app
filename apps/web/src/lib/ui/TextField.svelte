<script lang="ts">
  interface Props {
    label: string;
    value: string;
    hint?: string;
    error?: string;
  }

  const id = $props.id();
  let { label, value = $bindable(), hint, error }: Props = $props();
  let description = $derived(
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined,
  );
</script>

<div class="text-field">
  <div class="field">
    <label for={id}>{label}</label>
    <input
      {id}
      type="text"
      bind:value
      aria-describedby={description}
      aria-invalid={error ? true : undefined}
    />
  </div>
  {#if hint}<p id={`${id}-hint`}>{hint}</p>{/if}
  {#if error}<p class="error" id={`${id}-error`}>{error}</p>{/if}
</div>

<style>
  .text-field {
    display: grid;
    gap: var(--space-3);
    min-width: 0;
  }
  .field {
    display: grid;
    gap: var(--space-1);
    min-width: 0;
  }
  label {
    color: var(--color-text-muted);
    font-size: var(--text-s);
    font-weight: var(--weight-strong);
    overflow-wrap: anywhere;
  }
  input {
    height: var(--size-control);
    min-width: 0;
    width: 100%;
    padding: calc(var(--space-half) / 2) var(--space-3);
    border: var(--line-thin) solid var(--color-line);
    border-radius: var(--radius-control);
    background: var(--color-surface);
    color: var(--color-text);
    font-size: var(--text-l);
    font-weight: var(--weight-medium);
  }
  input[aria-invalid="true"] {
    border-color: var(--color-danger-line);
  }
  p {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  .error {
    color: var(--color-danger);
  }
</style>
