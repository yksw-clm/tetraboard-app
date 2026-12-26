<script module lang="ts">
  export type AvatarWho = { type: "person"; id: string } | { type: "cpu" } | { type: "empty" };
</script>

<script lang="ts">
  import { avatarSource } from "../avatars";
  import type { Snippet } from "svelte";

  interface Props {
    who: AvatarWho;
    size?: number;
    host?: boolean;
    connection?: "online" | "offline";
    mark?: Snippet;
    self?: boolean;
  }

  let { who, size, host, connection, mark, self }: Props = $props();
</script>

<span
  class={["avatar", { sized: size !== undefined }]}
  style:width={size ? `${size}px` : undefined}
  style:height={size ? `${size}px` : undefined}
>
  {#if who.type === "person"}
    <img src={avatarSource(who.id)} alt="" />
  {:else if who.type === "cpu"}
    <svg class="cpu" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="8" width="12" height="9" rx="2.5" fill="currentColor" />
      <circle cx="9.6" cy="12.4" r="1.4" fill="var(--color-avatar-cpu-eye)" />
      <circle cx="14.4" cy="12.4" r="1.4" fill="var(--color-avatar-cpu-eye)" />
      <path d="M12 8V5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      <circle cx="12" cy="5" r="1.3" fill="currentColor" />
    </svg>
  {:else}
    <svg class="empty" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="9.5" r="4.1" fill="currentColor" />
      <path d="M3.6 24v-2a8.4 6.2 0 0 1 16.8 0v2Z" fill="currentColor" />
    </svg>
  {/if}

  {#if host}
    <svg class="host" width="18" height="18" viewBox="0 0 24 24" role="img" aria-label="ホスト">
      <path
        d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"
        fill="var(--color-crown)"
        stroke="var(--color-crown-line)"
        stroke-width="1.4"
        stroke-linejoin="round"
      />
    </svg>
  {/if}
  {#if connection}
    <span
      class={["presence", { self, offline: connection === "offline" }]}
      role="img"
      aria-label={connection === "online" ? "接続中" : "切断中"}
    ></span>
  {/if}
  {#if mark}<span class="mark">{@render mark()}</span>{/if}
</span>

<style>
  .avatar {
    position: relative;
    isolation: isolate;
    display: inline-grid;
    flex: none;
    width: 50px;
    height: 50px;
    margin: calc(var(--space-half) - var(--space-1) / 16);
    color: var(--color-avatar-glyph);
  }
  .sized {
    margin: var(--space-half);
  }
  img,
  .cpu,
  .empty {
    width: 100%;
    height: 100%;
    border-radius: var(--radius-full);
    background: var(--color-avatar);
  }
  .cpu {
    background: var(--color-avatar-cpu);
  }
  .empty {
    background: var(--color-avatar-empty);
  }
  .host {
    position: absolute;
    z-index: 2;
    left: 50%;
    top: 0;
    transform: translate(-50%, -50%);
  }
  .presence {
    position: absolute;
    z-index: 2;
    right: 0;
    bottom: 0;
    width: max(10px, 30%);
    height: max(10px, 30%);
    border: var(--line-strong) solid var(--color-presence-line);
    border-radius: var(--radius-full);
    background: var(--color-online);
    transform: translate(30%, 6%);
  }
  .presence.self {
    border-color: var(--color-presence-self-line);
  }
  .presence.offline {
    background: var(--color-offline);
  }
  .mark {
    position: absolute;
    z-index: 2;
    display: grid;
    left: 14.65%;
    bottom: 14.65%;
    transform: translate(-50%, 50%);
  }
  @media (1024px <= width < 1280px) {
    .avatar {
      width: 40px;
      height: 40px;
    }
  }
  @media (width < 1024px) {
    .avatar {
      width: 30px;
      height: 30px;
    }
  }
</style>
