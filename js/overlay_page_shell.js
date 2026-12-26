// Page half of js/overlay_page_host.js, first script of every page: the app theme and the Close button.
window.__cdbPageShell = function (api) {
  "use strict";
  var themeKeys = [], root = document.documentElement, close = document.getElementById("close");
  function noop() {}
  function opaque(c) { var s = String(c || "").trim(); return /^(transparent|rgba\([^)]*,\s*0\))$/i.test(s) ? "" : s; }
  function applyTheme(t) {
    if (!t || typeof t !== "object") return;
    var vars = t.vars && typeof t.vars === "object" ? t.vars : {};
    var keys = Object.keys(vars).filter(function (k) { return /^--cds-[A-Za-z0-9_-]+$/.test(k) && typeof vars[k] === "string"; });
    themeKeys.forEach(function (k) { if (keys.indexOf(k) < 0) root.style.removeProperty(k); });
    keys.forEach(function (k) { root.style.setProperty(k, vars[k]); });
    themeKeys = keys;
    [["--page-host-bg", opaque(t.bg)], ["--page-host-fg", String(t.fg || "")], ["--page-host-font", String(t.font || "")]].forEach(function (p) {
      if (p[1]) root.style.setProperty(p[0], p[1]); else root.style.removeProperty(p[0]);
    });
    root.style.colorScheme = /^(light|dark|light dark|dark light|normal)$/.test(String(t.scheme || "")) ? t.scheme : "";
    if (t.scheme === "light" || t.scheme === "dark") root.setAttribute("data-scheme", t.scheme); else root.removeAttribute("data-scheme");
    if (t.seeThrough === true) root.setAttribute("data-see-through", "1"); else root.removeAttribute("data-see-through");
  }
  function setCover(full) { close.hidden = full !== true; }
  close.addEventListener("click", function () { api.hide(); });
  api.onCover(setCover);
  api.cover().then(function (r) { if (r && r.ok) setCover(r.full); }, noop);
  api.onTheme(applyTheme);
  api.theme().then(function (r) { if (r && r.ok) applyTheme(r.theme); }, noop);
};
