-- 「学ぶ」の章（seed/lessons.json から作る）
CREATE TABLE lessons (
  id        TEXT PRIMARY KEY,         -- L01 など
  title     TEXT NOT NULL,
  summary   TEXT NOT NULL,
  sections  TEXT NOT NULL,            -- JSON: [{ "heading": "...", "blocks": [...] }]
  terms     TEXT NOT NULL DEFAULT '[]', -- JSON: 用語集の用語名
  questions TEXT NOT NULL DEFAULT '[]', -- JSON: 確認問題の ID
  sort      INTEGER NOT NULL
);

-- 章を読み終えた記録（本人の分だけ）
CREATE TABLE lesson_reads (
  user_id   TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  read_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, lesson_id)
);
