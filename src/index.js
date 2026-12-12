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

// GET /api/next?mode=random|unanswered|wrong|flagged&year=R06,R05&flag=red,blue&category=…&exclude=R07-01,R07-02 … 次の1問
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
  const flaggedCol = "(SELECT json_group_array(f.color) FROM flags f WHERE f.user_id = ?1 AND f.question_id = q.id) AS flags";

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

  return json({ correct, answer: q.answer, explanation: q.explanation });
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
      default:                 return json({ error: "Not Found" }, 404);
    }
  },
};
