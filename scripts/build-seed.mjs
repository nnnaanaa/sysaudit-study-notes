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

const sql = "-- このファイルは scripts/build-seed.mjs が seed/data/*.json と seed/glossary.json から作ります（直接編集しない）\n" + lines.join("\n") + "\n";
writeFileSync(new URL("../seed/questions.sql", import.meta.url), sql);
const groups = new Set([...repeats.values()].filter((r) => r.count > 1).map((r) => r.group)).size;
console.log(`seed/questions.sql: ${questions.length} 問（2回以上出ている問題 ${groups} 組），用語 ${glossary.length} 語`);
