<script lang="ts">
  import { onMount } from "svelte";
  import Button from "#lib/ui/Button.svelte";
  import Choice from "#lib/ui/Choice.svelte";
  import Dialog from "#lib/ui/Dialog.svelte";
  import Cards from "./Cards.svelte";
  import TextField from "#lib/ui/TextField.svelte";

  const modes = [
    { value: "singles", label: "シングルス" },
    { value: "doubles", label: "ダブルス" },
  ];
  const times = ["なし", "1分", "3分", "5分", "10分"].map((label) => ({ value: label, label }));
  const periods = ["なし", "10秒", "30秒"].map((label) => ({ value: label, label }));
  const levels = ["やさしい", "ふつう", "つよい"].map((label) => ({ value: label, label }));
  const nameHint = "20文字まで。一覧に出ます。";
  let sampleName = $state("ゲストの部屋");
  let invalidName = $state("ゲストの部屋");
  let level = $state("ふつう");
  let sampleTime = $state("5分");
  let roomName = $state("ゲストの部屋");
  let mode = $state("singles");
  let time = $state("5分");
  let period = $state("30秒");
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });

  let roomOpen = $state(false);
  let confirmOpen = $state(false);
</script>

<svelte:head>
  <title>部品 | TetraBoard</title>
</svelte:head>

<main>
  <h1>部品</h1>
  <h2>ボタン</h2>
  <div class="examples">
    <div class="panel examples">
      <Button variant="default">ふつう</Button>
      <Button variant="primary">主な操作</Button>
      <Button variant="danger">投了</Button>
      <Button variant="ghost">閉じる</Button>
      <Button variant="default" size="s">小</Button>
      <Button variant="primary" size="l">大</Button>
    </div>
    <div class="panel examples">
      <Button variant="default" disabled>押せない</Button>
      <Button variant="primary" disabled>押せない</Button>
      <Button
        variant="default"
        size="icon"
        aria-label="投了の確認を開く"
        disabled={!ready}
        onclick={() => (confirmOpen = true)}
      >
        <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
      </Button>
    </div>
    <div class="band examples">
      <Button variant="lime" size="l">CPU と練習</Button>
      <Button variant="outline" size="l" disabled={!ready} onclick={() => (roomOpen = true)}>
        ルームを作る
      </Button>
    </div>
  </div>

  <h2>入力と選択</h2>
  <div class="panel fields">
    <TextField label="ルーム名" bind:value={sampleName} hint={nameHint} />
    <Choice legend="CPU の強さ" options={levels} bind:value={level} look="segments" />
    <Choice legend="持ち時間" options={times} bind:value={sampleTime} look="pills" />
  </div>
  <div class="panel fields">
    <TextField
      label="使用できない名前"
      bind:value={invalidName}
      hint={nameHint}
      error="この名前は使用できません。別の名前を入力してください。"
    />
  </div>

  <h2>窓</h2>
  <div class="examples">
    <Button variant="default" disabled={!ready} onclick={() => (roomOpen = true)}>
      ルームを作る窓を開く
    </Button>
    <Button variant="danger" disabled={!ready} onclick={() => (confirmOpen = true)}>
      投了の確認
    </Button>
  </div>

  <Dialog label="ルームを作る" placement="sheet" bind:open={roomOpen}>
    <div class="room">
      <h2>ルームを作る</h2>
      <TextField
        label="ルーム名"
        bind:value={roomName}
        hint={`${nameHint}空にすると「ゲストの部屋」になります。`}
      />
      <Choice
        legend="モード"
        options={modes}
        bind:value={mode}
        look="segments"
        hint={
          mode === "singles" ? "4 人がそれぞれ 1 人で戦います。" : "2 人ずつのチームで戦います。"
        }
      />
      <Choice legend="持ち時間" options={times} bind:value={time} look="pills" />
      <Choice legend="秒読み" options={periods} bind:value={period} look="pills" />
    </div>
    {#snippet actions()}
      <Button variant="primary" size="l" onclick={() => (roomOpen = false)}>ルームを作る</Button>
      <Button variant="ghost" onclick={() => (roomOpen = false)}>閉じる</Button>
    {/snippet}
  </Dialog>
  <Dialog label="投了しますか？" placement="center" bind:open={confirmOpen}>
    <h2 class="confirm-title">投了しますか？</h2>
    <div class="confirm">
      <Button variant="default" onclick={() => (confirmOpen = false)}>戻る</Button>
      <Button variant="danger" onclick={() => (confirmOpen = false)}>投了する</Button>
    </div>
  </Dialog>
  <Cards />
</main>

<style>
  main {
    max-width: 1440px;
    margin: auto;
    padding: var(--space-5) var(--space-4) var(--space-8);
  }
  .examples {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--space-4);
  }
  .panel,
  .band {
    padding: var(--space-4);
    border-radius: var(--radius-panel);
  }
  .panel {
    background: var(--color-surface);
    box-shadow: var(--shadow-panel);
  }
  .band {
    background:
      radial-gradient(
          circle,
          var(--color-band-dot) calc(var(--line-chip) * 0.8),
          transparent calc(var(--line-chip) * 14 / 15)
        )
        0 0 / calc(var(--space-4) + var(--space-half)) calc(var(--space-4) + var(--space-half)),
      linear-gradient(160deg, var(--color-band), var(--color-band-end));
  }
  .fields {
    max-width: 346px;
    display: grid;
    gap: var(--space-3);
    margin-bottom: var(--space-2);
  }
  .dots {
    display: flex;
    gap: var(--space-1);
  }
  .dots i {
    width: var(--space-1);
    height: var(--space-1);
    border-radius: var(--radius-full);
    background: currentColor;
  }
  .room {
    display: grid;
    gap: var(--space-3);
  }
  h1 {
    font-size: var(--text-hero);
  }
  h2 {
    font-size: var(--text-dialog);
  }
  .room h2,
  .confirm {
    margin: 0;
  }
  .confirm-title {
    margin: 0 0 var(--space-4);
  }
  .confirm {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
</style>
