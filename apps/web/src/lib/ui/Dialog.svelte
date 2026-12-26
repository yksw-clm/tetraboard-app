<script lang="ts">
  import { tick, type Snippet } from "svelte";

  interface Props {
    open: boolean;
    label: string;
    placement: "center" | "sheet";
    children: Snippet;
    actions?: Snippet;
  }

  let { open = $bindable(), label, placement, children, actions }: Props = $props();
  let dialog: HTMLDialogElement;
  let body: HTMLDivElement;
  let footer = $state<HTMLDivElement>();
  let closing = $state(false);

  $effect(() => {
    if (open) {
      closing = false;
      if (!dialog.open) show();
    } else if (dialog.open) {
      let current = true;
      void finishClose(() => current);
      return () => {
        current = false;
      };
    }
  });

  function show() {
    // Chrome では dialog の autofocus だけでは子要素への初期フォーカスを防げない。
    // 開く間だけ子要素を候補から外し、最初の Tab で操作できるようすぐに戻す。
    body.inert = true;
    if (footer) footer.inert = true;
    try {
      dialog.showModal();
    } finally {
      body.inert = false;
      if (footer) footer.inert = false;
    }
  }

  async function finishClose(isCurrent: () => boolean) {
    closing = true;
    // close() は要素と ::backdrop を隠すため、退場の動きが終わるまで待つ。
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await tick();
      if (!isCurrent() || open) return;
      await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
    }
    if (!isCurrent() || open) return;
    dialog.close();
    closing = false;
  }

  function cancel(event: Event) {
    event.preventDefault();
    open = false;
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={label}
  class={{ sheet: placement === "sheet", closing }}
  oncancel={cancel}
>
  <div class="body" bind:this={body}>
    {@render children()}
  </div>
  {#if actions}
    <div class="actions" bind:this={footer}>{@render actions()}</div>
  {/if}
</dialog>

<style>
  dialog {
    position: fixed;
    inset: 0;
    margin: auto;
    width: min(calc(100% - var(--space-4)), 380px);
    max-width: calc(100% - 2em - 6px);
    max-height: calc(100% - 2em - 6px);
    padding: 0;
    border: var(--line-thin) solid var(--color-line);
    border-radius: var(--radius-panel);
    background: var(--color-surface);
    color: var(--color-text);
    box-shadow: var(--shadow-overlay);
    overflow: hidden;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
    animation: pop-in var(--duration-slow) var(--ease-enter);
  }
  dialog::backdrop {
    background: var(--color-scrim);
    animation: fade-in var(--duration-slow) var(--ease-enter);
  }
  /* 名前を変えて、入場の途中でも退場のアニメーションを始める。 */
  dialog.closing {
    animation: pop-out var(--duration-slow-exit) var(--ease-exit) reverse forwards;
  }
  dialog.closing::backdrop {
    animation: fade-out var(--duration-slow-exit) var(--ease-exit) reverse forwards;
  }
  .body {
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: var(--space-4);
  }
  .actions {
    flex: none;
    display: grid;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4) var(--space-4);
    border-top: var(--line-thin) solid var(--color-line);
  }
  .sheet .body {
    padding: var(--space-8) var(--space-8) var(--space-3);
  }

  .sheet .actions {
    padding-inline: var(--space-8);
    padding-bottom: var(--space-8);
  }

  @media (width <= 1023px) {
    dialog.sheet {
      inset: auto 0 0;
      width: 100%;
      max-width: 100%;
      max-height: 100%;
      border: 0;
      border-radius: var(--radius-panel) var(--radius-panel) 0 0;
      box-shadow: var(--shadow-sheet);
      animation-name: rise-in;
    }
    dialog.sheet.closing {
      animation-name: rise-out;
    }
    .sheet .body {
      padding-top: calc(var(--space-4) + var(--space-half));
    }
    .sheet .actions {
      padding-bottom: var(--space-6);
    }
  }
  @keyframes fade-in {
    from {
      opacity: 0;
    }
  }
  @keyframes fade-out {
    from {
      opacity: 0;
    }
  }
  @keyframes pop-in {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }
  @keyframes pop-out {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }
  @keyframes rise-in {
    from {
      transform: translateY(100%);
    }
  }
  @keyframes rise-out {
    from {
      transform: translateY(100%);
    }
  }
</style>
