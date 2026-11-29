# SysAudit Study Notes

A static site for reading study notes for the Japanese Systems Auditor Examination (システム監査技術者試験) comfortably in the browser. The notes themselves are written in Japanese.

- Site: https://nnnaanaa.github.io/sysaudit-study-notes/
- Notes: [au/](au/)

## Adding a note

1. Add an `.html` (or `.md`) file, e.g. `au/02-internal-control.html`
2. Add one line to `DOC_FILES` in [docs.js](docs.js)

```js
doc("au/02-internal-control.html", "内部統制", "COSO, ITGC, and more"),
```

- No build step. Pushing to `main` deploys to GitHub Pages.
- To preview locally, serve the folder over HTTP (e.g. `python -m http.server`). Opening it via `file://` does not work.

## Writing HTML notes

An HTML note contains **only the body**: no `<html>` or `<head>`, and it starts with an `<h1>` title. The viewer loads it into the page, so navigation, search, the table of contents, dark mode and printing all work as usual. `<h2>` and `<h3>` headings make up the table of contents.

| Component | Markup |
| --- | --- |
| Tags under the title | `<div class="chips"><span class="chip">監査証拠</span></div>` |
| Callout | `<div class="callout warning"><p>…</p></div>` (`note`, `tip`, `important`, `warning`, `caution`) |
| Diagram | `<pre><code class="language-mermaid">flowchart LR …</code></pre>` |
| Flashcards | `<div class="flashcards"><div class="fc"><div class="fc-q">Question</div><div class="fc-a">Answer</div></div></div>` |
| Tabs | `<div class="tabs"><div data-tab="A">…</div><div data-tab="B">…</div></div>` |
| Tooltip | `<span data-tip="note">term</span>` |
| Two columns | `<div class="two">…</div>` |

The viewer is shared with [cisco-study-notes](https://github.com/nnnaanaa/cisco-study-notes).
