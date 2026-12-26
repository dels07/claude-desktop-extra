;/*__CDB_NEEDS_YOU_STORE__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  var PREF_KEY = "needsYouInbox", JSON_NAME = "claude-desktop-extra.json", JSONC_NAME = "claude-desktop-extra.jsonc", STATE_FILE = "cdb-needs-you-state.json";
  var LATER_MS = 3600000, SAVE_MS = 1000, KEEP_MS = 30 * 86400000;

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function num(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : 0; }

  // Settings switch, and per session when it was seen, marked as read and put off. Session ids and times only.
  function create(deps) {
    var fs = deps.fs, path = deps.path, log = deps.log || function () {}, state = null, saveTimer = 0;

    function file(name) { return path.join(deps.userData(), name); }
    function strip(s) {
      return String(s).replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, function (m, q) { return q ? q : ""; })
        .replace(/,(\s*[}\]])/g, "$1");
    }
    function readJson(p) {
      try {
        var t = strip(fs.readFileSync(p, "utf8")), v = t.trim() ? JSON.parse(t) : {};
        return isObj(v) ? v : null;
      } catch (e) { return null; }
    }
    function writeAtomic(p, value) {
      var tmp = p + ".cdb-tmp";
      try {
        fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { encoding: "utf8", mode: 384 });
        fs.renameSync(tmp, p);
        return { ok: true };
      } catch (e) {
        try { fs.unlinkSync(tmp); } catch (e2) {}
        return { ok: false, error: "cannot write " + p + ": " + ((e && e.message) || String(e)) };
      }
    }
    function prefRead() {
      var jsonc = readJson(file(JSONC_NAME));
      if (jsonc && typeof jsonc[PREF_KEY] === "boolean") return { enabled: jsonc[PREF_KEY], locked: true };
      var json = readJson(file(JSON_NAME));
      return { enabled: !!json && json[PREF_KEY] === true, locked: false };
    }
    function prefWrite(on) {
      if (prefRead().locked) return { ok: false, error: PREF_KEY + " is set in " + JSONC_NAME + " - edit that file to change it" };
      var p = file(JSON_NAME), raw = "", cfg = {};
      try { raw = fs.readFileSync(p, "utf8"); } catch (e) {
        if (e.code !== "ENOENT") return { ok: false, error: "cannot read " + p + ": " + e.message };
      }
      if (raw.trim()) {
        try { cfg = JSON.parse(strip(raw)); } catch (e) {
          return { ok: false, error: p + " is not valid JSON (" + e.message + ") - fix or remove it first; nothing was written" };
        }
        if (!isObj(cfg)) return { ok: false, error: p + " is not a JSON object - fix or remove it first; nothing was written" };
      }
      if (on) cfg[PREF_KEY] = true; else delete cfg[PREF_KEY];
      return writeAtomic(p, cfg);
    }

    function load() {
      if (state) return state;
      var v = readJson(file(STATE_FILE)) || {};
      state = { since: num(v.since), sessions: Object.create(null) };
      if (isObj(v.sessions)) Object.keys(v.sessions).forEach(function (id) {
        var s = v.sessions[id];
        if (!isObj(s)) return;
        var l = isObj(s.later) && num(s.later.until) && typeof s.later.key === "string" ? { until: s.later.until, key: s.later.key } : null;
        state.sessions[id] = { seen: num(s.seen), read: num(s.read), later: l };
      });
      return state;
    }
    function flush() {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
      if (!state) return;
      var r = writeAtomic(file(STATE_FILE), state);
      if (!r.ok) log("state not saved");
    }
    function save() { if (!saveTimer) { saveTimer = setTimeout(flush, SAVE_MS); if (saveTimer.unref) saveTimer.unref(); } }
    function entry(id) { var s = load().sessions; return s[id] || (s[id] = { seen: 0, read: 0, later: null }); }

    return {
      prefRead: prefRead, prefWrite: prefWrite, flush: flush,
      // Everything that ended before the switch went on counts as read.
      begin: function (now, fresh) { load(); if (fresh || !state.since) { state = { since: now, sessions: Object.create(null) }; flush(); } },
      reset: function () {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
        state = null;
        try { fs.unlinkSync(file(STATE_FILE)); } catch (e) {}
      },
      marks: function (id) { var s = load(), e = s.sessions[id]; return { since: s.since, seen: e ? e.seen : 0, read: e ? e.read : 0, later: e ? e.later : null }; },
      see: function (id, now) { entry(id).seen = now; save(); },
      read: function (id, at, now) { var e = entry(id); e.read = at; e.seen = Math.max(e.seen, now); save(); },
      later: function (id, key, now) { entry(id).later = key ? { until: now + LATER_MS, key: key } : null; save(); },
      forget: function (id) { var s = load().sessions; if (s[id]) { delete s[id]; save(); } },
      // The list holds one account's sessions only, so an id that is missing keeps its marks for 30 days.
      prune: function (ids, now) {
        var s = load().sessions, gone = Object.keys(s).filter(function (id) { var e = s[id]; return !ids[id] && Math.max(e.seen, e.read, e.later ? e.later.until : 0) < now - KEEP_MS; });
        gone.forEach(function (id) { delete s[id]; });
        if (gone.length) save();
      }
    };
  }
  globalThis.__cdbNeedsYouStoreFactory = create;
})();
