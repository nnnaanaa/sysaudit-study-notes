# CLAUDE.md

## 概要

`sysaudit-study-notes` は、システム監査技術者試験の勉強ノートをブラウザで閲覧するための静的サイト。GitHub Pages でホストする。ビルドツール・パッケージマネージャ・外部 API は使わない。

## 構成

- `index.html` — エントリーポイント。ヘッダー・サイドバー・本文・目次の4ペイン構成。
- `docs.js` — 資料の一覧（`window.DOC_FILES`）。**資料を追加・削除・名前変更したら、ここを手で1行直す。**
- `au/` — 資料（HTML の本文だけ、または `.md`）。
- `js/app.js` — ナビ・検索・ルーティング（`location.hash`）・mermaid の読み込み。
- `js/components.js` / `css/components.css` — 暗記カード、タブ、囲み、用語の注釈などの部品。
- `css/style.css` — ライト/ダークテーマ。

表示の仕組みは `cisco-study-notes` から流用している。`components.js` には Cisco 向けの部品（設定例、Bridge ID 計算機など）が残っているが、このサイトでは使わない。

## 注意

- ローカルで確認するときは HTTP サーバ経由で開く（`file://` では `fetch` が失敗する）。
- 図は mermaid。縦に長くならないよう `flowchart LR` を基本にする。
- 内容の確認は、公式の資料（システム監査基準・システム管理基準・IPA の案内）で行う。
- `docs.js` や CSS・JS を変えたら、`index.html` の `?v=` の数字を1つ上げる（ブラウザのキャッシュで古いナビが残るのを防ぐ）。
