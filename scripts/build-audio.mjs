// 問題文と解説の読み上げ音声を VOICEPEAK で作る（このPCでだけ動く）
//
//   node scripts/build-audio.mjs                 全問（できているものは飛ばす）
//   node scripts/build-audio.mjs --only R06-01,R06-02   （章は L01 など）
//   node scripts/build-audio.mjs --year R06
//   node scripts/build-audio.mjs --dry           読み上げる文だけ表示
//
// 出力: public/audio/<問題ID>-q.mp3（問題文＋選択肢）, <問題ID>-e.mp3（解説）, <章ID>.mp3（「基礎講座」の章）,
//       public/audio/index.json（音声がある問題IDと章IDの一覧。画面はこれを見てボタンを出す）
// 音声は git に入れない（.gitignore）。デプロイすると Static Assets として配信され、
// サイト全体と同じく Access の内側にある。
//
// 140文字ずつ VOICEPEAK に読ませ、.audio-cache/ に文ごとの wav を残す。
// 読みの辞書（tts-readings.mjs）を直して再実行すると、変わった文だけ作り直す。

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { questionSpeech, explanationSpeech, lessonSpeech } from "./tts-readings.mjs";

const VOICEPEAK = process.env.VOICEPEAK ?? "C:\\Program Files\\VOICEPEAK\\voicepeak.exe";
const NARRATOR = process.env.VOICEPEAK_NARRATOR ?? "Koharu Rikka";
const SPEED = process.env.VOICEPEAK_SPEED ?? "100";
const LIMIT = 140; // VOICEPEAK の1回あたりの文字数上限
const GAP = 0.35; // 文のつなぎ目の無音（秒）

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "public", "audio");
const cacheDir = path.join(root, ".audio-cache");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(path.join(cacheDir, "chunks"), { recursive: true });

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const only = opt("--only")?.split(",");
const year = opt("--year");
const dry = args.includes("--dry");

// ---- 文を140文字以内に分ける ----
function split(text) {
  const pieces = [];
  for (const sentence of text.split(/(?<=[。\n])/)) {
    let s = sentence.trim();
    while (s.length > LIMIT) {
      // 読点で切る。読点がなければ文字数で切る
      let cut = s.lastIndexOf("、", LIMIT - 1) + 1;
      if (cut < LIMIT / 3) cut = LIMIT;
      pieces.push(s.slice(0, cut));
      s = s.slice(cut);
    }
    if (s) pieces.push(s);
  }
  // 短い文はまとめて呼び出し回数を減らす
  const chunks = [];
  for (const p of pieces) {
    const last = chunks.length - 1;
    if (last >= 0 && chunks[last].length + p.length <= LIMIT) chunks[last] += p;
    else chunks.push(p);
  }
  return chunks;
}

const hash = (s) => createHash("sha1").update(s).digest("hex").slice(0, 16);

function run(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { encoding: "utf8" });
  if (r.status !== 0 || r.error) {
    throw new Error(`${path.basename(cmd)} failed: ${r.error ?? ""}${r.stdout}${r.stderr}`);
  }
  return r;
}

function speakChunk(text) {
  const file = path.join(cacheDir, "chunks", `${hash(`${NARRATOR}|${SPEED}|${text}`)}.wav`);
  if (fs.existsSync(file)) return file;
  const tmp = `${file}.tmp.wav`;
  for (let attempt = 1; ; attempt++) {
    try {
      run(VOICEPEAK, ["-s", text, "-n", NARRATOR, "--speed", SPEED, "-o", tmp]);
      if (!fs.existsSync(tmp)) throw new Error(`VOICEPEAK が wav を出力しませんでした: ${text}`);
      fs.renameSync(tmp, file);
      return file;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

const silence = path.join(cacheDir, `silence-${GAP}.wav`);
if (!fs.existsSync(silence)) {
  run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i",
    "anullsrc=r=48000:cl=mono", "-t", String(GAP), "-c:a", "pcm_s16le", silence]);
}

function buildMp3(text, outFile) {
  const chunks = split(text);
  const wavs = chunks.map(speakChunk);
  const list = path.join(cacheDir, "concat.txt");
  const lines = [];
  wavs.forEach((w, i) => {
    if (i > 0) lines.push(`file '${silence.replace(/\\/g, "/")}'`);
    lines.push(`file '${w.replace(/\\/g, "/")}'`);
  });
  fs.writeFileSync(list, lines.join("\n"));
  run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0",
    "-i", list, "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "48k", outFile]);
}

// ---- 対象の問題 ----
const questions = [];
for (const f of fs.readdirSync(path.join(root, "seed", "data")).sort()) {
  const data = JSON.parse(fs.readFileSync(path.join(root, "seed", "data", f), "utf8"));
  for (const q of data.questions) {
    const id = `${data.year}-${String(q.no).padStart(2, "0")}`;
    questions.push({ id, year: data.year, q });
  }
}
const targets = questions.filter(
  ({ id, year: y }) => (!only || only.includes(id)) && (!year || y === year),
);

const manifestFile = path.join(cacheDir, "manifest.json");
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : {};

let done = 0;
const failed = [];
const started = Date.now();
for (const { id, q } of targets) {
  for (const [kind, text] of [["q", questionSpeech(q)], ["e", explanationSpeech(q)]]) {
    if (!text) continue;
    if (dry) {
      console.log(`--- ${id}-${kind}\n${split(text).join("\n|")}`);
      continue;
    }
    const outFile = path.join(outDir, `${id}-${kind}.mp3`);
    const key = `${id}-${kind}`;
    const sig = hash(`${NARRATOR}|${SPEED}|${GAP}|${text}`);
    if (manifest[key] === sig && fs.existsSync(outFile)) continue;
    try {
      buildMp3(text, outFile);
    } catch (e) {
      failed.push(key);
      console.error(`${key} を作れませんでした: ${e.message}`);
      continue;
    }
    manifest[key] = sig;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1));
  }
  done++;
  if (!dry) {
    const min = ((Date.now() - started) / 60000).toFixed(1);
    console.log(`${id} (${done}/${targets.length}, ${min}分)`);
  }
}

// 「基礎講座」の章
const lessons = JSON.parse(fs.readFileSync(path.join(root, "seed", "lessons.json"), "utf8")).lessons;
const lessonTargets = lessons.filter((l) => (!only || only.includes(l.id)) && !year);
for (const l of lessonTargets) {
  const text = lessonSpeech(l, lessons.indexOf(l) + 1);
  if (dry) {
    console.log(`--- ${l.id}\n${split(text).join("\n|")}`);
    continue;
  }
  const outFile = path.join(outDir, `${l.id}.mp3`);
  const sig = hash(`${NARRATOR}|${SPEED}|${GAP}|${text}`);
  if (manifest[l.id] === sig && fs.existsSync(outFile)) continue;
  try {
    buildMp3(text, outFile);
  } catch (e) {
    failed.push(l.id);
    console.error(`${l.id} を作れませんでした: ${e.message}`);
    continue;
  }
  manifest[l.id] = sig;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1));
  console.log(`${l.id} ${l.title}（${((Date.now() - started) / 60000).toFixed(1)}分）`);
}

// 音声がそろっている問題と章の一覧
const ready = questions
  .filter(({ id, q }) => fs.existsSync(path.join(outDir, `${id}-q.mp3`))
    && (!q.explanation || fs.existsSync(path.join(outDir, `${id}-e.mp3`))))
  .map(({ id }) => id)
  .concat(lessons.filter((l) => fs.existsSync(path.join(outDir, `${l.id}.mp3`))).map((l) => l.id));
if (!dry) {
  fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify(ready));
  console.log(`音声あり: ${ready.filter((id) => !id.startsWith("L")).length} / ${questions.length} 問，${ready.filter((id) => id.startsWith("L")).length} / ${lessons.length} 章`);
  if (failed.length) {
    console.error(`失敗: ${failed.join(", ")}（もう一度実行すると作り直します）`);
    process.exitCode = 1;
  }
}
