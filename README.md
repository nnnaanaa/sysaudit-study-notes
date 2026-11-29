# SysAudit Study Notes

システム監査技術者試験の勉強ノートをブラウザで読むための静的サイトです。ノートは日本語で書いています。

- サイト: https://nnnaanaa.github.io/sysaudit-study-notes/
- ノート: [au/](au/)

## 資料の追加

1. `au/` に `.html`（または `.md`）を置く（例: `au/02-internal-control.html`）
2. [docs.js](docs.js) に1行足す

```js
doc("au/02-internal-control.html", "内部統制", "COSO、ITGC など"),
```

- ビルドは不要です。`main` に push すると GitHub Pages に反映されます。
- ローカルで確認するときは、HTTP サーバ経由で開きます（例: `python -m http.server`）。`file://` では動きません。

## HTML 資料の書き方

本文だけを書きます（`<html>` や `<head>` は不要）。先頭は `<h1>` にします。`<h2>`・`<h3>` が目次になります。

| 部品 | 書き方 |
| --- | --- |
| タイトル下のタグ | `<div class="chips"><span class="chip">監査証拠</span></div>` |
| 囲み | `<div class="callout warning"><p>…</p></div>`（`note`・`tip`・`important`・`warning`・`caution`） |
| 図 | `<pre><code class="language-mermaid">flowchart LR …</code></pre>` |
| 暗記カード | `<div class="flashcards"><div class="fc"><div class="fc-q">問い</div><div class="fc-a">答え</div></div></div>` |
| タブ | `<div class="tabs"><div data-tab="A">…</div><div data-tab="B">…</div></div>` |
| 用語の注釈 | `<span data-tip="説明">用語</span>` |
| 2列 | `<div class="two">…</div>` |

表示の仕組みは [cisco-study-notes](https://github.com/nnnaanaa/cisco-study-notes) と共通です。
