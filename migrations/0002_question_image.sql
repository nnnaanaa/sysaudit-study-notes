-- 図や表を含む問題のための画像（public/ 配下のパス）と代替テキスト
ALTER TABLE questions ADD COLUMN image TEXT;
ALTER TABLE questions ADD COLUMN image_alt TEXT;
