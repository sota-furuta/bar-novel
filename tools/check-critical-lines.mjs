// 巻き戻しの自動検知（BAR NOVEL ホームページ）
//
// 並行作業の push が古いスナップショットを基にしていると、別の作業で
// 入れたはずの行が丸ごと消える「巻き戻し」が起きる。実際に、
// chip 編集ガイド行は並行 push で2回消え、初期ハイライトの
// スクロール完了待ちの仕組みも1回消えた。いずれも人の差分確認でしか
// 気づけなかった（2026-11-18〜19）。
// このスクリプトは「消えてはいけない行」の存続を grep 相当の
// 部分文字列チェックで機械的に確認し、巻き戻しを push 直後／
// 本番反映前に検知できるようにするもの
// （2026-11-19、改善提案台帳の採用を受けて追加）。
//
// 実行するタイミング:
// - verification ブランチへ push した後（push した本人の作業フォルダ
//   ではなく、リモートの最新を新しく取得したフォルダで実行する。
//   手元の古いフォルダで実行すると巻き戻しを見逃す）
// - 本番（main）へ反映する前（反映候補である verification の最新取得で
//   実行し、全合格を昇格の条件にする）
// - 本番へ反映した後にも確認したい場合は、下の --for-main の使い方で
//   実行する（任意。台帳に「本番反映済み」と記録する前の確認用）。
//
// 実行方法:
//   node tools/check-critical-lines.mjs
// 全項目が残っていれば終了コード 0、1件でも欠けていれば
// （または禁止パターンが残っていれば）終了コード 1 で終了する。
//
// 本番（main）で実行する場合の注意:
// - tools/ は verification 専用で main へは昇格しないため、main の
//   取得フォルダにはこのスクリプト自体がない。検証側からこのファイル
//   だけを main 取得フォルダの tools/ へ一時コピーして、
//     node tools/check-critical-lines.mjs --for-main
//   で実行すること。--for-main ではファイル存在チェック
//   （CRITICAL_FILES）を対象外（SKIP 表示）にする。
// - --for-main でも、まだ main へ昇格していない機能の項目は FAIL に
//   なる。それは巻き戻しではなく「未反映」を示すものなので、
//   昇格済みの機能の項目だけを合否の対象として読むこと。
//
// 項目の追加の仕方:
// - 「消えたら巻き戻し／退行と分かる行」が増えたら、CRITICAL に
//   1件足す。pattern は行全体ではなく、文言変更に強く巻き戻しには
//   弱くならない程度の短い部分文字列にする（関数名・定数名・
//   見出し文言など、その機能の目印になるもの）。
// - 同じ文が複数か所にあり片方の欠落も検知したい項目は、minCount に
//   出現回数の下限を指定する。コメント等にも同じ表記が現れて
//   データ／本体と区別できない場合は、本体側にしか現れない形まで
//   pattern を延ばす（例：chip データは cat との組み合わせで見る）。
// - 逆に「戻ってきたら退行と分かる旧形」は FORBIDDEN に足す
//   （例：初期ハイライトの 60ms 固定待ち）。空白などの表記ゆれが
//   ありうる場合は patternRegex で指定する。
// - 機能自体を意図的に廃止したときは、理由を台帳等に残したうえで
//   対応する項目をこのリストからも外す（残したままだと正当な
//   変更が毎回失敗扱いになる）。
// - tools/ に新しい .mjs スクリプトを足したら、CRITICAL_FILES にも
//   必ず1件足す。下の「CRITICAL_FILES と tools/*.mjs の件数・集合の
//   一致」チェックが、実ファイルと CRITICAL_FILES の対応を機械的に
//   確認する。追加漏れがあると実行時に FAIL になる（2026-11-26、
//   改善提案台帳の採用を受けて追加。発端は「新スクリプトは README
//   には載ったが CRITICAL_FILES だけ追随が遅れた」追随漏れ）。
//   あわせて tools/README.md の一覧表にも1行足すこと。下の
//   「README 一覧表と tools/*.mjs の一致」チェックが、表の載せ漏れ・
//   消し忘れも機械的に確認する（2026-11-29、改善提案台帳の採用を
//   受けて追加）。

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// 消えてはいけない行（file はリポジトリルートからの相対パス、
// pattern はそのファイルに含まれているはずの部分文字列）
const CRITICAL = [
  {
    file: "script.js",
    pattern: "chip は目次チップの短縮表示名",
    label: "chip 編集ガイド行（DRINK_LISTS のコメント）",
    reason: "並行 push で2回消えた当事者。カテゴリ追加・改名時の chip 付け忘れ防止の案内",
  },
  {
    file: "script.js",
    // 編集ガイドのコメントにも具体例として同じ chip 表記が併記されて
    // いるため、データ行にしか現れない形（cat との組み合わせ）で見る。
    // コメント側は「→ chip:」の形で、こちらには一致しない
    pattern: 'cat: "Canadian and Irish", chip: "Canadian/Irish"',
    label: "ウイスキーの chip 短縮表示データ",
    reason: "目次ラベル追加の push で巻き戻し、復旧した実データ",
  },
  {
    file: "script.js",
    pattern: "group.chip ||",
    label: "chip を使う目次チップの表示ロジック",
    reason: "chip データがあっても、この分岐が消えると短縮表示が効かなくなる",
  },
  {
    file: "script.js",
    pattern: 'if (group.chip) b.setAttribute("aria-label", group.cat);',
    label: "chip があるカテゴリの aria-label（正式名称の読み上げ）",
    reason: "表示ロジックと同一ハンクで入った行。単独で消えると読み上げだけが静かに退行する",
  },
  {
    file: "script.js",
    // デフォルト遅延（250）まで含めると、正当なチューニングでも
    // 失敗扱いになるため、定義の存在だけを見る
    pattern: "const onScrollSettled =",
    label: "共通ヘルパー onScrollSettled の定義",
    reason: "固定解除と初期ハイライトの「スクロールが止まったら実行」を一元化した受け口",
  },
  {
    file: "script.js",
    pattern: "pendingInitial = onScrollEndOrSettled(",
    label: "初期ハイライトのスクロール完了待ち",
    reason: "60ms 固定待ちから置き換えた仕組みそのもの。1回巻き戻って復旧した。scrollend 主経路化（2026-11-20）で onScrollSettled 直呼びから onScrollEndOrSettled 経由へ変わったため、パターンも追随する",
  },
  {
    file: "script.js",
    pattern: "cancelHoldRelease = onScrollSettled(",
    label: "固定解除側の onScrollSettled 呼び出し（scheduleHoldRelease）",
    reason: "一元化は初期ハイライト側だけでなく固定解除側も対象。こちらが旧タイマー形へ戻ると検知できないため併せて見る",
  },
  {
    file: "script.js",
    // この取り消し呼び出しはチップタップ時と toggle 時（前回保留の
    // 取り消し）の2か所に同文があり、片方だけの欠落も検知できるよう
    // 出現回数の下限で確認する
    pattern: "if (pendingInitial) pendingInitial();",
    minCount: 2,
    label: "初期ハイライト保留の取り消し（チップタップ時＋toggle 時の2か所）",
    reason: "タップ先が先頭で上書きされる競合への対策と、保留を常に1つに保つ後片付け。どちらが消えても競合・残留が再発する",
  },
  {
    file: "script.js",
    pattern: "const createVisibleTracker =",
    label: "両スパイ共通ヘルパー createVisibleTracker の定義",
    reason: "目次ハイライトとヘッダーナビで判定（文書順で最後）を揃えた共通化の受け口",
  },
  {
    file: "script.js",
    pattern: "ベースから探す",
    label: "カクテル目次の案内ラベル",
    reason: "目次チップの上に付ける案内ラベル（ウイスキーは「種類から探す」）",
  },
  {
    file: "script.js",
    pattern: "種類から探す",
    label: "ウイスキー目次の案内ラベル",
    reason: "目次チップの上に付ける案内ラベル（カクテルは「ベースから探す」）",
  },
  {
    file: "script.js",
    pattern: 'a.setAttribute("aria-current", "true")',
    label: "ヘッダーナビの aria-current 付与",
    reason: "目次チップと読み上げ表現を揃えるためにヘッダーナビへ広げた現在地表示",
  },
  {
    file: "script.js",
    pattern: "品数が増えたら目次の要否を再検討すること",
    label: "spirits 定義側の相互参照コメント",
    reason: "目次を付けない判断が陳腐化する前に再検討へ気づくための1行",
  },
  {
    file: "script.js",
    pattern: "スピリッツは6品のみで一覧が短いため目次を付けない",
    label: "スピリッツに目次を付けない判断のコメント（利用側）",
    reason: "目次条件の横に残した判断理由。消えると除外が意図か事故か分からなくなる",
  },
  {
    file: "functions/api/_date.js",
    pattern: "export function jstDays",
    label: "_date.js の jstDays",
    reason: "日付生成を1か所へ寄せた共通ヘルパー。stats.js が import して使う",
  },
  {
    file: "functions/api/_date.js",
    pattern: "export function utcDays",
    label: "_date.js の utcDays",
    reason: "同上（UTC 基準の集計用）",
  },
  {
    file: "functions/api/_date.js",
    pattern: "export function jstToday",
    label: "_date.js の jstToday",
    reason: "同上（track.js が import して使う）",
  },
  {
    file: "functions/api/stats.js",
    pattern: 'from "./_date.js"',
    label: "stats.js の _date.js import",
    reason: "共通化したのに import が消えると、その場の複製ロジックへ巻き戻る",
  },
  {
    file: "functions/api/track.js",
    pattern: 'from "./_date.js"',
    label: "track.js の _date.js import",
    reason: "同上",
  },
  {
    file: "script.js",
    // 確定ボタンの生成行にしか現れない形（class 属性）で見る。
    // querySelector 側は ".external-open-confirm" の形で、こちらには
    // 一致しないため、ボタン行ごと消える巻き戻しを検知できる
    pattern: 'class="external-open-confirm"',
    label: "外部リンクモーダルの確定ボタン（external-open-confirm）",
    reason: "FORBIDDEN の「新しいタブで開く」は旧文言への巻き戻しは検知できるが、ボタン行ごと消える巻き戻しは検知できない。確定ボタン自体の存続を CRITICAL でも見ることで、文言退行と行消失の両方をカバーする",
  },
  {
    file: "functions/api/auth.js",
    pattern: 'await recordSuccess(env, request, "/api/auth", true);',
    label: "ログイン成功時の recordSuccess 呼び出し（auth.js）",
    reason: "試行制限の成功時消去はログイン（/api/auth）だけが行う決まり。auth.js 側の呼び出し自体が消えると成功しても失敗カウントが残り続けるため、存続を CRITICAL で見る。呼び出し箇所が auth.js 以外へ広がっていないかは、下の構造ガード（recordSuccess の呼び出し箇所の限定）で別途見る",
  },
  {
    file: "admin.html",
    pattern: "!ev.isComposing",
    label: "キャプション編集の Enter 保存の IME 判定（!ev.isComposing）",
    reason: "変換確定の Enter で保存が走ると、日本語入力の途中で編集が閉じてしまう。挙動は DOM テスト（check-admin-photo-edit）でも見るが、判定の文字列の存続も CRITICAL で固定し、巻き戻しを push 前に落とせるようにする（2026-11-29、改善提案台帳の採用を受けて追加）。本番（main）の admin.html には Enter 保存自体がまだ未反映のため、--for-main では未反映として FAIL になる（昇格時に解消する）",
  },
  {
    file: "tools/check-critical-lines.mjs",
    // 手順行そのものを CRITICAL で見る。pattern を1つの文字列で書くと、
    // この項目自身の pattern リテラルが対象ファイル内に現れて自己参照し、
    // 手順行が消えても検知できなくなるため、2片に割って連結する形にする。
    // 連結後の文字列は、手順コメント行にしか現れない
    // （2026-11-26、改善提案台帳の採用を受けて追加）。
    pattern: "内部名を追加するときは FORBIDDEN 側にも" + "1件足すこと",
    label: "内部名追加の手順コメント（internalExportPattern 直前）",
    reason: "手順行はコメントのため CRITICAL_FILES の存在チェックでは守れず、並行 push で静かに消えても検知できない。内部名追加の手順自体が消えると、FORBIDDEN 側への追加忘れが起きやすくなる",
  },
];

// ファイル自体が消えてはいけないもの（中身ではなく存在を確認する）
const CRITICAL_FILES = [
  {
    file: "tools/check-date-boundaries.mjs",
    label: "日付境界の確認スクリプト",
    reason: "境界ケースの固定確認の手段そのもの。消えると確認手順が形骸化する",
  },
  {
    file: "tools/check-critical-lines.mjs",
    label: "この巻き戻し検知スクリプト自身",
    reason: "検知手段自身が巻き戻しで消えたら、以降の検知ができなくなる",
  },
  {
    file: "tools/check-auth-guard.mjs",
    label: "試行制限ガードのスタブテスト",
    reason: "ログイン試行制限（数える→ロック→期限切れで復帰→成功で消去）の退行を機械検出する手段そのもの。消えると検知できない。今回の件数・集合一致チェックの追加時に、CRITICAL_FILES への追随漏れが実際に見つかった当事者",
  },
  {
    file: "tools/check-critical-files-guard.mjs",
    label: "CRITICAL_FILES 件数・集合ガードの自己テスト",
    reason: "件数・集合ガード自体の退行（追加／削除／改名／重複の検知漏れ）を機械検出する手段そのもの。消えるとガードの退行を検知できない",
  },
  {
    file: "tools/check-initial-highlight.mjs",
    label: "初期ハイライトのスタブテスト",
    reason: "初期ハイライトの保留・取り消しの退行を機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/check-header-spy.mjs",
    label: "ヘッダースパイのスタブテスト",
    reason: "ヘッダー／ハンバーガーの現在地表示の退行を機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/check-forbidden-detection.mjs",
    label: "FORBIDDEN 検知の自己テスト",
    reason: "FORBIDDEN（特に生成式による内部 export 検知5件）が壊れても、クリーンなツリーではこのスクリプト自体は全 PASS のまま気づけない。検知定義そのものを変異形で確認する手段の存在を固定する",
  },
  {
    file: "tools/check-byid-guard-sensitivity.mjs",
    label: "byId ガードの感度確認スクリプト",
    reason: "byId ガードがコードらしい再導入では落ち、コメントだけでは落ちないという感度の退行を機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/check-geo-consistency.mjs",
    label: "座標の突合確認スクリプト",
    reason: "JSON-LD の geo と地図埋め込み iframe の座標の食い違いを機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/check-photos-caption.mjs",
    label: "キャプション変更 API のスタブテスト",
    reason: "写真のキャプション変更（PATCH /api/photos）の認証・バリデーション・試行制限の退行を機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/check-icon-logo.mjs",
    label: "アイコンの新ロゴ確認スクリプト",
    reason: "icon-novel.svg が旧ロゴへ巻き戻る片側更新を機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/check-admin-photo-edit.mjs",
    label: "管理画面の写真編集 DOM テスト",
    reason: "写真キャプション編集の DOM 操作（編集は1件だけ・Enter 保存・IME 変換確定では保存しない・空エラー・キャンセル）の退行を実ブラウザで機械検出する手段そのもの。消えると検知できない",
  },
  {
    file: "tools/smoke-browser.mjs",
    label: "実ブラウザのスモークテスト",
    reason: "着地・確認モーダル・ハンバーガーメニューの退行を実ブラウザで機械検出する手段そのもの。消えると検知できない",
  },
];

// 残っていたら（戻ってきたら）退行と分かる旧形
// patternRegex は空白の有無などの表記ゆれを吸収するためのもの。
// _date.js の内部 export 検知（下の5件）は patternRegex で、
// 宣言形（export function／export const 等）と再 export 形
// （export { daysWithOffset } のように末尾へ足す形）の両方と、
// 空白ゆれ（余分な空白・改行・タブ、export{...} の詰め形）を拾う。
// 検知網を「宣言形」から「公開そのもの」へ広げたもの
// （2026-11-19、改善提案台帳の採用を受けて patternRegex 化）。
// なお正規のラッパー（export function jstDays の本体が内部ヘルパーを
// 呼ぶ形）は、export の直後に内部名が宣言名として来ず、本体の { } も
// export 直後ではないため、以下の正規表現には一致しない（誤検知しない）。

// _date.js の内部名（内部ヘルパー／内部定数）の export を検知する
// 正規表現を、名前を引数に取って生成する小さな生成式。
// 5件とも名前以外は同一のため、正規表現のコピーを並べずこの1か所に
// 寄せる（1件だけ直し忘れて検知網に名前ごとの差が出るのを防ぎ、
// 追加・修正が1か所で済むようにする。2026-11-19、改善提案台帳の
// 採用を受けて生成式化）。名前は識別子（英字・数字・アンダースコア）
// のみを想定し、そのまま埋め込む。
// 内部名を追加するときは FORBIDDEN 側にも1件足すこと（内部名追加の手順）。
const internalExportPattern = (name) =>
  new RegExp(
    `export\\s*(?:\\{[^}]*\\b${name}\\b[^}]*\\}|(?:async\\s+)?(?:function|const|let|var|class)\\s*\\*?\\s*${name}\\b)`,
  );
const FORBIDDEN = [
  {
    file: "script.js",
    patternRegex: /setTimeout\(\s*highlightOnOpen\s*,\s*60\s*\)/,
    label: "初期ハイライトの 60ms 固定待ち",
    reason: "スクロール完了待ち（onScrollSettled）へ置き換え済み。戻っていたら巻き戻し",
  },
  {
    file: "script.js",
    pattern: "新しいタブで開く",
    label: "外部リンクモーダルの旧ボタン文言「新しいタブで開く」",
    reason: "現行の確定ボタン文言は「開く」（2026-11-19、スマホではアプリが起動しタブで開くとは限らない実挙動との不一致を解消して変更し、本番反映済み）。旧文言が戻っていたら、文言1行だけの修正が並行 push で巻き戻ったもの。なおこの検知スクリプト自身にも同じ文字列が pattern として現れるが、FORBIDDEN は script.js だけを対象にするため自己検知はしない",
  },
  {
    file: "functions/api/_date.js",
    patternRegex: internalExportPattern("daysWithOffset"),
    label: "_date.js の内部ヘルパー daysWithOffset の export 復活",
    reason: "公開export最小化（2026-11-19）で内部化したもの。CRITICAL は残すべき3 export（jstDays／utcDays／jstToday）の存続を見るだけで、絞った公開面の復活は検知できないため、禁止側でも見る。完全文字列では末尾に export { ... } を足す形の公開がすり抜けるため、宣言形と再 export 形の両方を拾う patternRegex にした。戻っていたら巻き戻し",
  },
  {
    file: "functions/api/_date.js",
    patternRegex: internalExportPattern("todayWithOffset"),
    label: "_date.js の内部ヘルパー todayWithOffset の export 復活",
    reason: "同上（公開export最小化で内部化したもの。宣言形と再 export 形の両方を拾う patternRegex）",
  },
  {
    file: "functions/api/_date.js",
    patternRegex: internalExportPattern("JST_OFFSET_MS"),
    label: "_date.js の内部定数 JST_OFFSET_MS の export 復活",
    reason: "同上（公開export最小化で内部化したもの。宣言形と再 export 形の両方を拾う patternRegex）",
  },
  {
    file: "functions/api/_date.js",
    patternRegex: internalExportPattern("DAY_MS"),
    label: "_date.js の内部定数 DAY_MS の export",
    reason: "DAY_MS も _date.js の内部実装（86400秒刻みの基礎定数）。一度も公開されていないため復活ではないが、公開されればラッパー（jstDays／utcDays）を迂回した日付生成の余地になる。禁止側に置くコストは小さく、内部／公開の境界をファイル単位で明示するため予防として見る。他の内部名と同じく、宣言形と再 export 形の両方を拾う patternRegex（生成式）で見る",
  },
  {
    file: "functions/api/_date.js",
    patternRegex: internalExportPattern("formatUtcDate"),
    label: "_date.js の内部ヘルパー formatUtcDate の export",
    reason: "formatUtcDate も _date.js の内部実装（UTC getter での整形）。一度も公開されていないため復活ではないが、公開されればラッパーを迂回した整形の余地になる。DAY_MS と同じく、内部／公開の境界をファイル単位で明示するため予防として見る。他の内部名と同じく、宣言形と再 export 形の両方を拾う patternRegex（生成式）で見る",
  },
];

const forMain = process.argv.includes("--for-main");

let failures = 0;
const cache = new Map();
function readTarget(file) {
  if (!cache.has(file)) {
    const path = join(root, file);
    cache.set(file, existsSync(path) ? readFileSync(path, "utf8") : null);
  }
  return cache.get(file);
}

for (const item of CRITICAL) {
  const source = readTarget(item.file);
  if (source === null) {
    failures++;
    console.log(`FAIL ${item.label}: ファイルがありません (${item.file})`);
    console.log(`     理由: ${item.reason}`);
    continue;
  }
  const count = source.split(item.pattern).length - 1;
  const need = item.minCount || 1;
  if (count < need) {
    failures++;
    console.log(`FAIL ${item.label}: 行が見つかりません (${item.file}: ${item.pattern}、出現 ${count} 回／必要 ${need} 回以上)`);
    console.log(`     理由: ${item.reason}`);
  } else {
    console.log(`PASS ${item.label}`);
  }
}

for (const item of CRITICAL_FILES) {
  if (forMain) {
    // tools/ は main へ昇格しないため、本番向け実行では対象外にする
    console.log(`SKIP ${item.label}（--for-main では対象外）`);
  } else if (existsSync(join(root, item.file))) {
    console.log(`PASS ${item.label}（ファイルあり）`);
  } else {
    failures++;
    console.log(`FAIL ${item.label}: ファイルがありません (${item.file})`);
    console.log(`     理由: ${item.reason}`);
  }
}

// --- 件数・集合ガード: CRITICAL_FILES と tools/*.mjs の一致 ---
// CRITICAL_FILES は「tools/ のスクリプトが消えたら検知する」ための
// 一覧だが、一覧自体への追加漏れは従来の存在チェックでは検知でき
// なかった（実在するファイルは一覧に無くても何も言わないため）。
// 実際に、新スクリプトが README には載ったのに CRITICAL_FILES だけ
// 追随が遅れる漏れが起きた。そこで tools/ 配下の実ファイル（.mjs）
// の集合と CRITICAL_FILES の集合が完全一致するか（＝件数も一致する
// か）をここで機械的に確認する。一覧に無い実ファイル（追加漏れ）と、
// 実ファイルが無い一覧側の余り（消し忘れ・改名漏れ）の両方を FAIL
// にする（2026-11-26、改善提案台帳の採用を受けて追加）。
// 判定は純関数 evaluateCriticalFilesSet に寄せ、自己テスト
// （tools/check-critical-files-guard.mjs）が同じ関数を抽出して
// 変異ケース（追加／削除／改名／重複）を固定する。判定ロジックの
// 複製を自己テスト側に持たないため、ガード自体の退行も検知できる
// （2026-11-28、改善提案台帳の採用を受けて追加）。
// 比較対象は CRITICAL_FILES のうち tools/ 配下のものだけにする
// （tools/ 以外のファイルが将来 CRITICAL_FILES に入っても、この
// チェックの対象ではなく、存在チェック側で別途見ているため）。
const evaluateCriticalFilesSet = (actualFiles, listedFiles) => {
  const actual = [...actualFiles].sort();
  const listed = listedFiles.filter((f) => f.startsWith("tools/")).sort();
  const duplicates = [...new Set(listed.filter((f, i) => listed.indexOf(f) !== i))];
  const missing = actual.filter((f) => !listed.includes(f));
  const extra = listed.filter((f) => !actual.includes(f));
  const ok = missing.length === 0 && extra.length === 0 && duplicates.length === 0 && actual.length === listed.length;
  return { actual, listed, missing, extra, duplicates, ok };
};

// --- README 一覧表と tools/*.mjs の一致 ---
// 件数・集合ガードは CRITICAL_FILES と実ファイルの対応までで、
// tools/README.md の一覧表への載せ漏れ（実ファイルはあるのに表に
// 無い）や消し忘れ（ファイルは消えたのに表に残る）は検知できて
// いなかった。過去の追随漏れは「README には載ったが他が追随し
// なかった」形で起きており、逆向きの漏れも同じ仕組みで守る。
// 判定は純関数 evaluateReadmeToolsSet に寄せ、自己テスト
// （tools/check-critical-files-guard.mjs）が同じ関数を抽出して
// 変異ケース（載せ漏れ／消し忘れ／重複行）を固定する
// （2026-11-29、改善提案台帳の採用を受けて追加）。
// 表の行は「| <ファイル名>.mjs | 対象 | …」の形で先頭セルが
// ファイル名そのものになっている行だけを数える（実行例の
// `node tools/…` 行や本文中の言及は対象にしない）。
const evaluateReadmeToolsSet = (readmeText, actualFiles) => {
  const listed = [];
  for (const line of String(readmeText).split("\n")) {
    const m = line.match(/^\| ([A-Za-z0-9._-]+\.mjs) \|/);
    if (m) listed.push(`tools/${m[1]}`);
  }
  const actual = [...actualFiles].sort();
  const sortedListed = [...listed].sort();
  const duplicates = [...new Set(sortedListed.filter((f, i) => sortedListed.indexOf(f) !== i))];
  const missing = actual.filter((f) => !sortedListed.includes(f));
  const extra = sortedListed.filter((f) => !actual.includes(f));
  const ok = missing.length === 0 && extra.length === 0 && duplicates.length === 0 && actual.length === sortedListed.length;
  return { actual, listed: sortedListed, missing, extra, duplicates, ok };
};
// --for-main では tools/ 自体が対象外のため、このチェックも SKIP。
if (forMain) {
  console.log("SKIP CRITICAL_FILES と tools/*.mjs の件数・集合の一致（--for-main では対象外）");
} else {
  const toolsDir = join(root, "tools");
  const actualFiles = existsSync(toolsDir)
    ? readdirSync(toolsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".mjs"))
        .map((e) => `tools/${e.name}`)
    : [];
  const result = evaluateCriticalFilesSet(actualFiles, CRITICAL_FILES.map((item) => item.file));
  if (result.ok) {
    console.log(`PASS CRITICAL_FILES と tools/*.mjs の件数・集合の一致（${result.actual.length} 件）`);
  } else {
    failures++;
    console.log(`FAIL CRITICAL_FILES と tools/*.mjs の件数・集合の一致: 実ファイル ${result.actual.length} 件／CRITICAL_FILES ${result.listed.length} 件`);
    for (const f of result.missing) console.log(`     CRITICAL_FILES にありません（追加漏れの疑い）: ${f}`);
    for (const f of result.extra) console.log(`     実ファイルがありません（消し忘れ・改名漏れの疑い）: ${f}`);
    for (const f of result.duplicates) console.log(`     CRITICAL_FILES に重複登録があります: ${f}`);
    console.log("     理由: 新しい tools スクリプトの CRITICAL_FILES への追加漏れを実行時に検知するため。意図した追加・削除なら、実ファイルと CRITICAL_FILES を同じ変更で揃えること");
  }
}

// --- README 一覧表と tools/*.mjs の件数・集合の一致 ---
// --for-main では tools/ 自体が対象外のため、このチェックも SKIP。
if (forMain) {
  console.log("SKIP README 一覧表と tools/*.mjs の一致（--for-main では対象外）");
} else {
  const toolsDir = join(root, "tools");
  const actualFiles = existsSync(toolsDir)
    ? readdirSync(toolsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".mjs"))
        .map((e) => `tools/${e.name}`)
    : [];
  const readme = readTarget("tools/README.md");
  if (readme === null) {
    failures++;
    console.log("FAIL README 一覧表と tools/*.mjs の一致: tools/README.md がありません");
    console.log("     理由: 一覧表自体が消えると、スクリプトの探し方と再実行タイミングの案内が失われる");
  } else {
    const result = evaluateReadmeToolsSet(readme, actualFiles);
    if (result.ok) {
      console.log(`PASS README 一覧表と tools/*.mjs の件数・集合の一致（${result.actual.length} 件）`);
    } else {
      failures++;
      console.log(`FAIL README 一覧表と tools/*.mjs の件数・集合の一致: 実ファイル ${result.actual.length} 件／README 一覧表 ${result.listed.length} 件`);
      for (const f of result.missing) console.log(`     README 一覧表にありません（載せ漏れの疑い）: ${f}`);
      for (const f of result.extra) console.log(`     実ファイルがありません（消し忘れ・改名漏れの疑い）: ${f}`);
      for (const f of result.duplicates) console.log(`     README 一覧表に行の重複があります: ${f}`);
      console.log("     理由: 新しい tools スクリプトの README 一覧表への載せ漏れを実行時に検知するため。意図した追加・削除なら、実ファイルと一覧表を同じ変更で揃えること");
    }
  }
}

for (const item of FORBIDDEN) {
  const source = readTarget(item.file);
  const found = source !== null && (item.patternRegex ? item.patternRegex.test(source) : source.includes(item.pattern));
  if (found) {
    failures++;
    console.log(`FAIL ${item.label}: 禁止パターンが残っています (${item.file}: ${item.patternRegex || item.pattern})`);
    console.log(`     理由: ${item.reason}`);
  } else {
    console.log(`PASS ${item.label}（禁止パターンなし）`);
  }
}

// --- 構造ガード: recordSuccess の呼び出しは auth.js のみ ---
// 試行制限（_auth-guard.js）の recordSuccess は、成功時にそのIPの失敗
// カウントを消す。他の管理APIの成功でも呼ぶと、同じ出口IPを共有する
// 攻撃側の失敗がオーナーの通常操作で繰り返しリセットされ、ロックに
// 届きにくくなるため、呼ぶのはログイン（functions/api/auth.js）だけに
// 限定している（_auth-guard.js の recordSuccess のコメント参照）。
// この限定は check-auth-guard.mjs のケース（他API成功後も通算5回で
// ロック）で振る舞い面からは固定されているが、将来ほかのAPIへ成功時
// 消去を足す変更が入ると静かに元へ戻ってしまう。そこで構造面でも、
// functions/api 配下の全 .js ファイルを走査し、recordSuccess への
// 言及（import・呼び出し・再export等、形を問わない）が auth.js と
// 定義元の _auth-guard.js 以外に現れたら FAIL にする。ファイル単位の
// FORBIDDEN と違い、走査方式なら将来追加される新しいAPIファイルも
// 自動で対象になる（2026-11-26、改善提案台帳の採用を受けて追加）。
// なおコメント内での言及も FAIL になる（保守的に倒す）。限定の
// 説明をコメントに書くときは、関数名ではなく「成功時消去」のように
// 言い換えること（_auth-guard.js 自身のコメントもその形にしてある）。
{
  const apiDir = join(root, "functions/api");
  const allowed = new Set(["functions/api/auth.js", "functions/api/_auth-guard.js"]);
  const offenders = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else if (entry.isFile() && entry.name.endsWith(".js")) {
        const source = readFileSync(join(dir, entry.name), "utf8");
        if (/\brecordSuccess\b/.test(source) && !allowed.has(rel)) offenders.push(rel);
      }
    }
  };
  if (existsSync(apiDir)) walk(apiDir, "functions/api");
  if (offenders.length > 0) {
    failures++;
    console.log(`FAIL recordSuccess の呼び出し箇所の限定: auth.js 以外で recordSuccess への言及があります (${offenders.join(", ")})`);
    console.log("     理由: 成功時の失敗カウント消去はログイン（/api/auth）だけが行う。他の管理APIで消すと、同じ出口IPを共有する攻撃側の失敗がオーナーの通常操作でリセットされ、試行制限のロックに届きにくくなる");
  } else {
    console.log("PASS recordSuccess の呼び出し箇所の限定（auth.js のみ）");
  }
}

if (failures > 0) {
  console.log(`\n結果: ${failures} 件の巻き戻し／退行の疑いがあります。push／本番反映の前に、消えた行が意図した変更かどうかを確認してください`);
  process.exit(1);
}
console.log("\n結果: 全項目合格（消えてはいけない行はすべて残っています）");
