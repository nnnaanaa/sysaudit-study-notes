import { createRemoteJWKSet, jwtVerify } from "jose";

// ---------------------------------------------------------------
// 認証: Cloudflare Access が付けてくる JWT を検証して、メールアドレスを取り出す
// ---------------------------------------------------------------
let jwks; // 公開鍵のセット（リクエストをまたいで使い回す）

async function getUser(request, env) {
  // ローカル開発（.dev.vars に DEV_USER がある）ときは、Access を通さずにその人として扱う
  // ※ 本番の vars には DEV_USER を絶対に入れないこと
  if (env.DEV_USER) return env.DEV_USER;

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;

  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  jwks ??= createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: env.ACCESS_AUD });
    return payload.email ?? null;
  } catch {
    return null; // 署名が不正・期限切れなど
  }
}

// ---------------------------------------------------------------
// 小さなヘルパー
// ---------------------------------------------------------------
const json = (data, status = 200) => Response.json(data, { status });

// 印の色（1問に複数付けられる）
const FLAG_COLORS = ["red", "yellow", "blue"];

// 問題に付ける「この人の」情報（印とメモ）。?1 はユーザー
const USER_COLS = `(SELECT json_group_array(f.color) FROM flags f WHERE f.user_id = ?1 AND f.question_id = q.id) AS flags,
  (SELECT n.text FROM notes n WHERE n.user_id = ?1 AND n.question_id = q.id) AS note,
  (SELECT json_group_array(r.id) FROM questions r WHERE q.repeat_count > 1 AND r.repeat_group = q.repeat_group) AS repeats`;
const NOTE_MAX = 2000;

// 問題を画面に返す形に変える（正解と解説は回答するまで返さない）
function toPublicQuestion(q) {
  return {
    id: q.id,
    year: q.year,
    no: q.no,
    body: q.body,
    choices: JSON.parse(q.choices),
    category: q.category,
    source: q.source,
    image: q.image ?? null,
    imageAlt: q.image_alt ?? null,
    notice: q.notice ?? null,
    flags: q.flags ? JSON.parse(q.flags).filter((c) => FLAG_COLORS.includes(c)) : [],
    note: q.note ?? "",
    // 同じ問題が出た年度（2回以上出ているときだけ。古い順）
    repeats: q.repeats ? JSON.parse(q.repeats).sort() : [],
  };
}

// ---------------------------------------------------------------
// API
// ---------------------------------------------------------------

// GET /api/years … 年度の一覧と問題数
async function listYears(env) {
  const { results } = await env.DB.prepare(
    "SELECT year, COUNT(*) AS count FROM questions GROUP BY year ORDER BY year DESC"
  ).all();
  return json(results);
}

// GET /api/next?mode=random|unanswered|wrong|flagged|weak&year=R06,R05&flag=red,blue&category=…&exclude=R07-01,R07-02 … 次の1問
async function nextQuestion(env, user, url) {
  const mode = url.searchParams.get("mode") ?? "random";
  // 年度はカンマ区切りで複数指定できる（指定なし＝すべての年度）
  const years = (url.searchParams.get("year") ?? "").split(",").filter(Boolean).slice(0, 100);
  const year = years.length ? JSON.stringify(years) : null;
  const category = url.searchParams.get("category") || null;
  // 今回の演習ですでに出した問題（印あり モードで同じ問題を繰り返さないため）
  const exclude = (url.searchParams.get("exclude") ?? "").split(",").filter(Boolean).slice(0, 1000);
  // 印あり モードで対象にする色（指定なし＝どの色でも）
  const colors = (url.searchParams.get("flag") ?? "").split(",").filter((c) => FLAG_COLORS.includes(c));
  const colorList = colors.length ? JSON.stringify(colors) : null;

  // 年度・分野で絞り込む条件（指定がなければ全部）と、除外する問題
  const yearCond = `(?2 IS NULL OR q.year IN (SELECT value FROM json_each(?2))) AND (?3 IS NULL OR COALESCE(q.category, '未分類') = ?3)
    AND q.id NOT IN (SELECT value FROM json_each(?4))`;
  // この人が印を付けているか
  const flaggedCol = USER_COLS;

  if (mode === "weak") return weakQuestion(env, user, year, category, exclude);

  let sql;
  if (mode === "unanswered") {
    // まだ一度も解いていない問題
    sql = `SELECT q.*, ${flaggedCol} FROM questions q
           WHERE ${yearCond}
             AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.user_id = ?1 AND a.question_id = q.id)
           ORDER BY RANDOM() LIMIT 1`;
  } else if (mode === "wrong") {
    // 最後に解いたときに間違えた問題
    sql = `SELECT q.*, ${flaggedCol} FROM questions q
           JOIN (
             SELECT question_id, correct,
                    ROW_NUMBER() OVER (PARTITION BY question_id ORDER BY answered_at DESC) AS rn
             FROM answers WHERE user_id = ?1
           ) last ON last.question_id = q.id AND last.rn = 1
           WHERE ${yearCond} AND last.correct = 0
           ORDER BY RANDOM() LIMIT 1`;
  } else if (mode === "flagged") {
    // 印を付けた問題（指定した色のどれかが付いているもの）
    sql = `SELECT q.*, ${flaggedCol} FROM questions q
           WHERE ${yearCond}
             AND EXISTS (SELECT 1 FROM flags f WHERE f.user_id = ?1 AND f.question_id = q.id
                         AND (?5 IS NULL OR f.color IN (SELECT value FROM json_each(?5))))
           ORDER BY RANDOM() LIMIT 1`;
  } else {
    // ランダム
    sql = `SELECT q.*, ${flaggedCol} FROM questions q WHERE ${yearCond} ORDER BY RANDOM() LIMIT 1`;
  }

  // D1 は SQL に無い番号の値を渡すとエラーになるので，?5（印の色）は「印あり」のときだけ渡す
  const args = [user, year, category, JSON.stringify(exclude)];
  if (mode === "flagged") args.push(colorList);
  const q = await env.DB.prepare(sql).bind(...args).first();
  if (!q) return json({ done: true }); // 条件に合う問題がない
  return json(toPublicQuestion(q));
}

// 苦手優先: 問題ごとに重みを付けて，重いものほど出やすくする
//   最後にまちがえた・まちがえた割合が高い・しばらく解いていない ほど重い。
//   最後に正解して間もない問題はほとんど出ない。未回答は中くらい
function weakWeight(s, now) {
  if (!s.n) return 1.5;
  const days = Math.max(0, (now - Date.parse(s.last_at)) / 86400000);
  return 0.3 + (s.last_correct ? 0 : 3) + 2 * (s.wrong / s.n) + Math.min(days, 30) / 15;
}

async function weakQuestion(env, user, year, category, exclude) {
  const { results } = await env.DB.prepare(`
    SELECT q.id,
           COUNT(a.id) AS n,
           COALESCE(SUM(1 - a.correct), 0) AS wrong,
           MAX(a.answered_at) AS last_at,
           (SELECT b.correct FROM answers b WHERE b.user_id = ?1 AND b.question_id = q.id
             ORDER BY b.answered_at DESC LIMIT 1) AS last_correct
    FROM questions q LEFT JOIN answers a ON a.question_id = q.id AND a.user_id = ?1
    WHERE (?2 IS NULL OR q.year IN (SELECT value FROM json_each(?2)))
      AND (?3 IS NULL OR COALESCE(q.category, '未分類') = ?3)
      AND q.id NOT IN (SELECT value FROM json_each(?4))
    GROUP BY q.id`).bind(user, year, category, JSON.stringify(exclude)).all();
  if (!results.length) return json({ done: true });

  const now = Date.now();
  const weights = results.map((r) => weakWeight(r, now));
  let x = Math.random() * weights.reduce((a, b) => a + b, 0);
  let pick = results[results.length - 1];
  for (let i = 0; i < results.length; i++) {
    x -= weights[i];
    if (x <= 0) { pick = results[i]; break; }
  }
  return json(toPublicQuestion(await getQuestion(env, user, pick.id)));
}

// 問題1件（この人の印つき）
const getQuestion = (env, user, id) => env.DB.prepare(
  `SELECT q.*, ${USER_COLS}
   FROM questions q WHERE q.id = ?2`).bind(user, id).first();

// GET /api/question?id=R06-01 … 指定した1問（検索結果から解くとき）
async function oneQuestion(env, user, url) {
  const q = await getQuestion(env, user, url.searchParams.get("id") ?? "");
  return q ? json(toPublicQuestion(q)) : json({ error: "問題が見つかりません" }, 404);
}

// GET /api/search?q=内部統制 SLA … 問題文（図・表の代替テキストを含む）・選択肢・解説・自分のメモに，すべての語を含む問題
async function search(env, user, url) {
  const words = (url.searchParams.get("q") ?? "").trim().split(/[\s　]+/).filter(Boolean).slice(0, 5);
  if (!words.length) return json({ results: [] });
  // LIKE の % と _ は文字として探す
  const patterns = words.map((w) => `%${w.slice(0, 50).replace(/[\\%_]/g, (c) => "\\" + c)}%`);
  const cond = patterns.map((_, i) =>
    `(q.body || ' ' || COALESCE(q.image_alt, '') || ' ' || q.choices || ' ' || COALESCE(q.explanation, '') || ' ' || COALESCE(n.text, '')) LIKE ?${i + 2} ESCAPE '\\'`).join(" AND ");
  const { results } = await env.DB.prepare(`
    SELECT q.id, q.year, q.no, q.category, q.body, q.image_alt, q.choices, q.explanation,
           (SELECT json_group_array(f.color) FROM flags f WHERE f.user_id = ?1 AND f.question_id = q.id) AS flags,
           (SELECT b.correct FROM answers b WHERE b.user_id = ?1 AND b.question_id = q.id
             ORDER BY b.answered_at DESC LIMIT 1) AS last_correct,
           n.text AS note
    FROM questions q LEFT JOIN notes n ON n.user_id = ?1 AND n.question_id = q.id
    WHERE ${cond}
    ORDER BY q.year DESC, q.no LIMIT 101`).bind(user, ...patterns).all();

  const has = (text) => words.some((w) => (text ?? "").toLowerCase().includes(w.toLowerCase()));
  return json({
    more: results.length > 100,
    results: results.slice(0, 100).map((r) => ({
      id: r.id, year: r.year, no: r.no, category: r.category, body: r.body,
      flags: JSON.parse(r.flags ?? "[]").filter((c) => FLAG_COLORS.includes(c)),
      last: r.last_correct === null ? null : Boolean(r.last_correct),
      // どこに含まれていたか（解説だけに含まれる問題もあるので）
      note: r.note ?? "",
      in: [has(r.body + " " + (r.image_alt ?? "")) && "問題文", has(r.choices) && "選択肢", has(r.explanation) && "解説", has(r.note) && "メモ"].filter(Boolean),
    })),
  });
}

// GET /api/exam?year=R06,R05 … 模試の問題（25問）。正解は採点まで返さない
const EXAM_SIZE = 25;
async function examQuestions(env, user, url) {
  const years = (url.searchParams.get("year") ?? "").split(",").filter(Boolean).slice(0, 100);
  const { results } = await env.DB.prepare(`
    SELECT q.*, ${USER_COLS}
    FROM questions q WHERE (?2 IS NULL OR q.year IN (SELECT value FROM json_each(?2)))
    ORDER BY RANDOM() LIMIT ${EXAM_SIZE}`).bind(user, years.length ? JSON.stringify(years) : null).all();
  return json({ questions: results.map(toPublicQuestion), minutes: 40 });
}

// POST /api/exam  { answers: [{ questionId, chosen | null }], durationSec, years } … 模試を採点して記録する
async function submitExam(env, user, request) {
  const body = await request.json().catch(() => null);
  const items = body?.answers;
  if (!Array.isArray(items) || !items.length || items.length > 100) {
    return json({ error: "answers（1〜100件）が必要です" }, 400);
  }
  for (const it of items) {
    if (typeof it?.questionId !== "string" || !(it.chosen === null || ["ア", "イ", "ウ", "エ"].includes(it.chosen))) {
      return json({ error: "answers の各要素は questionId と chosen（ア〜エ または null）が必要です" }, 400);
    }
  }
  const ids = items.map((it) => it.questionId);
  if (new Set(ids).size !== ids.length) return json({ error: "同じ問題が重複しています" }, 400);

  const { results: qs } = await env.DB.prepare(
    "SELECT id, answer, explanation FROM questions WHERE id IN (SELECT value FROM json_each(?))"
  ).bind(JSON.stringify(ids)).all();
  const byId = new Map(qs.map((q) => [q.id, q]));
  if (byId.size !== ids.length) return json({ error: "問題が見つかりません" }, 404);

  const results = items.map((it) => {
    const q = byId.get(it.questionId);
    return { questionId: it.questionId, chosen: it.chosen, answer: q.answer,
      correct: it.chosen === q.answer, explanation: q.explanation };
  });
  const answered = results.filter((r) => r.chosen);
  const correct = results.filter((r) => r.correct).length;
  const duration = Math.max(0, Math.min(Math.round(Number(body.durationSec) || 0), 24 * 3600));
  const years = typeof body.years === "string" ? body.years.slice(0, 1000) : "";

  // 回答した問題は通常の回答履歴にも入れる（未回答は入れない）
  await env.DB.batch([
    ...answered.map((r) => env.DB.prepare(
      "INSERT INTO answers (user_id, question_id, chosen, correct) VALUES (?, ?, ?, ?)"
    ).bind(user, r.questionId, r.chosen, r.correct ? 1 : 0)),
    env.DB.prepare(
      "INSERT INTO exams (user_id, total, answered, correct, duration_sec, years) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(user, results.length, answered.length, correct, duration, years),
  ]);
  return json({ total: results.length, answered: answered.length, correct, passLine: 0.6, results });
}

// GET /api/progress … 進捗グラフ用（日ごとの回答数・週ごとの分野別正答率・模試の点数）
async function progress(env, user) {
  const now = Date.now();
  const since = (days) => new Date(now - days * 86400000).toISOString();
  // 日付は日本時間で区切る。週は月曜はじまり
  const [daily, weekly, exams] = await env.DB.batch([
    env.DB.prepare(`SELECT date(answered_at, '+9 hours') AS day, COUNT(*) AS answered, SUM(correct) AS correct
      FROM answers WHERE user_id = ?1 AND answered_at >= ?2 GROUP BY day ORDER BY day`).bind(user, since(31)),
    env.DB.prepare(`SELECT date(a.answered_at, '+9 hours', 'weekday 0', '-6 days') AS week,
        COALESCE(q.category, '未分類') AS category, COUNT(*) AS answered, SUM(a.correct) AS correct
      FROM answers a JOIN questions q ON q.id = a.question_id
      WHERE a.user_id = ?1 AND a.answered_at >= ?2 GROUP BY week, category ORDER BY week`).bind(user, since(7 * 12 + 7)),
    env.DB.prepare(`SELECT taken_at, total, answered, correct, duration_sec FROM exams
      WHERE user_id = ?1 ORDER BY taken_at DESC LIMIT 20`).bind(user),
  ]);
  // 「今日」も日本時間で返す（画面で30日分の枠を作るため）
  const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  return json({ today, daily: daily.results, weekly: weekly.results, exams: exams.results.reverse() });
}

// POST /api/answers  { questionId, chosen } … 採点して記録する
async function submitAnswer(env, user, request) {
  const body = await request.json().catch(() => null);
  const questionId = body?.questionId;
  const chosen = body?.chosen;
  if (typeof questionId !== "string" || !["ア", "イ", "ウ", "エ"].includes(chosen)) {
    return json({ error: "questionId と chosen（ア〜エ）が必要です" }, 400);
  }

  const q = await env.DB.prepare("SELECT * FROM questions WHERE id = ?").bind(questionId).first();
  if (!q) return json({ error: "問題が見つかりません" }, 404);

  const correct = chosen === q.answer;
  await env.DB.prepare(
    "INSERT INTO answers (user_id, question_id, chosen, correct) VALUES (?, ?, ?, ?)"
  ).bind(user, questionId, chosen, correct ? 1 : 0).run();

  return json({ correct, answer: q.answer, explanation: q.explanation, history: await answerHistory(env, user, questionId) });
}

// この問題の自分の記録: 何回解いて何回正解したか、まちがえたときにどれを選んだか
async function answerHistory(env, user, questionId) {
  const { results } = await env.DB.prepare(
    "SELECT chosen, correct, COUNT(*) AS n FROM answers WHERE user_id = ? AND question_id = ? GROUP BY chosen, correct"
  ).bind(user, questionId).all();
  const wrongChoices = {};
  for (const r of results) if (!r.correct) wrongChoices[r.chosen] = r.n;
  return {
    attempts: results.reduce((a, r) => a + r.n, 0),
    correct: results.filter((r) => r.correct).reduce((a, r) => a + r.n, 0),
    wrongChoices,
  };
}

// GET /api/frequent … 2回以上出ている問題のまとまり（出題回数の多い順）。代表は最新の問題
async function frequent(env, user) {
  const { results } = await env.DB.prepare(`
    WITH g AS (
      SELECT repeat_group AS grp, MAX(repeat_count) AS count, json_group_array(id) AS ids, MAX(id) AS latest
      FROM questions WHERE repeat_count > 1 GROUP BY repeat_group
    )
    SELECT g.grp, g.count, g.ids, q.id, q.year, q.no, q.category, q.body,
           (SELECT a.correct FROM answers a JOIN questions r ON r.id = a.question_id
             WHERE a.user_id = ?1 AND r.repeat_group = g.grp ORDER BY a.answered_at DESC LIMIT 1) AS last_correct
    FROM g JOIN questions q ON q.id = g.latest
    ORDER BY g.count DESC, g.latest DESC`).bind(user).all();
  return json({
    groups: results.map((r) => ({
      count: r.count,
      ids: JSON.parse(r.ids).sort(),
      latest: { id: r.id, year: r.year, no: r.no, category: r.category, body: r.body },
      last: r.last_correct == null ? null : r.last_correct === 1,
    })),
  });
}

// GET /api/glossary … 用語集（用語ごとに関連する問題の ID）
async function glossary(env) {
  const { results } = await env.DB.prepare(
    "SELECT term, category, description, questions FROM terms ORDER BY sort").all();
  return json({
    terms: results.map((t) => ({ term: t.term, category: t.category, description: t.description, questions: JSON.parse(t.questions) })),
  });
}

// GET /api/lessons … 「基礎講座」の章の一覧。読んだかどうかと，確認問題の進み具合（最後の回答が正解の数）を付ける
async function lessonList(env, user) {
  const { results } = await env.DB.prepare(`
    SELECT l.id, l.title, l.summary, json_array_length(l.questions) AS total,
           (SELECT r.read_at FROM lesson_reads r WHERE r.user_id = ?1 AND r.lesson_id = l.id) AS read_at,
           (SELECT COUNT(*) FROM json_each(l.questions) j
             WHERE (SELECT a.correct FROM answers a WHERE a.user_id = ?1 AND a.question_id = j.value
                    ORDER BY a.answered_at DESC LIMIT 1) = 1) AS solved
    FROM lessons l ORDER BY l.sort`).bind(user).all();
  return json({
    lessons: results.map((r) => ({ id: r.id, title: r.title, summary: r.summary, total: r.total, solved: r.solved, read: r.read_at != null })),
  });
}

// GET /api/lesson?id=L01 … 章の本文と確認問題（正解・解説は返さない）
async function oneLesson(env, user, url) {
  const id = url.searchParams.get("id") ?? "";
  const l = await env.DB.prepare(`
    SELECT l.*, (SELECT r.read_at FROM lesson_reads r WHERE r.user_id = ?1 AND r.lesson_id = l.id) AS read_at
    FROM lessons l WHERE l.id = ?2`).bind(user, id).first();
  if (!l) return json({ error: "章が見つかりません" }, 404);
  const { results } = await env.DB.prepare(`
    SELECT q.id, q.year, q.no, q.category, q.body,
           (SELECT a.correct FROM answers a WHERE a.user_id = ?1 AND a.question_id = q.id
             ORDER BY a.answered_at DESC LIMIT 1) AS last_correct
    FROM json_each(?2) j JOIN questions q ON q.id = j.value ORDER BY j.key`).bind(user, l.questions).all();
  const { results: around } = await env.DB.prepare("SELECT id, title FROM lessons ORDER BY sort").all();
  const i = around.findIndex((x) => x.id === l.id);
  return json({
    id: l.id, title: l.title, summary: l.summary,
    sections: JSON.parse(l.sections), terms: JSON.parse(l.terms), read: l.read_at != null,
    questions: results.map((r) => ({ id: r.id, year: r.year, no: r.no, category: r.category, body: r.body,
      last: r.last_correct == null ? null : r.last_correct === 1 })),
    prev: around[i - 1] ?? null, next: around[i + 1] ?? null,
  });
}

// PUT /api/lesson-read {lessonId, read} … 章を読んだ印を付ける／外す
async function setLessonRead(env, user, request) {
  const body = await request.json().catch(() => null);
  const lessonId = body?.lessonId;
  if (typeof lessonId !== "string" || typeof body.read !== "boolean") return json({ error: "lessonId と read が必要です" }, 400);
  const exists = await env.DB.prepare("SELECT 1 FROM lessons WHERE id = ?1").bind(lessonId).first();
  if (!exists) return json({ error: "章が見つかりません" }, 404);
  if (body.read) {
    await env.DB.prepare(`INSERT INTO lesson_reads (user_id, lesson_id, read_at) VALUES (?1, ?2, ?3)
      ON CONFLICT (user_id, lesson_id) DO NOTHING`).bind(user, lessonId, Date.now()).run();
  } else {
    await env.DB.prepare("DELETE FROM lesson_reads WHERE user_id = ?1 AND lesson_id = ?2").bind(user, lessonId).run();
  }
  return json({ lessonId, read: body.read });
}

// GET /api/mistakes … よく引っかかる問題（2回以上まちがえた、または最後にまちがえた問題）
async function mistakes(env, user) {
  const { results } = await env.DB.prepare(`
    WITH s AS (
      SELECT question_id, COUNT(*) AS attempts, SUM(1 - correct) AS wrong, MAX(answered_at) AS last_at
      FROM answers WHERE user_id = ?1 GROUP BY question_id
    ), w AS (
      SELECT question_id, chosen, COUNT(*) AS n,
             ROW_NUMBER() OVER (PARTITION BY question_id ORDER BY COUNT(*) DESC, MAX(answered_at) DESC) AS rk
      FROM answers WHERE user_id = ?1 AND correct = 0 GROUP BY question_id, chosen
    )
    SELECT q.id, q.year, q.no, q.category, q.body, q.choices, s.attempts, s.wrong,
           (SELECT b.correct FROM answers b WHERE b.user_id = ?1 AND b.question_id = q.id
             ORDER BY b.answered_at DESC LIMIT 1) AS last_correct,
           w.chosen AS trap, w.n AS trap_count
    FROM s JOIN questions q ON q.id = s.question_id
    LEFT JOIN w ON w.question_id = q.id AND w.rk = 1
    WHERE s.wrong >= 1
    ORDER BY (s.wrong >= 2 OR last_correct = 0) DESC, s.wrong DESC, CAST(s.wrong AS REAL) / s.attempts DESC, s.last_at DESC
    LIMIT 30`).bind(user).all();
  return json({
    results: results.map((r) => ({
      id: r.id, year: r.year, no: r.no, category: r.category, body: r.body,
      attempts: r.attempts, wrong: r.wrong, last: Boolean(r.last_correct),
      // いちばん多く選んでしまった誤りの選択肢
      trap: r.trap ? { label: r.trap, count: r.trap_count, text: JSON.parse(r.choices)[["ア", "イ", "ウ", "エ"].indexOf(r.trap)] } : null,
    })),
  });
}

// PUT /api/notes  { questionId, text } … メモを保存する（空なら消す）
async function saveNote(env, user, request) {
  const body = await request.json().catch(() => null);
  const questionId = body?.questionId;
  const text = typeof body?.text === "string" ? body.text.trim() : null;
  if (typeof questionId !== "string" || text === null || text.length > NOTE_MAX) {
    return json({ error: `questionId と text（${NOTE_MAX}文字まで）が必要です` }, 400);
  }
  if (!text) {
    await env.DB.prepare("DELETE FROM notes WHERE user_id = ? AND question_id = ?").bind(user, questionId).run();
    return json({ text: "" });
  }
  const q = await env.DB.prepare("SELECT 1 FROM questions WHERE id = ?").bind(questionId).first();
  if (!q) return json({ error: "問題が見つかりません" }, 404);
  await env.DB.prepare(`INSERT INTO notes (user_id, question_id, text) VALUES (?1, ?2, ?3)
    ON CONFLICT (user_id, question_id) DO UPDATE SET text = ?3,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).bind(user, questionId, text).run();
  return json({ text });
}

// 日本時間の今日（YYYY-MM-DD）と、その始まりの UTC 時刻
function todayJst(now = Date.now()) {
  const day = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  return { day, startUtc: new Date(Date.parse(`${day}T00:00:00Z`) - 9 * 3600000).toISOString() };
}

// GET /api/goal … 試験日・1日の目標と、今日解いた数
async function getGoal(env, user) {
  const { day, startUtc } = todayJst();
  const [goal, today] = await env.DB.batch([
    env.DB.prepare("SELECT exam_date, daily_goal FROM goals WHERE user_id = ?").bind(user),
    env.DB.prepare("SELECT COUNT(*) AS answered, COALESCE(SUM(correct), 0) AS correct FROM answers WHERE user_id = ? AND answered_at >= ?")
      .bind(user, startUtc),
  ]);
  const g = goal.results[0];
  return json({
    examDate: g?.exam_date ?? null,
    dailyGoal: g?.daily_goal ?? null,
    today: day,
    todayAnswered: today.results[0].answered,
    todayCorrect: today.results[0].correct,
  });
}

// PUT /api/goal  { examDate: 'YYYY-MM-DD' | null, dailyGoal: 1〜500 | null }
async function saveGoal(env, user, request) {
  const body = await request.json().catch(() => null);
  const examDate = body?.examDate ?? null;
  const dailyGoal = body?.dailyGoal ?? null;
  const validDate = examDate === null
    || (typeof examDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(examDate) && !Number.isNaN(Date.parse(examDate)));
  const validGoal = dailyGoal === null || (Number.isInteger(dailyGoal) && dailyGoal >= 1 && dailyGoal <= 500);
  if (!body || !validDate || !validGoal) {
    return json({ error: "examDate（YYYY-MM-DD か null）と dailyGoal（1〜500 か null）が必要です" }, 400);
  }
  await env.DB.prepare(`INSERT INTO goals (user_id, exam_date, daily_goal) VALUES (?1, ?2, ?3)
    ON CONFLICT (user_id) DO UPDATE SET exam_date = ?2, daily_goal = ?3`).bind(user, examDate, dailyGoal).run();
  return getGoal(env, user);
}

// POST /api/flags  { questionId, color: red|yellow|blue, on } … 指定した色の印を付ける／外す
async function setFlag(env, user, request) {
  const body = await request.json().catch(() => null);
  const questionId = body?.questionId;
  const color = body?.color;
  const on = body?.on;
  if (typeof questionId !== "string" || !FLAG_COLORS.includes(color) || typeof on !== "boolean") {
    return json({ error: "questionId と color（red / yellow / blue）と on（true / false）が必要です" }, 400);
  }

  if (on) {
    const q = await env.DB.prepare("SELECT 1 FROM questions WHERE id = ?").bind(questionId).first();
    if (!q) return json({ error: "問題が見つかりません" }, 404);
    await env.DB.prepare("INSERT OR IGNORE INTO flags (user_id, question_id, color) VALUES (?, ?, ?)")
      .bind(user, questionId, color).run();
  } else {
    await env.DB.prepare("DELETE FROM flags WHERE user_id = ? AND question_id = ? AND color = ?")
      .bind(user, questionId, color).run();
  }
  return json({ color, on });
}

// GET /api/stats … 成績（全体・分野別・年度別）
async function stats(env, user) {
  // 各問題について「最後の回答」だけを数える
  const lastAnswers = `
    SELECT a.question_id, a.correct FROM answers a
    WHERE a.user_id = ?1
      AND a.answered_at = (SELECT MAX(answered_at) FROM answers b
                           WHERE b.user_id = a.user_id AND b.question_id = a.question_id)`;

  // 分野別は「まだ解いていない分野」も 0 件として出す（問題の総数も返す）
  const [total, byCategory, byYear, history, flags] = await env.DB.batch([
    env.DB.prepare(`SELECT
        (SELECT COUNT(*) FROM questions) AS questions,
        COUNT(*) AS answered, COALESCE(SUM(correct), 0) AS correct
      FROM (${lastAnswers})`).bind(user),
    env.DB.prepare(`SELECT COALESCE(q.category, '未分類') AS name, COUNT(*) AS total,
        COUNT(l.question_id) AS answered, COALESCE(SUM(l.correct), 0) AS correct
      FROM questions q LEFT JOIN (${lastAnswers}) l ON l.question_id = q.id
      GROUP BY name ORDER BY name`).bind(user),
    env.DB.prepare(`SELECT q.year AS name, COUNT(*) AS total,
        COUNT(l.question_id) AS answered, COALESCE(SUM(l.correct), 0) AS correct
      FROM questions q LEFT JOIN (${lastAnswers}) l ON l.question_id = q.id
      GROUP BY name ORDER BY name DESC`).bind(user),
    env.DB.prepare(`SELECT COUNT(*) AS attempts FROM answers WHERE user_id = ?1`).bind(user),
    env.DB.prepare(`SELECT color, COUNT(*) AS n FROM flags WHERE user_id = ?1 GROUP BY color`).bind(user),
  ]);

  return json({
    ...total.results[0],
    attempts: history.results[0].attempts,
    // 色ごとの印の数 { red: 3, yellow: 0, blue: 1 }
    flags: Object.fromEntries(FLAG_COLORS.map((c) => [c, flags.results.find((r) => r.color === c)?.n ?? 0])),
    byCategory: byCategory.results,
    byYear: byYear.results,
  });
}

// ---------------------------------------------------------------
// 入口
// ---------------------------------------------------------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // API 以外（画面のファイル）は assets が先に返すので、ここには来ない
    if (!url.pathname.startsWith("/api/")) {
      return new Response("Not Found", { status: 404 });
    }

    const user = await getUser(request, env);
    if (!user) return json({ error: "ログインが必要です" }, 401);

    const route = `${request.method} ${url.pathname}`;
    switch (route) {
      // メールアドレスは画面に出さない（会社 PC などでの露出を避ける）。ログイン済みかどうかだけ返す
      case "GET /api/me":      return json({ loggedIn: true });
      case "GET /api/years":   return listYears(env);
      case "GET /api/next":    return nextQuestion(env, user, url);
      case "POST /api/answers": return submitAnswer(env, user, request);
      case "POST /api/flags":   return setFlag(env, user, request);
      case "GET /api/stats":   return stats(env, user);
      case "GET /api/question": return oneQuestion(env, user, url);
      case "GET /api/search":  return search(env, user, url);
      case "GET /api/exam":    return examQuestions(env, user, url);
      case "POST /api/exam":   return submitExam(env, user, request);
      case "GET /api/progress": return progress(env, user);
      case "GET /api/mistakes": return mistakes(env, user);
      case "GET /api/frequent": return frequent(env, user);
      case "GET /api/glossary": return glossary(env);
      case "GET /api/lessons":  return lessonList(env, user);
      case "GET /api/lesson":   return oneLesson(env, user, url);
      case "PUT /api/lesson-read": return setLessonRead(env, user, request);
      case "PUT /api/notes":   return saveNote(env, user, request);
      case "GET /api/goal":    return getGoal(env, user);
      case "PUT /api/goal":    return saveGoal(env, user, request);
      default:                 return json({ error: "Not Found" }, 404);
    }
  },
};
