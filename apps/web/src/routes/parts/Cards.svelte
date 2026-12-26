<script lang="ts">
  import { formatPlayerClock } from "#lib/player-clock.ts";
  import Avatar from "#lib/ui/Avatar.svelte";
  import Button from "#lib/ui/Button.svelte";
  import FitText from "#lib/ui/FitText.svelte";
  import PlayerCard, { type Player, type Seat } from "#lib/ui/PlayerCard.svelte";
  import StatusBar from "#lib/ui/StatusBar.svelte";

  const guest = {
    type: "person",
    name: "月曜日の夜の将棋部長",
    avatar: "coral-stone",
    host: false,
    connection: "online",
  } as const;
  const cpu: Player = { type: "cpu", name: "CPU", level: "やさしい" };
  const names = [
    "月曜日の夜の将棋部長",
    "WWWMMMWWWM",
    "ねこ🐱と🎲ゲーム部屋",
    "👨‍👩‍👧‍👦🏳️‍🌈🎲🐱🐶🦊🐻🐼🐨🐯",
  ];

  // 盤のテーマを作るまでは、一覧に渡す見本の駒だけがこの配色を使う。
  const stones = {
    黒: { fill: "#222624" },
    白: { fill: "#fbfbf7", edge: "#a9ada6" },
    赤: { fill: "#e25248" },
    青: { fill: "#2f6fd6" },
  } as const;
  type Stone = keyof typeof stones;
  const colors: Stone[] = ["黒", "白", "赤", "青"];
  const icons = ["coral-stone", "white-stone", "green-disc", "shogi-confident"];

  const clock = formatPlayerClock(298_000, "main");
  const playing: Seat = { type: "playing", player: guest, turn: false, clock, mark: black };
  const samples: { label: string; seat: Seat }[] = [
    { label: "ふつう", seat: playing },
    { label: "手番", seat: { ...playing, turn: true } },
    {
      label: "残り時間わずか",
      seat: { ...playing, turn: true, clock: formatPlayerClock(28_000, "main") },
    },
    { label: "切断中", seat: { ...playing, player: { ...guest, connection: "offline" } } },
    { label: "ホスト", seat: { ...playing, player: { ...guest, host: true } } },
    {
      label: "準備完了・自分",
      seat: {
        type: "waiting",
        player: guest,
        self: true,
        ready: true,
        time: formatPlayerClock(300_000, "main").text,
      },
    },
    { label: "投了", seat: { type: "out", player: guest, reason: "投了", clock, mark: black } },
    { label: "CPU", seat: { ...playing, player: cpu } },
    { label: "空席", seat: { type: "empty" } },
  ];

  const results: {
    name: string;
    avatar: string;
    mark: Stone;
    stat?: string;
    host?: boolean;
    self?: boolean;
    end: string;
  }[] = [
    { name: names[2], avatar: "shogi-confident", mark: "黒", stat: "9 石", end: "勝ち" },
    { name: "ソラ", avatar: "white-stone", mark: "青", end: "投了" },
    { name: names[1], avatar: "black-stone", mark: "赤", end: "投了" },
    { name: names[0], avatar: "green-disc", mark: "白", host: true, self: true, end: "投了" },
  ];
</script>

{#snippet stone(color: Stone, count?: number)}
  <span
    class={{ stone: true, light: color === "白", result: count === undefined }}
    role="img"
    aria-label={count === undefined ? color : `${color} ${count} 石`}
    style:background-color={stones[color].fill}
    style:border-color={color === "白" ? stones[color].edge : undefined}
  >
    {count ?? ""}
  </span>
{/snippet}

{#snippet black()}{@render stone("黒", 12)}{/snippet}

<section class="catalog" aria-labelledby="cards-title">
  <h2 id="cards-title">プレイヤーカード</h2>

  <section aria-labelledby="two-cards">
    <h3 id="two-cards">2人用</h3>
    <div class="two">
      {#each names.slice(0, 2) as name, index (name)}
        {#snippet mark()}{@render stone(index % 2 === 0 ? "黒" : "白", 12 + index)}{/snippet}
        <PlayerCard
          seat={{
            type: "playing",
            player: { ...guest, name, avatar: icons[index] },
            turn: index === 0,
            clock,
            mark,
          }}
        />
      {/each}
    </div>
  </section>

  <section aria-labelledby="four-cards">
    <h3 id="four-cards">四人用</h3>
    <div class="grid">
      {#each names as name, index (name)}
        {#snippet mark()}{@render stone(colors[index], 21 + index)}{/snippet}
        <PlayerCard
          seat={{
            type: "playing",
            player: { ...guest, name, avatar: icons[index] },
            turn: index === 0,
            clock,
            mark,
          }}
        />
      {/each}
    </div>
  </section>

  <section aria-labelledby="card-states">
    <h3 id="card-states">カードの状態</h3>
    <div class="grid">
      {#each samples as { label, seat } (label)}
        <figure>
          <PlayerCard {seat} />
          <figcaption>{label}</figcaption>
        </figure>
      {/each}
    </div>
  </section>

  <section aria-labelledby="results-title">
    <h3 id="results-title">結果の一覧</h3>
    <ol>
      {#each results as result, index (result.name)}
        <li class={{ self: result.self }}>
          <b class={{ first: index === 0 }}>{index + 1}</b>
          <span class="result-avatar">
            <Avatar who={{ type: "person", id: result.avatar }} size={28} host={result.host}>
              {#snippet mark()}{@render stone(result.mark)}{/snippet}
            </Avatar>
          </span>
          <FitText text={result.name} />
          {#if result.stat}<strong>{result.stat}</strong>{/if}
          <span class="outcome">{result.end}</span>
        </li>
      {/each}
    </ol>
  </section>

  <section aria-labelledby="statuses-title" class="statuses">
    <h3 id="statuses-title">対局の知らせ</h3>
    <StatusBar tone="active" text="自分の番です。置ける場所は 11 か所です">
      {#snippet action()}<Button variant="danger">投了</Button>{/snippet}
    </StatusBar>
    <StatusBar tone="waiting" text="空き席に友達か CPU が入ると始められます">
      {#snippet action()}<Button variant="primary">準備完了</Button>{/snippet}
    </StatusBar>
    <StatusBar tone="waiting" text="つなぎ直しています…" />
  </section>
</section>

<style>
  h2 {
    font-size: var(--text-dialog);
  }
  h3 {
    font-size: var(--text-xl);
  }
  .grid,
  .two {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 218px));
    gap: var(--space-3);
  }
  figure {
    min-width: 0;
    margin: 0;
  }
  figcaption {
    margin-top: var(--space-1);
    color: var(--color-text-muted);
    font-size: var(--text-xs);
  }
  .stone {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: var(--radius-full);
    color: var(--color-mark-text);
    box-shadow: 0 0 0 var(--line-thin) var(--color-mark-line);
    font-size: var(--text-2xs);
    font-weight: var(--weight-strong);
    font-variant-numeric: tabular-nums;
    letter-spacing: var(--tracking-mark);
    line-height: 1;
  }
  .light {
    border: var(--line-thin) solid;
    box-shadow: none;
    color: var(--color-mark-light-text);
  }
  .stone.result {
    width: 16px;
    height: 16px;
  }
  ol {
    display: grid;
    grid-template-columns: max-content max-content minmax(0, 1fr) repeat(2, max-content);
    max-width: 346px;
    margin: 0;
    padding: 0;
    border-radius: var(--radius-panel);
    background: var(--color-surface-hover);
    list-style: none;
  }
  li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: center;
    height: 44px;
    padding-inline: var(--space-3);
    border-bottom: var(--line-thin) solid var(--color-line);
    font-size: var(--text-l);
  }
  li:last-child {
    border: 0;
  }
  li.self {
    background: var(--color-surface-self);
  }
  li:last-child {
    border-radius: 0 0 var(--radius-panel) var(--radius-panel);
  }
  b {
    font-size: var(--text-xl);
    min-width: 16px;
    margin-right: var(--space-2h);
    color: var(--color-text-muted);
  }
  .first {
    color: var(--color-win-text);
  }
  .result-avatar {
    display: flex;
    padding-right: var(--space-1);
  }
  strong,
  .outcome {
    padding-left: var(--space-2h);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  strong {
    font-size: var(--text-xl);
    grid-column: 4;
  }
  .outcome {
    grid-column: 5;
    color: var(--color-text-muted);
    font-size: var(--text-s);
  }
  .statuses {
    display: grid;
    max-width: 582px;
    gap: var(--space-2);
  }
  @media (1024px <= width < 1280px) {
    .grid,
    .two {
      grid-template-columns: repeat(4, minmax(0, 184px));
    }
    .stone {
      width: 18px;
      height: 18px;
      font-size: var(--text-mark-compact);
    }
  }
  @media (width < 1024px) {
    ol {
      max-width: calc(100vw - var(--space-8));
    }
    .catalog {
      margin-inline: calc(-1 * var(--space-2h));
    }
    .grid,
    .two {
      gap: var(--space-1);
    }
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-2) var(--space-1);
    }
    .two {
      grid-template-columns: minmax(0, 1fr);
    }
    .stone {
      width: 16px;
      height: 16px;
      font-size: var(--text-mark-compact);
      letter-spacing: var(--tracking-mark-compact);
    }
  }
</style>
