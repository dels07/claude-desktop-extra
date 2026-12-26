(function () {
  "use strict";
  var api = window.cdbExtra;
  if (!api || typeof api.needsYouOpen !== "function") return "needs you: no bridge";
  var existing = window.__cdbNeedsYouWeb;
  if (existing && existing.version === 1) { existing.refresh(); return "needs you: refreshed"; }

  // Remote claude.ai code; see baseline/NEEDS_YOU_ANCHORS.md.
  var SIDE = '[data-testid="sidebar"]', LABEL = "Needs you";
  var ANCHORS = {
    rows: SIDE + " button," + SIDE + " a[href]," + SIDE + ' [data-action="search"]',
    after: ["[data-cdb-sessions-row]", SIDE + ' [data-nav-item="search"]', SIDE + ' [data-action="search"]'],
    afterText: ["Search", "New"],
    // Plain rows first: Search and New carry a shortcut hint.
    model: ["Artifacts", "Scheduled", "Customize", "Plugins", "Projects", "Search", "New"],
    sidebar: [SIDE, "nav", ".dframe-nav-scroll"]
  };
  var ATTR = "data-cdb-needs-you-row", BADGE = "data-cdb-needs-you-badge", OPEN = "data-cdb-needs-you-open", ACTIVE_CLASS = "cdb-needs-you-row-active";
  var INTERACTIVE = "a,button,[role=button],[role=link]", NOT_LABEL = '[data-cds="Badge"],[data-cds="Shortcut"],kbd';
  var OURS = "[data-cdb-needs-you-row],[data-cdb-sessions-row],[data-cdb-jira-row]";
  var STATE = ["id", "aria-current", "aria-pressed", "aria-selected", "data-state", "data-active", "data-nav-item", "data-action", "data-selected", "data-row-lit", "data-highlighted",
    "aria-describedby", "aria-disabled", "data-disabled", "disabled", "aria-expanded", "aria-haspopup", "aria-keyshortcuts", "aria-label", "title"];
  var CODE_ROUTE = /^\/(?:epitaxy|code)(?:\/|$)/, CODE_EXCLUDE = /^\/code\/artifact(?:\/|$)/;
  var SVGNS = "http://www.w3.org/2000/svg", MISSES_BEFORE_WARN = 30;
  var removed = false, active = false, count = 0, misses = 0, warned = {}, scanTimer = 0, frame = 0, observer = null, resizer = null, attrs = null, watched = null;

  function noop() {}
  function warn(key, what) {
    if (warned[key]) return;
    warned[key] = true;
    var line = "[cdb-needs-you] " + key + ": " + what;
    try { console.warn(line); } catch (e) {}
    try { if (typeof api.diag === "function") Promise.resolve(api.diag(line)).then(null, noop); } catch (e) {}
  }
  function norm(s) { return String(s || "").normalize("NFKC").replace(/[\p{Co}\p{Cf}\p{Cc}]/gu, "").replace(/\s+/g, " ").trim(); }
  function ownLabel(node) {
    var out = "";
    for (var i = 0; i < node.childNodes.length; i++) {
      var c = node.childNodes[i];
      if (c.nodeType === 3) out += c.nodeValue;
      else if (c.nodeType === 1 && !c.matches(INTERACTIVE) && !c.matches(NOT_LABEL)) out += ownLabel(c);
    }
    return out;
  }
  function first(list) {
    for (var i = 0; i < list.length; i++) { var n = document.querySelector(list[i]); if (n) return n; }
    return null;
  }
  function sidebar() { return first(ANCHORS.sidebar); }
  function frameMode(side) {
    try {
      var key = Object.keys(side).filter(function (k) { return k.indexOf("__reactFiber$") === 0; })[0], f = key ? side[key] : null;
      for (var cur = f, i = 0; cur && i < 12; cur = cur.return, i++) if (cur.memoizedProps && typeof cur.memoizedProps.frameMode === "string") return cur.memoizedProps.frameMode;
      for (var c = f && f.child, j = 0; c && j < 16; c = c.sibling, j++) if (c.memoizedProps && typeof c.memoizedProps.frameMode === "string") return c.memoizedProps.frameMode;
    } catch (e) {}
    return "";
  }
  function onCodeTab() {
    var side = document.querySelector(SIDE);
    if (!side) return false;
    var mode = frameMode(side);
    if (mode) return mode === "code";
    if (side.closest("aside[data-code-list]")) return true;
    var path = String(window.location.pathname || "");
    return CODE_ROUTE.test(path) && !CODE_EXCLUDE.test(path);
  }
  function rows() {
    return Array.prototype.filter.call(document.querySelectorAll(ANCHORS.rows), function (b) {
      return !b.closest(OURS) && !(b.parentNode && b.parentNode.closest && b.parentNode.closest(INTERACTIVE)) && norm(ownLabel(b)) !== "";
    });
  }
  function byLabel(all, labels) {
    for (var i = 0; i < labels.length; i++) {
      var hit = all.filter(function (r) { return norm(ownLabel(r)) === labels[i]; })[0];
      if (hit) return hit;
    }
    return null;
  }
  function wrapper(node, all) {
    var root = document.querySelector(SIDE), box = node;
    for (var n = node.parentNode; n && n.nodeType === 1 && n !== root; n = n.parentNode) {
      if (all.filter(function (r) { return n.contains(r); }).length !== 1 || n.querySelector(OURS)) break;
      box = n;
    }
    return box;
  }
  function placement() {
    var all = rows(), ref = first(ANCHORS.after), model = byLabel(all, ANCHORS.model);
    if (ref && !ref.matches(OURS)) ref = wrapper(ref, all);
    if (!ref) { var t = byLabel(all, ANCHORS.afterText); ref = t ? wrapper(t, all) : null; }
    return ref && model ? { after: ref, model: wrapper(model, all) } : null;
  }

  function icon() {
    var svg = document.createElementNS(SVGNS, "svg"), path = document.createElementNS(SVGNS, "path");
    [["viewBox", "0 0 20 20"], ["width", "1em"], ["height", "1em"], ["aria-hidden", "true"]].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
    [["d", "M3.5 11.5 5.7 4.5h8.6l2.2 7v4h-13zM3.5 11.5h3.8l1.2 2h3l1.2-2h3.8"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "1.4"], ["stroke-linejoin", "round"]].forEach(function (a) { path.setAttribute(a[0], a[1]); });
    svg.appendChild(path);
    return svg;
  }
  function textNodes(node) {
    var walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), out = [], t;
    while ((t = walker.nextNode())) out.push(t);
    return out;
  }
  function placeIcon(target) {
    var old = target.querySelector('[data-cds="Icon"],svg'), next = icon();
    if (old) {
      if (old.getAttribute("class")) next.setAttribute("class", old.getAttribute("class"));
      old.replaceWith(next);
    }
    var glyph = textNodes(target).filter(function (n) { return /\p{Co}/u.test(n.nodeValue); })[0];
    if (!old) { if (glyph) glyph.parentNode.insertBefore(next, glyph); else target.insertBefore(next, target.firstChild); }
    textNodes(target).forEach(function (n) { n.nodeValue = n.nodeValue.replace(/\p{Co}/gu, ""); });
  }
  function targetOf(row) { return row.matches(INTERACTIVE) ? row : row.querySelector(INTERACTIVE) || row; }
  function build(model) {
    var row = model.cloneNode(true), target = targetOf(row), done = false;
    row.setAttribute(ATTR, "1");
    row.querySelectorAll(INTERACTIVE).forEach(function (n) { if (n !== target && !n.contains(target)) n.remove(); });
    row.querySelectorAll(NOT_LABEL).forEach(function (n) { n.remove(); });
    [row].concat(Array.prototype.slice.call(row.querySelectorAll("*"))).forEach(function (n) { STATE.forEach(function (k) { n.removeAttribute(k); }); });
    if (target.matches("a")) { target.removeAttribute("href"); target.setAttribute("role", "button"); target.setAttribute("tabindex", "0"); }
    placeIcon(target);
    textNodes(target).forEach(function (t) { if (norm(t.nodeValue)) { t.nodeValue = done ? "" : LABEL; done = true; } });
    if (!done) target.appendChild(document.createTextNode(LABEL));
    target.addEventListener("click", function (ev) { ev.preventDefault(); ev.stopPropagation(); toggle(); });
    target.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggle(); } });
    return row;
  }
  function paint() {
    document.documentElement.toggleAttribute(OPEN, active);
    var row = document.querySelector("[" + ATTR + "]");
    if (!row) return;
    var target = targetOf(row), badge = row.querySelector("[" + BADGE + "]");
    if (active) { row.setAttribute("data-selected", "focused"); target.setAttribute("aria-current", "page"); }
    else { row.removeAttribute("data-selected"); target.removeAttribute("aria-current"); }
    target.classList.toggle(ACTIVE_CLASS, active);
    target.setAttribute("aria-label", count ? LABEL + ", " + count + (count === 1 ? " session waits" : " sessions wait") : LABEL);
    if (!count) { if (badge) badge.remove(); return; }
    if (!badge) { badge = document.createElement("span"); badge.setAttribute(BADGE, ""); badge.setAttribute("aria-hidden", "true"); target.appendChild(badge); }
    var text = count > 99 ? "99+" : String(count);
    if (badge.textContent !== text) badge.textContent = text;
  }

  function rect() {
    var w = window.innerWidth, h = window.innerHeight, side = sidebar();
    if (!side) { warn("anchor:content", "no sidebar edge found; the page covers the whole view"); return { x: 0, y: 0, width: w, height: h }; }
    var b = side.getBoundingClientRect(), probe = document.elementFromPoint(b.right - 20, b.top + 60), shown = !!probe && side.contains(probe);
    var x = shown ? Math.max(0, Math.min(w, Math.round(b.right))) : 0, y = Math.max(0, Math.min(h, Math.round(b.top)));
    return { x: x, y: y, width: w - x, height: h - y };
  }
  function onResize() {
    if (removed || frame || !active) return;
    frame = 1;
    function go() { if (!frame) return; frame = 0; if (active && !removed) Promise.resolve(api.needsYouBounds(rect())).then(null, noop); }
    requestAnimationFrame(go);
    setTimeout(go, 50);
  }
  function watchSize() {
    var side = sidebar();
    if (!side || side === watched) return;
    watched = side;
    if (resizer) resizer.disconnect();
    if (attrs) attrs.disconnect();
    resizer = new ResizeObserver(onResize);
    resizer.observe(side);
    resizer.observe(document.documentElement);
    attrs = new MutationObserver(onResize);
    for (var n = side, i = 0; n && n.nodeType === 1 && n !== document.documentElement && i < 4; n = n.parentNode, i++) attrs.observe(n, { attributes: true, attributeFilter: ["class", "style", "hidden", "inert", "aria-hidden", "data-state"] });
  }
  function onMotion(ev) { if (!active) return; var side = sidebar(); if (side && side.contains(ev.target)) onResize(); }

  function dropRows() { document.querySelectorAll("[" + ATTR + "]").forEach(function (n) { n.remove(); }); }
  function scan() {
    scanTimer = 0;
    if (removed) return;
    try {
      if (!onCodeTab()) { dropRows(); misses = 0; return; }
      watchSize();
      if (document.querySelector("[" + ATTR + "]")) return;
      var p = placement();
      if (!p) { if (++misses === MISSES_BEFORE_WARN) warn("anchor:sidebar", "no sidebar row to stand next to; the inbox cannot be opened"); return; }
      misses = 0;
      p.after.parentNode.insertBefore(build(p.model), p.after.nextSibling);
      paint();
    } catch (e) { warn("row:error", ((e && e.name) || "Error") + ": " + String((e && e.message) || "").slice(0, 120)); }
  }
  function schedule() { if (!removed && !scanTimer) scanTimer = setTimeout(scan, 100); }
  function onSidebarClick(ev) {
    if (!active || !ev.target.closest) return;
    var side = sidebar();
    if (side && side.contains(ev.target) && !ev.target.closest("[" + ATTR + "]") && ev.target.closest(INTERACTIVE)) close();
  }
  function open() {
    document.documentElement.toggleAttribute(OPEN, true);
    return Promise.resolve(api.needsYouOpen(rect())).then(function (res) { return !!(res && res.ok); }, function () { return false; })
      .then(function (ok) { if (ok) active = true; paint(); return ok; });
  }
  function close() { active = false; paint(); return Promise.resolve(api.needsYouClose()).then(null, noop); }
  function toggle() { return active ? close() : open(); }
  function remove() {
    removed = true; active = false; count = 0;
    if (scanTimer) clearTimeout(scanTimer);
    paint();
    dropRows();
    [observer, resizer, attrs].forEach(function (o) { if (o) o.disconnect(); });
    document.removeEventListener("click", onSidebarClick, true);
    document.removeEventListener("transitionend", onMotion, true);
    document.removeEventListener("animationend", onMotion, true);
    window.removeEventListener("resize", onResize);
    delete window.__cdbNeedsYouWeb;
  }

  observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("click", onSidebarClick, true);
  document.addEventListener("transitionend", onMotion, true);
  document.addEventListener("animationend", onMotion, true);
  window.addEventListener("resize", onResize);
  window.__cdbNeedsYouWeb = {
    version: 1, open: function () { open(); return true; }, setActive: function (on) { active = on === true; paint(); return true; },
    badge: function (n) { count = Number(n) > 0 ? Math.floor(Number(n)) : 0; paint(); return true; }, refresh: schedule, remove: remove, rect: rect
  };
  scan();
  return "needs you: installed";
})();
