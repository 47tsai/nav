/* 卡片右鍵／長按選單（2027-01-02 齊勾選 ctx-menu）
 * 桌面右鍵、手機長按（500ms）出選單：複製網址、編輯連結。
 * 編輯連結導向既有 admin 編輯流程（admin/?edit=<id>，admin 會定位該筆並填表），
 * 不另做編輯器。Esc／點外面／捲動關閉；不擋正常點擊開啟。 */
(function () {
  "use strict";
  var menu = null;
  var currentLink = null;
  var pressTimer = null;
  var pressStart = null;
  var suppressClick = false;

  function ensureMenu() {
    if (menu) return menu;
    menu = document.createElement("div");
    menu.className = "card-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    menu.innerHTML =
      '<div class="card-menu-title"></div>' +
      '<button type="button" class="card-menu-item" role="menuitem" data-card-menu="copy">' +
      (window.ChiIcon ? ChiIcon.icon("fa-regular fa-copy") : "") + "<span>複製網址</span></button>" +
      '<button type="button" class="card-menu-item" role="menuitem" data-card-menu="edit">' +
      (window.ChiIcon ? ChiIcon.icon("fa-solid fa-pen") : "") + "<span>編輯連結</span></button>";
    document.body.appendChild(menu);
    menu.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-card-menu]");
      if (!btn || !currentLink) return;
      var action = btn.dataset.cardMenu;
      var link = currentLink;
      closeMenu();
      if (action === "copy") copyUrl(link);
      else if (action === "edit") editLink(link);
    });
    menu.addEventListener("keydown", function (e) {
      var items = Array.prototype.slice.call(menu.querySelectorAll(".card-menu-item"));
      var index = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); (items[index + 1] || items[0]).focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); (items[index - 1] || items[items.length - 1]).focus(); }
      else if (e.key === "Escape") { e.preventDefault(); closeMenu(); }
    });
    return menu;
  }

  function copyUrl(link) {
    var done = function () {
      if (typeof showToast === "function") showToast("網址已複製", link.title || link.url);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link.url).then(done, function () { fallbackCopy(link.url); done(); });
    } else {
      fallbackCopy(link.url);
      done();
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* 複製失敗就放著，不擋操作 */ }
    ta.remove();
  }

  function editLink(link) {
    var href = link.id ? "admin/?edit=" + encodeURIComponent(link.id) : "admin/";
    window.open(href, "_blank", "noopener");
  }

  function linkForCard(card) {
    if (!card || typeof map === "undefined") return null;
    try { return map.get(decodeURIComponent(card.dataset.key)) || null; } catch (e) { return null; }
  }

  function openMenu(link, x, y) {
    var el = ensureMenu();
    currentLink = link;
    el.querySelector(".card-menu-title").textContent = link.title || link.url;
    el.hidden = false;
    var rect = el.getBoundingClientRect();
    var left = Math.min(x, window.innerWidth - rect.width - 8);
    var top = Math.min(y, window.innerHeight - rect.height - 8);
    el.style.left = Math.max(8, left) + "px";
    el.style.top = Math.max(8, top) + "px";
    var first = el.querySelector(".card-menu-item");
    if (first) first.focus({ preventScroll: true });
  }

  function closeMenu() {
    if (menu) menu.hidden = true;
    currentLink = null;
  }

  function menuOpen() { return menu && !menu.hidden; }

  /* 桌面右鍵 */
  document.addEventListener("contextmenu", function (e) {
    var card = e.target.closest ? e.target.closest(".card") : null;
    if (!card) { if (menuOpen()) closeMenu(); return; }
    var link = linkForCard(card);
    if (!link) return;
    e.preventDefault();
    openMenu(link, e.clientX, e.clientY);
  });

  /* 手機長按：500ms 不移動才觸發，觸發後吃掉接下來的 click，避免同時開啟連結 */
  document.addEventListener("pointerdown", function (e) {
    if (menuOpen() && !(e.target.closest && e.target.closest(".card-menu"))) closeMenu();
    if (e.pointerType === "mouse") return;
    var card = e.target.closest ? e.target.closest(".card") : null;
    if (!card || (e.target.closest && e.target.closest(".favorite-btn"))) return;
    var link = linkForCard(card);
    if (!link) return;
    pressStart = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(function () {
      pressTimer = null;
      suppressClick = true;
      if (navigator.vibrate) navigator.vibrate(10);
      openMenu(link, pressStart.x, pressStart.y);
    }, 500);
  }, true);

  function cancelPress(e) {
    if (pressTimer && pressStart && e && typeof e.clientX === "number") {
      var dx = e.clientX - pressStart.x, dy = e.clientY - pressStart.y;
      if (dx * dx + dy * dy < 100) return;
    }
    clearTimeout(pressTimer);
    pressTimer = null;
  }
  document.addEventListener("pointermove", cancelPress, true);
  document.addEventListener("pointerup", function () { clearTimeout(pressTimer); pressTimer = null; }, true);
  document.addEventListener("pointercancel", function () { clearTimeout(pressTimer); pressTimer = null; }, true);
  document.addEventListener("scroll", function () { cancelPress(); if (menuOpen()) closeMenu(); }, true);
  window.addEventListener("resize", closeMenu);
  window.addEventListener("blur", closeMenu);

  document.addEventListener("click", function (e) {
    if (suppressClick) {
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (menuOpen() && !(e.target.closest && e.target.closest(".card-menu"))) closeMenu();
  }, true);

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && menuOpen()) closeMenu();
  });
})();
