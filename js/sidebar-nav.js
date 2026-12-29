/* 側邊欄連結唯一來源 — 主站與 admin 共用同一段程式碼產生，不要在兩頁 HTML 各寫一份。
 *
 * 為什麼要共用：admin 側邊欄以前是另外手寫的（#js-admin-menu，inline SVG），跟主站
 * navigation.js 生成的分類連結是兩套寫法，長相遲早走歪。現在兩頁的 aside 裡都只有
 * 一個空的 <nav id="js-nav-menu">，連結全部由 renderSidebarNav() 產生，包含 Admin 連結。
 * 主站 navigation.js 的 sidebar() 與 admin.js 的 buildSidebarNav() 都只是呼叫它，
 * 差別只有傳進去的參數。兩邊要一起變時，只改這個檔案。
 *
 * 參數：
 * - groups: [{id, name, icon}]，已篩過有內容的分類。主站傳 GROUPS（tabsFor 過濾後），
 *   admin 傳 sidebarGroups(state.data)；兩者都以 data.json 的 section 順序編號
 *   group-0、group-1……，且每個子分類都有連結，所以篩選結果一致。
 * - activeId: 目前 active 的項目——主站是 currentNav（'recommendations' / 'recent' /
 *   'favorites' / 'group-N'），admin 固定是 'admin'。只有這一項不同，其餘完全一樣。
 * - prefix: 連結前綴。主站是 ''（站內 hash 路由，app.js 攔截）；admin 是 '/'，
 *   分類連結指回主站（例如 /#category-group-1），點了就跳回主站該分類頁，
 *   因為 admin 頁沒有載 app.js、無法在站內換內容。
 * - showFavorites: 有收藏時才顯示「我的收藏」。主站看 favorites.size，admin 直接
 *   讀 localStorage 的 chi-nav-favorites。
 */
/* 分類圖示色（2026-12-29 去 AI 味）：保留原圖示形狀只上色，依分類名對色，
   新分類沒對到就照順序輪替色盤，不會變回全灰。 */
var NAV_CAT_COLORS = {
  '常用': 'red', '我的收藏': 'amber', '最近使用': 'slate',
  '工具': 'orange', 'AI': 'purple', '開發與服務': 'ink', '開發': 'ink',
  '娛樂': 'pink', '遊戲': 'green', '社群': 'blue', '購物': 'rose',
  '資料與參考': 'brown'
};
var NAV_CAT_PALETTE = ['orange', 'purple', 'pink', 'green', 'blue', 'rose', 'brown', 'slate'];
function navCatColor(name, i) {
  return NAV_CAT_COLORS[name] || NAV_CAT_PALETTE[(i || 0) % NAV_CAT_PALETTE.length];
}
/* 分類實際總數：子分類連結以正規化網址去重後計數（同主站 uniq/key 的口徑，
   這裡自帶一份，因為 admin/bookmarks 沒載 utils.js）。 */
function navGroupCount(section) {
  var seen = {};
  var n = 0;
  (section.list || []).forEach(function (g) {
    (g.links || []).forEach(function (l) {
      var u = String((l && l.url) || '').trim().toLowerCase().replace(/\/$/, '');
      if (u && !seen[u]) { seen[u] = 1; n++; }
    });
  });
  return n;
}
/* 「常用」計數：常用推薦實際連結，正規化網址去重（同主站 uniq/key 口徑：
   去 hash 與追蹤參數、參數排序、去尾斜線），admin/bookmarks 共用。 */
function navRecommendationsCount(data) {
  var section = (Array.isArray(data) ? data : []).find(function (s) { return s && s.taxonomy === '常用推薦'; });
  if (!section) return 0;
  var links = Array.isArray(section.links) ? section.links
    : (section.list || []).flatMap(function (g) { return g.links || []; });
  var seen = {}, n = 0;
  links.forEach(function (l) {
    var raw = String((l && l.url) || '').trim();
    if (!raw) return;
    var u;
    try {
      var x = new URL(raw);
      x.hash = '';
      x.hostname = x.hostname.toLowerCase();
      x.pathname = x.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      Array.from(x.searchParams.keys()).forEach(function (k) {
        if (/^(utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|_gl|mc_cid|mc_eid)$/i.test(k)) x.searchParams.delete(k);
      });
      var params = Array.from(x.searchParams.entries()).sort(function (a, b) { return a[0].localeCompare(b[0]); });
      x.search = '';
      params.forEach(function (p) { x.searchParams.append(p[0], p[1]); });
      u = x.toString();
    } catch (e) { u = raw.toLowerCase(); }
    if (!seen[u]) { seen[u] = 1; n++; }
  });
  return n;
}
function sidebarGroups(data) {
  return (Array.isArray(data) ? data : [])
    .filter(function (s) { return s && s.taxonomy && Array.isArray(s.list) && s.list.length; })
    .map(function (s, i) {
      return {
        id: 'group-' + i,
        name: s.taxonomy,
        icon: String(s.icon || 'fa-solid fa-layer-group').replace(/^fas\s+/, 'fa-solid '),
        count: navGroupCount(s)
      };
    });
}

/* 計數數字滾動（chi-system v2.2.0 ChiNumber）：有載 motion.js 就逐位欄位，
   沒載的頁面退回純數字，計數口徑不變。 */
function navCountHtml(count) {
  if (typeof window !== 'undefined' && window.ChiNumber) {
    return window.ChiNumber.html(count, { label: count + ' 個網站' });
  }
  return String(count);
}
function renderSidebarNav(opts) {
  var o = opts || {};
  var groups = o.groups || [];
  var activeId = o.activeId || null;
  var prefix = o.prefix || '';
  var esc = function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var link = function (href, label, icon, cls, extra) {
    var id = extra && extra.id;
    var active = id && id === activeId;
    return '<a class="nav-item ' + cls + (active ? ' active' : '') + '" href="' + esc(href) + '"' +
      (extra && extra.dataQuick ? ' data-quick="' + esc(extra.dataQuick) + '"' : '') +
      (extra && extra.dataGroupNav ? ' data-group-nav="' + esc(extra.dataGroupNav) + '"' : '') +
      (extra && extra.ariaLabel ? ' aria-label="' + esc(extra.ariaLabel) + '"' : '') +
      ' title="' + esc(label) + '"' + (active ? ' aria-current="page"' : '') + '>' +
      '<span class="chi-sidebar__icon">' + ChiIcon.icon(icon) + '</span>' +
      '<span class="chi-sidebar__label">' + esc(label) + '</span>' +
      (extra && typeof extra.count === 'number'
        ? '<span class="nav-count">' + navCountHtml(extra.count) + '</span>' : '') +
      '</a>';
  };
  var html = '';
  if (o.showFavorites) {
    html += link(prefix + '#favorites', '我的收藏', 'fa-solid fa-star', 'quick-nav nav-cat-amber', { id: 'favorites', dataQuick: 'favorites' });
  }
  html += link(prefix + '#recommendations', '常用', 'fa-solid fa-bolt', 'quick-nav nav-cat-red', { id: 'recommendations', dataQuick: 'recommendations', count: (typeof o.recommendationsCount === 'number' ? o.recommendationsCount : undefined) });
  html += link(prefix + '#recent', '最近使用', 'fa-solid fa-clock-rotate-left', 'quick-nav nav-cat-slate', { id: 'recent', dataQuick: 'recent' });
  html += '<div class="nav-divider"></div>';
  html += groups.map(function (g, i) {
    return link(prefix + '#category-' + g.id, g.name, g.icon,
      'section-nav nav-cat-' + navCatColor(g.name, i),
      { id: g.id, dataGroupNav: g.id, count: (typeof g.count === 'number' ? g.count : undefined) });
  }).join('');
  html += link('/admin/', 'Admin', 'fa-solid fa-shield-halved', 'sidebar-admin-link', { id: 'admin', ariaLabel: '開啟管理後台' });
  return html;
}
