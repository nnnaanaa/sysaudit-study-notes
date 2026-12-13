// 問題どうしの関係を作る（build-seed.mjs から使う）
//  - repeatGroups: 何度も出ている「同じ問題」をまとめる
//  - glossaryLinks: 用語集の用語ごとに関連する問題を探す

const LABELS = ["ア", "イ", "ウ", "エ"];

// 表記ゆれをそろえる（比べるときだけ。表示は元のまま）
const SYNONYMS = [
  [/ウイルス/g, "マルウェア"],
  [/リーダシップ/g, "リーダーシップ"],
  [/リーダ(?!ー)/g, "リーダー"],
  [/すべて/g, "全て"],
  [/ほか/g, "他"],
  [/デジタル/g, "ディジタル"],
];
const PUNCT = /[\s，,．.。、・：:；;（）()「」“”"'’‘〔〕\[\]｛｝{}－\-—…／/]/g;

function normalize(text, keepDigits) {
  let s = String(text).normalize("NFKC");
  for (const [from, to] of SYNONYMS) s = s.replace(from, to);
  s = s.replace(PUNCT, "");
  return keepDigits ? s : s.replace(/[0-9]/g, "");
}

function bigrams(s) {
  const g = new Set();
  for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2));
  if (s.length === 1) g.add(s);
  return g;
}

function jaccard(a, b) {
  if (!a.size && !b.size) return 1;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / (a.size + b.size - n);
}

// 同じ問題かどうか：問題文（基準の年版などの数字は無視）・選択肢の集合・正解の選択肢の文の似かたで決める。
// 正解の文がほぼ同じなら少し緩めに，違えば厳しめに見る（同じ用語集の問題でも聞いている用語が違う，などを分けるため）。
export function repeatGroups(questions) {
  const feats = questions.map((q) => ({
    id: q.id,
    body: bigrams(normalize(q.body)),
    choices: bigrams(normalize([...q.choices].sort().join("|"), true)),
    answer: bigrams(normalize(q.choices[LABELS.indexOf(q.answer)], true)),
  }));
  const parent = new Map(feats.map((f) => [f.id, f.id]));
  const find = (x) => {
    while (parent.get(x) !== x) x = parent.get(x);
    return x;
  };
  for (let i = 0; i < feats.length; i++) {
    for (let j = i + 1; j < feats.length; j++) {
      const x = feats[i], y = feats[j];
      const a = jaccard(x.answer, y.answer);
      if (a < 0.3) continue;
      const score = 0.4 * jaccard(x.body, y.body) + 0.3 * jaccard(x.choices, y.choices) + 0.3 * a;
      if (score >= 0.65 || (a >= 0.7 && score >= 0.6)) parent.set(find(x.id), find(y.id));
    }
  }
  // グループの名前は，いちばん古い問題の ID
  const members = new Map();
  for (const f of feats) {
    const root = find(f.id);
    if (!members.has(root)) members.set(root, []);
    members.get(root).push(f.id);
  }
  const result = new Map();
  for (const ids of members.values()) {
    ids.sort();
    for (const id of ids) result.set(id, { group: ids[0], count: ids.length });
  }
  return result;
}

// 用語ごとに関連する問題を探す。
// 問題文か正解の選択肢に出てくるものを「中心」（main），解説やほかの選択肢だけに出てくるものを「関連」とする。
export function glossaryLinks(questions, terms) {
  const texts = questions.map((q) => ({
    id: q.id,
    main: normalize(q.body + "|" + (q.imageAlt ?? "") + "|" + q.choices[LABELS.indexOf(q.answer)], true),
    other: normalize(q.choices.join("|") + "|" + (q.explanation ?? ""), true),
  }));
  return terms.map((t) => {
    // 言い換えに正規表現（re:）があるときは，用語名そのものでは照合しない（「ビュー」が「レビュー」に当たる，などを避ける）
    const aliases = t.aliases ?? [];
    const words = aliases.some((a) => a.startsWith("re:")) ? aliases : [t.term, ...aliases];
    const patterns = words.map((a) =>
      a.startsWith("re:") ? new RegExp(a.slice(3)) : new RegExp(normalize(a, true).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
    const hit = (s) => patterns.some((p) => p.test(s));
    const main = [], other = [];
    for (const x of texts) {
      if (hit(x.main)) main.push(x.id);
      else if (hit(x.other)) other.push(x.id);
    }
    const newestFirst = (a, b) => (a < b ? 1 : -1);
    return [...main.sort(newestFirst).map((id) => ({ id, main: 1 })), ...other.sort(newestFirst).map((id) => ({ id, main: 0 }))];
  });
}
