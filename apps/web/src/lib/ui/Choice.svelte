<script lang="ts">
  interface Props {
    legend: string;
    options: readonly { value: string; label: string }[];
    value: string;
    look: "pills" | "segments";
    hint?: string;
  }

  const id = $props.id();
  let { legend, options, value = $bindable(), look, hint }: Props = $props();
  let selected = $derived(options.findIndex((option) => option.value === value));
</script>

<fieldset aria-describedby={hint ? `${id}-hint` : undefined}>
  <legend>{legend}</legend>
  <div class={look}>
    {#if look === "segments" && selected >= 0}
      <div
        class="thumb"
        aria-hidden="true"
        style:width={`calc((100% - var(--space-1)) / ${options.length} - var(--space-1))`}
        style:transform={`translateX(calc(${selected} * (100% + var(--space-1))))`}
      ></div>
    {/if}
    {#each options as option (option.value)}
      <label>
        <input type="radio" name={id} value={option.value} bind:group={value} />
        <span>{option.label}</span>
      </label>
    {/each}
  </div>
  {#if hint}<p id={`${id}-hint`}>{hint}</p>{/if}
</fieldset>

<style>
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    /* Safari では既定の最小幅のままだと狭い画面からはみ出す。 */
    min-width: 0;
  }
  legend {
    margin-bottom: var(--space-2);
    padding-inline: var(--space-half);
    color: var(--color-text-muted);
    font-size: var(--text-s);
    font-weight: var(--weight-strong);
  }
  p {
    margin: var(--space-1) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
  label {
    position: relative;
    min-width: 0;
  }
  label:has(:focus-visible) {
    outline: var(--line-strong) solid var(--color-focus);
    outline-offset: var(--line-strong);
  }
  input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    appearance: none;
    opacity: 0;
    z-index: 1;
    cursor: pointer;
  }
  span {
    display: grid;
    place-items: center;
    min-height: var(--size-control-s);
    overflow-wrap: anywhere;
    text-align: center;
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .pills label {
    max-width: 100%;
    border-radius: var(--radius-full);
  }
  .pills span {
    min-width: var(--size-control-l);
    padding-inline: var(--space-3);
    border: var(--line-chip) solid var(--color-line);
    border-radius: inherit;
    background: var(--color-surface);
    font-size: var(--text-m);
    font-weight: var(--weight-medium);
    transition:
      background-color var(--duration-fast) var(--ease-enter),
      border-color var(--duration-fast) var(--ease-enter),
      color var(--duration-fast) var(--ease-enter),
      transform var(--duration-fast) var(--ease-enter);
  }
  .pills input:checked + span {
    border-color: var(--color-choice-selected-line);
    background: var(--color-accent-soft);
    color: var(--color-accent-soft-text);
  }
  @media (hover: hover) and (pointer: fine) {
    .pills input:not(:checked):hover + span {
      border-color: var(--color-text-muted);
    }
  }
  .pills input:active + span {
    background: var(--color-surface-pressed);
  }
  .pills input:checked:active + span {
    background: var(--color-accent-soft-pressed);
  }

  @media (prefers-reduced-motion: no-preference) {
    .pills input:active + span {
      transform: var(--press);
    }
  }

  .segments {
    position: relative;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: var(--space-1);
    padding: var(--space-1);
    border-radius: var(--radius-control);
    background: var(--color-tag);
  }
  .segments label,
  .thumb {
    border-radius: var(--radius-segment);
  }
  .thumb {
    position: absolute;
    inset: var(--space-1) auto var(--space-1) var(--space-1);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
    transition: transform var(--duration-base) var(--ease-move);
  }
  .segments span {
    padding-inline: var(--space-2);
    font-size: var(--text-l);
  }
  input:checked + span {
    font-weight: var(--weight-strong);
  }
</style>
