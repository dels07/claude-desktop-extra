;/*__CDB_OVERLAY_HOST__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  var SETUP_3P = /^app:\/\/localhost\/setup-desktop-3p(?:[\/?#]|$)/i;
  var SETTINGS_DIALOG = /#settings(?:\/|$)/;
  var PAGE_SHELL = "__CDB_OVERLAY_PAGE_SHELL__";
  var INJECT_TRIES = 10, THEME_POLL_MS = 1000;
  var THEME_BAD = /url\(|expression\(|[;{}\\<>]/i, THEME_NAME = /^--cds-[A-Za-z0-9_-]{1,120}$/, THEME_MAX_NAMES = 2000, THEME_MAX_BYTES = 131072;

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function pathOf(url) { try { var u = new URL(String(url)); return u.protocol + "//" + u.host + u.pathname; } catch (e) { return ""; } }
  function routeOf(url) { try { var u = new URL(String(url)); return u.pathname + u.search + u.hash; } catch (e) { return ""; } }
  function inSettings(url) { try { return /^\/settings(\/|$)/.test(new URL(String(url)).pathname); } catch (e) { return false; } }
  function themeValue(v) { return typeof v === "string" && v.length <= 200 && !THEME_BAD.test(v) ? v : null; }

  function coverCss(row, open) {
    var other = ":not([" + row + "]):not([" + row + "] *)", side = "html[" + open + '] [data-testid="sidebar"] ';
    return side + ':is([data-selected],[aria-current="page"])' + other + ":not(:hover){background-color:transparent!important;background-image:none!important;box-shadow:none!important;border-color:transparent!important}" +
      side + ".hit-row[data-selected]" + other + "::after{display:none!important}" +
      "html[" + open + "] .dframe-content-inner,html[" + open + "] .dframe-content-inner *{visibility:hidden!important}";
  }

  // The main-process half every page of ours over the content area shares: who may call which channel, the
  // sidebar script and its CSS, the app theme, the shortcut, and when the page closes.
  function create(opts) {
    var _e = opts.electron, ch = opts.channel, web = "window." + opts.webGlobal, log = opts.log, enabled = opts.enabled;
    var openedPath = "", lastRoute = "", rowCss = new WeakMap();
    var themePushed = { id: -1, hash: "" }, themeCapLogged = false, themeWatch = 0;
    var THEME_JS = "(function(){var d=document.documentElement,c=getComputedStyle(d),b=document.body?getComputedStyle(document.body):c,v={},n=0;" +
      "for(var i=0;i<c.length&&n<4000;i++){var k=c[i];if(k.indexOf('--cds-')===0){v[k]=c.getPropertyValue(k).trim();n++;}}" +
      "var df=document.querySelector('.dframe-root'),ci=document.querySelector('.dframe-content-inner');" +
      "var st=!!(ci&&d.hasAttribute('" + opts.openAttr + "')&&((df&&df.hasAttribute('data-engine-backdrop-on'))||/^(transparent|rgba\\([^)]*,\\s*0\\))$/i.test(b.backgroundColor||'')));" +
      "return{vars:v,scheme:c.colorScheme||'',font:b.fontFamily||'',bg:b.backgroundColor||'',fg:b.color||'',seeThrough:st};})()";
    var view = globalThis.__cdbOverlayViewFactory({ electron: _e, fs: opts.fs, path: opts.path, crypto: opts.crypto, userData: opts.userData, sources: Object.assign({}, opts.sources, { scripts: [PAGE_SHELL].concat(opts.sources.scripts) }), log: log,
      dir: opts.dir, file: opts.file, name: opts.name, channel: ch, zoomKeyHook: opts.zoomKeyHook,
      onFocus: pushTheme, onKey: onKey, remeasure: function (wc) { return webCall(wc, web + "?" + web + ".rect():null"); },
      onHidden: function () { webCall(view.claudeContents(), web + "&&" + web + ".setActive(false)"); } });
    if (opts.onCovered) globalThis.__cdbOverlayViewFactory.onCovered(opts.onCovered);

    function webCall(wc, code) {
      try { if (wc && !wc.isDestroyed()) return wc.executeJavaScript(code).catch(function () { return null; }); } catch (e) {}
      return Promise.resolve(null);
    }
    function originOk(wc) {
      var g = globalThis.__cdbSenderGuard;
      try { return !!g && g.originAllowed(wc.getURL() || ""); } catch (e) { return false; }
    }
    function mainView(wc) {
      try { return !!wc && !wc.isDestroyed() && originOk(wc) && !SETUP_3P.test(wc.getURL() || "") && !!view.hostOf(wc); } catch (e) { return false; }
    }
    function okPref(ev) { var g = globalThis.__cdbSenderGuard; return !!g && g.okSender(ev); }
    function okClaude(ev) { return okPref(ev) && mainView(ev.sender); }
    function okPage(ev) { return !!ev && view.isPage(ev.sender) && !(ev.senderFrame && ev.senderFrame.parent); }

    function themeClean(raw) {
      if (!isObj(raw)) return null;
      var vars = isObj(raw.vars) ? raw.vars : {}, out = { vars: {} }, size = 0, n = 0, capped = false;
      Object.keys(vars).forEach(function (k) {
        var v = THEME_NAME.test(k) ? themeValue(vars[k]) : null;
        if (v === null) return;
        if (n >= THEME_MAX_NAMES || size + k.length + v.length + 6 > THEME_MAX_BYTES) { capped = true; return; }
        out.vars[k] = v; n++; size += k.length + v.length + 6;
      });
      ["scheme", "font", "bg", "fg"].forEach(function (k) { var v = themeValue(raw[k]); out[k] = v === null ? "" : v; });
      if (raw.seeThrough === true) out.seeThrough = true;
      if (capped && !themeCapLogged) { themeCapLogged = true; log("theme: capped at " + n + " values"); }
      return out;
    }
    function readTheme() {
      var wc = view.claudeContents();
      if (!wc) return Promise.resolve(null);
      return webCall(wc, THEME_JS).then(themeClean, function () { return null; });
    }
    function themeHash(theme) { return opts.crypto.createHash("sha256").update(JSON.stringify(theme)).digest("hex"); }
    function pushTheme() {
      if (!enabled()) return;
      readTheme().then(function (theme) {
        var t = view.pageContents();
        if (!theme || !t) return;
        var h = themeHash(theme);
        if (themePushed.id === t.id && themePushed.hash === h) return;
        themePushed = { id: t.id, hash: h };
        try { t.send(ch + ":theme", theme); } catch (e) {}
      });
    }
    // Custom themes and claude.ai's own appearance switch send no event, so the open page re-reads the theme.
    function watchTheme() {
      if (themeWatch) return;
      themeWatch = setTimeout(function () {
        themeWatch = 0;
        if (!view.isOpen() || !enabled()) return;
        pushTheme();
        watchTheme();
      }, THEME_POLL_MS);
    }

    function codeSessions() {
      var get = globalThis.__cdbCodeSessions;
      return typeof get === "function" ? Promise.resolve().then(get).catch(function () { return null; }) : Promise.resolve(null);
    }
    function dispatcher(wc) {
      var nav = globalThis.__cdbNavigation, d = null;
      try { d = nav && wc && typeof nav.getDispatcher === "function" ? nav.getDispatcher(wc) : null; } catch (e) { d = null; }
      if (d && typeof d.dispatchNavigate === "function") return d;
      log("navigate: no dispatcher");
      return null;
    }
    function navigate(route) {
      var d = dispatcher(view.claudeContents());
      if (!d) return false;
      try { d.dispatchNavigate(route); return true; } catch (e) { return false; }
    }
    function noteRoute(wc, url) { if (!inSettings(url) && routeOf(url) && mainView(wc)) lastRoute = routeOf(url); }
    function leaveSettings(wc) {
      var d = dispatcher(wc);
      if (!d) return Promise.resolve();
      try { d.dispatchNavigate(lastRoute || "/epitaxy"); } catch (e) { return Promise.resolve(); }
      return new Promise(function (resolve) {
        var tries = 0;
        (function wait() {
          if (wc.isDestroyed() || !inSettings(wc.getURL()) || ++tries > 30) { resolve(); return; }
          setTimeout(wait, 100);
        })();
      });
    }
    function openNow(wc, rect) {
      var r = view.open(wc, rect);
      if (r.ok) { openedPath = pathOf(wc.getURL()); pushTheme(); watchTheme(); if (opts.onOpen) opts.onOpen(); }
      return r;
    }
    function openFor(wc, rect) {
      if (!wc.isDestroyed() && inSettings(wc.getURL())) return leaveSettings(wc).then(function () { return openNow(wc, rect); });
      return openNow(wc, rect);
    }

    function dropRowCss(wc) {
      var old = rowCss.get(wc);
      rowCss.delete(wc);
      if (old) old.then(function (key) { if (key && !wc.isDestroyed()) return wc.removeInsertedCSS(key); }).catch(function () {});
    }
    function injectRow(wc) {
      dropRowCss(wc);
      try { var p = Promise.resolve(wc.insertCSS(opts.rowCss + coverCss(opts.rowAttr, opts.openAttr))); p.catch(function () {}); rowCss.set(wc, p); } catch (e) {}
      webCall(wc, opts.webSrc).then(function () { if (opts.onInjected) opts.onInjected(wc); });
    }
    function injectWhenAttached(wc, tries) {
      if (wc.isDestroyed() || !enabled()) return;
      if (mainView(wc)) { injectRow(wc); return; }
      if (tries > 0 && originOk(wc)) setTimeout(function () { injectWhenAttached(wc, tries - 1); }, 500);
    }
    function eachMainView(fn) {
      try { _e.webContents.getAllWebContents().forEach(function (wc) { if (mainView(wc)) fn(wc); }); } catch (e) {}
    }
    function applySwitch(on) {
      if (on) { eachMainView(injectRow); return; }
      view.destroy();
      eachMainView(function (wc) { dropRowCss(wc); webCall(wc, web + "&&" + web + ".remove()"); });
    }
    function onKey(wc, ev, input) {
      if (!opts.shortcutKey || !input || input.type !== "keyDown" || !input.control || !input.shift || input.alt || input.meta) return;
      if (String(input.key || "").toLowerCase() !== opts.shortcutKey || !enabled()) return;
      if (view.isPage(wc)) { ev.preventDefault(); view.close("shortcut"); return; }
      if (!mainView(wc)) return;
      ev.preventDefault();
      if (view.isOpen()) { view.close("shortcut"); return; }
      webCall(wc, web + "?" + web + ".open():false").then(function (handled) {
        if (handled !== true) openFor(wc, view.fullRect(wc));
      });
    }

    function failed(name, e) { log(name + " failed (" + ((e && e.name) || "Error") + ")"); return { ok: false, error: "internal error" }; }
    function register(map, check, needsOn) {
      Object.keys(map).forEach(function (name) {
        try { _e.ipcMain.removeHandler(name); } catch (e) {}
        _e.ipcMain.handle(name, function (ev) {
          if (!check(ev)) return { ok: false, error: "rejected: unrecognized sender" };
          if (needsOn && !enabled()) return { ok: false, error: opts.offMessage };
          try { return Promise.resolve(map[name].apply(null, arguments)).catch(function (e) { return failed(name, e); }); }
          catch (e) { return failed(name, e); }
        });
      });
    }
    function own(pairs) { var out = {}; Object.keys(pairs).forEach(function (k) { out[ch + ":" + k] = pairs[k]; }); return out; }

    function install(maps) {
      register(own({
        open: function (ev, rect) { return openFor(ev.sender, rect); },
        close: function () { return view.close("web"); },
        bounds: function (ev, rect) { return view.bounds(ev.sender, rect); }
      }), okClaude, true);
      register(own({
        cover: function () { return { ok: true, full: view.isFullCover() }; },
        hide: function () { return view.close("page"); },
        theme: function (ev) {
          return readTheme().then(function (theme) {
            if (!theme) return { ok: false, error: "no theme" };
            if (ev && ev.sender) themePushed = { id: ev.sender.id, hash: themeHash(theme) };
            return { ok: true, theme: theme };
          });
        },
        "open-settings": function () {
          var wc = view.claudeContents();
          view.close("settings");
          webCall(wc, "window.__cdbExtraOpen&&window.__cdbExtraOpen(\"features\")");
          return { ok: true };
        }
      }), okPage, true);
      register(maps.claude || {}, okClaude, true);
      register(maps.pref || {}, okPref, false);
      register(maps.page || {}, okPage, true);
      try { if (_e.nativeTheme && typeof _e.nativeTheme.on === "function") _e.nativeTheme.on("updated", function () { if (view.isOpen()) setTimeout(pushTheme, 100); }); } catch (e) {}
      _e.app.on("web-contents-created", function (_ev, wc) {
        wc.on("dom-ready", function () { if (enabled()) injectWhenAttached(wc, INJECT_TRIES); });
        wc.on("did-navigate", function (_e2, url) { noteRoute(wc, url); if (view.claudeContents() === wc) view.close("navigate"); });
        wc.on("did-navigate-in-page", function (_e2, url, isMainFrame) {
          if (isMainFrame === false) return;
          noteRoute(wc, url);
          if (view.claudeContents() === wc && (pathOf(url) !== openedPath || SETTINGS_DIALOG.test(url))) view.close("navigate");
          if (enabled() && mainView(wc)) {
            webCall(wc, web + "&&" + web + ".refresh()");
            if (opts.onRoute) opts.onRoute();
          }
        });
        wc.on("before-input-event", function (ev, input) { if (!view.isPage(wc)) onKey(wc, ev, input); });
      });
      _e.app.whenReady().then(function () {
        setTimeout(function () {
          var hook = globalThis.__cdbOnNativeViewAttached;
          if (typeof hook === "function") hook(function (win) { if (view.isOpen() && view.hostWindow() === win) view.close("upstream-view"); });
          else log("hook:native-view missing");
          if (typeof globalThis.__cdbCodeSessions !== "function") log("hook:session-manager missing");
          log("installed; switch " + (enabled() ? "on" : "off"));
          if (opts.onReady) opts.onReady();
        }, 0);
      }, function () {});
    }

    return { view: view, install: install, applySwitch: applySwitch, navigate: navigate, webCall: webCall, eachMainView: eachMainView, codeSessions: codeSessions, covered: globalThis.__cdbOverlayViewFactory.covered };
  }

  globalThis.__cdbOverlayHostFactory = create;
})();
