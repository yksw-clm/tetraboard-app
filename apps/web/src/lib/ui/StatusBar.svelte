<script lang="ts">
  import type { Snippet } from "svelte";
  let { text, tone, action }: { text: string; tone: "active" | "waiting"; action?: Snippet } =
    $props();
</script>

<div class={{ bar: true, waiting: tone === "waiting", "has-action": !!action }}>
  <p role="status">
    {#if tone === "waiting"}
      {#each text.split(/(?<=、)/) as part}<span>{part}</span>{/each}
    {:else}
      {text}
    {/if}
  </p>
  {@render action?.()}
</div>

<style>
  .bar {
    display: flex;
    align-items: center;
    height: 48px;
    gap: var(--space-2h);
    padding: 0 var(--space-2) 0 var(--space-5);
    border: var(--line-thin) solid var(--color-line);
    border-radius: var(--radius-panel);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
  }
  p {
    flex: 1;
    min-width: 0;
    margin: 0;
    max-height: 100%;
    overflow: hidden;
    color: var(--color-status-active);
    font-weight: var(--weight-strong);
  }
  .waiting p {
    color: var(--color-text-muted);
    font-size: var(--text-s);
    font-weight: var(--weight-normal);
  }
  .waiting span {
    display: inline-block;
  }
  @media (width < 1024px) {
    .bar {
      height: 52px;
      padding: 0 var(--space-2h) 0 var(--space-3);
      border-radius: 0;
    }
    p {
      font-size: var(--text-m);
      line-height: 1.4;
    }
    .waiting {
      padding-inline: var(--space-2h);
    }
    .waiting p {
      text-align: center;
    }
    .waiting.has-action {
      gap: var(--space-2);
      padding: 0 var(--space-1) 0 var(--space-3);
    }
    .waiting.has-action p {
      text-align: start;
    }
    .waiting.has-action :global(button) {
      height: 44px;
      font-size: var(--text-l);
      font-weight: var(--weight-strong);
    }
  }
</style>
