import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
let server: ChildProcess | undefined;
let browser: Browser;
let keyboardPage: Page;
let url: string;

beforeAll(async () => {
  const entry = fileURLToPath(new URL("./ui.browser-server.mjs", import.meta.url));
  const processHandle = spawn(process.execPath, [entry], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  server = processHandle;
  const port = await new Promise<number>((resolve, reject) => {
    processHandle.once("error", reject);
    processHandle.once("exit", (code) =>
      reject(new Error(`開発サーバーが終了しました (${code})。`)),
    );
    processHandle.once("message", (message) => {
      if (typeof message === "number") resolve(message);
      else reject(new Error("開発サーバーからポートを受け取れませんでした。"));
    });
  });
  url = `http://127.0.0.1:${port}/parts`;
  browser = await chromium.launch({ channel: "chrome" });

  // 初回の変換と画面の起動は、キーボード操作の検査とは別に待つ。
  keyboardPage = await browser.newPage();
  await keyboardPage.goto(url, { timeout: 15_000 });
  await keyboardPage
    .getByRole("button", { name: "ルームを作る窓を開く", disabled: false })
    .waitFor({ timeout: 10_000 });
}, 30_000);

afterAll(async () => {
  await browser?.close();
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    const exit = once(server, "exit");
    server.kill();
    await exit;
  }
});

test("キーボードでルーム設定を編集し、Esc を続けて押しても元のボタンに戻る", async () => {
  const page = keyboardPage;
  page.setDefaultTimeout(4_000);
  try {
    const opener = page.getByRole("button", { name: "ルームを作る窓を開く" });
    const inputFocus = await page.evaluateHandle(() => {
      const events = { count: 0 };
      document.addEventListener("focusin", ({ target }) => {
        if (target instanceof HTMLInputElement && target.closest("dialog")) events.count++;
      });
      return events;
    });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "ルームを作る" });
    await dialog.waitFor();
    const name = dialog.getByRole("textbox", { name: "ルーム名" });
    expect(await dialog.evaluate((element) => element.matches(":focus"))).toBe(true);
    expect(await inputFocus.evaluate((events) => events.count)).toBe(0);
    await page.keyboard.press("Tab");
    expect(await name.evaluate((element) => element.matches(":focus"))).toBe(true);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("2");
    expect(await name.inputValue()).toBe("ゲストの部屋2");

    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowRight");
    const doubles = dialog.getByRole("radio", { name: "ダブルス" });
    expect(await doubles.isChecked()).toBe(true);
    expect(await doubles.evaluate((element) => element.matches(":focus"))).toBe(true);

    // 同じ選択状態の描画を比べて、キーボードフォーカスが見えることを確かめる。
    const mode = dialog.getByRole("group", { name: "モード" });
    const focused = await mode.screenshot({ animations: "disabled" });
    await doubles.blur();
    const blurred = await mode.screenshot({ animations: "disabled" });
    expect(focused.equals(blurred)).toBe(false);

    const reading = await dialog.ariaSnapshot();
    expect(reading).toContain('textbox "ルーム名"');
    expect(reading).toContain('group "モード"');
    expect(reading).toContain('radio "ダブルス" [checked]');
    expect(
      await name.evaluate((input) =>
        input.ariaDescribedByElements?.map((element) => element.textContent).join(" "),
      ),
    ).toContain("20文字まで。");

    const closes = await dialog.evaluateHandle((element) => {
      const events = { count: 0 };
      element.addEventListener("close", () => events.count++);
      return events;
    });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await expect.poll(() => closes.evaluate((events) => events.count)).toBe(1);
    expect(await opener.evaluate((element) => element === document.activeElement)).toBe(true);
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    expect(await name.inputValue()).toBe("ゲストの部屋2");
  } finally {
    await page.close();
  }
});

test("幅320pxのシートでは内容が長くても操作ボタンが見える", async () => {
  const page = await browser.newPage({
    viewport: { width: 320, height: 340 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(4_000);
  try {
    await page.goto(url);
    const opener = page.getByRole("button", { name: "ルームを作る窓を開く" });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "ルームを作る" });
    await dialog.waitFor();
    expect(await dialog.evaluate((element) => element.matches(":focus:not(:focus-visible)"))).toBe(
      true,
    );
    await page.keyboard.press("Tab");
    const name = dialog.getByRole("textbox", { name: "ルーム名" });
    expect(await name.evaluate((element) => element.matches(":focus"))).toBe(true);
    const bounds = await dialog.boundingBox();
    const action = await dialog.getByRole("button", { name: "閉じる" }).boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect(bounds && bounds.y + bounds.height).toBe(340);
    expect(action && action.y + action.height).toBeLessThanOrEqual(340);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await dialog.getByRole("radio", { name: "30秒" }).scrollIntoViewIfNeeded();
    expect(await dialog.getByRole("button", { name: "閉じる" }).boundingBox()).toEqual(action);
    await dialog.getByRole("button", { name: "閉じる" }).click();
    await dialog.waitFor({ state: "hidden" });
    expect(await opener.evaluate((element) => element.matches(":focus"))).toBe(true);
  } finally {
    await page.close();
  }
});

test("動きを減らす設定では窓がアニメーションを待たずに開閉する", async () => {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(4_000);
  try {
    await page.goto(url);
    const opener = page.getByRole("button", { name: "投了の確認", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "投了しますか？" });
    expect(
      await dialog.evaluate((element) =>
        element
          .getAnimations()
          .every((animation) => animation.effect?.getComputedTiming().endTime === 0),
      ),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    expect(await opener.evaluate((element) => element === document.activeElement)).toBe(true);
  } finally {
    await page.close();
  }
});

test.each([
  { action: "Escape", clicks: 0 },
  { action: "Enter", clicks: 1 },
])("$action で閉じ始めた窓のボタンを Enter で押せない", async ({ action, clicks }) => {
  const page = await browser.newPage();
  page.setDefaultTimeout(4_000);
  try {
    await page.goto(url);
    const opener = page.getByRole("button", { name: "投了の確認", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "投了しますか？" });
    const resign = dialog.getByRole("button", { name: "投了する" });
    const activations = await resign.evaluateHandle((element) => {
      const events = { count: 0 };
      element.addEventListener("click", () => events.count++);
      return events;
    });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await resign.evaluate((element) => element.matches(":focus"))).toBe(true);

    const closing = await dialog.evaluateHandle(async (element: HTMLDialogElement) => {
      await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
      const state: { paused: Animation[] } = { paused: [] };
      element.addEventListener("animationstart", (event) => {
        if (event.target !== element || event.pseudoElement) return;
        state.paused = element.getAnimations();
        for (const animation of state.paused) animation.pause();
      });
      return state;
    });

    // アニメーションを止めている間は、安全期限でも窓が閉じないようにする。
    const deadlines = await page.evaluateHandle(() => {
      const calls = { count: 0 };
      AbortSignal.timeout = () => {
        calls.count++;
        return new AbortController().signal;
      };
      return calls;
    });
    await page.keyboard.press(action);
    await expect.poll(() => closing.evaluate(({ paused }) => paused.length)).toBeGreaterThan(0);
    expect(await deadlines.evaluate(({ count }) => count)).toBeGreaterThan(0);
    expect(await dialog.evaluate((element: HTMLDialogElement) => element.open)).toBe(true);
    await page.keyboard.press("Enter");
    expect(await dialog.evaluate((element: HTMLDialogElement) => element.open)).toBe(true);
    await closing.evaluate(({ paused }) => {
      for (const animation of paused) animation.play();
    });
    await dialog.waitFor({ state: "hidden" });
    expect(await activations.evaluate((events) => events.count)).toBe(clicks);
    expect(await opener.evaluate((element) => element.matches(":focus"))).toBe(true);
  } finally {
    await page.close();
  }
});

test("幅の狭い2人用と四人用のカードでも名前と石数が収まり、広げると文字が戻る", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  try {
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    const names = [
      "月曜日の夜の将棋部長",
      "WWWMMMWWWM",
      "ねこ🐱と🎲ゲーム部屋",
      "👨‍👩‍👧‍👦🏳️‍🌈🎲🐱🐶🦊🐻🐼🐨🐯",
    ];
    for (const width of [1366, 1100, 390, 360]) {
      await page.setViewportSize({ width, height: 740 });
      const readyCard = page
        .getByRole("region", { name: "カードの状態", exact: true })
        .getByRole("figure", { name: "準備完了・自分" });
      const badge = readyCard.getByRole("img", { name: "準備完了", exact: true });
      await expect
        .poll(() =>
          badge.evaluate((element) => {
            const name = element.closest("article")?.ariaLabelledByElements?.[0];
            const text = name && document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode();
            if (!text) throw new Error("カードの名前が見つかりません。");
            const range = document.createRange();
            range.selectNodeContents(text);
            return element.getBoundingClientRect().left - range.getBoundingClientRect().right;
          }),
        )
        .toBeGreaterThan(0);
      for (const [region, count] of [
        ["2人用", 2],
        ["四人用", 4],
      ] as const) {
        const group = page.getByRole("region", { name: region, exact: true });
        for (const name of names.slice(0, count)) {
          const card = group.getByRole("article", { name, exact: true });
          const label = await card.getAttribute("aria-labelledby");
          const mark = card.getByRole("img", { name: /[黒白赤青] \d{2} 石/ });
          await expect
            .poll(() =>
              mark.evaluate((stone, id) => {
                const nameElement = document.getElementById(id ?? "");
                const cardElement = stone.closest("article");
                const clock = cardElement
                  ? [...cardElement.querySelectorAll("span")].findLast(
                      (element) => element.textContent === "04:58",
                    )
                  : undefined;
                if (!nameElement || !cardElement || !clock?.parentElement) return false;

                const nameRange = document.createRange();
                const nameText = document
                  .createTreeWalker(nameElement, NodeFilter.SHOW_TEXT)
                  .nextNode();
                if (!nameText) return false;
                nameRange.selectNodeContents(nameText);
                const clockRange = document.createRange();
                if (!clock.firstChild) return false;
                clockRange.selectNodeContents(clock.firstChild);
                const countRange = document.createRange();
                countRange.selectNodeContents(stone);
                const frame = cardElement.getBoundingClientRect();
                const markBounds = stone.getBoundingClientRect();
                const countBounds = countRange.getBoundingClientRect();
                const clockBounds = clockRange.getBoundingClientRect();
                const nameRects = [...nameRange.getClientRects()].filter((rect) => rect.width > 0);
                return {
                  markInCard:
                    markBounds.left >= frame.left &&
                    markBounds.right <= frame.right &&
                    markBounds.top >= frame.top &&
                    markBounds.bottom <= frame.bottom,
                  countInMark:
                    countBounds.left >= markBounds.left &&
                    countBounds.right <= markBounds.right &&
                    countBounds.top >= markBounds.top &&
                    countBounds.bottom <= markBounds.bottom,
                  markClearOfClock: clockBounds.left >= markBounds.right,
                  nameAboveClock:
                    nameElement.getBoundingClientRect().bottom <=
                    clock.parentElement.getBoundingClientRect().top,
                  nameClear:
                    nameRects.length > 0 &&
                    nameRects.every(
                      (rect) =>
                        rect.left >= markBounds.right &&
                        rect.right <= frame.right &&
                        rect.bottom <= frame.bottom,
                    ),
                };
              }, label),
            )
            .toEqual({
              markInCard: true,
              countInMark: true,
              markClearOfClock: true,
              nameAboveClock: true,
              nameClear: true,
            });
        }
      }
    }
    const four = page.getByRole("region", { name: "四人用", exact: true });
    const longName = four.getByText("月曜日の夜の将棋部長", { exact: true });
    const size = () =>
      longName.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    const original = await size();
    // 端末の書体が細くても、表示サイズの復元を試すために名前を縮める。
    await page.setViewportSize({ width: 220, height: 740 });
    await expect.poll(size).toBeLessThan(original);
    await page.setViewportSize({ width: 360, height: 740 });
    await expect.poll(size).toBe(original);
  } finally {
    await page.close();
  }
});

test("カードの状態が読み上げられ、カードと知らせの高さは状態で変わらない", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(url);
    const gallery = page.getByRole("region", { name: "カードの状態", exact: true });
    for (const [label, announcement] of [
      ["手番", "手番"],
      ["切断中", 'img "切断中"'],
      ["投了", "投了"],
      ["準備完了・自分", 'img "準備完了"'],
      ["空席", 'article "空き席"'],
      ["ホスト", 'img "ホスト"'],
      ["ふつう", 'img "黒 12 石"'],
      ["CPU", 'article "CPU'],
    ] as const) {
      const card = gallery.getByRole("figure", { name: label, exact: true }).getByRole("article");
      expect(await card.count()).toBe(1);
      expect(await card.ariaSnapshot()).toMatch(announcement);
    }
    const cards = gallery.getByRole("article");
    const heights = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().height),
    );
    expect(heights).toHaveLength(9);
    expect(new Set(heights).size).toBe(1);
    const notices = page.getByRole("region", { name: "対局の知らせ" }).getByRole("status");
    expect(await notices.allTextContents()).toEqual([
      "自分の番です。置ける場所は 11 か所です",
      "空き席に友達か CPU が入ると始められます",
      "つなぎ直しています…",
    ]);
    const noticeHeights = await notices.evaluateAll((elements) =>
      elements.map((element) => element.parentElement?.getBoundingClientRect().height),
    );
    expect(new Set(noticeHeights).size).toBe(1);
  } finally {
    await page.close();
  }
});
