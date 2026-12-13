-- 何度も出ている「同じ問題」のまとまり（scripts/related.mjs が作る）
ALTER TABLE questions ADD COLUMN repeat_group TEXT;              -- まとまりの名前（いちばん古い問題の ID）
ALTER TABLE questions ADD COLUMN repeat_count INTEGER NOT NULL DEFAULT 1; -- 出題回数
CREATE INDEX idx_questions_repeat ON questions(repeat_group);

-- 用語集（seed/glossary.json から作る）
CREATE TABLE terms (
  term        TEXT PRIMARY KEY,
  category    TEXT,
  description TEXT NOT NULL,
  questions   TEXT NOT NULL DEFAULT '[]',  -- JSON: [{ "id": "R07-01", "main": 1 }, ...]（main=1 は問題文か正解に出てくる）
  sort        INTEGER NOT NULL
);
