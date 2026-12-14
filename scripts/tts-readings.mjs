// 読み上げ用のテキスト整形と読みの辞書（scripts/build-audio.mjs が使う）
// 読み間違いを見つけたら WORDS に足して、build-audio.mjs を再実行する
// （変わった部分だけ作り直される）。

// 英字の語 → 読み。前後が英数字でないときだけ置き換える（長いものから順に当てる）
const WORDS = {
  // SQL
  "LEFT OUTER JOIN": "レフトアウタージョイン",
  "GROUP BY": "グループバイ",
  SELECT: "セレクト", FROM: "フロム", WHERE: "ホエア", DISTINCT: "ディスティンクト",
  HAVING: "ハビング", UNION: "ユニオン", UPDATE: "アップデート", NULL: "ヌル",
  AVG: "アベレージ", AND: "アンド", JOIN: "ジョイン",
  // 規格・団体
  JIS: "ジス", IEEE: "アイトリプルイー", NIST: "ニスト", NISC: "ニスク", COSO: "コソ",
  CRYPTREC: "クリプトレック", JIPDEC: "ジップデック", "JPCERT/CC": "ジェーピーサート・シーシー",
  JISEC: "ジセック", ISMAP: "イスマップ", ITIL: "アイティル", SQuaRE: "スクエア",
  CSIRT: "シーサート", "J-CSIP": "ジェイシップ", WebTrust: "ウェブトラスト",
  // ネットワーク・セキュリティ
  Web: "ウェブ", LAN: "ラン", VLAN: "ブイラン", IPv6: "アイピーブイシックス", IPv4: "アイピーブイフォー",
  IPsec: "アイピーセック", DNSSEC: "ディーエヌエスセック", "S/MIME": "エスマイム", MIME: "マイム",
  TELNET: "テルネット", ping: "ピング", DoS: "ドス", DDoS: "ディードス", DES: "デス",
  SAML: "サムル", CASB: "キャスビー", Cookie: "クッキー", MIMO: "マイモ", ZigBee: "ジグビー",
  Bluetooth: "ブルートゥース", IoT: "アイオーティー", eKYC: "イーケーワイシー",
  // フレームワーク・手法
  SWOT: "スウォット", PEST: "ペスト", SECI: "セキ", OODA: "ウーダ", VRIO: "ブリオ",
  SCARF: "スカーフ", CRUD: "クラッド", SQL: "エスキューエル",
  // ツール
  Jenkins: "ジェンキンス", Redmine: "レッドマイン", Selenium: "セレニウム", Zabbix: "ザビックス",
};

const LETTERS = { Q: "キュー", X: "エックス", Z: "ゼット", C: "シー", B: "ビー" };
const DIGITS = "ぜろ いち に さん よん ご ろく なな はち きゅう".split(" ");
const digitsToKana = (s) => [...s].map((d) => DIGITS[+d]).join("");

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const WORD_RULES = Object.entries(WORDS)
  .sort((a, b) => b[0].length - a[0].length)
  .map(([w, r]) => [new RegExp(`(?<![A-Za-z0-9])${escapeRe(w)}(?![A-Za-z0-9])`, "g"), r]);

// 問題文・解説を読み上げ向けに整える
export function toSpeech(text) {
  let t = text
    .replace(/Ⅰ/g, "いち").replace(/Ⅱ/g, "に").replace(/Ⅲ/g, "さん") // NFKC だと II になる
    .replace(/．/g, "。")
    .normalize("NFKC") // 全角英数を半角に（，は「,」になる）
    .replace(/(?<=\d),(?=\d{3})/g, "") // 2,000 → 2000
    .replace(/,/g, "、")
    .replace(/[“”"]/g, "");

  // 規格番号は数字を1つずつ読む（JIS Q 27001:2014 → ジス キュー にななぜろぜろいち、2014年版）
  t = t.replace(
    /(JIS\s?[A-Z]|ISO\/IEC|ISO|IEC)\s?(\d{3,5})(?:-(\d+))?(?::(\d{4}))?/g,
    (_, std, num, part, year) => {
      const name = std
        .replace(/^JIS\s?([A-Z])$/, (_, c) => `ジス ${LETTERS[c] ?? c}`)
        .replace("ISO/IEC", "アイエスオー アイイーシー");
      return `${name} ${digitsToKana(num)}${part ? ` の${part}` : ""}${year ? `、${year}年版` : ""}`;
    },
  );

  for (const [re, r] of WORD_RULES) t = t.replace(re, r);

  return t
    .replace(/\(([アイウエ])\)/g, "、正解は$1") // 解説の「…含まれる（イ）。」（NFKC 後なので半角）
    .replace(/^([アイウエ](?:・[アイウエ])*):\s*/gm, "$1、") // 解説の「ア：…」「ア・ウ・エ：…」
    .replace(/[ \t]+/g, " ")
    .trim();
}

export const CHOICE_LABELS = ["ア", "イ", "ウ", "エ"];

// 問題文＋選択肢
export function questionSpeech(q) {
  const parts = [toSpeech(q.body)];
  // 図・表は代替テキストを読む。選択肢を表にしただけのものは，選択肢を読むので省く
  if (q.image && !q.imageAlt?.startsWith("選択肢ア～エ")) parts.push(q.imageAlt ? `図表の内容。\n${toSpeech(q.imageAlt)}` : "図は画面で確認してください。");
  q.choices.forEach((c, i) => {
    const s = toSpeech(c).replace(/[。]$/, "");
    parts.push(`${CHOICE_LABELS[i]}、${s}。`);
  });
  return parts.join("\n");
}

// 解説
export function explanationSpeech(q) {
  return q.explanation ? `解説。\n${toSpeech(q.explanation)}` : "";
}

// 「基礎講座」の章（seed/lessons.json）。表は1行ずつ「見出し、中身」の形で読む
export function lessonSpeech(l, no) {
  const parts = [`第${no}章。${toSpeech(l.title)}。`, toSpeech(l.summary)];
  for (const s of l.sections) {
    parts.push(`${toSpeech(s.heading)}。`);
    for (const b of s.blocks) {
      if (typeof b === "string") parts.push(toSpeech(b));
      else if (b.list) parts.push(...b.list.map((x) => `${toSpeech(x).replace(/[。]$/, "")}。`));
      else if (b.point) parts.push(`試験のポイント。${toSpeech(b.point)}`);
      else if (b.table) {
        const { head, rows } = b.table;
        for (const row of rows) {
          const cells = row.map((c, i) => {
            if (!c) return "";
            const h = head[i];
            return h ? `${toSpeech(h)}、${toSpeech(c).replace(/[。]$/, "")}。` : `${toSpeech(c).replace(/[。]$/, "")}。`;
          });
          parts.push(cells.filter(Boolean).join(""));
        }
      }
    }
  }
  return parts.join("\n");
}
