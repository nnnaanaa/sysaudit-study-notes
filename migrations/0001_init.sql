-- 問題
CREATE TABLE questions (
  id          TEXT PRIMARY KEY,      -- 例: 'R06-01'（年度-問番号）
  year        TEXT NOT NULL,         -- 例: 'R06'
  no          INTEGER NOT NULL,      -- 問番号
  body        TEXT NOT NULL,         -- 問題文
  choices     TEXT NOT NULL,         -- JSON 配列: ["ア の文", "イ の文", "ウ の文", "エ の文"]
  answer      TEXT NOT NULL,         -- 正解: 'ア' / 'イ' / 'ウ' / 'エ'
  category    TEXT,                  -- 分野（例: 'システム監査', 'セキュリティ'）
  explanation TEXT,                  -- 自分で書いた解説
  source      TEXT                   -- 出典表記（例: '令和6年度 システム監査技術者試験 午前II 問1'）
);
CREATE INDEX idx_questions_year ON questions(year, no);

-- 回答履歴（端末をまたいで共有される）
CREATE TABLE answers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,         -- Access でログインしたメールアドレス
  question_id TEXT NOT NULL REFERENCES questions(id),
  chosen      TEXT NOT NULL,
  correct     INTEGER NOT NULL,      -- 1=正解 0=不正解
  answered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_answers_user ON answers(user_id, question_id, answered_at);
