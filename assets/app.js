// 共通ヘッダーを差し込む。ページの階層に関係なく相対パスで動くよう、root を各ページで指定する。
function renderHeader(root) {
  const el = document.getElementById("site-header");
  if (!el) return;
  el.className = "site";
  el.innerHTML =
    '<nav><a class="brand" href="' + root + 'index.html">システム監査 学習サイト</a>' +
    '<a href="' + root + 'notes/overview.html">要点</a>' +
    '<a href="' + root + 'cards.html">暗記カード</a>' +
    '<a href="' + root + 'quiz.html">確認問題</a></nav>';
}

// localStorage は使えない環境でも落ちないように包む
const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
};

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
