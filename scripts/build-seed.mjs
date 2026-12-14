// seed/data/*.json（過去問データ）と seed/glossary.json（用語集）から seed/questions.sql を作る
// 使い方: node scripts/build-seed.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { noticeFor } from "./notices.mjs";
import { repeatGroups, glossaryLinks } from "./related.mjs";

const LABELS = ["ア", "イ", "ウ", "エ"];
const dir = new URL("../seed/data/", import.meta.url);
const q = (v) => (v == null ? "NULL" : `'${String(v).replaceAll("'", "''")}'`);
const values = (list) => `(${list.map((v) => (typeof v === "number" ? v : q(v))).join(",")})`;

const questions = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
  const answers = [...data.answers];
  if (answers.length !== data.questions.length) throw new Error(`${file}: 正解の数と問題数が違います`);

  for (const item of data.questions) {
    const answer = answers[item.no - 1];
    if (!LABELS.includes(answer)) throw new Error(`${file} 問${item.no}: 正解が不正です`);
    if (item.choices.length !== 4) throw new Error(`${file} 問${item.no}: 選択肢が4つではありません`);
    questions.push({
      id: `${data.year}-${String(item.no).padStart(2, "0")}`,
      year: data.year,
      no: item.no,
      body: item.body,
      choices: item.choices,
      answer,
      category: item.category,
      explanation: item.explanation ?? null,
      // IPA の利用条件: 出典を明記し、改変した場合はその旨も書く
      source: `${data.sourcePrefix} 問${item.no}` + (item.modified ? `（${item.modified}）` : ""),
      image: item.image ?? null,
      imageAlt: item.imageAlt ?? null,
      notice: noticeFor(data.year, item),
    });
  }
}

const repeats = repeatGroups(questions);
const glossary = JSON.parse(readFileSync(new URL("../seed/glossary.json", import.meta.url), "utf8")).terms;
const links = glossaryLinks(questions, glossary);
glossary.forEach((t, i) => {
  if (!links[i].length) console.warn(`用語集: 「${t.term}」に関連する問題がありません`);
});

// D1 は1文の長さに上限があるので，1行ずつ INSERT 文にする
const cols = "(id, year, no, body, choices, answer, category, explanation, source, image, image_alt, notice, repeat_group, repeat_count)";
const lines = questions.map((x) => {
  const r = repeats.get(x.id);
  return `INSERT OR REPLACE INTO questions ${cols} VALUES ${values([x.id, x.year, x.no, x.body, JSON.stringify(x.choices), x.answer,
    x.category, x.explanation, x.source, x.image, x.imageAlt, x.notice, r.group, r.count])};`;
});
lines.push("DELETE FROM terms;");
glossary.forEach((t, i) => {
  lines.push(`INSERT INTO terms (term, category, description, questions, sort) VALUES ${values([t.term, t.category, t.desc, JSON.stringify(links[i]), i])};`);
});

// 「基礎講座」の章：確認問題は，章の用語が中心になっている過去問（当てはまる用語が多い順，新しい順に最大12問）
const MAX_LESSON_QUESTIONS = 12;
const lessons = JSON.parse(readFileSync(new URL("../seed/lessons.json", import.meta.url), "utf8")).lessons;
const termIndex = new Map(glossary.map((t, i) => [t.term, i]));
lines.push("DELETE FROM lessons;");
lessons.forEach((l, i) => {
  const score = new Map();
  for (const name of l.terms) {
    const k = termIndex.get(name);
    if (k == null) throw new Error(`lessons.json ${l.id}: 用語集にない用語「${name}」`);
    for (const q of links[k]) if (q.main) score.set(q.id, (score.get(q.id) ?? 0) + 1);
  }
  const picked = [...score].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0])).map(([id]) => id);
  const ids = [...new Set([...(l.questions ?? []), ...picked])].slice(0, MAX_LESSON_QUESTIONS);
  for (const id of ids) if (!questions.some((q) => q.id === id)) throw new Error(`lessons.json ${l.id}: 問題 ${id} がない`);
  if (!ids.length) console.warn(`基礎講座: 「${l.title}」に確認問題がありません`);
  lines.push(`INSERT INTO lessons (id, title, summary, sections, terms, questions, sort) VALUES ${values([l.id, l.title, l.summary,
    JSON.stringify(l.sections), JSON.stringify(l.terms), JSON.stringify(ids), i])};`);
});

const sql = "-- このファイルは scripts/build-seed.mjs が seed/data/*.json，seed/glossary.json，seed/lessons.json から作ります（直接編集しない）\n" + lines.join("\n") + "\n";
writeFileSync(new URL("../seed/questions.sql", import.meta.url), sql);
const groups = new Set([...repeats.values()].filter((r) => r.count > 1).map((r) => r.group)).size;
console.log(`seed/questions.sql: ${questions.length} 問（2回以上出ている問題 ${groups} 組），用語 ${glossary.length} 語，基礎講座 ${lessons.length} 章`);
