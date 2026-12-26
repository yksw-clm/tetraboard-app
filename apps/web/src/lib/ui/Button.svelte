<script lang="ts">
  import type { HTMLButtonAttributes } from "svelte/elements";

  type Props = HTMLButtonAttributes & {
    variant: "default" | "primary" | "danger" | "ghost" | "lime" | "outline";
  } & ({ size: "icon"; "aria-label": string } | { size?: "s" | "l" });

  let { variant, size, class: classes, type = "button", children, ...attributes }: Props = $props();
</script>

<button {...attributes} {type} class={[variant, size, classes]}>
  {@render children?.()}
</button>

<style>
  button {
    height: var(--size-control);
    padding-inline: var(--space-4);
    border: var(--line-thin) solid var(--color-line);
    border-radius: var(--radius-control);
    background: var(--color-surface);
    font-weight: var(--weight-medium);
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--duration-fast) var(--ease-enter),
      border-color var(--duration-fast) var(--ease-enter),
      transform var(--duration-fast) var(--ease-enter);
  }

  .primary {
    background: var(--color-accent);
    border-color: var(--color-button-primary-line);
    color: var(--color-accent-text);
  }

  .danger {
    color: var(--color-danger);
    border-color: var(--color-danger-line);
  }

  .ghost {
    background: transparent;
    border-color: transparent;
  }

  .lime,
  .outline {
    font-size: var(--text-l);
    font-weight: var(--weight-strong);
  }

  .lime {
    background: var(--color-lime);
    border-color: var(--color-button-lime-line);
    color: var(--color-lime-text);
  }

  .outline {
    background: transparent;
    border: var(--line-chip) solid var(--color-band-line);
    color: var(--color-band-text);
  }

  :is(.lime, .outline):focus-visible {
    outline-color: var(--color-band-focus);
  }

  .s {
    height: var(--size-control-s);
    padding-inline: var(--space-3);
    font-size: var(--text-s);
  }

  .l {
    height: var(--size-control-l);
  }

  .icon {
    display: inline-grid;
    place-items: center;
    width: var(--size-control);
    padding: 0;
    flex: none;
  }

  button:disabled {
    opacity: var(--opacity-disabled);
    cursor: default;
  }

  @media (hover: hover) and (pointer: fine) {
    button:enabled:hover {
      background: var(--color-surface-hover);
    }
    button.primary:enabled:hover {
      background: var(--color-accent-hover);
      border-color: var(--color-button-primary-active-line);
    }
    button.danger:enabled:hover {
      background: var(--color-danger-hover);
    }
    button.lime:enabled:hover {
      background: var(--color-lime-hover);
      border-color: var(--color-button-lime-hover-line);
    }
    button.outline:enabled:hover {
      background: var(--color-band-hover);
    }
  }

  button:enabled:active {
    background: var(--color-surface-pressed);
  }
  button.primary:enabled:active {
    background: var(--color-accent-hover);
    border-color: var(--color-button-primary-active-line);
  }
  button.danger:enabled:active {
    background: var(--color-surface-pressed);
  }
  button.lime:enabled:active {
    background: var(--color-lime-pressed);
    border-color: var(--color-button-lime-pressed-line);
  }
  button.outline:enabled:active {
    background: var(--color-band-pressed);
  }

  @media (prefers-reduced-motion: no-preference) {
    button:enabled:active {
      transform: var(--press);
    }
  }
</style>
