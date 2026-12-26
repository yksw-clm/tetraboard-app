<script lang="ts">
  let { text, textClass }: { text: string; textClass?: string } = $props();
  let box: HTMLSpanElement;
  let content: HTMLSpanElement;

  function fit() {
    // 幅が広がったときに元の大きさまで戻せるよう、毎回 CSS の指定から測る。
    content.style.fontSize = "";
    content.style.whiteSpace = "";
    const available = box.getBoundingClientRect().width;
    if (!available) return;
    const initial = Number.parseFloat(getComputedStyle(content).fontSize);
    const minimum = Math.min(9, initial);
    let size = initial;
    while (content.getBoundingClientRect().width > available && size > minimum) {
      size = Math.max(minimum, size - 0.5);
      content.style.fontSize = `${size}px`;
    }
    if (content.getBoundingClientRect().width > available) {
      content.style.whiteSpace = "normal";
    }
  }

  $effect(() => {
    void text;
    fit();
  });

  $effect(() => {
    const observer = new ResizeObserver(fit);
    observer.observe(box, { box: "border-box" });
    if (box.parentElement) observer.observe(box.parentElement);
    // 幅が同じまま書体やメディアクエリの文字サイズが変わる場合にも測る。
    window.addEventListener("resize", fit);
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      document.fonts.removeEventListener("loadingdone", fit);
    };
  });
</script>

<span class="box" bind:this={box}>
  <span class={["content", textClass]} bind:this={content}>{text}</span>
</span>

<style>
  .box {
    display: block;
    min-width: 0;
  }

  .content {
    white-space: nowrap;
    overflow-wrap: anywhere;
    font-weight: var(--weight-strong);
  }
</style>
