// seed/data/*.json（過去問データ）から seed/questions.sql を作る
// 使い方: node scripts/build-seed.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { noticeFor } from "./notices.mjs";

const LABELS = ["ア", "イ", "ウ", "エ"];
const dir = new URL("../seed/data/", import.meta.url);
const q = (v) => (v == null ? "NULL" : `'${String(v).replaceAll("'", "''")}'`);

const rows = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
  const answers = [...data.answers];
  if (answers.length !== data.questions.length) throw new Error(`${file}: 正解の数と問題数が違います`);

  for (const item of data.questions) {
    const answer = answers[item.no - 1];
    if (!LABELS.includes(answer)) throw new Error(`${file} 問${item.no}: 正解が不正です`);
    if (item.choices.length !== 4) throw new Error(`${file} 問${item.no}: 選択肢が4つではありません`);
    const id = `${data.year}-${String(item.no).padStart(2, "0")}`;
    // IPA の利用条件: 出典を明記し、改変した場合はその旨も書く
    const source = `${data.sourcePrefix} 問${item.no}` + (item.modified ? `（${item.modified}）` : "");
    rows.push(
      `(${[id, data.year, item.no, item.body, JSON.stringify(item.choices), answer,
        item.category, item.explanation ?? null, source, item.image ?? null, item.imageAlt ?? null, noticeFor(data.year, item)]
        .map((v) => (typeof v === "number" ? v : q(v))).join(",")})`
    );
  }
}

// D1 は1文の長さに上限があるので，1問ずつ INSERT 文にする
const cols = "(id, year, no, body, choices, answer, category, explanation, source, image, image_alt, notice)";
const sql = "-- このファイルは scripts/build-seed.mjs が seed/data/*.json から作ります（直接編集しない）\n" +
  rows.map((r) => `INSERT OR REPLACE INTO questions ${cols} VALUES ${r};`).join("\n") + "\n";
writeFileSync(new URL("../seed/questions.sql", import.meta.url), sql);
console.log(`seed/questions.sql: ${rows.length} 問`);
