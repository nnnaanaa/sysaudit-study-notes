(() => {
  "use strict";

  const topbarEl = document.querySelector(".topbar");
  const contentEl = document.getElementById("content");
  const docPagerEl = document.getElementById("docPager");
  const navTreeEl = document.getElementById("navTree");
  const tocEl = document.getElementById("toc");
  const searchInput = document.getElementById("searchInput");
  const themeToggle = document.getElementById("themeToggle");
  const hljsTheme = document.getElementById("hljs-theme");
  const sidebar = document.getElementById("sidebar");
  const navToggle = document.getElementById("navToggle");
  const navOverlay = document.getElementById("navOverlay");
  const contentArea = document.querySelector(".content-area");

  // scrollIntoView はページ全体までスクロールさせてしまい、iPhone では
  // 最上段（メニューボタン等）がアドレスバーの裏に押し出されるため、本文エリアだけを動かす
  function scrollContentTo(el, smooth) {
    const margin = el ? parseFloat(getComputedStyle(el).scrollMarginTop) || 0 : 0;
    const top = el ? contentArea.scrollTop + el.getBoundingClientRect().top - contentArea.getBoundingClientRect().top - margin : 0;
    contentArea.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
    if (window.scrollY) window.scrollTo(0, 0);
  }

  const HLJS_LIGHT = "https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github.min.css";
  const HLJS_DARK = "https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/atom-one-dark.min.css";

  let manifest = [];
  let titleCache = {};

  marked.setOptions({
    gfm: true,
    breaks: false,
  });

  // ---- Theme ----
  // Cookie/サイトデータをブロックしている環境では localStorage へのアクセス自体が例外になるため、
  // 失敗しても画面の表示は続けられるようにする
  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* 保存できなくても表示には影響しない */
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    hljsTheme.href = theme === "dark" ? HLJS_DARK : HLJS_LIGHT;
    storageSet("doc-viewer-theme", theme);
  }

  function initTheme() {
    applyTheme(storageGet("doc-viewer-theme") || "light");
  }

  themeToggle.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "dark" ? "light" : "dark");
  });

  // ---- Mobile nav ----
  function closeNav() {
    sidebar.classList.remove("open");
    navOverlay.classList.remove("open");
    navToggle.setAttribute("aria-expanded", "false");
  }
  navToggle.addEventListener("click", () => {
    const open = sidebar.classList.toggle("open");
    navOverlay.classList.toggle("open", open);
    navToggle.setAttribute("aria-expanded", String(open));
  });
  navOverlay.addEventListener("click", closeNav);

  function humanize(basename) {
    return basename.replace(/[-_]+/g, " ").trim() || basename;
  }

  function loadTitleCache() {
    try {
      return JSON.parse(storageGet("doc-viewer-titles") || "{}") || {};
    } catch {
      return {};
    }
  }

  function saveTitleCache() {
    storageSet("doc-viewer-titles", JSON.stringify(titleCache));
  }

  // ---- Manifest loading ----
  // docs.js の window.DOC_FILES（手書きの .md パス一覧）を読み込む。
  // ビルドや GitHub への push は不要で、ローカルでもそのまま動く。
  function loadManifest() {
    titleCache = loadTitleCache();
    const files = Array.isArray(window.DOC_FILES) ? window.DOC_FILES : [];

    manifest = files
      // 文字列は同一オリジンのローカルファイル、オブジェクトは { path, url } で外部ソースを指定できる
      .map((entry) => (typeof entry === "string" ? { path: entry } : entry))
      .filter((entry) => entry && typeof entry.path === "string" && /\.(md|html)$/i.test(entry.path))
      .map((entry, order) => {
        const path = entry.path;
        const slash = path.lastIndexOf("/");
        const dir = slash === -1 ? "" : path.slice(0, slash);
        const base = (slash === -1 ? path : path.slice(slash + 1)).replace(/\.(md|html)$/i, "");
        return {
          path,
          dir,
          order,
          fixedTitle: Boolean(entry.title),
          title: entry.title || titleCache[path] || humanize(base),
          url: entry.url || null,
          summary: entry.summary || "",
        };
      });

    buildNavTree();
  }

  function folderLabel(name) {
    const labels = window.DOC_FOLDER_LABELS || {};
    return labels[name] || name;
  }

  // 先頭が「# ファイル名.md」の資料は、直後の「## 見出し」を本来のタイトルとして扱う
  function isHtmlPath(path) {
    return /\.html$/i.test(path || "");
  }

  // HTML の資料は、最初の <h1> をタイトルにする。検索用には、タグを外した本文を使う
  function htmlTitle(html) {
    const m = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    return m ? m[1].replace(/<[^>]+>/g, "").trim() : null;
  }
  function htmlToText(html) {
    return html
      .replace(/<(script|style)[\s\S]*?<\/>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
      .replace(/\s+/g, " ");
  }

  function extractTitle(md) {
    const lines = md.split(/\r?\n/);
    const first = lines.findIndex((l) => /^#\s+\S/.test(l));
    if (first === -1) return null;
    const h1 = lines[first].replace(/^#\s+/, "").trim();
    if (!/\.md$/i.test(h1)) return h1;
    const next = lines.slice(first + 1).find((l) => l.trim() !== "");
    const m = next && next.match(/^##\s+(.+?)\s*$/);
    return m ? m[1] : h1;
  }

  function updateTitleFromContent(path, text) {
    const title = isHtmlPath(path) ? htmlTitle(text) : extractTitle(text);
    if (!title) return;
    const item = manifest.find((mm) => mm.path === path);
    if (item && !item.fixedTitle && item.title !== title) {
      item.title = title;
      titleCache[path] = title;
      saveTitleCache();
      const link = navTreeEl.querySelector('a[data-path="' + CSS.escape(path) + '"]');
      if (!link) return;
      const titleEl = link.querySelector(".nav-link-title");
      if (titleEl) titleEl.textContent = title;
      link.title = item.summary ? title + " — " + item.summary : title;
    }
  }

  function groupByDir(items) {
    const root = { dirs: new Map(), files: [] };
    for (const item of items) {
      const parts = item.dir ? item.dir.split("/").filter(Boolean) : [];
      let node = root;
      for (const part of parts) {
        if (!node.dirs.has(part)) {
          node.dirs.set(part, { dirs: new Map(), files: [] });
        }
        node = node.dirs.get(part);
      }
      node.files.push(item);
    }
    return root;
  }

  // README.md はタイトルが変わっても常に各階層の先頭に固定する
  function isReadme(item) {
    return /^readme\.md$/i.test(item.path.split("/").pop());
  }

  // docs.js に書いた順序をそのまま表示順にする（学習順に並べられるように）
  function sortFiles(files) {
    return [...files].sort((a, b) => {
      const aReadme = isReadme(a);
      const bReadme = isReadme(b);
      if (aReadme !== bReadme) return aReadme ? -1 : 1;
      return a.order - b.order;
    });
  }

  function sortedDirEntries(node) {
    return [...node.dirs.entries()];
  }

  function renderNode(node, container) {
    const ul = document.createElement("ul");
    for (const [name, child] of sortedDirEntries(node)) {
      const li = document.createElement("li");
      const details = document.createElement("details");
      details.open = true;
      details.className = "nav-group";
      const summary = document.createElement("summary");
      summary.textContent = folderLabel(name);
      details.appendChild(summary);
      renderNode(child, details);
      li.appendChild(details);
      ul.appendChild(li);
    }
    for (const file of sortFiles(node.files)) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "#/" + file.path;
      a.dataset.path = file.path;
      a.title = file.summary ? file.title + " — " + file.summary : file.title;

      const titleEl = document.createElement("span");
      titleEl.className = "nav-link-title";
      titleEl.textContent = file.title;
      a.appendChild(titleEl);

      if (file.summary) {
        const summaryEl = document.createElement("span");
        summaryEl.className = "nav-link-summary";
        summaryEl.textContent = file.summary;
        a.appendChild(summaryEl);
      }

      li.appendChild(a);
      ul.appendChild(li);
    }
    container.appendChild(ul);
  }

  // ナビゲーションと同じ順序（サブフォルダ→ファイル、README優先）でフラットな一覧を作る（前へ/次へ用）
  function flattenOrder(node) {
    let result = [];
    for (const [, child] of sortedDirEntries(node)) {
      result = result.concat(flattenOrder(child));
    }
    return result.concat(sortFiles(node.files));
  }

  function buildNavTree() {
    navTreeEl.innerHTML = "";
    if (manifest.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "docs.js の DOC_FILES に .md ファイルのパスを追加してください。";
      navTreeEl.appendChild(empty);
      return;
    }
    const tree = groupByDir(manifest);
    renderNode(tree, navTreeEl);
    highlightActiveNav();
  }

  function highlightActiveNav() {
    const current = currentPath();
    navTreeEl.querySelectorAll("a").forEach((a) => {
      a.classList.toggle("active", a.dataset.path === current);
    });
  }

  const LAST_DOC_KEY = "doc-viewer-last";

  // ---- Search ----
  // 本文中でヒットした箇所の前後を抜粋し、一致部分を <mark> で強調したスニペットを作る
  function addSnippet(li, text, index, queryLen) {
    const CONTEXT_BEFORE = 20;
    const CONTEXT_AFTER = 40;
    const start = Math.max(0, index - CONTEXT_BEFORE);
    const end = Math.min(text.length, index + queryLen + CONTEXT_AFTER);
    const before = (start > 0 ? "…" : "") + text.slice(start, index).replace(/\s+/g, " ");
    const hit = text.slice(index, index + queryLen);
    const after = text.slice(index + queryLen, end).replace(/\s+/g, " ") + (end < text.length ? "…" : "");

    const snippetEl = document.createElement("div");
    snippetEl.className = "nav-snippet";
    snippetEl.append(before);
    const mark = document.createElement("mark");
    mark.textContent = hit;
    snippetEl.appendChild(mark);
    snippetEl.append(after);
    li.appendChild(snippetEl);
  }

  function applySearchFilter() {
    const rawQuery = searchInput.value.trim();
    const q = rawQuery.toLowerCase();
    const items = navTreeEl.querySelectorAll("li");
    items.forEach((li) => {
      li.classList.remove("hidden");
      const snippet = li.querySelector(".nav-snippet");
      if (snippet) snippet.remove();
    });
    if (!q) return;

    navTreeEl.querySelectorAll("a").forEach((a) => {
      const meta = manifest.find((m) => m.path === a.dataset.path);
      const titleMatch = a.textContent.toLowerCase().includes(q);
      const pathMatch = a.dataset.path.toLowerCase().includes(q);
      const bodyIndex = meta && meta.body ? meta.body.toLowerCase().indexOf(q) : -1;
      const li = a.closest("li");
      li.classList.toggle("hidden", !(titleMatch || pathMatch || bodyIndex !== -1));
      // タイトル/パスで既に一致箇所が見えている場合は、本文スニペットは出さない
      if (bodyIndex !== -1 && !titleMatch && !pathMatch) {
        addSnippet(li, meta.body, bodyIndex, rawQuery.length);
      }
    });
    // keep parent groups visible if any child matches
    navTreeEl.querySelectorAll(".nav-group").forEach((details) => {
      const anyVisible = [...details.querySelectorAll("a")].some(
        (a) => !a.closest("li").classList.contains("hidden")
      );
      details.closest("li").classList.toggle("hidden", !anyVisible);
      if (anyVisible) details.open = true;
    });
  }
  searchInput.addEventListener("input", applySearchFilter);

  // 本文全文検索用に、表示をブロックしないようバックグラウンドで全ドキュメントを先読みする
  async function prefetchAllContent() {
    await Promise.all(
      manifest.map(async (item) => {
        try {
          const res = await fetch(item.url || item.path, { cache: "no-cache" });
          if (!res.ok) return;
          const raw = await res.text();
          updateTitleFromContent(item.path, raw);
          item.body = isHtmlPath(item.path) ? htmlToText(raw) : raw;
        } catch {
          /* 取得できないファイルは検索対象から外れるだけで無視する */
        }
      })
    );
    applySearchFilter();
  }

  // ---- Slug helper ----
  function slugify(text) {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-");
  }

  let tocObserver = null;

  function buildToc() {
    const usedIds = new Set();
    contentEl.querySelectorAll("h1, h2, h3").forEach((h) => {
      const id = slugify(h.textContent);
      let unique = id;
      let i = 2;
      while (usedIds.has(unique) || !unique) {
        unique = id + "-" + i++;
      }
      usedIds.add(unique);
      h.id = unique;
    });

    // ページタイトル(h1)は目次に含めず、節(h2)と小節(h3)だけを並べる
    const headings = [...contentEl.querySelectorAll("h2, h3")];
    tocEl.innerHTML = "";
    if (tocObserver) tocObserver.disconnect();
    if (headings.length < 2) return;

    const title = document.createElement("div");
    title.className = "toc-title";
    title.textContent = "このページの内容";
    tocEl.appendChild(title);

    const links = new Map();
    headings.forEach((h) => {
      const a = document.createElement("a");
      a.href = "#" + currentHashPrefix() + "#" + h.id;
      a.textContent = h.textContent;
      a.className = "level-" + h.tagName.slice(1);
      a.addEventListener("click", (e) => {
        e.preventDefault();
        scrollContentTo(h, true);
      });
      tocEl.appendChild(a);
      links.set(h, a);
    });

    // 今読んでいる節を目次上でハイライトする
    const visible = new Set();
    tocObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => (en.isIntersecting ? visible.add(en.target) : visible.delete(en.target)));
        const current = headings.find((h) => visible.has(h));
        if (!current) return;
        links.forEach((a, h) => a.classList.toggle("active", h === current));
      },
      { root: document.querySelector(".content-area"), rootMargin: "0px 0px -70% 0px" }
    );
    headings.forEach((h) => tocObserver.observe(h));
  }

  // marked（CommonMark）は「**語（補足）**を」のように、閉じる ** の直前が記号で直後が日本語だと太字にしない。
  // 太字にならずに文字のまま残った ** の組を <strong> に置き換える（コードの中は対象外）
  function fixCjkEmphasis(root) {
    const blocks = root.querySelectorAll("p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote");
    blocks.forEach((block) => {
      // 1つのテキストの中で閉じている組
      [...block.childNodes].forEach((node) => {
        if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue.includes("**")) return;
        const parts = node.nodeValue.split(/\*\*([^*\n]+?)\*\*/);
        if (parts.length < 3) return;
        const frag = document.createDocumentFragment();
        parts.forEach((s, i) => {
          if (i % 2) {
            const strong = document.createElement("strong");
            strong.textContent = s;
            frag.append(strong);
          } else if (s) {
            frag.append(s);
          }
        });
        node.replaceWith(frag);
      });
      // 間にコードなどを挟んで、別々のテキストにまたがっている組
      for (;;) {
        const texts = [...block.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue.includes("**"));
        if (texts.length < 2) break;
        const [open, close] = texts;
        const startNode = open.splitText(open.nodeValue.indexOf("**"));
        startNode.nodeValue = startNode.nodeValue.slice(2);
        const after = close.splitText(close.nodeValue.indexOf("**"));
        after.nodeValue = after.nodeValue.slice(2);
        const strong = document.createElement("strong");
        startNode.before(strong);
        let n = startNode;
        while (n && n !== after) {
          const next = n.nextSibling;
          strong.append(n);
          n = next;
        }
      }
    });
  }
  window.fixCjkEmphasis = fixCjkEmphasis;

  // ---- 図（```mermaid のコードブロック）----
  // mermaid は大きいので、図のある資料を開いたときだけ読み込む
  const MERMAID_URL = "https://cdnjs.cloudflare.com/ajax/libs/mermaid/11.6.0/mermaid.min.js";
  let mermaidLoading = null;
  function loadMermaid() {
    if (window.mermaid) return Promise.resolve(window.mermaid);
    if (!mermaidLoading) {
      mermaidLoading = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = MERMAID_URL;
        script.onload = () => {
          // ダークテーマでも図は白地のカードに描く（印刷でもそのまま使える）
          window.mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict" });
          resolve(window.mermaid);
        };
        script.onerror = () => {
          mermaidLoading = null;
          reject(new Error("mermaid を読み込めませんでした"));
        };
        document.head.appendChild(script);
      });
    }
    return mermaidLoading;
  }

  // コードブロックを図の枠に置き換えてから描画する（置き換えは同期で行うので、直後のシンタックスハイライトの対象にならない）
  async function renderMermaid(root) {
    const codes = [...root.querySelectorAll("pre > code.language-mermaid")];
    if (!codes.length) return;
    const nodes = codes.map((code) => {
      const div = document.createElement("div");
      div.className = "mermaid-diagram";
      div.textContent = code.textContent;
      code.parentElement.replaceWith(div);
      return div;
    });
    try {
      const mermaid = await loadMermaid();
      await mermaid.run({ nodes });
    } catch {
      // 描画できなければ、図の元になったテキストをそのまま見せる
      nodes.forEach((div) => {
        if (div.querySelector("svg")) return;
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = div.textContent;
        pre.appendChild(code);
        div.replaceWith(pre);
      });
    }
  }
  window.renderMermaid = renderMermaid;

  // md の「# ファイル名.md」を外して「## 見出し」をページタイトルに昇格し、パンくずと概要を添える
  function decorateDocument(meta) {
    const first = contentEl.firstElementChild;
    if (first && first.tagName === "H1" && /\.md$/i.test(first.textContent.trim())) {
      const next = first.nextElementSibling;
      first.remove();
      if (next && next.tagName === "H2") {
        const h1 = document.createElement("h1");
        h1.innerHTML = next.innerHTML;
        next.replaceWith(h1);
      }
    }

    const titleEl = contentEl.firstElementChild;
    if (titleEl && titleEl.tagName === "H1") {
      const after = titleEl.nextElementSibling;
      if (after && after.tagName === "HR") after.remove();

      if (meta && meta.dir) {
        const crumb = document.createElement("div");
        crumb.className = "doc-breadcrumb";
        crumb.textContent = meta.dir.split("/").map(folderLabel).join(" / ");
        titleEl.before(crumb);
      }
      if (meta && meta.summary) {
        const lead = document.createElement("p");
        lead.className = "doc-lead";
        lead.textContent = meta.summary;
        titleEl.after(lead);
      }
    }

    contentEl.querySelectorAll("table").forEach((table) => {
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      table.replaceWith(wrap);
      wrap.appendChild(table);
    });
  }

  // ---- 印刷 ----
  // パンくずの行に印刷ボタンを置き，末尾に印刷時だけ出る出典（ページのURLと印刷日）を付ける
  function addPrintTools() {
    const line = document.createElement("div");
    line.className = "doc-topline";
    const crumb = contentEl.querySelector(".doc-breadcrumb");
    if (crumb) {
      crumb.before(line);
      line.appendChild(crumb);
    } else {
      contentEl.prepend(line);
      line.appendChild(document.createElement("span"));
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "doc-print-btn";
    btn.title = "この資料を印刷（PDFとして保存もできます）";
    btn.innerHTML =
      '<svg class="icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7" rx="1"/></svg><span>印刷</span>';
    btn.addEventListener("click", () => {
      if (window.DocComponents) window.DocComponents.beforePrint(contentEl);
      preparePrintLayout();
      window.print();
    });
    line.appendChild(btn);

    const source = document.createElement("p");
    source.className = "print-only print-source";
    const d = new Date();
    source.textContent =
      "出典: " + location.href + "（" + d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate() + " 印刷）";
    contentEl.appendChild(source);
  }

  // ---- 印刷時の改ページ調整（A4で泣き別れを減らす） ----
  // 見出しごとにまとまりを包み，A4の1ページに収まる大きさのまとまり・表・コードには「途中で改ページしない」を付ける。
  // 1ページに収まらないものにまで付けると，丸ごと次のページへ送られて大きな空白ができるため，高さを測ってから決める。
  // 測るときは印刷と同じ幅・文字サイズ（html.print-measure）を一瞬だけ当てる
  const MM = 96 / 25.4;
  const PRINT_PAGE_H = (297 - 14 * 2) * MM; // A4 の高さから上下の余白（@page の 14mm）を引いたもの
  const KEEP_SECTION = 0.25; // 見出しのまとまり: 1ページの1/4以下の小さいものだけ分けない（大きいものまで送ると空白が増える）
  const KEEP_BLOCK = 0.5; // 表・コード・リスト・見出し＋直後のかたまり: 半ページ以下なら分けない（それより大きい表は行単位で分け，見出し行を繰り返す）
  let printPrepared = false;

  function wrapSections(parent, tag, stops) {
    [...parent.children]
      .filter((c) => c.tagName === tag)
      .forEach((h) => {
        const wrap = document.createElement("div");
        wrap.className = "print-sec";
        h.before(wrap);
        let n = h;
        while (n && (n === h || !stops.includes(n.tagName)) && !n.classList.contains("print-source") && !n.classList.contains("quiz-cta")) {
          const next = n.nextElementSibling;
          wrap.appendChild(n);
          n = next;
        }
      });
  }

  function preparePrintLayout() {
    if (printPrepared || !contentEl.querySelector(".doc-topline")) return;
    printPrepared = true;

    wrapSections(contentEl, "H2", ["H1", "H2"]);
    contentEl.querySelectorAll(".print-sec").forEach((sec) => wrapSections(sec, "H3", ["H1", "H2", "H3"]));
    // 見出しと直後のかたまりはくっつける（見出しだけがページの最後に残らないように）
    contentEl.querySelectorAll("h2, h3, h4").forEach((h) => {
      const next = h.nextElementSibling;
      if (!next || /^H[1-6]$/.test(next.tagName) || next.classList.contains("print-sec")) return;
      const glue = document.createElement("div");
      glue.className = "print-head";
      h.before(glue);
      glue.append(h, next);
    });
    const isBlockToGlue = (el) => el && !/^H[1-6]$/.test(el.tagName) && !el.classList.contains("print-sec") && !el.classList.contains("print-source");
    // 「〜:」で終わる前置きの段落は，直後の表・リスト・コードと離さない
    contentEl.querySelectorAll("p").forEach((p) => {
      if (!/[：:]$/.test(p.textContent.trim())) return;
      const parent = p.parentElement;
      const target = parent.classList.contains("print-head") && parent.lastElementChild === p ? parent : p;
      const next = target.nextElementSibling;
      if (!isBlockToGlue(next)) return;
      if (target === parent) {
        parent.append(next);
        return;
      }
      const glue = document.createElement("div");
      glue.className = "print-head";
      p.before(glue);
      glue.append(p, next);
    });
    // 「例）」「→」「※」で始まる段落や，直前の文・手順を例示するコードは，前のかたまりと離さない
    contentEl.querySelectorAll("p, pre").forEach((p) => {
      const prev = p.previousElementSibling;
      const follows =
        p.tagName === "PRE"
          ? prev && (/^(P|UL|OL)$/.test(prev.tagName) || prev.classList.contains("print-head"))
          : /^(例[）)：:]|→|※)/.test(p.textContent.trim());
      if (!follows || !isBlockToGlue(prev)) return;
      if (prev.classList.contains("print-head")) {
        prev.append(p);
        return;
      }
      const glue = document.createElement("div");
      glue.className = "print-head";
      prev.before(glue);
      glue.append(prev, p);
    });

    const root = document.documentElement;
    root.classList.add("print-measure");
    const fits = (el, ratio) => el.getBoundingClientRect().height <= PRINT_PAGE_H * ratio;
    const keep = [];
    contentEl.querySelectorAll(".print-sec").forEach((el) => fits(el, KEEP_SECTION) && keep.push(el));
    contentEl
      .querySelectorAll(".print-head, .table-wrap, pre, .mermaid-diagram, blockquote, .markdown-body > ul, .markdown-body > ol, .print-sec > ul, .print-sec > ol, .print-head > ul, .print-head > ol")
      .forEach((el) => fits(el, KEEP_BLOCK) && keep.push(el));
    root.classList.remove("print-measure");
    keep.forEach((el) => el.classList.add("print-keep"));
  }

  function restorePrintLayout() {
    if (!printPrepared) return;
    printPrepared = false;
    contentEl.querySelectorAll(".print-keep").forEach((el) => el.classList.remove("print-keep"));
    contentEl.querySelectorAll(".print-sec, .print-head").forEach((wrap) => wrap.replaceWith(...wrap.childNodes));
  }

  // ダークテーマのまま印刷すると黒地になるため，印刷中だけライトテーマにする（設定は保存しない）
  let themeBeforePrint = null;
  window.addEventListener("beforeprint", () => {
    if (window.DocComponents) window.DocComponents.beforePrint(contentEl);
    preparePrintLayout();
    if (document.documentElement.getAttribute("data-theme") !== "dark") return;
    themeBeforePrint = "dark";
    document.documentElement.setAttribute("data-theme", "light");
    hljsTheme.href = HLJS_LIGHT;
  });
  window.addEventListener("afterprint", () => {
    restorePrintLayout();
    if (window.DocComponents) window.DocComponents.afterPrint(contentEl);
    if (!themeBeforePrint) return;
    document.documentElement.setAttribute("data-theme", themeBeforePrint);
    hljsTheme.href = HLJS_DARK;
    themeBeforePrint = null;
  });

  function currentHashPrefix() {
    return "/" + currentPath();
  }

  // ---- Rendering ----
  function currentPath() {
    const hash = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
    return hash.split("#")[0];
  }

  function makePagerLink(item, label, className) {
    const a = document.createElement("a");
    a.href = "#/" + item.path;
    a.className = "pager-link " + className;
    const labelEl = document.createElement("span");
    labelEl.className = "pager-label";
    labelEl.textContent = label;
    const titleEl = document.createElement("span");
    titleEl.className = "pager-title";
    titleEl.textContent = item.title;
    a.appendChild(labelEl);
    a.appendChild(titleEl);
    return a;
  }

  async function copyToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 権限がない/非対応の環境向けのフォールバック
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }
  }

  // ---- 資料向けの見せ方 ----
  // 1) 「> [!WARNING]」などで始まる引用を、囲み（コールアウト）にする（GitHub の書き方と同じ）
  // 2) ```config の行末の「  ! 説明」を説明として色分けする（コピーには含めない）
  // 3) ```config のすぐ後に ```show が続いたら、左右に並べる
  const CALLOUT_TITLES = { NOTE: "メモ", TIP: "ポイント", IMPORTANT: "重要", WARNING: "注意", CAUTION: "危険" };

  function escapeText(t) {
    return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function enhanceBlocks(root) {
    root.querySelectorAll("blockquote").forEach((bq) => {
      const p = bq.firstElementChild;
      if (!p || p.tagName !== "P") return;
      const m = p.innerHTML.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(<br\s*\/?>)?\s*/i);
      if (!m) return;
      const type = m[1].toUpperCase();
      p.innerHTML = p.innerHTML.slice(m[0].length);
      if (!p.textContent.trim()) p.remove();
      bq.classList.add("callout", "callout-" + type.toLowerCase());
      const title = document.createElement("div");
      title.className = "callout-title";
      title.textContent = CALLOUT_TITLES[type];
      bq.prepend(title);
    });

    root.querySelectorAll("pre > code.language-config, pre > code.language-show").forEach((code) => {
      const pre = code.parentElement;
      const isConfig = code.classList.contains("language-config");
      pre.classList.add(isConfig ? "cli-config" : "cli-show");
      pre.dataset.label = isConfig ? "設定" : "確認";
      if (!isConfig) return;
      const lines = code.textContent.replace(/\n$/, "").split("\n");
      pre.dataset.copy = lines.map((l) => l.replace(/\s+!\s.*$/, "")).join("\n") + "\n";
      const parsed = lines.map((line) => line.match(/^(.*\S)\s+!\s(.*)$/));
      const width = Math.max(0, ...parsed.filter(Boolean).map((m) => m[1].length));
      code.innerHTML = lines.map((line, i) => {
        const m = parsed[i];
        const note = m && [m[0], m[1], " ".repeat(width - m[1].length + 3), m[2]];
        const body = note ? note[1] : line;
        let html;
        if (/^\s*!/.test(body)) html = '<span class="cli-comment">' + escapeText(body) + "</span>";
        else if (/^\S/.test(body)) html = '<span class="cli-top">' + escapeText(body) + "</span>";
        else html = escapeText(body);
        if (note) html += note[2] + '<span class="cli-note">← ' + escapeText(note[3]) + "</span>";
        return html;
      }).join("\n");
    });

    root.querySelectorAll("pre.cli-config").forEach((pre) => {
      const next = pre.nextElementSibling;
      if (!next || !next.matches("pre.cli-show")) return;
      const wrap = document.createElement("div");
      wrap.className = "cli-pair";
      pre.before(wrap);
      wrap.append(pre, next);
    });
  }

  function addCodeCopyButtons() {
    contentEl.querySelectorAll("pre").forEach((pre) => {
      if (pre.querySelector(".code-copy-btn")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "code-copy-btn";
      btn.setAttribute("aria-label", "Copy code");
      btn.title = "Copy code";
      btn.innerHTML =
        '<svg class="icon icon-copy" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="9" height="9" rx="1.5"/><path d="M3.5 10.5h-1A1.5 1.5 0 0 1 1 9V2.5A1.5 1.5 0 0 1 2.5 1H9a1.5 1.5 0 0 1 1.5 1.5v1"/></svg>' +
        '<svg class="icon icon-check" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4"/></svg>';
      btn.addEventListener("click", async () => {
        const code = pre.querySelector("code");
        const text = pre.dataset.copy || (code ? code.textContent : pre.textContent);
        if (!(await copyToClipboard(text))) return;
        btn.classList.add("copied");
        btn.setAttribute("aria-label", "Copied");
        clearTimeout(btn._resetTimer);
        btn._resetTimer = setTimeout(() => {
          btn.classList.remove("copied");
          btn.setAttribute("aria-label", "Copy code");
        }, 1500);
      });
      pre.appendChild(btn);
    });
  }

  function renderPager(path) {
    if (!docPagerEl) return;
    const order = flattenOrder(groupByDir(manifest));
    const idx = order.findIndex((m) => m.path === path);
    const prev = idx > 0 ? order[idx - 1] : null;
    const next = idx !== -1 && idx < order.length - 1 ? order[idx + 1] : null;

    docPagerEl.innerHTML = "";
    if (!prev && !next) {
      docPagerEl.hidden = true;
      return;
    }
    docPagerEl.hidden = false;
    docPagerEl.appendChild(prev ? makePagerLink(prev, "← 前へ", "pager-prev") : document.createElement("span"));
    if (next) docPagerEl.appendChild(makePagerLink(next, "次へ →", "pager-next"));
  }

  async function renderPath(path) {
    // トップ（#/）は、docs.js の先頭の資料を開く
    if (!path || path === "home") {
      if (manifest.length) {
        location.replace("#/" + manifest[0].path);
        return;
      }
    }

    contentEl.innerHTML = '<p class="loading">読み込み中…</p>';
    tocEl.innerHTML = "";
    if (docPagerEl) docPagerEl.hidden = true;

    try {
      const meta = manifest.find((m) => m.path === path);
      const source = (meta && meta.url) || path;
      const res = await fetch(source, { cache: "no-cache" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const md = await res.text();
      updateTitleFromContent(path, md);
      const rawHtml = isHtmlPath(path) ? md : marked.parse(md);
      const safeHtml = window.DOMPurify ? DOMPurify.sanitize(rawHtml) : rawHtml;
      contentEl.innerHTML = safeHtml;
      fixCjkEmphasis(contentEl);
      renderMermaid(contentEl);
      decorateDocument(meta);
      addPrintTools();
      if (meta && meta.dir) storageSet(LAST_DOC_KEY, path);

      enhanceBlocks(contentEl);
      if (window.DocComponents) window.DocComponents.init(contentEl);
      contentEl.querySelectorAll("pre code").forEach((block) => {
        if (block.matches(".language-config, .language-show")) return;
        if (window.hljs) hljs.highlightElement(block);
      });
      addCodeCopyButtons();

      buildToc();
      renderPager(path);

      const pageH1 = contentEl.querySelector("h1");
      document.title = (pageH1 ? pageH1.textContent : meta ? meta.title : path) + " – SysAudit Study Notes";

      const targetId = location.hash.split("#")[2];
      const target = targetId ? document.getElementById(targetId) : null;
      scrollContentTo(target, false);
    } catch (err) {
      contentEl.innerHTML =
        '<p class="error">ドキュメントを読み込めませんでした: ' +
        String(err.message || err) +
        "</p>";
    }

    highlightActiveNav();
  }

  // ---- Link interception for in-app .md navigation ----
  contentEl.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    const href = a.getAttribute("href");
    if (!href || /^([a-z]+:)?\/\//i.test(href) || href.startsWith("#")) return;
    if (!/\.md($|[?#])/i.test(href)) return;

    e.preventDefault();
    const base = currentPath().split("/").slice(0, -1).join("/");
    const resolved = new URL(href, "https://x/" + (base ? base + "/" : "")).pathname.replace(/^\//, "");
    location.hash = "/" + resolved;
  });

  // 開閉式のサイドバーでは、リンクを選んだら閉じる（フォルダ見出しの開閉では閉じない）
  sidebar.addEventListener("click", (e) => {
    if (!e.target.closest("a")) return;
    if (getComputedStyle(navToggle).display !== "none") closeNav();
  });

  window.addEventListener("hashchange", () => {
    renderPath(currentPath());
  });

  // ---- Init ----
  // モバイルではヘッダーが折り返して高さが変わるため、実測してサイドバー/オーバーレイの開始位置に反映する
  function syncTopbarHeight() {
    if (!topbarEl) return;
    document.documentElement.style.setProperty("--topbar-h", topbarEl.offsetHeight + "px");
  }
  window.addEventListener("resize", syncTopbarHeight);

  function init() {
    initTheme();
    loadManifest();
    prefetchAllContent();
    syncTopbarHeight();
    const copyYear = document.getElementById("copyYear");
    if (copyYear) copyYear.textContent = new Date().getFullYear();
    renderPath(currentPath());
  }

  init();
})();
