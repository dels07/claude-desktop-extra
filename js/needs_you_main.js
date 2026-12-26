;/*__CDB_NEEDS_YOU__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  if (globalThis.__cdbNeedsYouMain) return;
  globalThis.__cdbNeedsYouMain = true;

  var _e = require("electron");
  var _fs = require("fs"), _path = require("path"), _crypto = require("crypto");
  var SOURCES = { html: "__CDB_NEEDS_YOU_PAGE_HTML__", scripts: ["__CDB_NEEDS_YOU_PAGE_JS__"], preload: "__CDB_NEEDS_YOU_PRELOAD__" };
  var WEB_SRC = "__CDB_NEEDS_YOU_WEB_SRC__";
  var PREF_TTL_MS = 1000, PUSH_MS = 250, DETAIL_MS = 400, TAIL = 60, STEADY_MS = 400, UNCOVER_MS = 1000, RETRY_MS = 5000, RETRIES = 24;
  var SESSION_ROUTE = /^\/(?:epitaxy|code)\/([^/?#]+)\/?$/;

  var logQueue = [];
  function emit(line) { try { (globalThis.__cdbDiag || function () {})(line); } catch (e) {} }
  function log(m) {
    var line = "[cdb-needs-you] " + m;
    if (logQueue && typeof globalThis.__cdbDiag !== "function") { logQueue.push(line); return; }
    if (logQueue) { var q = logQueue; logQueue = null; q.forEach(emit); }
    emit(line);
  }
  if (typeof globalThis.__cdbOverlayHostFactory !== "function") { log("page host missing"); return; }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function bad(what) { return { ok: false, error: "bad " + what }; }

  var rules = globalThis.__cdbNeedsYouRules, messages = globalThis.__cdbNeedsYouMessages;
  var userData = function () { return _e.app.getPath("userData"); };
  var store = globalThis.__cdbNeedsYouStoreFactory({ fs: _fs, path: _path, userData: userData, log: log });
  var pref = { at: 0, on: false };
  function enabled() {
    var now = Date.now();
    if (now - pref.at > PREF_TTL_MS) { try { pref.on = store.prefRead().enabled === true; } catch (e) { pref.on = false; } pref.at = now; }
    return pref.on;
  }

  var ROW_CSS = '[data-testid="sidebar"] [data-cdb-needs-you-row] .cdb-needs-you-row-active,[data-testid="sidebar"] [data-cdb-needs-you-row].cdb-needs-you-row-active{background:var(--df-selected,var(--cds-fill-ghost-selected,var(--cds-fill-ghost-hover,rgba(127,127,127,.14))));color:var(--cds-text-primary,currentColor)}' +
    '[data-cdb-needs-you-row] :has(>[data-cdb-needs-you-badge]){position:relative}[data-cdb-needs-you-badge]{position:absolute;right:8px;top:50%;transform:translateY(-50%);min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:9px;background:var(--cds-fill-warning,#e5a00d);color:#1f1300;font-size:11px;font-weight:600;line-height:18px;text-align:center}';
  var host = globalThis.__cdbOverlayHostFactory({ electron: _e, fs: _fs, path: _path, crypto: _crypto, userData: userData, sources: SOURCES, log: log, enabled: enabled,
    channel: "cdb-needs-you", dir: "cdb-needs-you", file: "inbox.html", name: "Needs you", webGlobal: "__cdbNeedsYouWeb", webSrc: WEB_SRC, rowCss: ROW_CSS, rowAttr: "data-cdb-needs-you-row", openAttr: "data-cdb-needs-you-open",
    offMessage: "The Needs you inbox is switched off.",
    onOpen: function () { var page = view.pageContents(); if (page) try { page.send("cdb-needs-you:shown"); } catch (e) {} lastList = ""; readAll(); if (selected) detailSoon(); },
    onInjected: function () { lastBadge = -1; if (running) readAll(); else if (enabled()) start(false); }, onRoute: function () { endUncover(); noteSeen(); }, onCovered: covered, onReady: function () { if (enabled()) start(false); else store.reset(); } });
  var view = host.view;

  var manager = null, records = new Map(), asked = Object.create(null), running = false, retry = 0, reading = null, again = false, touched = null, uncoverTimer = 0;
  var selected = "", pushTimer = 0, laterTimer = 0, detailTimer = 0, lastList = "", lastDetail = "", lastBadge = -1, lastSeenId = "";

  var answers = globalThis.__cdbNeedsYouAnswerFactory({ getManager: host.codeSessions, rules: rules, log: log, isRemote: function (id) { var r = records.get(id); return !r || r.remote; } });

  var RANK = { waiting: 0, stopped: 1, finished: 2 };
  function items() {
    var now = Date.now(), out = [];
    records.forEach(function (r) { var it = rules.itemOf(r, store.marks(r.id), asked, now); if (it) out.push(it); });
    return out.sort(function (a, b) { return RANK[a.section] - RANK[b.section] || (a.section === "finished" ? b.at - a.at : a.at - b.at) || (a.id < b.id ? -1 : 1); });
  }
  function changed() { if (running && !pushTimer) pushTimer = setTimeout(push, PUSH_MS); }
  function push() {
    pushTimer = 0;
    if (!running) return;
    if (!enabled()) { stop(); host.applySwitch(false); return; }
    var list = items(), now = Date.now(), count = list.filter(function (i) { return i.section !== "finished" && !i.later; }).length, next = 0;
    list.forEach(function (i) { if (i.later && (!next || i.later < next)) next = i.later; });
    if (laterTimer) clearTimeout(laterTimer);
    laterTimer = next ? setTimeout(changed, Math.max(PUSH_MS, next - now + 50)) : 0;
    if (count !== lastBadge) {
      lastBadge = count;
      host.eachMainView(function (wc) { host.webCall(wc, "window.__cdbNeedsYouWeb&&window.__cdbNeedsYouWeb.badge(" + count + ")"); });
    }
    var page = view.isOpen() ? view.pageContents() : null, text = page ? JSON.stringify(list) : lastList;
    if (text !== lastList) { lastList = text; try { page.send("cdb-needs-you:list", { items: list }); } catch (e) {} }
  }

  function put(r, since) {
    var old = records.get(r.id);
    if (old) old.pending.forEach(function (p) { if (!r.pending.some(function (q) { return q.requestId === p.requestId; })) delete asked[p.requestId]; });
    r.pending.forEach(function (p) { if (!asked[p.requestId]) asked[p.requestId] = since; });
    records.set(r.id, r);
  }
  function take(session) {
    if (!isObj(session) || typeof session.sessionId !== "string") return;
    var live = answers.pendingNow(manager, session.sessionId), now = Date.now();
    var r = rules.slim(live ? Object.assign({}, session, { pendingToolPermissions: live }) : session);
    put(r, records.has(r.id) ? now : r.edge || now);
  }
  function drop(id) { var r = records.get(id); if (r) r.pending.forEach(function (p) { delete asked[p.requestId]; }); records.delete(id); }
  function takePending(id) {
    var r = records.get(id), list = answers.pendingNow(manager, id);
    if (!r || !list) { readAll(); return; }
    put(Object.assign({}, r, { pending: rules.slimPending(list, r.running) }), Date.now());
  }

  function see(id) {
    var r = records.get(id);
    if (r && store.marks(id).seen < Math.max(r.edge, r.errorAt)) store.see(id, Date.now());
  }
  // Seen: the session is on screen in a focused window and no page of ours covers it.
  function noteSeen() {
    if (!running || uncoverTimer) return;
    var id = "";
    if (!host.covered()) host.eachMainView(function (wc) {
      var h = view.hostOf(wc), m = null;
      try { m = h && h.win.isFocused() ? SESSION_ROUTE.exec(new URL(wc.getURL()).pathname) : null; } catch (e) {}
      if (m) try { id = decodeURIComponent(m[1]); } catch (e) {}
    });
    lastSeenId = id;
    if (id) { see(id); changed(); }
  }
  // The window lost focus or a page of ours came up: the session on screen until now was seen until now.
  function leaveSeen() { if (running && lastSeenId) see(lastSeenId); lastSeenId = ""; }

  function endUncover() { if (uncoverTimer) { clearTimeout(uncoverTimer); uncoverTimer = 0; } }
  // A page of ours closes before claude.ai changes its route, so for a moment the old session looks like the one on screen.
  function covered(on) {
    endUncover();
    if (on) leaveSeen();
    else if (running) uncoverTimer = setTimeout(function () { uncoverTimer = 0; noteSeen(); }, UNCOVER_MS);
  }

  function onEvent(e) {
    if (!running || !isObj(e) || typeof e.sessionId !== "string") return;
    var id = e.sessionId;
    if (e.type === "initialized") { readAll(); return; }
    if (e.type === "message") {
      if (id === selected && isObj(e.message) && e.message.type !== "stream_event") detailSoon();
      return;
    }
    if (e.type === "session_updated" || e.type === "archived" || e.type === "unarchived") { if (isObj(e.session)) take(e.session); else readAll(); }
    else if (e.type === "deleted") { drop(id); store.forget(id); }
    else if (e.type === "tool_permission_request" || e.type === "tool_permission_resolved") {
      if (e.type === "tool_permission_resolved" && isObj(e.request)) answers.resolved(e.request.requestId);
      takePending(id);
    } else return;
    if (touched && (records.has(id) || e.type === "deleted")) touched[id] = true;
    if (id === lastSeenId) noteSeen();
    if (id === selected) detailSoon();
    changed();
  }
  function bind(mgr) {
    if (mgr === manager) return;
    if (manager && typeof manager.removeListener === "function") manager.removeListener("event", onEvent);
    manager = mgr;
    records.clear(); asked = Object.create(null);
    if (mgr) mgr.on("event", onEvent);
  }
  function readAll() {
    if (!running) return Promise.resolve(false);
    if (reading) { again = true; return reading; }
    reading = host.codeSessions().then(function (mgr) {
      if (!running) return false;
      if (!mgr || typeof mgr.on !== "function" || typeof mgr.getAllSessions !== "function") {
        if (++retry <= RETRIES) setTimeout(readAll, RETRY_MS).unref(); else if (retry === RETRIES + 1) log("session manager not available");
        return false;
      }
      retry = 0;
      bind(mgr);
      // An event that comes while the list is read is newer than the list.
      var newer = touched = Object.create(null);
      return Promise.resolve(mgr.getAllSessions()).then(function (list) {
        touched = null;
        if (!running || manager !== mgr || !Array.isArray(list)) return false;
        var ids = Object.create(null);
        list.forEach(function (s) { if (isObj(s) && typeof s.sessionId === "string") { ids[s.sessionId] = true; if (!newer[s.sessionId]) take(s); } });
        Array.from(records.keys()).forEach(function (id) { if (!ids[id] && !newer[id]) drop(id); });
        if (list.length) store.prune(ids, Date.now());
        noteSeen();
        changed();
        return true;
      });
    }).catch(function (e) { log("session list not read (" + ((e && e.name) || "Error") + ")"); return false; })
      .then(function (r) { reading = touched = null; if (again) { again = false; readAll(); } return r; });
    return reading;
  }
  function start(fresh) {
    if (running) return;
    running = true;
    retry = 0; lastBadge = -1; lastList = "";
    store.begin(Date.now(), fresh);
    _e.app.on("browser-window-focus", noteSeen);
    _e.app.on("browser-window-blur", leaveSeen);
    _e.app.on("before-quit", store.flush);
    readAll();
  }
  function stop() {
    if (!running) return;
    running = false;
    _e.app.removeListener("browser-window-focus", noteSeen);
    _e.app.removeListener("browser-window-blur", leaveSeen);
    _e.app.removeListener("before-quit", store.flush);
    [pushTimer, laterTimer, detailTimer].forEach(function (t) { if (t) clearTimeout(t); });
    pushTimer = laterTimer = detailTimer = 0;
    endUncover();
    bind(null);
    selected = lastSeenId = "";
    store.reset();
  }

  function detail(id) {
    var rec = records.get(id);
    if (!rec) return Promise.resolve({ ok: false, error: "This session is no longer in the list." });
    return host.codeSessions().then(function (mgr) {
      var tail = mgr && typeof mgr.getTranscriptTail === "function" ? Promise.resolve(mgr.getTranscriptTail(id, TAIL)).catch(function () { return null; }) : Promise.resolve(null);
      return tail.then(function (t) {
        var r = records.get(id) || rec, list = rules.pendingOf(answers.pendingNow(mgr, id), r.running), e = list[0] || null;
        var it = rules.itemOf(r, store.marks(id), asked, Date.now()), sends = answers.canSend(mgr, id);
        return {
          ok: true, id: id, title: rules.label(r.title) || "Untitled session", project: rules.label(r.project), item: it, running: r.running,
          error: r.error ? rules.prose(r.error) : "", remote: r.remote, ask: e ? rules.askView(e, answers.cardOnly(mgr, e.requestId), r.remote) : null, more: list.length > 1 ? list.length - 1 : 0,
          messages: isObj(t) ? messages.reduce(t.messages, rules.prose) : null, hasMore: isObj(t) && t.hasMore === true,
          canReply: sends, canResume: sends && !e && !r.running && !!r.error
        };
      });
    });
  }
  function detailSoon() {
    if (detailTimer || !view.isOpen()) return;
    detailTimer = setTimeout(function () {
      detailTimer = 0;
      var id = selected;
      if (!running || !id || !view.isOpen()) return;
      detail(id).then(function (d) { 
        var page = view.pageContents(), text = JSON.stringify(d);
        if (!page || id !== selected || !d.ok || text === lastDetail) return;
        lastDetail = text;
        try { page.send("cdb-needs-you:detail", d); } catch (e) {}
      }, function () { log("detail failed"); });
    }, DETAIL_MS);
  }

  function idOf(a) { return isObj(a) && typeof a.id === "string" && a.id.length <= 200 && records.has(a.id) ? a.id : ""; }
  function mark(a, fn) {
    var id = idOf(a), it = id ? rules.itemOf(records.get(id), store.marks(id), asked, Date.now()) : null;
    if (!it) return bad("session");
    var r = fn(id, it);
    changed();
    return r || { ok: true };
  }
  // As upstream's notification: nothing but Deny while Computer Use holds the screen, because the click may be its own.
  function screenHeld() {
    try { var l = globalThis.__cdbCuLock; return l !== undefined && l.currentHolder !== undefined && l.currentHolder !== null; } catch (e) { return true; }
  }
  var HELD = { ok: false, error: "Computer Use controls the screen. Nothing was sent. Open the session to answer there, or wait until it has finished." };
  // claude.ai opens and places this page: a click right after that may have been meant for what was there before.
  var MOVED = { ok: false, error: "The page has just moved. Nothing was sent, press the button again." };
  var PAGE = {
    "cdb-needs-you:list": function () { start(false); return readAll().then(function () { var l = items(); lastList = JSON.stringify(l); return { ok: true, items: l }; }); },
    "cdb-needs-you:select": function (ev, a) {
      if (isObj(a) && a.id === "") { selected = ""; return { ok: true }; }
      var id = idOf(a);
      if (!id) return bad("session");
      selected = id;
      return detail(id).then(function (d) { if (id === selected) lastDetail = JSON.stringify(d); return d; });
    },
    "cdb-needs-you:answer": function (ev, a) {
      if (view.steadyFor() < STEADY_MS) return MOVED;
      if (isObj(a) && a.choice !== "deny" && screenHeld()) return HELD;
      return idOf(a) ? answers.answer(a) : bad("session");
    },
    "cdb-needs-you:reply": function (ev, a) { return screenHeld() ? HELD : idOf(a) ? answers.send(a.id, a.text) : bad("session"); },
    "cdb-needs-you:resume": function (ev, a) { return view.steadyFor() < STEADY_MS ? MOVED : screenHeld() ? HELD : idOf(a) && records.get(a.id).error ? answers.resume(a.id) : bad("session"); },
    "cdb-needs-you:later": function (ev, a) { return mark(a, function (id, it) { store.later(id, a.off === true ? "" : it.key, Date.now()); }); },
    "cdb-needs-you:read": function (ev, a) {
      return mark(a, function (id, it) {
        if (["reply", "stopped", "finished"].indexOf(it.kind) < 0) return { ok: false, error: "A pending request cannot be marked as read." };
        if (it.key !== a.key) return { ok: false, error: "This session has changed." };
        store.read(id, it.at, Date.now());
      });
    },
    "cdb-needs-you:open-session": function (ev, a) {
      var id = idOf(a);
      if (!id) return bad("session");
      return host.codeSessions().then(function (mgr) {
        var route = "";
        try { route = mgr && typeof mgr.getSessionRoute === "function" ? String(mgr.getSessionRoute(id) || "") : ""; } catch (e) {}
        if (!/^\/[A-Za-z0-9]/.test(route) || !host.navigate(route)) { log("open session: no route"); return { ok: false, error: "The app could not open this session. Pick it in the sidebar." }; }
        view.close("session");
        return { ok: true };
      });
    },
    "cdb-needs-you:open-external": function (ev, a) {
      var u = null;
      try { u = new URL(String(isObj(a) ? a.url : "")); } catch (e) {}
      if (!u || u.protocol !== "https:" || u.username || u.password || u.href.length > 4096) return bad("link");
      return Promise.resolve(_e.shell.openExternal(u.href)).then(function () { return { ok: true }; }, function () { return { ok: false, error: "could not open the link" }; });
    }
  };
  var PREF = {
    "cdb-needs-you-pref:read": function () { var p = store.prefRead(); return { ok: true, enabled: p.enabled, locked: p.locked }; },
    "cdb-needs-you-pref:set": function (ev, a) {
      if (!isObj(a) || typeof a.enabled !== "boolean") return bad("value");
      var was = enabled(), r = store.prefWrite(a.enabled);
      if (!r.ok) return r;
      pref.at = 0;
      if (a.enabled !== was) {
        if (a.enabled) start(true); else stop();
        host.applySwitch(a.enabled);
      }
      return { ok: true, enabled: a.enabled };
    }
  };
  host.install({ pref: PREF, page: PAGE });
})();
