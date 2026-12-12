-- 「自信がなかった」などで印を付けた問題（1人1問につき1行）
CREATE TABLE flags (
  user_id     TEXT NOT NULL,         -- Access でログインしたメールアドレス
  question_id TEXT NOT NULL REFERENCES questions(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, question_id)
);
