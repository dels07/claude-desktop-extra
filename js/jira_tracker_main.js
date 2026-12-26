;/*__CDB_JIRA_TRACKER__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  if (globalThis.__cdbJiraTrackerMain) return;
  globalThis.__cdbJiraTrackerMain = true;

  var _e = require("electron");
  var _fs = require("fs"), _path = require("path"), _crypto = require("crypto"), _cp = require("child_process");
  var SOURCES = { html: "__CDB_JIRA_PAGE_HTML__", scripts: ["__CDB_JIRA_ADF_SRC__", "__CDB_JIRA_PAGE_JS__"], preload: "__CDB_JIRA_PRELOAD__" };
  var WEB_SRC = "__CDB_JIRA_WEB_SRC__";
  var KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/, PROJECT_RE = /^[A-Z][A-Z0-9_]+$/, ID_RE = /^\d{1,12}$/, PAGE_TOKEN_RE = /^[\x21-\x7e]{1,4096}$/;
  var PRESETS = {
    assigned: { label: "Assigned to me, not done", jql: "assignee = currentUser() AND statusCategory != Done" },
    reported: { label: "Reported by me, not done", jql: "reporter = currentUser() AND statusCategory != Done" }
  };
  var MAX_JQL = 2000, PREF_TTL_MS = 1000;

  var logQueue = [];
  function emit(line) { try { (globalThis.__cdbDiag || function () {})(line); } catch (e) {} }
  function log(m) {
    var line = "[cdb-jira] " + m;
    if (logQueue && typeof globalThis.__cdbDiag !== "function") { logQueue.push(line); return; }
    if (logQueue) { var q = logQueue; logQueue = null; q.forEach(emit); }
    emit(line);
  }
  if (typeof globalThis.__cdbOverlayHostFactory !== "function") { log("page host missing"); return; }
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function bad(what) { return { ok: false, error: "bad " + what }; }

  var adf = globalThis.__cdbJiraAdf, prompt = globalThis.__cdbJiraPrompt;
  var userData = function () { return _e.app.getPath("userData"); };
  var store = globalThis.__cdbJiraStoreFactory({ fs: _fs, path: _path, safeStorage: _e.safeStorage, userData: userData, log: log });
  var client = globalThis.__cdbJiraClientFactory({ fetch: function (u, i) { return globalThis.fetch(u, i); }, log: function (m) { log("http " + m); },
    saveRoute: function (r, id) { store.saveRoute(r, id); } });
  var pref = { at: 0, on: false };
  function enabled() {
    var now = Date.now();
    if (now - pref.at > PREF_TTL_MS) { try { pref.on = store.prefRead().enabled === true; } catch (e) { pref.on = false; } pref.at = now; }
    return pref.on;
  }
  var ROW_CSS = '[data-testid="sidebar"] [data-cdb-jira-row].cdb-jira-row-active,[data-testid="sidebar"] [data-cdb-jira-row]:not([data-row]) .cdb-jira-row-active{background:var(--df-selected,var(--cds-fill-ghost-selected,var(--cds-fill-ghost-hover,rgba(127,127,127,.14))));color:var(--cds-text-primary,currentColor)}' +
    'html[data-cdb-jira-open] [data-testid="sidebar"] :is([data-selected],[aria-current="page"]):not([data-cdb-jira-row]):not([data-cdb-jira-row] *):not(:hover){background-color:transparent!important;background-image:none!important;box-shadow:none!important;border-color:transparent!important}' +
    'html[data-cdb-jira-open] [data-testid="sidebar"] .hit-row[data-selected]:not([data-cdb-jira-row]):not([data-cdb-jira-row] *)::after{display:none!important}' +
    'html[data-cdb-jira-open] .dframe-content-inner,html[data-cdb-jira-open] .dframe-content-inner *{visibility:hidden!important}';
  var host = globalThis.__cdbOverlayHostFactory({ electron: _e, fs: _fs, path: _path, crypto: _crypto, userData: userData, sources: SOURCES, log: log, enabled: enabled,
    channel: "cdb-jira", dir: "cdb-jira-tracker", file: "tracker.html", name: "Jira", webGlobal: "__cdbJiraWeb", webSrc: WEB_SRC, rowCss: ROW_CSS, openAttr: "data-cdb-jira-open",
    zoomKeyHook: "__cdbJiraLightboxKey", shortcutKey: "j", offMessage: "The Jira tracker is switched off." });
  var view = host.view;
  var sender = globalThis.__cdbJiraSendFactory({ store: store, client: client, adf: adf, prompt: prompt, fs: _fs, dialog: _e.dialog, log: log,
    window: function () { return view.hostWindow(); }, enabled: enabled,
    gitWorkTree: function (folder) { return globalThis.__cdbJiraIsGitWorkTree(_cp.execFile, folder); },
    getManager: function () {
      var get = globalThis.__cdbCodeSessions;
      return typeof get === "function" ? Promise.resolve().then(get).catch(function () { return null; }) : Promise.resolve(null);
    },
    closeTracker: function () { view.close("sent"); }, navigate: host.navigate, notify: notify });

  function notify(text) {
    try { if (_e.Notification && _e.Notification.isSupported()) new _e.Notification({ title: "Jira", body: text }).show(); } catch (e) {}
  }
  function applySwitch(on) {
    pref.at = 0;
    if (!on) clearCaches();
    host.applySwitch(on);
  }
  function jqlFor(q) {
    if (!isObj(q)) return null;
    var withSort = globalThis.__cdbJiraClientFactory.withSort, sorts = globalThis.__cdbJiraClientFactory.SORTS;
    if (q.sort !== undefined && sorts.indexOf(q.sort) < 0) return null;
    if (typeof q.jql === "string") { var j = q.jql.trim(); return j && j.length <= MAX_JQL ? (q.sort ? withSort(j, q.sort) : j) : null; }
    var preset = PRESETS[q.preset];
    if (!preset) return null;
    var project = q.project === undefined ? "" : q.project;
    if (project !== "" && !PROJECT_RE.test(project)) return null;
    return withSort((project ? "project = " + project + " AND " : "") + preset.jql, q.sort || "updated");
  }
  var sprintWarned = false, agileWarned = false, AGILE_TTL_MS = 600000, boardCache = {}, sprintCache = {}, backlogRefused = {}, configCache = {}, configWarned = false, statusCache = {};
  var CATEGORY_RANK = { todo: 0, inprogress: 1, done: 2 };
  function statusColumns(c, res) {
    var projects = [];
    res.records.forEach(function (r) { if (PROJECT_RE.test(r.project) && projects.indexOf(r.project) < 0) projects.push(r.project); });
    res.statusColumns = {};
    return Promise.all(projects.map(function (p) {
      return cached(statusCache, p, function () { return client.projectStatuses(c, p); }).then(function (s) {
        if (!s.ok) return;
        var types = res.records.filter(function (r) { return r.project === p; }).map(function (r) { return r.type; });
        var pick = s.types.filter(function (t) { return types.indexOf(t.type) >= 0; });
        var seen = {}, cols = [];
        (pick.length ? pick : s.types).forEach(function (t) { t.statuses.forEach(function (x) { if (!seen[x.id]) { seen[x.id] = true; cols.push(x); } }); });
        cols.sort(function (a, b) { return (CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category]) || a.name.localeCompare(b.name); });
        if (cols.length) res.statusColumns[p] = cols.map(function (x) { return { name: x.name, statusIds: [x.id] }; });
      });
    }));
  }
  function cached(map, key, make) {
    var hit = map[key];
    if (hit && Date.now() - hit.at < AGILE_TTL_MS) return hit.p;
    var p = make().then(function (r) {
      if (!r.ok && (r.kind === "unavailable" || r.kind === "busy")) delete map[key];
      return r;
    });
    map[key] = { at: Date.now(), p: p };
    return p;
  }
  function boardsFor(c, project) { return cached(boardCache, project, function () { return client.boards(c, project); }); }
  function sprintFor(c, board) { return cached(sprintCache, String(board), function () { return client.activeSprint(c, board); }).then(function (r) { return r.ok ? r.id : 0; }); }
  function refusal(r) { return String(r.status || r.kind) + (r.detail ? " " + r.detail : ""); }
  function backlogFor(c, board, keys) {
    var hit = backlogRefused[board];
    if (hit && Date.now() - hit.at < AGILE_TTL_MS) return Promise.resolve(hit.r);
    return client.backlogKeys(c, board, keys).then(function (r) {
      if (!r.ok && r.kind !== "unavailable" && r.kind !== "busy") backlogRefused[board] = { at: Date.now(), r: r };
      return r;
    });
  }
  function configFor(c, board) {
    return cached(configCache, String(board), function () { return client.boardConfig(c, board); }).then(function (r) {
      if (!r.ok && !configWarned) { configWarned = true; log("board: configuration unavailable " + refusal(r)); }
      return r.ok ? r.columns : null;
    });
  }
  function chosenBoard(project, boards) {
    var id = store.state().boards[project];
    return boards.filter(function (b) { return b.id === id; })[0] || boards[0];
  }
  function grouped(c, res) {
    return statusColumns(c, res).then(function () { return agileGrouped(c, res); });
  }
  function agileGrouped(c, res) {
    var projects = [];
    res.records.forEach(function (r) { if (PROJECT_RE.test(r.project) && projects.indexOf(r.project) < 0) projects.push(r.project); });
    if (res.records.some(function (r) { return !PROJECT_RE.test(r.project); })) projects.push("");
    return Promise.all(projects.map(function (p) {
      if (!p) return { fail: "no project" };
      return boardsFor(c, p).then(function (b) {
        if (!b.ok || !b.boards.length) return { fail: b.ok ? "no board" : refusal(b) };
        var board = chosenBoard(p, b.boards);
        var keys = res.records.filter(function (r) { return r.project === p; }).map(function (r) { return r.key; });
        return Promise.all([backlogFor(c, board.id, keys), board.type === "scrum" ? sprintFor(c, board.id) : 0, configFor(c, board.id)]).then(function (x) {
          if (!x[0].ok) return { fail: refusal(x[0]) };
          res.records.forEach(function (r) { if (r.project === p) { r.place = x[0].keys.indexOf(r.key) >= 0 ? "backlog" : "board"; r.boardId = board.id; } });
          var info = { current: board, all: b.boards, noSprint: board.type === "scrum" && !x[1] };
          if (x[2]) info.columns = x[2];
          return { project: p, info: info };
        });
      });
    })).then(function (outs) {
      res.boards = {};
      var failed = [];
      outs.forEach(function (o) { if (o.fail) failed.push(o.fail); else res.boards[o.project] = o.info; });
      if (!failed.length) { res.groups = "agile"; return res; }
      if (!agileWarned) { agileWarned = true; log("groups: agile unavailable " + failed.filter(function (f, i, a) { return a.indexOf(f) === i; }).join(",")); }
      res.agileNotice = true;
      return sprintGrouped(c, res);
    });
  }
  function moveIssue(c, a) {
    return boardsFor(c, a.key.slice(0, a.key.lastIndexOf("-"))).then(function (b) {
      var board = b.ok ? b.boards.filter(function (x) { return x.id === a.boardId; })[0] : null;
      if (!board) return b.ok ? { ok: false, error: "That board is not one of the project's boards." } : b;
      var go = a.to === "backlog" ? client.moveToBacklog(c, board, a.key)
        : board.type === "scrum" ? sprintFor(c, board.id).then(function (sid) { return client.moveToBoard(c, board, a.key, sid); })
        : client.moveToBoard(c, board, a.key);
      return go.then(function (r) { return r.ok ? verifyPlace(c, board.id, a.key, a.to, 0) : r; });
    });
  }
  var MOVE_RETRY_MS = [400, 800, 1600, 3200];
  function verifyPlace(c, boardId, key, want, attempt) {
    return client.backlogKeys(c, boardId, [key]).then(function (bl) {
      if (!bl.ok) return bl;
      var place = bl.keys.indexOf(key) >= 0 ? "backlog" : "board";
      if (place === want) return { ok: true, place: place };
      // Jira's backlog read can lag a move by a few hundred ms.
      if (attempt < MOVE_RETRY_MS.length) return new Promise(function (res) { setTimeout(res, MOVE_RETRY_MS[attempt]); }).then(function () { return verifyPlace(c, boardId, key, want, attempt + 1); });
      return { ok: false, place: place, message: "Jira accepted the move but the ticket did not move." };
    });
  }
  function sprintGrouped(c, res) {
    return client.sprintKeys(c, res.records.map(function (r) { return r.key; })).then(function (s) {
      if (!s || !s.ok) {
        if (!sprintWarned) { sprintWarned = true; log("groups: sprint unavailable"); }
        res.groups = "category";
        return res;
      }
      res.groups = "sprint";
      res.records.forEach(function (r) { r.sprint = s.keys.indexOf(r.key) >= 0; });
      return res;
    });
  }
  var MB = 1048576, IMAGE_MAX = 10 * MB, VIDEO_MAX = 50 * MB, DOWNLOAD_MAX = 200 * MB, CACHE_MAX = 50 * MB, ATTACHMENT_RE = /^\d{1,20}$/;
  var INLINE = { "image/png": "image", "image/jpeg": "image", "image/gif": "image", "image/webp": "image", "video/mp4": "video", "video/webm": "video" };
  var openFiles = { key: "", byId: {} }, mediaCache = new Map(), mediaBytes = 0, mediaWarned = false;
  function rememberFiles(key, res) {
    var byId = {};
    if (res && res.ok && res.record && Array.isArray(res.record.attachments)) res.record.attachments.forEach(function (a) { byId[a.id] = a; });
    openFiles = { key: key, byId: byId };
    return res;
  }
  function ownedFile(a) {
    if (!isObj(a) || !KEY_RE.test(String(a.key)) || !ATTACHMENT_RE.test(String(a.id))) return { bad: true };
    var meta = openFiles.key === a.key ? openFiles.byId[a.id] : null;
    return meta ? { meta: meta } : { error: { ok: false, error: "That file is not an attachment of the open ticket." } };
  }
  function cacheGet(k) { var v = mediaCache.get(k); if (v) { mediaCache.delete(k); mediaCache.set(k, v); } return v; }
  function cachePut(k, v) {
    if (v.bytes.length > CACHE_MAX) return;
    mediaCache.set(k, v);
    mediaBytes += v.bytes.length;
    mediaCache.forEach(function (x, key) { if (mediaBytes > CACHE_MAX && key !== k) { mediaCache.delete(key); mediaBytes -= x.bytes.length; } });
  }
  function mediaFailed(r) {
    if (r && r.kind === "redirect" && !mediaWarned) { mediaWarned = true; log("media: redirect refused"); }
    return r;
  }
  // Board, sprint, configuration and status answers, refusals, media bytes and the open ticket's files
  // belong to one site and token: saved credentials or switching off start them over.
  function clearCaches() {
    boardCache = {}; sprintCache = {}; configCache = {}; statusCache = {}; backlogRefused = {};
    mediaCache = new Map(); mediaBytes = 0;
    openFiles = { key: "", byId: {} };
  }
  var NAME_MAX_BYTES = 200, EXT_MAX_BYTES = 16;
  var FORMAT_RE = /[\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
  function utf8Len(s) { return Buffer.byteLength(s, "utf8"); }
  // The longest prefix of s within max UTF-8 bytes; a code point is never cut.
  function cutBytes(s, max) {
    var used = 0, i = 0;
    while (i < s.length) {
      var cp = s.codePointAt(i), n = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      if (used + n > max) break;
      used += n; i += cp > 0xffff ? 2 : 1;
    }
    return s.slice(0, i);
  }
  function safeName(name) {
    var base = String(name || "").split(/[\\/]/).pop().replace(FORMAT_RE, "").replace(/[\x00-\x1f\x7f<>:"|?*]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");
    if (utf8Len(base) > NAME_MAX_BYTES) {
      var dot = base.lastIndexOf("."), ext = dot > 0 && utf8Len(base.slice(dot)) <= EXT_MAX_BYTES ? base.slice(dot) : "";
      base = cutBytes(ext ? base.slice(0, dot) : base, NAME_MAX_BYTES - utf8Len(ext)) + ext;
    }
    return base || "attachment";
  }
  function saveUnique(dir, name, bytes) {
    var dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
    for (var i = 0; i < 1000; i++) {
      var file = i ? stem + " (" + i + ")" + ext : name, full = _path.join(dir, file);
      try { _fs.writeFileSync(full, bytes, { flag: "wx", mode: 420 }); return { name: file, path: full }; }
      catch (e) { if (!e || e.code !== "EEXIST") return null; }
    }
    return null;
  }
  function creds() { return store.creds(); }
  function notSetUp() { return { ok: false, kind: "config", message: "Jira is not set up. Add the site, email and API token in Settings." }; }
  function prefView() {
    var p = store.prefRead(), c = store.credsView();
    return { ok: true, enabled: p.enabled, locked: p.locked, site: c.site, email: c.email, tokenSet: c.tokenSet, keyringOk: c.keyringOk,
      keyringBackend: c.keyringBackend, template: store.state().template, defaultTemplate: prompt.DEFAULT_TEMPLATE,
      scopes: globalThis.__cdbJiraClientFactory.SCOPE_GROUPS };
  }
  // Test connection checks one call per feature after the auth check; only a Scrum board adds the sprint read.
  var TEST_REQUESTS = 4, TEST_REQUESTS_SCRUM = 5;
  function featureChecks(c) {
    var line = globalThis.__cdbJiraClientFactory.checkLine, lines = [], used = 0, records = [];
    var none = { notChecked: "no project with a board" };
    function spend(cap, run) {
      if (used >= cap) return Promise.resolve({ notChecked: "request limit reached" });
      used++;
      return run();
    }
    var last = store.state().project, project = PROJECT_RE.test(last) ? last : "";
    var jql = (project ? "project = " + project : "assignee = currentUser()") + " ORDER BY updated DESC";
    return spend(TEST_REQUESTS, function () { return client.probeSearch(c, jql); }).then(function (found) {
      lines.push(line("tickets", "search", found));
      if (found.ok) records = found.records;
      if (!project) project = (records.filter(function (r) { return PROJECT_RE.test(r.project); })[0] || {}).project || "";
      if (!project) { lines.push(line("agile", "boards", none), line("columns", "config", none)); return lines; }
      return spend(TEST_REQUESTS, function () { return client.boards(c, project); }).then(function (b) {
        if (!b.ok) { lines.push(line("agile", "boards", b), line("columns", "config", { notChecked: "the board lookup failed" })); return lines; }
        if (!b.boards.length) { lines.push(line("agile", "boards", none), line("columns", "config", none)); return lines; }
        var board = chosenBoard(project, b.boards), cap = board.type === "scrum" ? TEST_REQUESTS_SCRUM : TEST_REQUESTS;
        var keys = records.filter(function (r) { return r.project === project; }).map(function (r) { return r.key; });
        var backlog = keys.length ? spend(cap, function () { return client.backlogKeys(c, board.id, keys); }) : Promise.resolve({ ok: true });
        return backlog.then(function (bl) {
          lines.push(line("agile", "backlog", !bl.ok && bl.status === 400 ? { notChecked: "this board has no backlog" } : bl));
          return spend(cap, function () { return client.boardConfig(c, board.id); });
        }).then(function (cf) {
          lines.push(line("columns", "config", cf));
          if (board.type !== "scrum") return lines;
          return spend(cap, function () { return client.activeSprint(c, board.id); }).then(function (sp) { lines.push(line("sprints", "sprint", sp)); return lines; });
        });
      });
    });
  }

  var CLAUDE = {
    "cdb-jira:sidebar-read": function () { return { ok: true, pinned: store.state().sidebarPinned }; },
    "cdb-jira:sidebar-set": function (ev, pinned) {
      if (typeof pinned !== "boolean") return bad("sidebar state");
      var r = store.stateWrite({ sidebarPinned: pinned });
      return r.ok ? { ok: true, pinned: pinned } : r;
    }
  };
  var PREF = {
    "cdb-jira-pref:read": function () { return prefView(); },
    "cdb-jira-pref:set": function (ev, fields) {
      if (!isObj(fields)) return bad("settings");
      if (fields.enabled !== undefined) {
        if (typeof fields.enabled !== "boolean") return bad("switch value");
        var w = store.prefWrite(fields.enabled);
        if (!w.ok) return w;
        applySwitch(fields.enabled);
      }
      var c = {};
      ["site", "email", "token"].forEach(function (k) { if (fields[k] !== undefined) c[k] = fields[k]; });
      if (Object.keys(c).length) { var r = store.credsSave(c); if (!r.ok) return r; clearCaches(); }
      if (fields.template !== undefined) { var t = store.stateWrite({ template: fields.template }); if (!t.ok) return t; }
      return prefView();
    },
    "cdb-jira-pref:test": function () {
      if (!enabled()) return { ok: false, error: "Switch the Jira tracker on first." };
      var c = creds();
      if (!c) return { ok: false, error: "Save the site, email and API token first." };
      return client.myself(c).then(function (r) {
        if (!r.ok) return { ok: false, error: r.message };
        return featureChecks(creds() || c).then(function (checks) {
          return { ok: true, displayName: r.displayName, token: r.route === "gateway" ? "scoped" : "classic", checks: checks };
        });
      });
    }
  };
  var TRACKER = {
    "cdb-jira:state": function () {
      var s = store.state(), c = store.credsView();
      return { ok: true, configured: !!creds(), site: c.site, lastPreset: s.lastPreset, project: s.project, sort: s.sort, detailsOpen: s.detailsOpen, queries: s.queries,
        presets: Object.keys(PRESETS).map(function (k) { return { id: k, label: PRESETS[k].label }; }) };
    },
    "cdb-jira:projects": function () { var c = creds(); return c ? client.projects(c) : notSetUp(); },
    "cdb-jira:search": function (ev, q, page) {
      var jql = jqlFor(q);
      if (!jql) return bad("query");
      if (page !== undefined && page !== "" && !(typeof page === "string" && PAGE_TOKEN_RE.test(page))) return bad("page token");
      var c = creds();
      if (!c) return notSetUp();
      if (q.preset) store.stateWrite({ lastPreset: q.preset, project: q.project || "" });
      if (q.sort) store.stateWrite({ sort: q.sort });
      return client.search(c, jql, page || "").then(function (res) { return res && res.ok ? grouped(c, res) : res; });
    },
    "cdb-jira:children": function (ev, a) {
      if (!isObj(a) || !Array.isArray(a.keys) || !a.keys.length || a.keys.length > 50 || !a.keys.every(function (k) { return typeof k === "string" && KEY_RE.test(k); })) return bad("subtask keys");
      var c = creds();
      return c ? client.children(c, a.keys) : notSetUp();
    },
    "cdb-jira:drop": function (ev, a) {
      if (!isObj(a) || !KEY_RE.test(String(a.key)) || !Array.isArray(a.statusIds) || !a.statusIds.length || a.statusIds.length > 50 || !a.statusIds.every(function (x) { return typeof x === "string" && ID_RE.test(x); })) return bad("drop");
      if (a.transitionId !== "" && !(typeof a.transitionId === "string" && ID_RE.test(a.transitionId))) return bad("drop");
      var c = creds();
      return c ? client.drop(c, a.key, a.statusIds, a.transitionId) : notSetUp();
    },
    "cdb-jira:move": function (ev, a) {
      if (!isObj(a) || !KEY_RE.test(String(a.key)) || (a.to !== "board" && a.to !== "backlog") || typeof a.boardId !== "number" || !(a.boardId > 0) || Math.floor(a.boardId) !== a.boardId) return bad("move");
      var c = creds();
      return c ? moveIssue(c, a) : notSetUp();
    },
    "cdb-jira:board": function (ev, a) {
      if (!isObj(a) || !PROJECT_RE.test(String(a.project)) || typeof a.boardId !== "number") return bad("board choice");
      var r = store.stateWrite({ board: { project: a.project, id: a.boardId } });
      return r.ok ? { ok: true } : bad("board choice");
    },
    "cdb-jira:details": function (ev, a) {
      if (!isObj(a) || typeof a.open !== "boolean") return bad("details state");
      var r = store.stateWrite({ detailsOpen: a.open });
      return r.ok ? { ok: true } : r;
    },
    "cdb-jira:issue": function (ev, a) {
      if (!isObj(a) || !KEY_RE.test(String(a.key))) return bad("issue key");
      var c = creds();
      if (!c) return notSetUp();
      openFiles = { key: "", byId: {} };
      return client.issue(c, a.key).then(function (res) { return rememberFiles(a.key, res); });
    },
    "cdb-jira:attachment": function (ev, a) {
      var o = ownedFile(a);
      if (o.bad || (a.thumb !== undefined && typeof a.thumb !== "boolean")) return bad("attachment");
      if (o.error) return o.error;
      var thumb = a.thumb === true, kind = INLINE[String(o.meta.mimeType).toLowerCase()];
      if (thumb ? !o.meta.thumbnail : !kind) return { ok: false, error: "This file is not shown inline." };
      var cap = !thumb && kind === "video" ? VIDEO_MAX : IMAGE_MAX;
      if (!thumb && o.meta.size > cap) return { ok: false, kind: "tooBig", error: "This file is too large to show here." };
      var ck = a.id + (thumb ? ":thumb" : ""), hit = cacheGet(ck);
      if (hit) return { ok: true, mime: hit.mime, bytes: hit.bytes };
      var c = creds();
      if (!c) return notSetUp();
      return client.attachmentBytes(c, a.id, thumb, cap).then(function (r) {
        if (!r.ok) return mediaFailed(r);
        var mime = thumb ? String(r.type || "").split(";")[0].trim().toLowerCase() : String(o.meta.mimeType).toLowerCase();
        if (INLINE[mime] !== (thumb ? "image" : kind)) return { ok: false, error: "This file is not shown inline." };
        var bytes = new Uint8Array(r.bytes.buffer, r.bytes.byteOffset, r.bytes.length);
        cachePut(ck, { mime: mime, bytes: bytes });
        return { ok: true, mime: mime, bytes: bytes };
      });
    },
    "cdb-jira:download": function (ev, a) {
      var o = ownedFile(a);
      if (o.bad) return bad("attachment");
      if (o.error) return o.error;
      if (o.meta.size > DOWNLOAD_MAX) return { ok: false, kind: "tooBig", error: "This file is larger than 200 MB. Open it in Jira." };
      var c = creds();
      if (!c) return notSetUp();
      return client.attachmentBytes(c, a.id, false, DOWNLOAD_MAX).then(function (r) {
        if (!r.ok) return mediaFailed(r);
        var saved = saveUnique(_e.app.getPath("downloads"), safeName(o.meta.filename), r.bytes);
        if (!saved) { log("download: could not write the file"); return { ok: false, error: "Could not save the file to Downloads." }; }
        log("download: saved");
        try { _e.shell.showItemInFolder(saved.path); } catch (e) {}
        return { ok: true, name: saved.name };
      });
    },
    "cdb-jira:transitions": function (ev, a) {
      if (!isObj(a) || !KEY_RE.test(String(a.key))) return bad("issue key");
      var c = creds();
      return c ? client.transitions(c, a.key) : notSetUp();
    },
    "cdb-jira:transition": function (ev, a) {
      if (!isObj(a) || !KEY_RE.test(String(a.key)) || !ID_RE.test(String(a.id))) return bad("transition");
      var c = creds();
      return c ? client.transition(c, a.key, a.id) : notSetUp();
    },
    "cdb-jira:send": function (ev, a) {
      if (!isObj(a) || !KEY_RE.test(String(a.key)) || a.action !== "implement") return bad("send request");
      return sender.send({ key: a.key, action: a.action });
    },
    "cdb-jira:open-external": function (ev, a) {
      if (!isObj(a)) return bad("link");
      var url = "";
      if (a.key !== undefined) {
        var site = store.credsView().site;
        if (!KEY_RE.test(String(a.key)) || !site) return bad("issue key");
        url = site + "/browse/" + a.key;
      } else url = adf.safeHref(a.url);
      if (!url) return bad("link");
      return Promise.resolve(_e.shell.openExternal(url)).then(function () { return { ok: true }; }, function () { return { ok: false, error: "could not open the link" }; });
    },
    "cdb-jira:query-save": function (ev, a) {
      if (!isObj(a)) return bad("query");
      var r = store.stateWrite({ saveQuery: { name: a.name, jql: a.jql } });
      return r.ok ? { ok: true, queries: r.state.queries } : r;
    },
    "cdb-jira:query-delete": function (ev, a) {
      if (!isObj(a) || typeof a.name !== "string") return bad("query");
      var r = store.stateWrite({ deleteQuery: a.name });
      return r.ok ? { ok: true, queries: r.state.queries } : r;
    }
  };

  host.install({ claude: CLAUDE, pref: PREF, page: TRACKER });
})();
