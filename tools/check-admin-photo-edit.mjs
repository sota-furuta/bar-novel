// 管理画面（admin.html）の写真キャプション編集の DOM テスト:
// Playwright + Chromium (headless) で admin.html を実際に開き、写真一覧の
// 編集まわり（編集は1件だけ／Enter 保存／IME 変換確定 Enter では保存しない／
// 空キャプションのエラー／キャンセル）を操作して確認する。
//
// API はローカル配信サーバー側でスタブする（この VM では検証環境にも
// ADMIN_PASSWORD が無く、管理画面へ実際にログインして確認できないため）。
// スタブの挙動は functions/api/photos.js の契約に合わせる:
//   POST  /api/auth          → { ok: true }（パスワードは何でも通す）
//   GET   /api/photos        → { photos: [...] }（メモリ上の状態を返す）
//   PATCH /api/photos        → 空キャプションは 400 { ok:false, error:"caption_required" }、
//                              不明な id は 404 { ok:false, error:"not_found" }（どちらも
//                              実 API のステータスコードに合わせる）、それ以外は状態を
//                              更新して { ok:true }。呼び出しは記録する
//   GET   /api/photo/<id>    → 1x1 の PNG（img の src 用）
//   GET   /api/contact-count → { open: 0 }
//   その他の /api/*          → 404
//
// 導入手順と実行方法は smoke-browser.mjs と同じ（Playwright は
// ~/workspace/bar-novel-smoke-deps、Chromium 本体は ~/.cache/ms-playwright）。
//   node tools/check-admin-photo-edit.mjs
//
// 確認範囲（全8チェック）:
//   1. ログインするとメニュー画面が出る
//   2. 写真画面で写真がキャプション付きで並び、各行に「編集」ボタンがある
//   3. 「編集」でその行だけが入力欄（現在のキャプション入り）＋保存＋キャンセルに
//      なり、他の行は表示のまま。あわせて入力欄にフォーカスが移る
//   4. 未保存のまま別の行の「編集」を押しても、入力欄は常に1つだけ
//      （先の行は表示に戻り、未保存の入力は残らない）
//   5. IME 変換確定の Enter（isComposing=true）では保存されない
//      （PATCH が飛ばず、編集状態のまま）
//   6. 通常の Enter で保存される（PATCH の id・キャプション・パスワードが
//      入力と一致し、成功メッセージが出て一覧が表示状態に戻る）
//   7. 空のまま保存すると「キャプションを入力してください。」が出て編集状態のまま
//   8. 「キャンセル」で保存せず表示状態へ戻る（PATCH は増えない）
//
// 編集開始時のフォーカスはチェック3で主張する。かつて admin.html は
// input.focus() を一覧への挿入（appendChild）より前に呼んでいたため
// フォーカスが移らない欠陥があり、台帳の低提案の採用を受けて admin.html
// 側で挿入後に移した（検証ブランチ。本番への反映はユーザーの確認後）。
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VIEWPORT = { width: 480, height: 900 };
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

// Playwright はリポジトリ外の作業用パッケージから読む（smoke-browser.mjs と同じ）。
const require = createRequire(process.env.HOME + "/workspace/bar-novel-smoke-deps/package.json");
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  try {
    ({ chromium } = createRequire(join(process.cwd(), "package.json"))("playwright"));
  } catch {
    console.error("Playwright が見つかりません。導入手順は tools/smoke-browser.mjs の先頭コメントと tools/README.md の「実ブラウザのスモークテスト」を参照してください。");
    process.exit(1);
  }
}

const root = fileURLToPath(new URL("..", import.meta.url));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

// スタブ API の状態。PATCH の呼び出しはテスト側の判定用に記録する。
const state = {
  photos: [
    { id: "p1", caption: "一枚目の写真", createdAt: "2026-11-29T00:00:00.000Z" },
    { id: "p2", caption: "二枚目の写真", createdAt: "2026-11-29T00:00:00.000Z" },
  ],
  patchCalls: [],
};

function readBody(req) {
  return new Promise((resolveBody) => {
    let data = "";
    req.on("data", (chunk) => { data += chunk; });
    req.on("end", () => resolveBody(data));
  });
}

function serveLocal() {
  return new Promise((resolveServer) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://127.0.0.1");
        const json = (code, obj) => {
          res.writeHead(code, { "Content-Type": "application/json" });
          res.end(JSON.stringify(obj));
        };
        if (url.pathname === "/api/auth" && req.method === "POST") {
          json(200, { ok: true });
          return;
        }
        if (url.pathname === "/api/photos" && req.method === "GET") {
          json(200, { photos: state.photos });
          return;
        }
        if (url.pathname === "/api/photos" && req.method === "PATCH") {
          const body = JSON.parse((await readBody(req)) || "{}");
          state.patchCalls.push(body);
          const caption = String(body.caption ?? "").trim();
          if (!caption) {
            json(400, { ok: false, error: "caption_required" });
            return;
          }
          const target = state.photos.find((p) => p.id === body.id);
          if (!target) {
            json(404, { ok: false, error: "not_found" });
            return;
          }
          target.caption = caption.slice(0, 40);
          json(200, { ok: true });
          return;
        }
        if (url.pathname.startsWith("/api/photo/")) {
          res.writeHead(200, { "Content-Type": "image/png" });
          res.end(PNG_1PX);
          return;
        }
        if (url.pathname === "/api/contact-count") {
          json(200, { open: 0 });
          return;
        }
        if (url.pathname.startsWith("/api/")) {
          json(404, { ok: false, error: "not found" });
          return;
        }
        let path = decodeURIComponent(url.pathname);
        if (path === "/") path = "/index.html";
        if (path === "/admin") path = "/admin.html";
        const file = join(root, path);
        const rootPrefix = root.endsWith("/") ? root : root + "/";
        if (!existsSync(file) || !file.startsWith(rootPrefix)) {
          res.writeHead(404);
          res.end("not found");
          return;
        }
        const body = await readFile(file);
        res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
        res.end(body);
      } catch {
        res.writeHead(500);
        res.end("error");
      }
    });
    server.listen(0, "127.0.0.1", () => {
      resolveServer({ server, url: `http://127.0.0.1:${server.address().port}/` });
    });
  });
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${results.length}. ${name}`);
  } catch (err) {
    results.push({ name, ok: false, reason: err.message });
    console.log(`FAIL ${results.length}. ${name}: ${err.message}`);
  }
}
const assert = (cond, message) => {
  if (!cond) throw new Error(message);
};

async function main() {
  const { server, url } = await serveLocal();
  console.log(`対象URL: ${url}admin.html（API はスタブ）`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  page.on("pageerror", (err) => console.log(`(pageerror: ${err.message})`));

  const items = page.locator("#photoList .photo-item");
  const statusText = () => page.locator("#photoStatus").textContent();
  const inputCount = () => page.locator("#photoList input[type='text']").count();

  try {
    await page.goto(url + "admin.html", { waitUntil: "load", timeout: 30000 });

    await check("ログインするとメニュー画面が出る", async () => {
      await page.fill("#pw", "test-password");
      await page.click("#login");
      await page.waitForFunction(() => !document.getElementById("editor").hidden, null, { timeout: 5000 });
      assert(await page.locator("#menuView").isVisible(), "メニュー画面が表示されていません");
    });

    await check("写真画面で写真がキャプション付きで並び、各行に「編集」ボタンがある", async () => {
      await page.click('.menu-btn[data-view="viewPhotos"]');
      await page.waitForFunction(
        () => document.querySelectorAll("#photoList .photo-item").length === 2,
        null, { timeout: 5000 }
      );
      const first = await items.nth(0).locator("span").textContent();
      const second = await items.nth(1).locator("span").textContent();
      assert(first === "一枚目の写真", `1件目のキャプションが違います: ${first}`);
      assert(second === "二枚目の写真", `2件目のキャプションが違います: ${second}`);
      assert(await items.nth(0).getByRole("button", { name: "編集" }).count() === 1, "1件目に「編集」ボタンがありません");
      assert(await items.nth(1).getByRole("button", { name: "編集" }).count() === 1, "2件目に「編集」ボタンがありません");
    });

    await check("「編集」でその行だけが入力欄＋保存＋キャンセルになり、他の行は表示のまま・フォーカスが移る", async () => {
      await items.nth(0).getByRole("button", { name: "編集" }).click();
      await page.waitForFunction(
        () => document.querySelectorAll("#photoList input[type='text']").length === 1,
        null, { timeout: 5000 }
      );
      const input = items.nth(0).locator("input[type='text']");
      assert(await input.inputValue() === "一枚目の写真", "入力欄に現在のキャプションが入っていません");
      assert(await items.nth(0).getByRole("button", { name: "保存" }).count() === 1, "「保存」ボタンがありません");
      assert(await items.nth(0).getByRole("button", { name: "キャンセル" }).count() === 1, "「キャンセル」ボタンがありません");
      assert(await items.nth(1).getByRole("button", { name: "編集" }).count() === 1, "2件目が表示状態のままになっていません");
      await page.waitForFunction(
        () => document.activeElement === document.querySelector("#photoList input[type='text']"),
        null, { timeout: 5000 }
      );
    });

    await check("未保存のまま別の行の「編集」を押しても入力欄は常に1つだけ", async () => {
      await items.nth(0).locator("input[type='text']").fill("未保存の入力");
      await items.nth(1).getByRole("button", { name: "編集" }).click();
      await page.waitForFunction(
        () => {
          const inputs = document.querySelectorAll("#photoList input[type='text']");
          return inputs.length === 1 && inputs[0].value === "二枚目の写真";
        },
        null, { timeout: 5000 }
      );
      assert(await inputCount() === 1, "入力欄が1つではありません");
      const first = await items.nth(0).locator("span").textContent();
      assert(first === "一枚目の写真", `先の行が元の表示に戻っていません: ${first}`);
      assert(state.patchCalls.length === 0, "まだ保存していないのに PATCH が飛んでいます");
    });

    await check("IME 変換確定の Enter（isComposing=true）では保存されない", async () => {
      await page.evaluate(() => {
        const input = document.querySelector("#photoList input[type='text']");
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
      });
      await page.waitForTimeout(400);
      assert(state.patchCalls.length === 0, `変換確定 Enter で PATCH が ${state.patchCalls.length} 件飛びました`);
      assert(await inputCount() === 1, "変換確定 Enter で編集状態が閉じてしまいました");
    });

    await check("通常の Enter で保存される（PATCH の中身・成功表示・一覧の戻り）", async () => {
      const input = page.locator("#photoList input[type='text']");
      await input.fill("新しいキャプション");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => document.getElementById("photoStatus").textContent.includes("変更しました"),
        null, { timeout: 5000 }
      );
      assert(state.patchCalls.length === 1, `PATCH が ${state.patchCalls.length} 件です（1件のはず）`);
      const call = state.patchCalls[0];
      assert(call.id === "p2", `PATCH の id が違います: ${call.id}`);
      assert(call.caption === "新しいキャプション", `PATCH のキャプションが違います: ${call.caption}`);
      assert(call.password === "test-password", "PATCH のボディにログイン時のパスワードが含まれていません");
      assert(await inputCount() === 0, "保存後に編集状態のままになっています");
      const second = await items.nth(1).locator("span").textContent();
      assert(second === "新しいキャプション", `一覧の表示が新しいキャプションになっていません: ${second}`);
    });

    await check("空のまま保存するとエラー文が出て編集状態のまま", async () => {
      await items.nth(0).getByRole("button", { name: "編集" }).click();
      await page.waitForFunction(
        () => document.querySelectorAll("#photoList input[type='text']").length === 1,
        null, { timeout: 5000 }
      );
      await page.locator("#photoList input[type='text']").fill("");
      await items.nth(0).getByRole("button", { name: "保存" }).click();
      await page.waitForFunction(
        () => document.getElementById("photoStatus").textContent.includes("入力してください"),
        null, { timeout: 5000 }
      );
      assert((await statusText()).includes("キャプションを入力してください。"), "エラー文が想定と違います");
      assert(await inputCount() === 1, "エラー時に編集状態が閉じてしまいました");
    });

    await check("「キャンセル」で保存せず表示状態へ戻る", async () => {
      const before = state.patchCalls.length;
      await page.locator("#photoList input[type='text']").fill("キャンセルする入力");
      await items.nth(0).getByRole("button", { name: "キャンセル" }).click();
      await page.waitForFunction(
        () => document.querySelectorAll("#photoList input[type='text']").length === 0,
        null, { timeout: 5000 }
      );
      assert(state.patchCalls.length === before, "キャンセルしたのに PATCH が飛びました");
      const first = await items.nth(0).locator("span").textContent();
      assert(first === "一枚目の写真", `キャンセル後に元のキャプション表示に戻っていません: ${first}`);
    });
  } finally {
    await browser.close();
    server.close();
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} 合格`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
