# CLAUDE.md

## 概要

システム監査技術者試験（AU）午前Ⅱの過去問演習アプリ。Cloudflare Workers + Static Assets + D1 で動き、Cloudflare Access（One-time PIN）の内側にある。本番は `sysaudit.nnnaanaa.dev`。Worker 名は `sysaudit`、D1 は `sysaudit-db`。

## 構成

- `src/index.js` — Worker。Access の JWT を `jose` で検証し、`/api/*` を返す。画面のファイルは assets が先に返す。
- `public/` — 画面（`index.html` / `app.js` / `style.css`）。文字は必ず `textContent` で入れる。
- `migrations/` — D1 のテーブル定義。変更は新しい番号のファイルを足す。
- `seed/data/<年度>.json` — 過去問。`scripts/build-seed.mjs` で `seed/questions.sql`（git 管理外）を作る。
- `scripts/notices.mjs` — 法令・基準が変わった問題に警告を付けるルール。
- `scripts/related.mjs` — 何度も出ている同じ問題のまとまり（`repeat_group`）と、用語集の用語に関連する問題を作る。build-seed.mjs から呼ぶ。
- `seed/glossary.json` — 用語集。用語・分野・説明・言い換え（関連する問題を探すため。`re:` で正規表現）。
- `seed/lessons.json` — 「基礎講座」の章（システム監査の中核を基礎から）。本文の blocks は 段落／`list`／`point`（試験のポイント）／`table`。確認問題は章の `terms`（用語集の用語）が中心の過去問から build-seed.mjs が選ぶ（最大12問）。足りない章は `questions` で足す。
- `scripts/test-api.mjs` — API の自動テスト（`npm run test:api`）。専用ポートで wrangler dev を起動して止める。
- `scripts/build-audio.mjs` — VOICEPEAK（このPCの `C:\Program Files\VOICEPEAK`、話者 Koharu Rikka）で読み上げ音声を `public/audio/` に作る。読みの辞書は `scripts/tts-readings.mjs`。

## 守ること

- **メールアドレスを画面・API・ログ・コミットに出さない。** `/api/me` もログイン済みかどうかだけを返す。`.dev.vars` はコミットしない。
- Access の既存ポリシー（「自分だけ」、bypass-health、homelab-policy）と IdP（Cloudflare、Google）は他のアプリも使っているので変えない。
- Cloudflare のリソース名に「dojo」を入れない。
- 警告（notice）は答えが分かる書き方をしない。
- 解説を直すときは JSON の形を崩さない（1行の `"explanation"` だけを置き換える）。直したら `node scripts/build-audio.mjs` で音声も作り直す（変わった問題だけ作り直される）。
- 用語集の説明は今の法令・基準に合わせる（解説と同じく公式ではない）。用語を足したら、関連する問題が出るか（build-seed.mjs の警告）と、短い言い換えが別の語に当たっていないかを確かめる。
- 同じ問題のまとめ方（scripts/related.mjs のしきい値）を変えたら、`npm run test:api` の「よく出る問題」で、違う問題がまとまっていないかを確かめる。
- 「基礎講座」の本文は今の基準に合わせ（システム監査基準・システム管理基準は令和5年版），初めて学ぶ人に分かる言葉で書く。確かでない条文番号などは書かない。直したら `node scripts/build-audio.mjs --only L01` のように章の音声も作り直す。
- メモ（`notes`）は本人のものだけを返す。`user_id` で必ず絞る。
- グラフの色は `--chart`（dataviz の検査済み）。分野ごとに色を変えず、分野ごとの小さなグラフを並べる。
- 読み上げ音声（`public/audio/`、`.audio-cache/`）は git に入れない（公開リポジトリのため）。デプロイは音声があるこのPCから行う。
- 過去問を載せるときは出典（年度・期・試験区分・時間区分・問番号）を書き、改変したら `modified` に書く（IPA の利用条件）。
- 図・表は文章に書き換えず、IPA の問題冊子 PDF から切り出した画像（`public/img/q/<問題ID>.webp`）を `image` に載せる。中身は `imageAlt` に文章で書く（代替テキスト・読み上げ・検索・用語集に使う）。選択肢を表にしただけのものは `imageAlt` を「選択肢ア～エの組合せの表。」にする（読み上げでは省く）。

## ハマりどころ

- D1 は SQL に無い番号の値を `bind` するとエラーになる（500）。モードによって使う値が違うときは、渡す値もそろえる。
- D1 は1文が長すぎると `SQLITE_TOOBIG` になる。シードは1問ずつ INSERT にしている。
- 変更後は `npm run test:api` を通す（全モード・全絞り込み・模試・検索・進捗・メモ・間違え方・目標・よく出る問題・用語集を自動で確かめる。ローカルの D1 だけを使う）。API を足したらテストも足す。画面の変更は `wrangler dev` で目でも確かめる。
- ローカルは `.dev.vars` の `DEV_USER` でログイン済み扱いになる（`npx wrangler dev --var DEV_USER:local-test` でもよい）。
- VOICEPEAK の CLI は1回140文字まで、同時に1つしか動かない（並列にすると失敗する）。1問およそ25秒。
- 本番に出すのは `npm run deploy`。D1 の変更は `npx wrangler d1 migrations apply sysaudit-db --remote`。
