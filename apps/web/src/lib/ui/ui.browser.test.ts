import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
let server: ChildProcess | undefined;
let browser: Browser;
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
  const page = await browser.newPage();
  page.setDefaultTimeout(4_000);
  try {
    await page.goto(url);
    const opener = page.getByRole("button", { name: "ルームを作る窓を開く" });
    await expect.poll(() => opener.isEnabled()).toBe(true);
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

    await page.keyboard.press(action);
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "hidden" });
    expect(await activations.evaluate((events) => events.count)).toBe(clicks);
    expect(await opener.evaluate((element) => element.matches(":focus"))).toBe(true);
  } finally {
    await page.close();
  }
});
