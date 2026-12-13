// システム監査技術者試験 過去問道場: 画面の動き
const $ = (id) => document.getElementById(id);
const LABELS = ["ア", "イ", "ウ", "エ"];
const MODE_NAMES = { random: "ランダム", unanswered: "未回答", wrong: "前回まちがえた問題", flagged: "印を付けた問題" };

// 今回の演習（このページを開いている間だけの集計）
let session = null; // { mode, year, category, count, correct, seen }
let current = null; // 表示中の問題
let answered = false;

// ---------- 共通 ----------
async function api(path, options) {
  const res = await fetch(path, options);
  if (res.status === 401) {
    showError("ログインの有効期限が切れました。ページを再読み込みしてください。");
    throw new Error("unauthorized");
  }
  if (!res.ok) {
    showError(`通信エラー（${res.status}）。時間をおいてやり直してください。`);
    throw new Error(String(res.status));
  }
  return res.json();
}

function showError(text) {
  $("error-text").textContent = text;
  $("error").hidden = false;
}

function show(section) {
  for (const id of ["home", "quiz", "empty"]) $(id).hidden = id !== section;
  $("error").hidden = true;
  window.scrollTo({ top: 0 });
}

const pct = (c, a) => (a ? Math.round((c / a) * 100) : 0);

// 年度コードを読める形にする: 'R06' → '令和6年度', 'R01' → '令和元年度', 'H31' → '平成31年度'
function yearLabel(code) {
  const m = /^([RH])(\d{2})$/.exec(code ?? "");
  if (!m) return code;
  const era = m[1] === "R" ? "令和" : "平成";
  const n = Number(m[2]);
  return `${era}${n === 1 ? "元" : n}年度`;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text; // 文字はすべて textContent で入れる（HTML として解釈させない）
  return e;
}

// ---------- テーマ ----------
$("theme-toggle").addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("sysaudit-theme", next);
});

// ---------- ホーム（成績） ----------
async function loadHome() {
  const s = await api("/api/stats");

  const cards = [
    [`${s.answered}`, `回答済み（全${s.questions}問）`],
    [s.answered ? `${pct(s.correct, s.answered)}%` : "-", "正答率"],
    [`${s.answered - s.correct}`, "前回まちがえた問題"],
    [`${s.attempts}`, "のべ回答数"],
  ];
  // 色ごとの印の数
  for (const c of FLAG_COLORS) $(`flag-count-${c}`).textContent = `（${s.flags?.[c] ?? 0}）`;
  const box = $("stats-cards");
  box.replaceChildren(
    ...cards.map(([v, l]) => {
      const d = el("div", "quiz-stat");
      d.append(el("div", "quiz-stat-value", v), el("div", "quiz-stat-label", l));
      return d;
    })
  );

  renderBreakdown($("by-category"), s.byCategory, "category");
  renderBreakdown($("by-year"), s.byYear, "year");
}

function renderBreakdown(list, rows, kind) {
  list.replaceChildren(
    ...rows.map((r) => {
      const rate = pct(r.correct, r.answered);
      const li = el("li", "quiz-breakdown-row");
      if (r.answered && rate < 60) li.classList.add("is-low");
      if (r.answered && r.answered === r.total && r.correct === r.total) li.classList.add("is-full");

      const bar = el("span", "quiz-breakdown-bar");
      const fill = el("span", "quiz-breakdown-fill");
      fill.style.width = `${r.total ? (r.correct / r.total) * 100 : 0}%`;
      bar.append(fill);

      // 正答率は「解いた問題」に対する割合。全体のうち何問解いたかは2行目に出す
      const num = el("span", "quiz-breakdown-num");
      if (r.answered) {
        num.append(
          el("span", "quiz-breakdown-rate", `正答率 ${rate}%（${r.correct}/${r.answered}問）`),
          el("span", "quiz-breakdown-progress", `回答 ${r.answered}/${r.total}問`)
        );
      } else {
        num.textContent = `未回答（${r.total}問）`;
      }

      const btn = el("button", "quiz-small", "解く");
      btn.type = "button";
      btn.addEventListener("click", () =>
        startSession({
          mode: "random",
          year: kind === "year" ? r.name : "",
          category: kind === "category" ? r.name : "",
        })
      );

      const name = kind === "year" ? yearLabel(r.name) : r.name;
      li.append(el("span", "quiz-breakdown-name", name), bar, num, btn);
      return li;
    })
  );
  if (!rows.length) list.append(el("li", "quiz-breakdown-empty", "まだ問題がありません"));
}

// ---------- 出題 ----------
function startSession(opts) {
  session = { ...opts, count: 0, correct: 0, seen: [] };
  loadNext();
}

function scopeText() {
  const parts = [MODE_NAMES[session.mode]];
  const ys = session.year ? session.year.split(",") : [];
  if (ys.length && ys.length <= 3) parts.push(ys.map(yearLabel).join("・"));
  else if (ys.length) parts.push(`${ys.length}年度分`);
  if (session.category) parts.push(session.category);
  if (session.mode === "flagged" && session.flag) parts.push(session.flag.split(",").map((c) => FLAG_NAMES[c]).join("・"));
  return parts.join(" · ");
}

async function loadNext() {
  const params = new URLSearchParams({ mode: session.mode, year: session.year, category: session.category });
  if (session.mode === "flagged" && session.flag) params.set("flag", session.flag);
  // 印あり は、印を外すまで何度でも出てくるので、今回すでに出した問題は除く
  if (session.mode === "flagged" && session.seen.length) params.set("exclude", session.seen.join(","));
  const q = await api(`/api/next?${params}`);

  if (q.done) {
    $("empty-title").textContent = session.count ? "この条件の問題はすべて解きました" : "条件に合う問題がありません";
    $("empty-message").textContent = session.count
      ? `今回は ${session.count} 問中 ${session.correct} 問正解（${pct(session.correct, session.count)}%）。`
      : session.mode === "wrong"
        ? "前回まちがえた問題はありません。"
        : session.mode === "flagged"
          ? "この色の印を付けた問題はありません。問題を解くときに右上の色の丸を押すと、ここで解き直せます。"
          : "年度や出題の条件を変えてみてください。";
    show("empty");
    return;
  }

  stopSpeech();
  current = q;
  answered = false;
  session.seen.push(q.id);
  renderFlag();
  show("quiz");

  $("q-count").textContent = `${session.count + 1} 問目`;
  $("q-scope").textContent = scopeText();
  $("q-score").textContent = session.count ? `正解 ${session.correct}/${session.count}` : "";
  // 何年度の何問目か（例: 令和6年度 午前II 問1）と分野
  $("q-year").textContent = `${yearLabel(q.year)} 午前II 問${q.no}`;
  $("q-category").textContent = q.category ?? "";
  $("q-category").hidden = !q.category;
  $("q-source").textContent = q.source ? `出典：${q.source}` : "";
  $("q-body").textContent = q.body;
  // 出題当時と今とで法令や基準が変わっている問題は注意書きを出す
  $("q-notice").hidden = !q.notice;
  $("q-notice-text").textContent = q.notice ?? "";
  // 図や表がある問題は画像を出す
  const fig = $("q-figure");
  fig.hidden = !q.image;
  if (q.image) { $("q-image").src = q.image; $("q-image").alt = q.imageAlt ?? "問題の図"; }
  else $("q-image").removeAttribute("src");

  $("q-choices").classList.remove("is-answered");
  $("q-choices").replaceChildren(
    ...q.choices.map((text, i) => {
      const li = el("li");
      const btn = el("button", "quiz-choice");
      btn.type = "button";
      btn.dataset.label = LABELS[i];
      btn.append(el("span", "quiz-choice-key", LABELS[i]), el("span", "quiz-choice-text", text));
      btn.addEventListener("click", () => answer(LABELS[i]));
      // 不適だと思った選択肢に取り消し線を引く（回答とは別。もう一度押すと戻る）
      const strike = el("button", "quiz-strike");
      strike.type = "button";
      strike.dataset.label = LABELS[i];
      strike.setAttribute("aria-pressed", "false");
      strike.setAttribute("aria-label", `${LABELS[i]}を消す`);
      strike.title = `${LABELS[i]}に取り消し線を引く（Shift+${i + 1}）`;
      strike.append(el("span", "quiz-strike-icon", "×"));
      strike.addEventListener("click", () => toggleStrike(i));
      li.className = "quiz-choice-row";
      li.append(btn, strike);
      return li;
    })
  );

  $("speak-bar").hidden = !hasAudio(q.id);
  $("speak-explain").hidden = true;
  $("feedback").hidden = true;
  $("feedback").className = "quiz-feedback";
  $("next").hidden = true;
}

// ---------- 印 ----------
const FLAG_COLORS = ["blue", "yellow", "red"]; // 画面に並べる順
const FLAG_NAMES = { red: "赤", yellow: "黄", blue: "青" };
const flagButtons = () => [...document.querySelectorAll(".quiz-flags .quiz-flag")];

function renderFlag() {
  const flags = current?.flags ?? [];
  for (const b of flagButtons()) {
    const on = flags.includes(b.dataset.color);
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

async function toggleFlag(color) {
  if (!current || !FLAG_COLORS.includes(color)) return;
  const q = current;
  const on = !q.flags.includes(color);
  const before = q.flags;
  // 先に見た目を変える（失敗したら戻す）
  q.flags = on ? [...q.flags, color] : q.flags.filter((c) => c !== color);
  renderFlag();
  try {
    await api("/api/flags", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: q.id, color, on }),
    });
  } catch {
    q.flags = before;
    if (current === q) renderFlag();
  }
}

// ホーム：「印あり」を選んだときだけ色の絞り込みを出す。選んだ色はこの端末に覚えておく
const FLAG_FILTER_KEY = "sysaudit-flag-colors";
const flagChecks = () => [...document.querySelectorAll("#flag-filter input[type=checkbox]")];
function selectedFlagColors() {
  return flagChecks().filter((b) => b.checked).map((b) => b.value);
}
function updateFlagFilter() {
  const flaggedMode = document.querySelector("input[name=mode]:checked").value === "flagged";
  $("flag-filter").hidden = !flaggedMode;
  updateYearsCount(); // 「はじめる」を押せるかどうかも更新する
}
{
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(FLAG_FILTER_KEY)); } catch {}
  if (Array.isArray(saved)) for (const b of flagChecks()) b.checked = saved.includes(b.value);
  $("flag-filter").addEventListener("change", () => {
    localStorage.setItem(FLAG_FILTER_KEY, JSON.stringify(selectedFlagColors()));
    updateYearsCount();
  });
  for (const r of document.querySelectorAll("input[name=mode]")) r.addEventListener("change", updateFlagFilter);
}

// ---------- 取り消し線 ----------
function toggleStrike(i) {
  if (answered) return;
  const row = $("q-choices").children[i];
  if (!row) return;
  const on = !row.classList.contains("is-struck");
  row.classList.toggle("is-struck", on);
  const strike = row.querySelector(".quiz-strike");
  strike.setAttribute("aria-pressed", String(on));
  strike.setAttribute("aria-label", on ? `${LABELS[i]}の取り消し線を外す` : `${LABELS[i]}を消す`);
}

// ---------- 読み上げ ----------
// 音声は scripts/build-audio.mjs が public/audio/ に作る（<問題ID>-q.mp3 / -e.mp3）。
// index.json にある問題だけボタンを出す（音声を作っていない環境ではボタンが出ないだけ）
let audioIds = new Set();
const hasAudio = (id) => audioIds.has(id);
fetch("/audio/index.json")
  .then((r) => (r.ok ? r.json() : []))
  .then((ids) => {
    audioIds = new Set(ids);
    if (current) {
      $("speak-bar").hidden = !hasAudio(current.id);
      if (answered) $("speak-explain").hidden = !($("explanation").textContent && hasAudio(current.id));
    }
  })
  .catch(() => {});

const RATE_KEY = "sysaudit-speech-rate";
const player = new Audio();
let playing = null; // 再生中の種類（"q" | "e"）

$("speak-rate").value = localStorage.getItem(RATE_KEY) ?? "1";
if (!$("speak-rate").value) $("speak-rate").value = "1"; // 保存値が選択肢にないとき
$("speak-rate").addEventListener("change", () => {
  player.playbackRate = Number($("speak-rate").value);
  localStorage.setItem(RATE_KEY, $("speak-rate").value);
});

function renderSpeech() {
  for (const [kind, id, label] of [["q", "speak-question", "問題を聞く"], ["e", "speak-explain", "解説を聞く"]]) {
    const on = playing === kind;
    const b = $(id);
    b.classList.toggle("is-playing", on);
    b.setAttribute("aria-pressed", String(on));
    b.querySelector(".quiz-speak-icon").textContent = on ? "■" : "▶";
    b.querySelector(".quiz-speak-label").textContent = on ? "止める" : label;
  }
}

function stopSpeech() {
  player.pause();
  playing = null;
  renderSpeech();
}

async function toggleSpeech(kind) {
  if (!current || !hasAudio(current.id)) return;
  if (playing === kind) return stopSpeech();
  player.pause();
  player.src = `/audio/${current.id}-${kind}.mp3`;
  player.playbackRate = Number($("speak-rate").value) || 1; // src を変えると速さが戻るブラウザがあるので毎回設定する
  playing = kind;
  renderSpeech();
  try {
    await player.play();
  } catch (e) {
    if (e.name !== "AbortError") showError("音声を再生できませんでした。");
    if (playing === kind) stopSpeech();
  }
}
player.addEventListener("ended", stopSpeech);
$("speak-question").addEventListener("click", () => toggleSpeech("q"));
$("speak-explain").addEventListener("click", () => toggleSpeech("e"));

// ---------- 回答 ----------
async function answer(chosen) {
  if (answered) return;
  answered = true;
  const buttons = document.querySelectorAll(".quiz-choice");
  buttons.forEach((b) => (b.disabled = true));
  $("q-choices").classList.add("is-answered"); // 回答したら取り消しボタンは隠す

  const r = await api("/api/answers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ questionId: current.id, chosen }),
  });

  session.count++;
  if (r.correct) session.correct++;

  buttons.forEach((b) => {
    if (b.dataset.label === r.answer) b.classList.add("is-correct");
    else if (b.dataset.label === chosen) b.classList.add("is-wrong");
  });

  const fb = $("feedback");
  fb.classList.add(r.correct ? "is-correct" : "is-wrong");
  $("verdict").textContent = r.correct ? "正解" : "不正解";
  $("answer-line").textContent = r.correct ? `正解は ${r.answer}` : `正解は ${r.answer}（あなたの回答: ${chosen}）`;
  $("explanation").textContent = r.explanation ?? "";
  $("speak-explain").hidden = !(r.explanation && hasAudio(current.id));
  fb.hidden = false;

  $("q-score").textContent = `正解 ${session.correct}/${session.count}`;
  $("next").hidden = false;
  $("next").focus();
}

// ---------- ボタン・キーボード ----------
$("start").addEventListener("click", () =>
  startSession({
    mode: document.querySelector("input[name=mode]:checked").value,
    year: selectedYearsParam(),
    // 3色すべて選んでいるときは空（どの色でも）
    flag: selectedFlagColors().length === FLAG_COLORS.length ? "" : selectedFlagColors().join(","),
    category: "",
  })
);
$("next").addEventListener("click", loadNext);
for (const b of flagButtons()) b.addEventListener("click", () => toggleFlag(b.dataset.color));
$("quit").addEventListener("click", backHome);
$("back").addEventListener("click", backHome);

function backHome() {
  stopSpeech();
  session = null;
  show("home");
  loadHome();
}

document.addEventListener("keydown", (e) => {
  if ($("quiz").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Enter" && answered) {
    e.preventDefault();
    loadNext();
    return;
  }
  // V で読み上げ（回答前は問題、回答後は解説）。もう一度押すと止める
  if (e.key.toLowerCase() === "v" && !e.shiftKey) {
    const kind = answered && !$("speak-explain").hidden ? "e" : "q";
    if (kind === "e" || !$("speak-bar").hidden) toggleSpeech(kind);
    return;
  }
  // R・Y・B で赤・黄・青の印
  const color = { r: "red", y: "yellow", b: "blue" }[e.key.toLowerCase()];
  if (color) {
    toggleFlag(color);
    return;
  }
  // Shift+1〜4 で取り消し線（キー配列によらないよう e.code で見る）
  const d = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
  if (e.shiftKey && d) {
    e.preventDefault();
    toggleStrike(Number(d[1]) - 1);
    return;
  }
  const i = "1234".indexOf(e.key);
  if (i >= 0 && !answered) answer(LABELS[i]);
});

// ---------- 年度のチェックボックス ----------
const YEARS_KEY = "sysaudit-years"; // 選んだ年度をこの端末に覚えておく
const yearChecks = () => [...document.querySelectorAll("#years input[type=checkbox]")];

function buildYearChecks(years) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(YEARS_KEY)); } catch {}
  const groups = new Map(); // 令和 / 平成 ごとにまとめる
  for (const y of years) {
    const era = y.year.startsWith("R") ? "令和" : "平成";
    if (!groups.has(era)) groups.set(era, []);
    groups.get(era).push(y);
  }
  for (const [era, list] of groups) {
    const row = el("div", "quiz-years-group");
    // 元号の名前を押すと，その元号の年度をまとめて選ぶ／外す
    const eraBtn = el("button", "quiz-years-era", era);
    eraBtn.type = "button";
    eraBtn.title = `${era}の年度をまとめて選ぶ／外す`;
    row.append(eraBtn);
    const boxes = list.map((y) => {
      const label = el("label", "quiz-year-check");
      const box = el("input");
      box.type = "checkbox";
      box.value = y.year;
      box.checked = Array.isArray(saved) ? saved.includes(y.year) : true;
      label.append(box, el("span", null, yearLabel(y.year).replace(era, "").replace("年度", "")));
      label.title = `${yearLabel(y.year)}（${y.count}問）`;
      row.append(label);
      return box;
    });
    eraBtn.addEventListener("click", () => {
      const on = !boxes.every((b) => b.checked);
      for (const b of boxes) b.checked = on;
      onYearsChange();
    });
    $("years").append(row);
  }
  $("years").addEventListener("change", onYearsChange);
  updateYearsCount();
}

function setAllYears(on) {
  for (const b of yearChecks()) b.checked = on;
  onYearsChange();
}
$("years-all").addEventListener("click", () => setAllYears(true));
$("years-none").addEventListener("click", () => setAllYears(false));

function onYearsChange() {
  localStorage.setItem(YEARS_KEY, JSON.stringify(yearChecks().filter((b) => b.checked).map((b) => b.value)));
  updateYearsCount();
}

function updateYearsCount() {
  const all = yearChecks();
  const n = all.filter((b) => b.checked).length;
  $("years-count").textContent = n === all.length ? `すべて（${n}年度）` : n ? `${n}年度を選択中` : "年度を選んでください";
  const noColor = !$("flag-filter").hidden && selectedFlagColors().length === 0;
  $("start").disabled = n === 0 || noColor;
}

// サーバーに渡す形（すべて選んでいるときは空＝絞り込まない）
function selectedYearsParam() {
  const all = yearChecks();
  const on = all.filter((b) => b.checked).map((b) => b.value);
  return on.length === all.length ? "" : on.join(",");
}

// ---------- 初期化 ----------
async function init() {
  buildYearChecks(await api("/api/years"));

  await loadHome();
}

init().catch((e) => console.error(e));
