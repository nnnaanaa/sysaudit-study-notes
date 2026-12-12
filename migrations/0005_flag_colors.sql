-- 印を赤・黄・青の3種類にする（1問に複数の色を付けられる）
-- SQLite は主キーを変えられないので、作り直してから中身を移す。
-- これまでの印（星・黄色で表示していたもの）は「黄」にする。
CREATE TABLE flags_new (
  user_id     TEXT NOT NULL,         -- Access でログインしたメールアドレス
  question_id TEXT NOT NULL REFERENCES questions(id),
  color       TEXT NOT NULL CHECK (color IN ('red', 'yellow', 'blue')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, question_id, color)
);

INSERT INTO flags_new (user_id, question_id, color, created_at)
  SELECT user_id, question_id, 'yellow', created_at FROM flags;

DROP TABLE flags;
ALTER TABLE flags_new RENAME TO flags;
