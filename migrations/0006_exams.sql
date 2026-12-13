-- 模試の結果（25問・40分）。1問ずつの回答は answers にも入る
CREATE TABLE exams (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      TEXT NOT NULL,
  total        INTEGER NOT NULL,     -- 出題数
  answered     INTEGER NOT NULL,     -- 回答した数（時間切れで未回答のものは数えない）
  correct      INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,     -- かかった時間（秒）
  years        TEXT,                 -- 対象の年度（カンマ区切り。空＝すべて）
  taken_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_exams_user ON exams(user_id, taken_at);
