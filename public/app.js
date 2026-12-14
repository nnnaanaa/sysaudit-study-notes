// システム監査技術者試験 過去問道場: 画面の動き
const $ = (id) => document.getElementById(id);
const LABELS = ["ア", "イ", "ウ", "エ"];
const MODE_NAMES = { random: "ランダム", unanswered: "未回答", wrong: "前回まちがえた問題", flagged: "印を付けた問題", weak: "苦手優先", list: "検索結果" };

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

// 章を読み上げ中か（show() は読み上げの準備より前に呼ばれることがあるので var で先に用意する）
var lessonSpeaking = false;

function show(section) {
  for (const id of ["home", "quiz", "empty", "exam-result", "glossary", "learn"]) $(id).hidden = id !== section;
  if (section !== "learn" && lessonSpeaking) stopSpeech(); // 章の読み上げは章を離れたら止める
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

  loadProgress(s.byCategory.map((c) => c.name)).catch((e) => console.error(e));
  loadGoal().catch((e) => console.error(e));
  loadMistakes().catch((e) => console.error(e));
  loadFrequent().catch((e) => console.error(e));
  loadLearnBanner().catch((e) => console.error(e));
  // 検索結果の「前回 ○×」を最新にする
  if (lastSearch && $("search-input").value.trim()) runSearch().catch((e) => console.error(e));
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
  if (session.mode === "list") return session.label.startsWith("「") ? `${MODE_NAMES.list} ${session.label}` : session.label;
  const parts = [MODE_NAMES[session.mode]];
  const ys = session.year ? session.year.split(",") : [];
  if (ys.length && ys.length <= 3) parts.push(ys.map(yearLabel).join("・"));
  else if (ys.length) parts.push(`${ys.length}年度分`);
  if (session.category) parts.push(session.category);
  if (session.mode === "flagged" && session.flag) parts.push(session.flag.split(",").map((c) => FLAG_NAMES[c]).join("・"));
  return parts.join(" · ");
}

async function loadNext() {
  let q;
  if (session.queue) {
    // 検索結果を順に解く
    const id = session.queue.shift();
    q = id ? await api(`/api/question?id=${encodeURIComponent(id)}`) : { done: true };
  } else {
    const params = new URLSearchParams({ mode: session.mode, year: session.year, category: session.category });
    if (session.mode === "flagged" && session.flag) params.set("flag", session.flag);
    // 印あり・苦手優先 は同じ問題が何度でも出うるので、今回すでに出した問題は除く
    if (["flagged", "weak"].includes(session.mode) && session.seen.length) params.set("exclude", session.seen.join(","));
    q = await api(`/api/next?${params}`);
  }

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

  answered = false;
  session.seen.push(q.id);
  setExamUi(false);
  renderQuestion(q);
  $("q-count").textContent = `${session.count + 1} 問目`;
  $("q-scope").textContent = scopeText();
  $("q-score").textContent = session.count ? `正解 ${session.correct}/${session.count}` : "";
}

// 問題を画面に出す（通常の演習と模試で共通）。onChoose は選択肢を押したときの動き
function renderQuestion(q, onChoose = answer) {
  stopSpeech();
  saveNote(); // 前の問題のメモを書きかけなら保存してから移る
  current = q;
  setNote(q);
  renderFlag();
  show("quiz");

  // 何年度の何問目か（例: 令和6年度 午前II 問1）と分野
  $("q-year").textContent = `${yearLabel(q.year)} 午前II 問${q.no}`;
  $("q-category").textContent = q.category ?? "";
  $("q-category").hidden = !q.category;
  $("q-source").textContent = q.source ? `出典：${q.source}` : "";
  // 何度も出ている問題は回数を出す（模試では出さない）
  const reps = exam ? [] : q.repeats ?? [];
  $("q-repeat").hidden = reps.length < 2;
  $("q-repeat").textContent = `よく出る ${reps.length}回`;
  $("q-repeat").title = reps.map((id) => shortQ(id)).join("，");
  $("repeat-line").hidden = true;
  $("q-terms").hidden = true;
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
      btn.addEventListener("click", () => onChoose(LABELS[i]));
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

const MODE_NOTES = {
  weak: "まちがえた問題・まちがえる割合が高い問題・しばらく解いていない問題ほど多く出ます。",
  exam: "選んだ年度から25問を出題し、40分で解きます。答えは採点まで出ず、前後の問題に戻って直せます。60%（15問）が合格ラインの目安です。",
};

// ホーム：「印あり」を選んだときだけ色の絞り込みを出す。選んだ色はこの端末に覚えておく
const FLAG_FILTER_KEY = "sysaudit-flag-colors";
const flagChecks = () => [...document.querySelectorAll("#flag-filter input[type=checkbox]")];
function selectedFlagColors() {
  return flagChecks().filter((b) => b.checked).map((b) => b.value);
}
function updateFlagFilter() {
  const mode = document.querySelector("input[name=mode]:checked").value;
  $("flag-filter").hidden = mode !== "flagged";
  $("mode-note").textContent = MODE_NOTES[mode] ?? "";
  $("mode-note").hidden = !MODE_NOTES[mode];
  $("start").textContent = mode === "exam" ? "模試をはじめる（40分）" : "はじめる";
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
function toggleStrike(i, force) {
  if (answered) return;
  const row = $("q-choices").children[i];
  if (!row) return;
  const on = force ?? !row.classList.contains("is-struck");
  row.classList.toggle("is-struck", on);
  const strike = row.querySelector(".quiz-strike");
  strike.setAttribute("aria-pressed", String(on));
  strike.setAttribute("aria-label", on ? `${LABELS[i]}の取り消し線を外す` : `${LABELS[i]}を消す`);
  // 模試では問題を行き来するので、どれに線を引いたか覚えておく
  if (exam && force === undefined) {
    const id = exam.questions[exam.index].id;
    const set = new Set(exam.struck[id] ?? []);
    if (on) set.add(i); else set.delete(i);
    exam.struck[id] = [...set];
    saveExam();
  }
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
  renderLessonSpeech();
  lessonSpeaking = playing === "lesson";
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
  $("answer-history").textContent = historyText(r.history);
  $("answer-history").hidden = !$("answer-history").textContent;
  renderRepeatLine(current);
  renderQuestionTerms(current).catch((e) => console.error(e));
  fb.hidden = false;

  $("q-score").textContent = `正解 ${session.correct}/${session.count}`;
  $("next").hidden = false;
  $("next").focus();
}

// ---------- ボタン・キーボード ----------
$("start").addEventListener("click", () => {
  const mode = document.querySelector("input[name=mode]:checked").value;
  if (mode === "exam") startExam(selectedYearsParam());
  else startSession({
    mode,
    year: selectedYearsParam(),
    // 3色すべて選んでいるときは空（どの色でも）
    flag: selectedFlagColors().length === FLAG_COLORS.length ? "" : selectedFlagColors().join(","),
    category: "",
  });
});
$("next").addEventListener("click", loadNext);
$("exam-prev").addEventListener("click", () => showExamQuestion(exam.index - 1));
$("exam-next").addEventListener("click", () => showExamQuestion(exam.index + 1));
$("exam-submit").addEventListener("click", () => submitExam(false));
$("exam-back").addEventListener("click", backHome);
for (const b of flagButtons()) b.addEventListener("click", () => toggleFlag(b.dataset.color));
$("quit").addEventListener("click", () => (exam ? quitExam() : backHome()));
$("back").addEventListener("click", backHome);

function backHome() {
  stopSpeech();
  session = null;
  show("home");
  loadHome();
}

document.addEventListener("keydown", (e) => {
  if ($("quiz").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  // メモなどの入力中は、文字のキーで回答や印が動かないようにする
  if (e.target.closest?.("input, textarea, select, [contenteditable]")) return;
  if (exam) {
    if (e.key === "ArrowLeft") return showExamQuestion(exam.index - 1);
    if (e.key === "ArrowRight") return showExamQuestion(exam.index + 1);
  }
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
  if (i >= 0 && exam) chooseExam(LABELS[i]);
  else if (i >= 0 && !answered) answer(LABELS[i]);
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

// ---------- 模試（25問・40分） ----------
// 本番と同じく、時間内なら前後の問題に戻って答えを変えられる。正解は採点するまで出さない。
// 途中で再読み込みしても続けられるよう、このタブの sessionStorage に状態を置く
const EXAM_KEY = "sysaudit-exam";
let exam = null; // { questions, answers: {id: "ア"}, struck: {id: [0,2]}, index, startedAt, deadline, years }
let examTimer = null;

function saveExam() {
  if (exam) sessionStorage.setItem(EXAM_KEY, JSON.stringify(exam));
  else sessionStorage.removeItem(EXAM_KEY);
}

async function startExam(years) {
  const r = await api(`/api/exam?${new URLSearchParams({ year: years })}`);
  if (!r.questions.length) {
    $("empty-title").textContent = "条件に合う問題がありません";
    $("empty-message").textContent = "年度の選び方を変えてみてください。";
    show("empty");
    return;
  }
  const now = Date.now();
  exam = { questions: r.questions, answers: {}, struck: {}, index: 0, startedAt: now,
    deadline: now + r.minutes * 60000, years };
  saveExam();
  openExam();
}

function openExam() {
  session = null;
  setExamUi(true);
  showExamQuestion(exam.index);
  clearInterval(examTimer);
  examTimer = setInterval(tickExam, 1000);
  tickExam();
}

// 通常の演習と模試で、出し分ける部品を切り替える
function setExamUi(on) {
  $("exam-bar").hidden = !on;
  $("exam-nav").hidden = !on;
  $("quit").textContent = on ? "模試をやめる" : "終了して成績を見る";
  for (const id of ["q-count", "q-scope", "q-score"]) $(id).hidden = on;
  document.body.classList.toggle("is-exam", on);
}

function showExamQuestion(i) {
  exam.index = Math.max(0, Math.min(i, exam.questions.length - 1));
  saveExam();
  const q = exam.questions[exam.index];
  renderQuestion(q, chooseExam);
  answered = false;
  for (const s of exam.struck[q.id] ?? []) toggleStrike(s, true);
  renderExamChoice();
  renderExamNav();
}

function chooseExam(label) {
  const q = exam.questions[exam.index];
  // もう一度同じ選択肢を押すと取り消す
  if (exam.answers[q.id] === label) delete exam.answers[q.id];
  else exam.answers[q.id] = label;
  saveExam();
  renderExamChoice();
  renderExamNav();
}

function renderExamChoice() {
  const chosen = exam.answers[exam.questions[exam.index].id];
  for (const b of document.querySelectorAll(".quiz-choice")) {
    const on = b.dataset.label === chosen;
    b.classList.toggle("is-selected", on);
    b.setAttribute("aria-pressed", String(on));
  }
}

function renderExamNav() {
  const n = exam.questions.length;
  const done = exam.questions.filter((q) => exam.answers[q.id]).length;
  $("exam-progress").textContent = `${exam.index + 1} / ${n} 問目 · 回答 ${done}/${n}`;
  $("exam-prev").disabled = exam.index === 0;
  $("exam-next").disabled = exam.index === n - 1;
  $("exam-grid").replaceChildren(
    ...exam.questions.map((q, i) => {
      const b = el("button", "exam-cell", String(i + 1));
      b.type = "button";
      b.classList.toggle("is-answered", Boolean(exam.answers[q.id]));
      b.classList.toggle("is-current", i === exam.index);
      if (i === exam.index) b.setAttribute("aria-current", "true");
      b.setAttribute("aria-label", `${i + 1}問目${exam.answers[q.id] ? `（${exam.answers[q.id]}）` : "（未回答）"}`);
      b.addEventListener("click", () => showExamQuestion(i));
      return b;
    })
  );
}

function tickExam() {
  if (!exam) return;
  const left = Math.max(0, exam.deadline - Date.now());
  const m = Math.floor(left / 60000);
  const sec = Math.floor((left % 60000) / 1000);
  $("exam-timer").textContent = `残り ${m}:${String(sec).padStart(2, "0")}`;
  $("exam-timer").classList.toggle("is-low", left < 5 * 60000);
  if (left === 0) submitExam(true);
}

let submitting = false;
async function submitExam(timeUp = false) {
  if (!exam || submitting) return;
  const left = exam.questions.filter((q) => !exam.answers[q.id]).length;
  if (!timeUp && !confirm(left ? `未回答が ${left} 問あります。採点しますか？` : "採点しますか？")) return;
  submitting = true;
  clearInterval(examTimer);
  stopSpeech();
  try {
    const durationSec = Math.round((Math.min(Date.now(), exam.deadline) - exam.startedAt) / 1000);
    const r = await api("/api/exam", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        answers: exam.questions.map((q) => ({ questionId: q.id, chosen: exam.answers[q.id] ?? null })),
        durationSec,
        years: exam.years,
      }),
    });
    renderExamResult(exam, r, durationSec, timeUp);
    exam = null;
    saveExam();
  } catch {
    examTimer = setInterval(tickExam, 1000); // 通信に失敗したら続けられるようにする
  } finally {
    submitting = false;
  }
}

function quitExam() {
  if (!confirm("模試をやめますか？ 答えは記録されません。")) return;
  clearInterval(examTimer);
  exam = null;
  saveExam();
  setExamUi(false);
  backHome();
}

function renderExamResult(ex, r, durationSec, timeUp) {
  setExamUi(false);
  const rate = pct(r.correct, r.total);
  const pass = r.correct / r.total >= r.passLine;
  const need = Math.ceil(r.total * r.passLine);
  $("exam-score").textContent = `${r.correct} / ${r.total}`;
  $("exam-verdict").textContent = pass ? `合格ライン突破（${rate}%）` : `合格ラインまであと ${need - r.correct} 問（${rate}%）`;
  $("exam-verdict").className = `exam-verdict ${pass ? "is-pass" : "is-fail"}`;
  $("exam-meta").textContent = `合格ライン ${need} 問（60%）· かかった時間 ${Math.floor(durationSec / 60)}分${durationSec % 60}秒`
    + (timeUp ? " · 時間切れ" : "") + (r.answered < r.total ? ` · 未回答 ${r.total - r.answered} 問` : "");

  // 分野別
  const byCat = new Map();
  ex.questions.forEach((q, i) => {
    const c = q.category ?? "未分類";
    const v = byCat.get(c) ?? { total: 0, correct: 0 };
    v.total++;
    if (r.results[i].correct) v.correct++;
    byCat.set(c, v);
  });
  $("exam-by-category").replaceChildren(
    ...[...byCat].sort((a, b) => b[1].total - a[1].total).map(([c, v]) => {
      const li = el("li", "exam-cat");
      li.append(el("span", "exam-cat-name", c), el("span", "exam-cat-num", `${v.correct}/${v.total}`));
      if (v.correct / v.total < 0.6) li.classList.add("is-low");
      return li;
    })
  );

  // 1問ずつの結果（開くと問題文と解説）
  $("exam-review").replaceChildren(
    ...ex.questions.map((q, i) => {
      const res = r.results[i];
      const d = el("details", `exam-item ${res.correct ? "is-correct" : "is-wrong"}`);
      const sum = el("summary");
      sum.append(
        el("span", "exam-item-mark", res.correct ? "○" : "×"),
        el("span", "exam-item-no", `${i + 1}.`),
        el("span", "exam-item-title", `${yearLabel(q.year)} 問${q.no}`),
        el("span", "exam-item-ans", res.chosen ? `あなた ${res.chosen} / 正解 ${res.answer}` : `未回答 / 正解 ${res.answer}`),
      );
      const body = el("div", "exam-item-body");
      body.append(el("p", "quiz-question", q.body));
      const ol = el("ol", "exam-item-choices");
      q.choices.forEach((c, k) => {
        const li = el("li", null, `${LABELS[k]}　${c}`);
        if (LABELS[k] === res.answer) li.classList.add("is-answer");
        else if (LABELS[k] === res.chosen) li.classList.add("is-chosen");
        ol.append(li);
      });
      body.append(ol, el("p", "quiz-explain", res.explanation ?? ""));
      d.append(sum, body);
      return d;
    })
  );
  show("exam-result");
}

// ---------- 検索 ----------
let lastSearch = null; // { q, ids }

async function runSearch(e) {
  e?.preventDefault();
  const q = $("search-input").value.trim();
  const list = $("search-results");
  if (!q) {
    list.replaceChildren();
    $("search-summary").textContent = "";
    $("search-solve").hidden = true;
    return;
  }
  const r = await api(`/api/search?${new URLSearchParams({ q })}`);
  lastSearch = { q, ids: r.results.map((x) => x.id) };
  $("search-summary").textContent = r.results.length
    ? `${r.more ? "100件以上" : `${r.results.length} 件`}見つかりました${r.more ? "（先頭の100件）" : ""}`
    : "見つかりませんでした";
  $("search-solve").hidden = !r.results.length;
  list.replaceChildren(
    ...r.results.map((x) => {
      const li = el("li", "search-item");
      const head = el("div", "search-item-head");
      head.append(el("span", "search-item-title", `${yearLabel(x.year)} 問${x.no}`));
      if (x.category) head.append(el("span", "chip", x.category));
      const st = x.last === null ? ["未回答", "is-none"] : x.last ? ["前回 ○", "is-ok"] : ["前回 ×", "is-ng"];
      head.append(el("span", `search-item-last ${st[1]}`, st[0]));
      for (const c of FLAG_COLORS) if (x.flags.includes(c)) {
        const dot = el("i", "quiz-flag-dot search-item-flag");
        dot.dataset.color = c;
        dot.title = `${FLAG_NAMES[c]}の印`;
        head.append(dot);
      }
      const where = el("span", "search-item-where", `一致：${x.in.join("・")}`);
      head.append(where);
      const body = el("p", "search-item-body", x.body.length > 110 ? `${x.body.slice(0, 110)}…` : x.body);
      const btn = el("button", "quiz-small", "解く");
      btn.type = "button";
      btn.addEventListener("click", () => startList([x.id], `「${q}」`));
      li.append(head, body);
      if (x.note) li.append(el("p", "mistake-trap", `メモ：${x.note.length > 60 ? `${x.note.slice(0, 60)}…` : x.note}`));
      li.append(btn);
      return li;
    })
  );
}

// 指定した問題を順に解く（検索結果から）
function startList(ids, label) {
  session = { mode: "list", label, queue: [...ids], year: "", category: "", count: 0, correct: 0, seen: [] };
  loadNext();
}

$("search-form").addEventListener("submit", runSearch);
$("search-solve").addEventListener("click", () => {
  if (lastSearch?.ids.length) startList(lastSearch.ids, `「${lastSearch.q}」`);
});

// ---------- 進捗グラフ ----------
// 色は1系列ずつ（アクセント色）。分野は色分けせず、分野ごとの小さなグラフを並べる
const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

// グラフの上に出す説明（マウスを乗せた／タップしたところの値）
function attachTip(chart, target, text) {
  const show = (ev) => {
    const tip = chart.querySelector(".chart-tip");
    tip.textContent = text;
    tip.hidden = false;
    const box = chart.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    // 吹き出しが枠からはみ出さないよう、吹き出しの幅で位置を抑える
    const half = tip.offsetWidth / 2;
    const x = Math.min(Math.max(r.left + r.width / 2 - box.left, half), Math.max(box.width - half, half));
    tip.style.left = `${x}px`;
    tip.style.top = `${Math.max(r.top - box.top - 8, 0)}px`;
    chart.querySelectorAll(".is-hover").forEach((n) => n.classList.remove("is-hover"));
    target.classList.add("is-hover");
  };
  target.addEventListener("mouseenter", show);
  target.addEventListener("focus", show);
  target.addEventListener("click", show);
}
function hideTip(chart) {
  chart.addEventListener("mouseleave", () => {
    chart.querySelector(".chart-tip").hidden = true;
    chart.querySelectorAll(".is-hover").forEach((n) => n.classList.remove("is-hover"));
  });
}
function chartBox(id) {
  const box = $(id);
  const tip = el("div", "chart-tip");
  tip.hidden = true;
  tip.setAttribute("role", "status");
  box.replaceChildren(tip);
  hideTip(box);
  return box;
}
const niceMax = (v) => {
  if (v <= 5) return 5;
  const step = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / step) * step;
};
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

// 日ごとの回答数（30日）
function drawDaily(p) {
  const box = chartBox("chart-daily");
  const days = [];
  const end = new Date(`${p.today}T00:00:00Z`);
  for (let i = 29; i >= 0; i--) days.push(new Date(end - i * 86400000).toISOString().slice(0, 10));
  const map = new Map(p.daily.map((d) => [d.day, d]));
  const rows = days.map((d) => ({ day: d, answered: map.get(d)?.answered ?? 0, correct: map.get(d)?.correct ?? 0 }));
  const total = rows.reduce((a, r) => a + r.answered, 0);
  const active = rows.filter((r) => r.answered).length;
  $("daily-summary").textContent = `直近30日で ${total} 問・${active} 日`;

  // 画面の幅に合わせて描く（拡大・縮小で文字が小さくならないように）
  const W = Math.max(280, Math.round(box.clientWidth || 640)), H = 180, L = 34, R = 8, T = 12, B = 24;
  const max = niceMax(Math.max(...rows.map((r) => r.answered), 1));
  const pw = (W - L - R) / rows.length;
  const bw = Math.min(pw - 2, 14);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img",
    "aria-label": `日ごとの回答数。直近30日で合計${total}問` });
  for (const v of Number.isInteger(max / 2) ? [0, max / 2, max] : [0, max]) {
    s.append(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "chart-grid" }));
    s.append(svg("text", { x: L - 6, y: y(v) + 4, class: "chart-axis", "text-anchor": "end" }, String(v)));
  }
  rows.forEach((r, i) => {
    const x = L + i * pw + (pw - bw) / 2;
    const every = W < 480 ? 14 : 7;
    if (i % every === (every === 7 ? 2 : 1) || i === rows.length - 1) {
      s.append(svg("text", { x: x + bw / 2, y: H - 6, class: "chart-axis", "text-anchor": "middle" }, i === rows.length - 1 ? "今日" : md(r.day)));
    }
    if (r.answered) {
      const h = y(0) - y(r.answered);
      const rr = Math.min(4, h / 2, bw / 2);
      // 上だけ角丸（下は基線にそろえて四角）
      s.append(svg("path", { class: "chart-bar", d:
        `M${x},${y(0)} V${y(r.answered) + rr} Q${x},${y(r.answered)} ${x + rr},${y(r.answered)} H${x + bw - rr} Q${x + bw},${y(r.answered)} ${x + bw},${y(r.answered) + rr} V${y(0)} Z` }));
    }
    // 当たり判定は列全体（細い棒でも押しやすく）
    const hit = svg("rect", { x: L + i * pw, y: T, width: pw, height: H - T - B, class: "chart-hit", tabindex: "0" });
    attachTip(box, hit, r.answered
      ? `${md(r.day)}：${r.answered} 問（正答率 ${pct(r.correct, r.answered)}%）`
      : `${md(r.day)}：0 問`);
    s.append(hit);
  });
  box.append(s);
  fillTable("table-daily", ["日付", "回答数", "正解", "正答率"],
    rows.filter((r) => r.answered).map((r) => [r.day, r.answered, r.correct, `${pct(r.correct, r.answered)}%`]));
}

// 分野ごとの週別正答率（12週）。60%の合格ラインを点線で
function drawWeekly(p, categories) {
  const wrap = $("chart-weekly");
  const weeks = [];
  const today = new Date(`${p.today}T00:00:00Z`);
  const monday = new Date(today - ((today.getUTCDay() + 6) % 7) * 86400000);
  for (let i = 11; i >= 0; i--) weeks.push(new Date(monday - i * 7 * 86400000).toISOString().slice(0, 10));
  wrap.replaceChildren();
  const tableRows = [];
  for (const cat of categories) {
    const rows = weeks.map((w) => {
      const r = p.weekly.find((x) => x.week === w && x.category === cat);
      return { week: w, answered: r?.answered ?? 0, correct: r?.correct ?? 0 };
    });
    const sumA = rows.reduce((a, r) => a + r.answered, 0);
    const sumC = rows.reduce((a, r) => a + r.correct, 0);
    const card = el("div", "chart-card");
    const head = el("div", "chart-card-head");
    head.append(el("span", "chart-card-name", cat),
      el("span", "chart-card-value", sumA ? `${pct(sumC, sumA)}%` : "-"));
    card.append(head);
    const box = el("div", "chart-box");
    const tip = el("div", "chart-tip");
    tip.hidden = true;
    box.append(tip);
    hideTip(box);
    card.append(box);
    wrap.append(card); // 幅を測るため先に置く

    const W = Math.max(160, Math.round(box.clientWidth || 220)), H = 90, L = 8, R = 8, T = 8, B = 8;
    const x = (i) => L + (W - L - R) * (i / (weeks.length - 1));
    const y = (v) => T + (H - T - B) * (1 - v);
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img",
      "aria-label": `${cat}の週ごとの正答率。12週で ${sumA} 問` });
    s.append(svg("line", { x1: L, x2: W - R, y1: y(0), y2: y(0), class: "chart-grid" }));
    s.append(svg("line", { x1: L, x2: W - R, y1: y(0.6), y2: y(0.6), class: "chart-ref" }));
    // 回答のない週は線を切る
    let d = "";
    let prev = false;
    rows.forEach((r, i) => {
      if (!r.answered) { prev = false; return; }
      d += `${prev ? "L" : "M"}${x(i)},${y(r.correct / r.answered)} `;
      prev = true;
    });
    if (d) s.append(svg("path", { d, class: "chart-line" }));
    rows.forEach((r, i) => {
      if (r.answered) s.append(svg("circle", { cx: x(i), cy: y(r.correct / r.answered), r: 4, class: "chart-dot" }));
      const hit = svg("rect", { x: x(i) - (W / weeks.length) / 2, y: 0, width: W / weeks.length, height: H, class: "chart-hit", tabindex: "0" });
      attachTip(box, hit, r.answered
        ? `${md(r.week)}の週：${pct(r.correct, r.answered)}%（${r.correct}/${r.answered}問）`
        : `${md(r.week)}の週：回答なし`);
      s.append(hit);
      if (r.answered) tableRows.push([cat, r.week, r.answered, r.correct, `${pct(r.correct, r.answered)}%`]);
    });
    box.append(s);
    card.append(el("div", "chart-card-foot", sumA ? `12週で ${sumA} 問` : "12週の回答なし"));
  }
  fillTable("table-weekly", ["分野", "週（月曜）", "回答数", "正解", "正答率"], tableRows);
}

// 模試の点数（最近20回）
function drawExams(p) {
  const sec = $("exam-history");
  sec.hidden = !p.exams.length;
  if (!p.exams.length) return;
  const box = chartBox("chart-exams");
  const rows = p.exams;
  const W = Math.max(280, Math.round(box.clientWidth || 640)), H = 170, L = 40, R = 70, T = 14, B = 24;
  const n = rows.length;
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (W - L - R) * (i / (n - 1)));
  const y = (v) => T + (H - T - B) * (1 - v);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart-svg", role: "img",
    "aria-label": `模試の得点の推移。直近 ${n} 回` });
  for (const v of [0, 0.5, 1]) {
    s.append(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "chart-grid" }));
    s.append(svg("text", { x: L - 6, y: y(v) + 4, class: "chart-axis", "text-anchor": "end" }, `${v * 100}%`));
  }
  s.append(svg("line", { x1: L, x2: W - R, y1: y(0.6), y2: y(0.6), class: "chart-ref" }));
  s.append(svg("text", { x: W - R + 6, y: y(0.6) + 4, class: "chart-ref-label" }, "合格 60%"));
  const pts = rows.map((r, i) => [x(i), y(r.correct / r.total)]);
  if (n > 1) s.append(svg("path", { d: pts.map(([a, b], i) => `${i ? "L" : "M"}${a},${b}`).join(" "), class: "chart-line" }));
  rows.forEach((r, i) => {
    const when = new Date(r.taken_at);
    const label = `${when.getMonth() + 1}/${when.getDate()}`;
    s.append(svg("circle", { cx: pts[i][0], cy: pts[i][1], r: 4.5, class: "chart-dot" }));
    if (i === 0 || i === n - 1 || n <= 8) {
      s.append(svg("text", { x: pts[i][0], y: H - 6, class: "chart-axis", "text-anchor": "middle" }, label));
    }
    const hw = n === 1 ? 40 : (W - L - R) / (n - 1) / 2;
    const hit = svg("rect", { x: pts[i][0] - hw, y: 0, width: hw * 2, height: H, class: "chart-hit", tabindex: "0" });
    attachTip(box, hit, `${label}：${r.correct}/${r.total}問（${pct(r.correct, r.total)}%）· ${Math.round(r.duration_sec / 60)}分`);
    s.append(hit);
  });
  // 最新の点数だけ線の端に書く
  const lastR = rows[n - 1];
  s.append(svg("text", { x: pts[n - 1][0] + 8, y: pts[n - 1][1] - 8, class: "chart-end-label" }, `${pct(lastR.correct, lastR.total)}%`));
  box.append(s);
  fillTable("table-exams", ["日時", "得点", "回答", "時間"],
    rows.map((r) => [new Date(r.taken_at).toLocaleString("ja-JP"), `${r.correct}/${r.total}`, `${r.answered}/${r.total}`, `${Math.round(r.duration_sec / 60)}分`]));
}

function fillTable(id, head, rows) {
  const t = $(id);
  const thead = el("thead");
  const tr = el("tr");
  for (const h of head) tr.append(el("th", null, h));
  thead.append(tr);
  const tbody = el("tbody");
  for (const r of rows) {
    const row = el("tr");
    for (const c of r) row.append(el("td", null, String(c)));
    tbody.append(row);
  }
  if (!rows.length) {
    const row = el("tr");
    const td = el("td", null, "まだ記録がありません");
    td.colSpan = head.length;
    row.append(td);
    tbody.append(row);
  }
  t.replaceChildren(thead, tbody);
}

let progressData = null;
function drawProgress() {
  if (!progressData) return;
  drawDaily(progressData.p);
  drawWeekly(progressData.p, progressData.categories);
  drawExams(progressData.p);
}
async function loadProgress(categories) {
  progressData = { p: await api("/api/progress"), categories };
  drawProgress();
}
// 画面の幅が変わったら描き直す
let resizeTimer = null;
let lastWidth = window.innerWidth;
window.addEventListener("resize", () => {
  if (window.innerWidth === lastWidth) return; // スマホでアドレスバーが出入りしただけのときは描き直さない
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (!$("home").hidden) drawProgress(); }, 200);
});

// ---------- メモ ----------
// 書くと少し待って自動で保存する。問題を移るときは、待たずに保存する
let noteTimer = null;
let noteSaved = "";

function setNote(q) {
  clearTimeout(noteTimer);
  noteSaved = q.note ?? "";
  $("note-text").value = noteSaved;
  $("note-box").open = Boolean(noteSaved);
  $("note-state").textContent = "";
  updateNotePreview();
}

// 閉じているときは1行目だけ見せる
function updateNotePreview() {
  const t = $("note-text").value.trim();
  $("note-preview").textContent = !$("note-box").open && t ? t.split("\n")[0].slice(0, 40) : "";
}

async function saveNote() {
  clearTimeout(noteTimer);
  const q = current;
  const text = $("note-text").value.trim();
  if (!q || text === noteSaved) return;
  noteSaved = text;
  $("note-state").textContent = "保存中…";
  try {
    const r = await api("/api/notes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: q.id, text }),
    });
    q.note = r.text;
    if (exam) saveExam();
    if (current === q) $("note-state").textContent = "保存しました";
  } catch {
    noteSaved = null; // 次の入力でもう一度保存する
    if (current === q) $("note-state").textContent = "保存できませんでした";
  }
}

$("note-text").addEventListener("input", () => {
  $("note-state").textContent = "";
  clearTimeout(noteTimer);
  noteTimer = setTimeout(saveNote, 800);
});
$("note-text").addEventListener("blur", saveNote);
$("note-box").addEventListener("toggle", () => {
  updateNotePreview();
  if ($("note-box").open && !$("note-text").value) $("note-text").focus();
});

// ---------- 自分の記録（回答のあとに出す） ----------
function historyText(h) {
  if (!h || h.attempts <= 1) return "";
  const wrong = Object.entries(h.wrongChoices).sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} を ${n}回`).join("、");
  return `この問題の記録：${h.attempts}回中 ${h.correct}回正解` + (wrong ? `。まちがえたときは ${wrong} 選んでいます` : "");
}

// ---------- よく引っかかる問題 ----------
let mistakeIds = [];
const MISTAKES_SHOWN = 5;
let mistakesOpen = false;
async function loadMistakes() {
  const r = await api("/api/mistakes");
  const list = r.results;
  mistakeIds = list.map((x) => x.id);
  const repeat = list.filter((x) => x.wrong >= 2).length;
  $("mistakes-summary").textContent = list.length
    ? `${list.length} 問${repeat ? `（うち2回以上まちがい ${repeat} 問）` : ""}`
    : "まだありません。まちがえた問題がここに集まります。";
  $("mistakes-solve").hidden = !list.length;

  // 分野ごとの問題数（多い順）
  const cats = new Map();
  for (const x of list) if (x.category) cats.set(x.category, (cats.get(x.category) || 0) + 1);
  $("mistakes-cats").textContent = cats.size
    ? "分野：" + [...cats].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join("／")
    : "";

  $("mistakes").replaceChildren(
    ...list.map((x, i) => {
      const li = el("li", "mistake-row");
      if (i >= MISTAKES_SHOWN) li.classList.add("is-extra");
      const btn = el("button", "mistake-btn");
      btn.type = "button";
      btn.append(
        el("span", "mistake-id", `${yearLabel(x.year)} 問${x.no}`),
        el("span", "mistake-cat", x.category || ""),
        el("span", "mistake-count", `${x.wrong}/${x.attempts} まちがい`),
        el("span", "mistake-trap", x.trap ? `${x.trap.label} を選びがち` : ""),
      );
      btn.addEventListener("click", () => startList([x.id], "よく引っかかる問題"));
      li.append(btn);
      return li;
    }),
  );
  renderMistakesMore(list.length);
}
function renderMistakesMore(n) {
  const more = $("mistakes-more");
  more.hidden = n <= MISTAKES_SHOWN;
  more.textContent = mistakesOpen ? "閉じる" : `残り ${n - MISTAKES_SHOWN} 問を表示`;
  $("mistakes").classList.toggle("is-open", mistakesOpen);
}
$("mistakes-more").addEventListener("click", () => {
  mistakesOpen = !mistakesOpen;
  renderMistakesMore(mistakeIds.length);
});
$("mistakes-solve").addEventListener("click", () => {
  if (mistakeIds.length) startList(mistakeIds, "よく引っかかる問題");
});

// ---------- 試験日と1日の目標 ----------
let goal = null;
async function loadGoal() {
  goal = await api("/api/goal");
  renderGoal();
}

function renderGoal() {
  const items = [];
  if (goal.examDate) {
    const days = Math.round((Date.parse(goal.examDate) - Date.parse(goal.today)) / 86400000);
    const [, m, d] = goal.examDate.split("-").map(Number);
    const box = el("div", "goal-item");
    if (days > 0) box.append(el("div", "goal-big", `${days}`), el("div", "goal-label", `日　試験まで（${m}月${d}日）`));
    else if (days === 0) box.append(el("div", "goal-big", "今日"), el("div", "goal-label", "試験日です。がんばってください"));
    else box.append(el("div", "goal-label", `試験日（${m}月${d}日）を過ぎました。次の試験日を設定しましょう`));
    items.push(box);
  }
  if (goal.dailyGoal) {
    const done = goal.todayAnswered;
    const box = el("div", "goal-item goal-today");
    const reached = done >= goal.dailyGoal;
    box.append(
      el("div", "goal-big", `${done}`),
      el("div", "goal-label", `/ ${goal.dailyGoal} 問　今日${reached ? "の目標を達成しました" : `（あと ${goal.dailyGoal - done} 問）`}`),
    );
    const bar = el("div", "goal-bar");
    const fill = el("div", "goal-fill");
    fill.style.width = `${Math.min(100, (done / goal.dailyGoal) * 100)}%`;
    if (reached) box.classList.add("is-reached");
    bar.append(fill);
    box.append(bar);
    items.push(box);
  }
  if (!items.length) items.push(el("p", "goal-empty", "試験日と1日の目標を決めると、ここに試験までの日数と今日の進み具合が出ます。"));
  $("goal-items").replaceChildren(...items);
  $("goal-edit").textContent = goal.examDate || goal.dailyGoal ? "変更" : "試験日と目標を設定";
}

function openGoalForm(on) {
  $("goal-form").hidden = !on;
  $("goal-view").hidden = on;
  if (on) {
    $("goal-date").value = goal?.examDate ?? "";
    $("goal-daily").value = goal?.dailyGoal ?? "";
    $("goal-date").focus();
  }
}
$("goal-edit").addEventListener("click", () => openGoalForm(true));
$("goal-cancel").addEventListener("click", () => openGoalForm(false));
$("goal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const daily = $("goal-daily").value ? Number($("goal-daily").value) : null;
  if (daily !== null && !(Number.isInteger(daily) && daily >= 1 && daily <= 500)) {
    $("goal-daily").setCustomValidity("1〜500 の整数を入れてください");
    $("goal-daily").reportValidity();
    return;
  }
  goal = await api("/api/goal", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ examDate: $("goal-date").value || null, dailyGoal: daily }),
  });
  renderGoal();
  openGoalForm(false);
});
$("goal-daily").addEventListener("input", () => $("goal-daily").setCustomValidity(""));

// ---------- 初期化 ----------
async function init() {
  buildYearChecks(await api("/api/years"));
  updateFlagFilter();
  // 模試の途中で再読み込みしたときは続きから
  try { exam = JSON.parse(sessionStorage.getItem(EXAM_KEY)); } catch { exam = null; }
  if (exam?.questions?.length) {
    openExam(); // 時間が過ぎていれば、すぐ採点される
    loadHome();
    return;
  }
  exam = null;

  await loadHome();
}

init().catch((e) => console.error(e));

// ---------- よく出る問題 ----------
// 'R03-05' → '令和3年度 問5'
function shortQ(id) {
  const [y, n] = id.split("-");
  return `${yearLabel(y)} 問${Number(n)}`;
}

// 回答後：同じ問題が出たほかの年度
function renderRepeatLine(q) {
  const others = (q.repeats ?? []).filter((id) => id !== q.id);
  const line = $("repeat-line");
  line.hidden = exam != null || !others.length;
  line.textContent = others.length ? `同じ問題が ${others.map(shortQ).join("，")} にも出ています（全${others.length + 1}回）` : "";
}

const FREQUENT_SHOWN = 5;
let frequentOpen = false;
let frequentIds = [];
async function loadFrequent() {
  const { groups } = await api("/api/frequent");
  frequentIds = groups.map((g) => g.latest.id);
  const total = groups.reduce((n, g) => n + g.count, 0);
  $("frequent-summary").textContent = groups.length
    ? `${groups.length} 問が2回以上出ています（のべ ${total} 問）`
    : "";
  $("frequent-solve").hidden = !groups.length;
  $("frequent").replaceChildren(
    ...groups.map((g, i) => {
      const li = el("li", "mistake-row");
      if (i >= FREQUENT_SHOWN) li.classList.add("is-extra");
      const btn = el("button", "mistake-btn frequent-btn");
      btn.type = "button";
      const last = el("span", "mistake-trap", g.last == null ? "未回答" : g.last ? "前回 ○" : "前回 ×");
      if (g.last != null) last.classList.add(g.last ? "is-ok" : "is-ng");
      btn.append(
        el("span", "mistake-id", shortQ(g.latest.id)),
        el("span", "mistake-cat", g.latest.category || ""),
        el("span", "frequent-count", `${g.count}回`),
        last,
      );
      btn.addEventListener("click", () => startList([g.latest.id], "よく出る問題"));
      li.append(btn);
      return li;
    }),
  );
  const more = $("frequent-more");
  more.hidden = groups.length <= FREQUENT_SHOWN;
  more.textContent = frequentOpen ? "閉じる" : `残り ${groups.length - FREQUENT_SHOWN} 問を表示`;
  $("frequent").classList.toggle("is-open", frequentOpen);
}
$("frequent-more").addEventListener("click", () => {
  frequentOpen = !frequentOpen;
  $("frequent").classList.toggle("is-open", frequentOpen);
  $("frequent-more").textContent = frequentOpen ? "閉じる" : `残り ${frequentIds.length - FREQUENT_SHOWN} 問を表示`;
});
$("frequent-solve").addEventListener("click", () => {
  if (frequentIds.length) startList(frequentIds, "よく出る問題（多い順）");
});

// ---------- 用語集 ----------
let glossaryData = null;     // { terms: [...] }
let termsByQuestion = null;  // 問題 ID → その問題が中心の用語
let glossaryCat = "";
let glossaryReturn = "home";

async function loadGlossary() {
  if (glossaryData) return glossaryData;
  glossaryData = await api("/api/glossary");
  termsByQuestion = new Map();
  for (const t of glossaryData.terms) {
    for (const q of t.questions) {
      if (!q.main) continue;
      if (!termsByQuestion.has(q.id)) termsByQuestion.set(q.id, []);
      termsByQuestion.get(q.id).push(t.term);
    }
  }
  return glossaryData;
}

// 回答後：この問題に出てくる用語（押すと用語集で開く）
async function renderQuestionTerms(q) {
  await loadGlossary();
  if (current !== q) return;
  const terms = termsByQuestion.get(q.id) ?? [];
  const box = $("q-terms");
  box.hidden = exam != null || !terms.length;
  box.replaceChildren(
    el("span", "quiz-terms-label", "用語："),
    ...terms.map((name) => {
      const b = el("button", "quiz-term", name);
      b.type = "button";
      b.addEventListener("click", () => openGlossary(name));
      return b;
    }),
  );
}

async function openGlossary(term) {
  const from = ["quiz", "exam-result", "home", "learn"].find((id) => !$(id).hidden);
  if (from) glossaryReturn = from;
  await loadGlossary();
  if (term) {
    $("glossary-search").value = "";
    glossaryCat = "";
  }
  renderGlossary(term);
  show("glossary");
  if (term) {
    const d = [...document.querySelectorAll("#glossary-list details")].find((x) => x.dataset.term === term);
    if (d) {
      d.open = true;
      d.scrollIntoView({ block: "start" });
    }
  }
}

function renderGlossary() {
  const terms = glossaryData.terms;
  const cats = [...new Set(terms.map((t) => t.category))];
  $("glossary-cats").replaceChildren(
    ...["", ...cats].map((c) => {
      const b = el("button", "glossary-cat", c || "すべて");
      b.type = "button";
      b.setAttribute("aria-pressed", String(c === glossaryCat));
      b.addEventListener("click", () => {
        glossaryCat = c;
        renderGlossary();
      });
      return b;
    }),
  );
  const words = $("glossary-search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = terms.filter(
    (t) => (!glossaryCat || t.category === glossaryCat) &&
      words.every((w) => (t.term + " " + t.description).toLowerCase().includes(w)),
  );
  $("glossary-count").textContent = `${shown.length} 語`;
  $("glossary-list").replaceChildren(...shown.map(termEntry));
}

function termEntry(t) {
  const d = el("details", "term");
  d.dataset.term = t.term;
  const main = t.questions.filter((q) => q.main).map((q) => q.id);
  const other = t.questions.filter((q) => !q.main).map((q) => q.id);
  const sum = el("summary", "term-summary");
  sum.append(el("span", "term-name", t.term), el("span", "chip", t.category), el("span", "term-count", `${main.length || other.length}問`));
  d.append(sum, el("p", "term-desc", t.description));
  const list = (label, ids) => {
    if (!ids.length) return null;
    const box = el("div", "term-qs");
    box.append(el("span", "term-qs-label", label));
    for (const id of ids) {
      const b = el("button", "term-q", shortQ(id));
      b.type = "button";
      b.addEventListener("click", () => {
        if (exam) return; // 模試の途中は移らない
        startList([id], `用語集：${t.term}`);
      });
      box.append(b);
    }
    return box;
  };
  const a = list("この用語が中心の問題", main);
  const b = list("解説などに出てくる問題", other);
  if (a) d.append(a);
  if (b) d.append(b);
  const ids = main.length ? main : other;
  if (ids.length > 1 && !exam) {
    const solve = el("button", "quiz-small term-solve", `この用語の問題を解く（${ids.length}問）`);
    solve.type = "button";
    solve.addEventListener("click", () => startList(ids, `用語集：${t.term}`));
    d.append(solve);
  }
  return d;
}

$("open-glossary").addEventListener("click", () => openGlossary().catch((e) => showError(e.message)));
$("glossary-search").addEventListener("input", () => renderGlossary());
$("glossary-back").addEventListener("click", () => {
  if (glossaryReturn === "home") loadHome().catch((e) => console.error(e));
  show(glossaryReturn);
});

// ---------- 基礎講座 ----------
// 章は seed/lessons.json から作る。本文の blocks は 文字列（段落）／{list}／{point}／{table}
let lessonCurrent = null; // 開いている章

async function loadLearnBanner() {
  const { lessons } = await api("/api/lessons");
  $("learn-banner").hidden = !lessons.length;
  const read = lessons.filter((l) => l.read).length;
  const next = lessons.find((l) => !l.read);
  $("learn-banner-sub").textContent = read === lessons.length
    ? `全${lessons.length}章を読みました。確認問題で仕上げましょう`
    : `${read} / ${lessons.length} 章を読みました。次は「${next.title}」`;
}

async function openLearn() {
  if (exam) return; // 模試の途中は移らない
  stopSpeech();
  const { lessons } = await api("/api/lessons");
  const read = lessons.filter((l) => l.read).length;
  $("learn-count").textContent = `全${lessons.length}章（読んだ章 ${read}）`;
  $("lesson-list").replaceChildren(...lessons.map((l, i) => {
    const li = el("li", "lesson-item");
    const b = el("button", "lesson-item-btn");
    b.type = "button";
    const head = el("span", "lesson-item-head");
    head.append(el("span", "lesson-item-no", `第${i + 1}章`), el("span", "lesson-item-title", l.title));
    const meta = el("span", "lesson-item-meta");
    if (l.read) meta.append(el("span", "lesson-item-read", "読んだ"));
    if (l.total) meta.append(el("span", "lesson-item-solved", `確認問題 ${l.solved}/${l.total} 正解`));
    b.append(head, el("span", "lesson-item-summary", l.summary), meta);
    b.addEventListener("click", () => openLesson(l.id).catch((e) => showError(e.message)));
    li.append(b);
    return li;
  }));
  $("learn-index").hidden = false;
  $("lesson").hidden = true;
  show("learn");
}

function lessonBlock(b) {
  if (typeof b === "string") return el("p", "lesson-p", b);
  if (b.list) {
    const ul = el("ul", "lesson-list-ul");
    ul.append(...b.list.map((x) => el("li", null, x)));
    return ul;
  }
  if (b.point) {
    const d = el("div", "lesson-point");
    d.append(el("span", "lesson-point-label", "試験のポイント"), el("p", null, b.point));
    return d;
  }
  if (b.table) {
    const wrap = el("div", "lesson-table-wrap");
    const t = el("table", "lesson-table");
    const tr = el("tr");
    tr.append(...b.table.head.map((h) => el("th", null, h)));
    const thead = el("thead");
    thead.append(tr);
    const tbody = el("tbody");
    for (const row of b.table.rows) {
      const r = el("tr");
      r.append(...row.map((c, i) => el(i === 0 && b.table.head[0] === "" ? "th" : "td", null, c)));
      tbody.append(r);
    }
    t.append(thead, tbody);
    wrap.append(t);
    return wrap;
  }
  return el("p", "lesson-p", "");
}

async function openLesson(id) {
  if (exam) return;
  stopSpeech();
  const l = await api(`/api/lesson?id=${encodeURIComponent(id)}`);
  lessonCurrent = l;
  const no = Number(l.id.slice(1));
  $("lesson-crumb").textContent = `第${no}章`;
  $("lesson-title").textContent = l.title;
  $("lesson-summary").textContent = l.summary;
  $("lesson-speak-bar").hidden = !hasAudio(l.id);
  $("lesson-body").replaceChildren(...l.sections.map((s) => {
    const sec = el("section", "lesson-section");
    sec.append(el("h3", "lesson-h3", s.heading), ...s.blocks.map(lessonBlock));
    return sec;
  }));
  // 章の用語（押すと用語集で開く）
  const terms = $("lesson-terms");
  terms.hidden = !l.terms.length;
  terms.replaceChildren(el("span", "quiz-terms-label", "この章の用語："), ...l.terms.map((name) => {
    const b = el("button", "quiz-term", name);
    b.type = "button";
    b.addEventListener("click", () => openGlossary(name));
    return b;
  }));
  renderLessonQuestions(l);
  renderLessonRead(l.read);
  for (const [key, btn, label] of [["prev", "lesson-prev", "← "], ["next", "lesson-next", ""]]) {
    const x = l[key];
    $(btn).hidden = !x;
    if (x) $(btn).textContent = key === "prev" ? `← 第${Number(x.id.slice(1))}章 ${x.title}` : `第${Number(x.id.slice(1))}章 ${x.title} →`;
  }
  $("learn-index").hidden = true;
  $("lesson").hidden = false;
  show("learn");
}

function renderLessonQuestions(l) {
  const ok = l.questions.filter((q) => q.last === true).length;
  $("lesson-q-summary").textContent = l.questions.length
    ? `過去問 ${l.questions.length} 問（前回正解 ${ok} 問）`
    : "この章の確認問題はまだありません";
  $("lesson-solve").hidden = !l.questions.length;
  $("lesson-questions").replaceChildren(...l.questions.map((q) => {
    const li = el("li", "mistake-row");
    const b = el("button", "mistake-btn lesson-q-btn");
    b.type = "button";
    const last = el("span", "mistake-trap", q.last == null ? "未回答" : q.last ? "前回 ○" : "前回 ×");
    if (q.last != null) last.classList.add(q.last ? "is-ok" : "is-ng");
    b.append(el("span", "mistake-id", shortQ(q.id)), el("span", "mistake-cat", q.body), last);
    b.addEventListener("click", () => startList([q.id], `基礎講座：第${Number(l.id.slice(1))}章`));
    li.append(b);
    return li;
  }));
}

function renderLessonRead(read) {
  const b = $("lesson-read");
  b.setAttribute("aria-pressed", String(read));
  b.classList.toggle("is-done", read);
  b.textContent = read ? "✓ 読んだ（押すと取り消し）" : "この章を読んだ";
}

$("lesson-read").addEventListener("click", async () => {
  if (!lessonCurrent) return;
  const read = !lessonCurrent.read;
  try {
    await api("/api/lesson-read", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lessonId: lessonCurrent.id, read }),
    });
    lessonCurrent.read = read;
    renderLessonRead(read);
  } catch (e) {
    showError(e.message);
  }
});
$("lesson-solve").addEventListener("click", () => {
  if (!lessonCurrent || exam) return;
  startList(lessonCurrent.questions.map((q) => q.id), `基礎講座：第${Number(lessonCurrent.id.slice(1))}章の確認問題`);
});
$("lesson-prev").addEventListener("click", () => lessonCurrent?.prev && openLesson(lessonCurrent.prev.id).catch((e) => showError(e.message)));
$("lesson-next").addEventListener("click", () => lessonCurrent?.next && openLesson(lessonCurrent.next.id).catch((e) => showError(e.message)));
$("lesson-back").addEventListener("click", () => openLearn().catch((e) => showError(e.message)));
$("learn-back").addEventListener("click", () => {
  loadHome().catch((e) => console.error(e));
  show("home");
});
$("open-learn").addEventListener("click", () => openLearn().catch((e) => showError(e.message)));
$("learn-banner-open").addEventListener("click", () => openLearn().catch((e) => showError(e.message)));

// 章の読み上げ（音声は /audio/<章ID>.mp3。問題の読み上げと同じプレーヤーを使う）
function renderLessonSpeech() {
  const on = playing === "lesson";
  const b = $("lesson-speak");
  b.classList.toggle("is-playing", on);
  b.setAttribute("aria-pressed", String(on));
  b.querySelector(".quiz-speak-icon").textContent = on ? "■" : "▶";
  b.querySelector(".quiz-speak-label").textContent = on ? "止める" : "この章を聞く";
}
$("lesson-speak").addEventListener("click", async () => {
  if (!lessonCurrent || !hasAudio(lessonCurrent.id)) return;
  if (playing === "lesson") return stopSpeech();
  player.pause();
  player.src = `/audio/${lessonCurrent.id}.mp3`;
  player.playbackRate = Number($("speak-rate").value) || 1;
  playing = "lesson";
  renderSpeech();
  try {
    await player.play();
  } catch (e) {
    if (e.name !== "AbortError") showError("音声を再生できませんでした。");
    if (playing === "lesson") stopSpeech();
  }
});

// ---------- ハンバーガーメニュー ----------
function setMenu(open) {
  $("menu-panel").hidden = !open;
  $("menu-toggle").setAttribute("aria-expanded", String(open));
}
$("menu-toggle").addEventListener("click", (e) => {
  e.stopPropagation();
  setMenu($("menu-panel").hidden);
});
$("menu-panel").addEventListener("click", () => setMenu(false)); // 項目を選んだら閉じる
document.addEventListener("click", (e) => {
  if (!$("menu-panel").hidden && !e.target.closest(".menu")) setMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("menu-panel").hidden) {
    setMenu(false);
    $("menu-toggle").focus();
  }
});
