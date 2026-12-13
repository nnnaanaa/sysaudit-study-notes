-- 問題ごとの自分用メモ（1人1問につき1つ）
CREATE TABLE notes (
  user_id     TEXT NOT NULL,
  question_id TEXT NOT NULL REFERENCES questions(id),
  text        TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, question_id)
);

-- 試験日と1日の目標（端末をまたいで共有する）
CREATE TABLE goals (
  user_id    TEXT PRIMARY KEY,
  exam_date  TEXT,                  -- 'YYYY-MM-DD'（日本時間）
  daily_goal INTEGER                -- 1日に解く問題数
);
