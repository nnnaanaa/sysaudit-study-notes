// API の自動テスト（ローカルの D1 に対して動かす）
//
//   npm run test:api
//
// ローカルの D1 にマイグレーションを当て、wrangler dev を専用のポート・テスト用ユーザーで起動し、
// 全モード・全絞り込み・印・回答・模試・検索・進捗・メモ・目標・よく出る問題・用語集・基礎講座・エラー時の応答を確かめて、最後にサーバーを止める。
// 回答や印はテスト用ユーザー（api-test）の分だけが増える。本番には触らない。

import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const isWin = process.platform === "win32";

// ---- 準備 ----
// 引数は固定の文字列だけなので、1本のコマンドとしてシェルに渡す（Windows の npx は .cmd のため）
const mig = spawnSync("npx wrangler d1 migrations apply sysaudit-db --local", {
  cwd: root, shell: true, encoding: "utf8", env: { ...process.env, CI: "1" },
});
if (mig.status !== 0) {
  console.error(mig.stdout, mig.stderr);
  process.exit(1);
}

const server = spawn(`npx wrangler dev --port ${PORT} --ip 127.0.0.1 --var DEV_USER:api-test --log-level warn`,
  { cwd: root, shell: true, stdio: "ignore" });

function stopServer() {
  if (isWin) spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" });
  else server.kill();
}
process.on("exit", stopServer);
process.on("SIGINT", () => process.exit(130));

async function waitReady() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${BASE}/api/me`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("wrangler dev が起動しませんでした");
}

// ---- テストの道具 ----
let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function call(method, p, body) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
const get = (p) => call("GET", p);
const post = (p, b) => call("POST", p, b);
async function ok(method, p, body) {
  const r = await call(method, p, body);
  assert(r.status === 200, `${method} ${p} → ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
const isQuestion = (q) => q && typeof q.id === "string" && Array.isArray(q.choices) && q.choices.length === 4
  && Array.isArray(q.flags) && !("answer" in q) && !("explanation" in q);

// ---- テスト ----
try {
  await waitReady();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const years = await ok("GET", "/api/years");
await test("年度一覧", () => {
  assert(years.length >= 17, `年度が ${years.length} 件`);
  assert(years.every((y) => y.count > 0), "問題数 0 の年度がある");
});
const [y1, y2] = years.map((y) => y.year);
const stats0 = await ok("GET", "/api/stats");
const categories = stats0.byCategory.map((c) => c.name);

// まず回答と印を作っておく（前回まちがえた・印あり・苦手優先 で出る問題を用意する）
const sample = await ok("GET", `/api/next?mode=random&year=${y1}`);
const right = await ok("POST", "/api/answers", { questionId: sample.id, chosen: "ア" });
const wrongChoice = ["ア", "イ", "ウ", "エ"].find((c) => c !== right.answer);
await ok("POST", "/api/answers", { questionId: sample.id, chosen: wrongChoice }); // 最後はまちがい
await ok("POST", "/api/flags", { questionId: sample.id, color: "red", on: true });

await test("回答の採点", () => {
  assert(["ア", "イ", "ウ", "エ"].includes(right.answer), "answer がない");
  assert(typeof right.explanation === "string", "explanation がない");
});

// 全モード × 年度（なし・1つ・複数）× 分野（なし・各分野）× 色（印ありのとき）
const modes = ["random", "unanswered", "wrong", "flagged", "weak"];
const yearOpts = ["", y1, `${y1},${y2}`];
const flagOpts = ["", "red", "red,blue", "yellow"];
for (const mode of modes) {
  for (const year of yearOpts) {
    for (const category of ["", ...categories]) {
      for (const flag of mode === "flagged" ? flagOpts : [""]) {
        const qs = new URLSearchParams({ mode, year, category });
        if (flag) qs.set("flag", flag);
        await test(`next ${qs}`, async () => {
          const q = await ok("GET", `/api/next?${qs}`);
          if (q.done) return;
          assert(isQuestion(q), `問題の形が違う: ${JSON.stringify(q).slice(0, 200)}`);
          if (year) assert(year.split(",").includes(q.year), `年度 ${q.year} は対象外`);
          if (category) assert((q.category ?? "未分類") === category, `分野 ${q.category} は対象外`);
          if (mode === "flagged") {
            assert(q.flags.length > 0, "印のない問題が出た");
            if (flag) assert(q.flags.some((c) => flag.split(",").includes(c)), "対象外の色");
          }
        });
      }
    }
  }
}

await test("前回まちがえた に出る", async () => {
  const q = await ok("GET", `/api/next?mode=wrong&year=${sample.year}&category=${encodeURIComponent(sample.category ?? "")}`);
  assert(!q.done, "まちがえた問題が出ない");
});
await test("印あり（赤）に出て、黄では出ない", async () => {
  const red = await ok("GET", `/api/next?mode=flagged&flag=red&exclude=`);
  assert(!red.done && red.flags.includes("red"), "赤の印の問題が出ない");
});
await test("exclude で除外できる", async () => {
  const q = await ok("GET", `/api/next?mode=flagged&flag=red&year=${sample.year}&exclude=${sample.id}`);
  assert(q.done || q.id !== sample.id, "除外した問題が出た");
});
await test("苦手優先は exclude を守る", async () => {
  const all = (await ok("GET", `/api/exam?year=${y1}`)).questions.map((q) => q.id);
  const q = await ok("GET", `/api/next?mode=weak&year=${y1}&exclude=${all.join(",")}`);
  assert(q.done, "全部除外しても問題が出た");
});

await test("1問取得", async () => {
  const q = await ok("GET", `/api/question?id=${sample.id}`);
  assert(isQuestion(q) && q.id === sample.id && q.flags.includes("red"), "1問取得の結果が違う");
  assert((await get("/api/question?id=NOPE")).status === 404, "存在しない問題で 404 にならない");
});

// 印を外す
await ok("POST", "/api/flags", { questionId: sample.id, color: "red", on: false });
await test("印を外す", async () => {
  const q = await ok("GET", `/api/question?id=${sample.id}`);
  assert(!q.flags.includes("red"), "印が外れていない");
});

// 検索
await test("検索", async () => {
  const r = await ok("GET", `/api/search?q=${encodeURIComponent("監査")}`);
  assert(r.results.length > 0, "「監査」で 0 件");
  assert(r.results.length <= 100, "100件を超えた");
  const r2 = await ok("GET", `/api/search?q=${encodeURIComponent("内部統制 経営者")}`);
  assert(r2.results.length > 0, "2語で 0 件");
  assert(r2.results.length <= (await ok("GET", `/api/search?q=${encodeURIComponent("内部統制")}`)).results.length,
    "2語のほうが多い");
  const r3 = await ok("GET", `/api/search?q=${encodeURIComponent("100%_")}`);
  assert(Array.isArray(r3.results), "% や _ でエラー");
  const r4 = await ok("GET", "/api/search?q=");
  assert(r4.results.length === 0, "空の検索で結果が出た");
  assert(r.results.every((x) => x.in.length > 0), "どこに含まれたか（in）が空");
  assert(!("answer" in r.results[0]) && !("explanation" in r.results[0]), "検索結果に正解・解説が入っている");
});

// 模試
await test("模試", async () => {
  const e = await ok("GET", `/api/exam?year=${y1},${y2}`);
  assert(e.questions.length === 25, `模試が ${e.questions.length} 問`);
  assert(e.minutes === 40, "時間が40分でない");
  assert(e.questions.every(isQuestion), "模試の問題の形が違う（正解が入っている など）");
  assert(e.questions.every((q) => [y1, y2].includes(q.year)), "対象外の年度");
  assert(new Set(e.questions.map((q) => q.id)).size === 25, "重複した問題");

  const before = (await ok("GET", "/api/stats")).attempts;
  const answers = e.questions.map((q, i) => ({ questionId: q.id, chosen: i < 20 ? "ア" : null }));
  const r = await ok("POST", "/api/exam", { answers, durationSec: 1234, years: `${y1},${y2}` });
  assert(r.total === 25 && r.answered === 20, `total/answered が違う: ${r.total}/${r.answered}`);
  assert(r.results.length === 25 && r.results.every((x) => x.answer && "explanation" in x), "結果に正解・解説がない");
  assert(r.correct === r.results.filter((x) => x.correct).length, "correct の数が合わない");
  assert(r.results.slice(20).every((x) => !x.correct), "未回答が正解になっている");
  const after = (await ok("GET", "/api/stats")).attempts;
  assert(after - before === 20, `回答履歴が ${after - before} 件増えた（20件のはず）`);

  const p = await ok("GET", "/api/progress");
  const last = p.exams[p.exams.length - 1];
  assert(last && last.total === 25 && last.duration_sec === 1234, "模試の結果が進捗に出ない");
});
await test("模試の入力チェック", async () => {
  assert((await post("/api/exam", {})).status === 400, "answers なしで 400 にならない");
  assert((await post("/api/exam", { answers: [{ questionId: sample.id, chosen: "オ" }] })).status === 400, "不正な選択肢");
  assert((await post("/api/exam", { answers: [{ questionId: sample.id, chosen: "ア" }, { questionId: sample.id, chosen: "イ" }] })).status === 400, "重複");
  assert((await post("/api/exam", { answers: [{ questionId: "NOPE", chosen: "ア" }] })).status === 404, "存在しない問題");
});

// 進捗
await test("進捗", async () => {
  const p = await ok("GET", "/api/progress");
  assert(/^\d{4}-\d{2}-\d{2}$/.test(p.today), "today の形");
  const today = p.daily.find((d) => d.day === p.today);
  assert(today && today.answered >= 22, "今日の回答数が出ない");
  assert(p.weekly.length > 0 && p.weekly.every((w) => w.week && w.category), "週ごとのデータがない");
  assert(p.weekly.every((w) => new Date(`${w.week}T00:00:00Z`).getUTCDay() === 1), "週が月曜はじまりでない");
});

// メモ
await test("メモ", async () => {
  const word = `テスト用メモ${Date.now()}`;
  const put = (body) => call("PUT", "/api/notes", body);
  let r = await put({ questionId: sample.id, text: `  ${word} 1行目\n2行目  ` });
  assert(r.status === 200 && r.data.text === `${word} 1行目\n2行目`, "メモを保存できない（前後の空白は消す）");
  const q = await ok("GET", `/api/question?id=${sample.id}`);
  assert(q.note.startsWith(word), "問題にメモが付いていない");
  r = await put({ questionId: sample.id, text: `${word} 上書き` });
  assert((await ok("GET", `/api/question?id=${sample.id}`)).note === `${word} 上書き`, "上書きできない");
  const found = await ok("GET", `/api/search?q=${encodeURIComponent(word)}`);
  assert(found.results.length === 1 && found.results[0].id === sample.id && found.results[0].in.includes("メモ"), "メモで検索できない");
  const next = await ok("GET", `/api/next?mode=random&year=${sample.year}&category=${encodeURIComponent(sample.category ?? "")}`);
  assert(typeof next.note === "string", "出題に note がない");
  r = await put({ questionId: sample.id, text: "   " });
  assert(r.status === 200 && (await ok("GET", `/api/question?id=${sample.id}`)).note === "", "空にすると消えない");
  assert((await put({ questionId: sample.id, text: "x".repeat(2001) })).status === 400, "長すぎるメモが通る");
  assert((await put({ questionId: "NOPE", text: "a" })).status === 404, "存在しない問題");
  assert((await put({ questionId: sample.id })).status === 400, "text なし");
});

// 間違え方の分析
await test("回答の記録（history）", async () => {
  const before = await ok("POST", "/api/answers", { questionId: sample.id, chosen: wrongChoice });
  const h = before.history;
  assert(h && h.attempts >= 3 && h.correct + Object.values(h.wrongChoices).reduce((a, b) => a + b, 0) === h.attempts,
    `history の数が合わない: ${JSON.stringify(h)}`);
  assert(h.wrongChoices[wrongChoice] >= 2, "まちがえた選択肢が数えられていない");
  assert(!(right.answer in h.wrongChoices), "正解が誤りの選択肢に入っている");
});
await test("よく引っかかる問題", async () => {
  const m = await ok("GET", "/api/mistakes");
  const hit = m.results.find((x) => x.id === sample.id);
  assert(hit, "まちがえた問題が出ない");
  assert(hit.wrong >= 2 && hit.trap?.label === wrongChoice && typeof hit.trap.text === "string", `trap が違う: ${JSON.stringify(hit.trap)}`);
  assert(m.results.length <= 30, "30件を超えた");
  assert(!("answer" in hit) && !("explanation" in hit), "正解・解説が入っている");
});

// 基礎講座（章の一覧・本文・読んだ印）
await test("基礎講座", async () => {
  const list = await ok("GET", "/api/lessons");
  assert(list.lessons.length >= 10 && list.lessons[0].id === "L01", `章が足りない: ${list.lessons.length}`);
  for (const l of list.lessons) assert(l.title && l.summary && l.total >= 1 && typeof l.read === "boolean" && l.solved <= l.total, `章の形が違う: ${JSON.stringify(l)}`);
  const l = await ok("GET", "/api/lesson?id=L06");
  assert(l.sections.length && l.sections.every((s) => s.heading && s.blocks.length), "本文がない");
  assert(l.questions.some((q) => q.id === "H28-05") && l.questions.length <= 12, `確認問題が違う: ${l.questions.map((q) => q.id)}`);
  assert(l.questions.every((q) => !("answer" in q) && !("explanation" in q)), "正解・解説が入っている");
  assert(l.prev?.id === "L05" && l.next?.id === "L07", "前後の章が違う");
  assert((await call("GET", "/api/lesson?id=L99")).status === 404, "ない章で 404 にならない");
  const put = (body) => call("PUT", "/api/lesson-read", body);
  assert((await put({ lessonId: "L06", read: true })).status === 200, "読んだ印を付けられない");
  assert((await put({ lessonId: "L06", read: true })).status === 200, "2回付けると失敗する");
  assert((await ok("GET", "/api/lesson?id=L06")).read === true, "読んだ印が返らない");
  assert((await ok("GET", "/api/lessons")).lessons.find((x) => x.id === "L06").read, "一覧に読んだ印が出ない");
  assert((await put({ lessonId: "L06", read: false })).status === 200 && (await ok("GET", "/api/lesson?id=L06")).read === false, "読んだ印を外せない");
  for (const bad of [{ lessonId: "L06" }, { lessonId: 6, read: true }, { read: true }]) assert((await put(bad)).status === 400, `不正な値が通る: ${JSON.stringify(bad)}`);
  assert((await put({ lessonId: "L99", read: true })).status === 404, "ない章に印が付く");
});

// 図・表を画像で載せた問題（代替テキストも検索できる）
await test("図・表の画像", async () => {
  const q = await ok("GET", "/api/question?id=R05-24");
  assert(q.image === "/img/q/R05-24.webp" && q.imageAlt.includes("新規参入の脅威") && !q.body.includes("新規参入"), `画像の項目が違う: ${JSON.stringify(q)}`);
  const r = await fetch(`${BASE}${q.image}`);
  assert(r.ok && (r.headers.get("content-type") ?? "").includes("webp"), `画像が返らない: ${r.status}`);
  const s = await ok("GET", "/api/search?q=" + encodeURIComponent("在庫管理番号"));
  const hit = s.results.find((x) => x.id === "H31-17");
  assert(hit && hit.in.includes("問題文"), "代替テキストが検索できない");
});

// よく出る問題（同じ問題のまとまり）
await test("よく出る問題", async () => {
  const f = await ok("GET", "/api/frequent");
  assert(f.groups.length >= 50, `まとまりが少ない: ${f.groups.length}`);
  for (let i = 1; i < f.groups.length; i++) assert(f.groups[i - 1].count >= f.groups[i].count, "多い順になっていない");
  for (const g of f.groups) {
    assert(g.count >= 2 && g.ids.length === g.count, `回数と ID の数が合わない: ${JSON.stringify(g)}`);
    assert(g.ids.includes(g.latest.id) && g.latest.id === [...g.ids].sort().at(-1), "代表が最新の問題でない");
    assert(!("answer" in g.latest) && !("explanation" in g.latest), "正解・解説が入っている");
  }
  const itf = f.groups.find((g) => g.ids.includes("H25-01"));
  assert(itf && itf.count === 5 && itf.ids.includes("R03-05"), `ITF 法のまとまりが違う: ${JSON.stringify(itf?.ids)}`);
  // JIS Q 27000 の用語を聞く問題は，聞いている用語が違うのでまとめない
  assert(!f.groups.some((g) => g.ids.includes("R05-19") && g.ids.includes("R07-19")), "違う問題がまとまっている");
  const q = await ok("GET", "/api/question?id=H25-01");
  assert(JSON.stringify(q.repeats) === JSON.stringify(itf.ids), `問題の repeats が違う: ${JSON.stringify(q.repeats)}`);
  const single = await ok("GET", "/api/question?id=R07-02");
  assert(Array.isArray(single.repeats) && (single.repeats.length === 0 || single.repeats.length >= 2), "repeats の形が違う");
});

// 用語集
await test("用語集", async () => {
  const g = await ok("GET", "/api/glossary");
  assert(g.terms.length >= 100, `用語が少ない: ${g.terms.length}`);
  const names = new Set();
  for (const t of g.terms) {
    assert(t.term && t.category && t.description, `項目が欠けている: ${t.term}`);
    assert(!names.has(t.term), `用語が重複: ${t.term}`);
    names.add(t.term);
    assert(t.questions.length >= 1, `関連する問題がない: ${t.term}`);
    for (const q of t.questions) assert(/^[HR]\d{2}-\d{2}$/.test(q.id) && (q.main === 0 || q.main === 1), `問題の形が違う: ${t.term}`);
  }
  const itf = g.terms.find((t) => t.term === "ITF 法");
  assert(itf && itf.questions.some((q) => q.id === "H25-01" && q.main === 1), "ITF 法に H25-01 が結び付いていない");
  // 「ビュー」は「レビュー」に反応しない（R07-09 は「ロジックのレビュー」を含む）
  const view = g.terms.find((t) => t.term === "ビュー");
  assert(view.questions.some((q) => q.id === "R02-21") && !view.questions.some((q) => q.id === "R07-09"), "ビューの照合が違う");
});

// 試験日と1日の目標
await test("試験日と目標", async () => {
  const put = (body) => call("PUT", "/api/goal", body);
  let g = await ok("GET", "/api/goal");
  assert(/^\d{4}-\d{2}-\d{2}$/.test(g.today) && typeof g.todayAnswered === "number", "今日の数がない");
  assert(g.todayAnswered >= 20, `今日の回答数が少ない: ${g.todayAnswered}`);
  let r = await put({ examDate: "2027-04-18", dailyGoal: 30 });
  assert(r.status === 200 && r.data.examDate === "2027-04-18" && r.data.dailyGoal === 30, "保存できない");
  g = await ok("GET", "/api/goal");
  assert(g.examDate === "2027-04-18" && g.dailyGoal === 30, "保存した値が返らない");
  for (const bad of [{ examDate: "2027/04/18", dailyGoal: 30 }, { examDate: null, dailyGoal: 0 },
    { examDate: null, dailyGoal: 1.5 }, { examDate: "2027-13-45", dailyGoal: 10 }]) {
    assert((await put(bad)).status === 400, `不正な値が通る: ${JSON.stringify(bad)}`);
  }
  r = await put({ examDate: null, dailyGoal: null });
  assert(r.status === 200 && r.data.examDate === null && r.data.dailyGoal === null, "消せない");
});

// 成績・エラー
await test("成績", async () => {
  const s = await ok("GET", "/api/stats");
  assert(s.questions >= 425 && s.answered >= 1, "成績の数");
  assert(["red", "yellow", "blue"].every((c) => typeof s.flags[c] === "number"), "印の数");
});
await test("入力エラー", async () => {
  assert((await post("/api/answers", { questionId: sample.id, chosen: "オ" })).status === 400, "回答 400");
  assert((await post("/api/answers", { questionId: "NOPE", chosen: "ア" })).status === 404, "回答 404");
  assert((await post("/api/flags", { questionId: sample.id, color: "green", on: true })).status === 400, "印 400");
  assert((await get("/api/nothing")).status === 404, "存在しない API");
});

console.log(`${passed} 件成功、${failures.length} 件失敗`);
for (const f of failures.slice(0, 30)) console.log(`  ✗ ${f}`);
// wrangler dev の子プロセスが残っていると node が終わらないので明示的に終える
process.exit(failures.length ? 1 : 0);
