<script module lang="ts">
  import type { Snippet } from "svelte";

  export type Player =
    | {
        type: "person";
        name: string;
        avatar: string;
        host: boolean;
        connection: "online" | "offline";
      }
    | { type: "cpu"; name: string; level: string };

  export type Seat =
    | { type: "empty" }
    | { type: "waiting"; player: Player; self: boolean; ready: boolean; time: string | null }
    | {
        type: "playing";
        player: Player;
        turn: boolean;
        clock: { text: string; low: boolean } | null;
        mark?: Snippet;
      }
    | {
        type: "out";
        player: Player;
        reason: string;
        clock: { text: string } | null;
        mark?: Snippet;
      };
</script>

<script lang="ts">
  import Avatar from "./Avatar.svelte";
  import FitText from "./FitText.svelte";

  let { seat }: { seat: Seat } = $props();
  let player = $derived(seat.type === "empty" ? undefined : seat.player);
  let self = $derived(seat.type === "waiting" && seat.self);
  let ready = $derived(seat.type === "waiting" && seat.ready);
  let turn = $derived(seat.type === "playing" && seat.turn);
  let clock = $derived(
    seat.type === "waiting" ? seat.time : seat.type === "empty" ? null : seat.clock?.text,
  );
  let low = $derived(seat.type === "playing" && seat.clock?.low);
  let name = $derived(player?.name ?? "空き席");
  let nameId = $props.id();
</script>

<article
  class={{ card: true, self, ready, turn, out: seat.type === "out", empty: seat.type === "empty" }}
  aria-labelledby={nameId}
>
  <Avatar
    who={
      player?.type === "person"
        ? { type: "person", id: player.avatar }
        : { type: player?.type ?? "empty" }
    }
    host={player?.type === "person" && player.host}
    connection={player?.type === "person" ? player.connection : undefined}
    mark={seat.type === "playing" || seat.type === "out" ? seat.mark : undefined}
    {self}
  />
  <div class="info">
    <div class="name" id={nameId}>
      <FitText text={name} textClass="player-name-text" />
      {#if player?.type === "cpu"}<span class="level">{player.level}</span>{/if}
    </div>
    {#if turn || seat.type === "out" || clock}
      <div class="state">
        {#if turn}<span class="badge">手番</span>{/if}
        {#if seat.type === "out"}<span class="badge reason">{seat.reason}</span>{/if}
        {#if clock}
          <span class={{ clock: true, low }}>
            <FitText text={clock} />
          </span>
        {/if}
      </div>
    {/if}
  </div>

  {#if ready}
    <span class="ready-mark" role="img" aria-label="準備完了">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="m3.5 8 3 3 6-6"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
  {/if}
</article>

<style>
  .card {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    max-width: 218px;
    min-height: 62px;
    padding-inline: var(--space-1h) var(--space-3);
    border: var(--line-thin) solid var(--color-line);
    border-radius: var(--radius-panel);
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
  }
  .turn {
    border-color: var(--color-turn-line);
    box-shadow:
      0 0 0 var(--line-thin) var(--color-turn-line),
      var(--shadow-panel);
  }
  .self {
    background: var(--color-surface-self);
  }
  .empty {
    border-style: dashed;
    color: var(--color-text-muted);
  }
  .out {
    opacity: var(--opacity-out);
  }
  .info {
    flex: 1;
    min-width: 0;
  }
  .name,
  .state {
    display: flex;
    align-items: center;
    gap: var(--space-1h);
  }
  .name {
    min-height: 18px;
    font-size: var(--text-xl);
    line-height: 1.1;
  }
  .name :global(.player-name-text) {
    font-size: var(--text-l);
  }
  .ready .name {
    padding-inline-end: var(--space-1);
  }
  .level,
  .reason {
    padding-inline: var(--space-1);
    border-radius: var(--radius-chip);
    background: var(--color-tag);
    color: var(--color-badge-muted);
    font-size: var(--text-2xs);
    white-space: nowrap;
  }
  .level {
    font-weight: var(--weight-medium);
  }
  .badge {
    display: inline-flex;
    flex: none;
    align-items: center;
    height: 22px;
    padding-inline: var(--space-2);
    border-radius: var(--radius-chip);
    background: var(--color-accent-soft);
    color: var(--color-accent-soft-text);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    white-space: nowrap;
  }
  .badge.reason {
    padding-inline: var(--space-1);
    background: var(--color-tag);
    color: var(--color-badge-muted);
    font-size: var(--text-2xs);
  }
  .clock {
    flex: 1;
    min-width: 0;
    text-align: right;
    line-height: 1.15;
    font-size: var(--text-clock);
    font-variant-numeric: tabular-nums;
  }
  .clock.low {
    color: var(--color-clock-low);
  }
  .ready-mark {
    position: absolute;
    top: calc(-1 * var(--space-1h));
    right: calc(-1 * var(--space-1));
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border: var(--line-strong) solid var(--color-ready-line);
    border-radius: var(--radius-full);
    background: var(--color-accent);
    color: var(--color-ready-glyph);
    box-shadow: var(--shadow-panel);
  }
  .ready-mark svg {
    display: block;
  }

  @media (1024px <= width < 1280px) {
    .card {
      max-width: 184px;
    }
    .name :global(.player-name-text) {
      font-size: var(--text-m);
    }
    .clock {
      font-size: var(--text-section);
    }
  }

  @media (width < 1024px) {
    .card {
      max-width: none;
      min-height: 40px;
      gap: var(--space-1h);
      padding-inline: var(--space-1) var(--space-2);
    }
    .ready .name {
      padding-inline-end: var(--space-2);
    }
    .name :global(.player-name-text) {
      font-size: var(--text-xs);
    }
    .badge {
      height: 16px;
    }
    .clock {
      font-size: var(--text-card);
    }
  }
</style>
