#!/usr/bin/env node
// Needs you inbox: js/needs_you_main.js on the shared page host with electron and the session manager doubled, next to the Jira tracker,
// plus patches/community/add_feature_needs_you on a staged fixture. Needs Node 24+.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cdb-needs-you-ipc-"));
const nodeRequire = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const plain = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("PASS " + name); };
const RECT = { x: 260, y: 0, width: 940, height: 800 };

function withSlots(file, subs) {
  let src = read(file);
  for (const [k, v] of Object.entries(subs)) { assert.equal(src.split(`"${k}"`).length, 2, k); src = src.split(`"${k}"`).join(JSON.stringify(read(v))); }
  return src;
}
const NEEDS = ["rules", "store", "messages", "answer"].map((n) => read(`js/needs_you_${n}.js`)).join("") + withSlots("js/needs_you_main.js", {
  "__CDB_NEEDS_YOU_PAGE_HTML__": "js/needs_you_page.html", "__CDB_NEEDS_YOU_PAGE_JS__": "js/needs_you_page.js", "__CDB_NEEDS_YOU_PRELOAD__": "js/needs_you_preload.js", "__CDB_NEEDS_YOU_WEB_SRC__": "js/needs_you_web_page.js" });
const JIRA = ["adf", "client", "store", "prompt", "send"].map((n) => read(`js/jira_tracker_${n}.js`)).join("") + withSlots("js/jira_tracker_main.js", {
  "__CDB_JIRA_PAGE_HTML__": "js/jira_tracker_page.html", "__CDB_JIRA_PAGE_JS__": "js/jira_tracker_page.js", "__CDB_JIRA_ADF_SRC__": "js/jira_tracker_adf.js", "__CDB_JIRA_PRELOAD__": "js/jira_tracker_preload.js", "__CDB_JIRA_WEB_SRC__": "js/jira_tracker_web_page.js" });

const emitter = (o) => Object.assign(o, { ev: {}, on(n, f) { (this.ev[n] ||= []).push(f); return this; }, removeListener(n, f) { this.ev[n] = (this.ev[n] || []).filter((x) => x !== f); return this; },
  count(n) { return (this.ev[n] || []).length; }, emit(n, ...a) { (this.ev[n] || []).slice().forEach((f) => f(...a)); } });
function fakeWC(id, url) {
  return emitter({ id, url, js: [], sent: [], destroyed: false, css: 0, isDestroyed() { return this.destroyed; }, getURL() { return this.url; }, getZoomFactor: () => 1, setZoomFactor() {}, getZoomLevel: () => 0, setZoomLevel() {}, focus() {}, isFocused: () => false,
    insertCSS() { this.css++; return Promise.resolve("k"); }, removeInsertedCSS() { this.css--; return Promise.resolve(); }, executeJavaScript(c) { this.js.push(c); return Promise.resolve(true); }, send(ch, v) { this.sent.push([ch, plain(v)]); },
    loadFile() { return Promise.resolve(); }, setWindowOpenHandler() {}, close() { this.destroyed = true; } });
}
const T0 = Date.now();
const sess = (id, o = {}) => ({ sessionId: id, title: id, originCwd: "/home/a/shop", isRunning: false, isArchived: false, lastTurnEdgeAt: T0 - 60000, lastActivityAt: T0 - 60000, ...o });
const ask = (requestId = "r1", o = {}) => ({ requestId, toolName: "Bash", input: { command: "echo top-secret" }, ...o });

function world(name, { sessions = [], enabled = true, state = null, platform = "linux" } = {}) {
  const dir = path.join(temp, name); fs.mkdirSync(dir, { recursive: true });
  if (enabled) fs.writeFileSync(path.join(dir, "claude-desktop-extra.json"), '{"needsYouInbox":true,"jiraTracker":true}');
  if (state) fs.writeFileSync(path.join(dir, "cdb-needs-you-state.json"), JSON.stringify(state));
  const handlers = {}, all = [], views = [], diags = [], opened = [], routes = [], calls = [];
  const app = emitter({ getPath: () => dir, whenReady: () => Promise.resolve() });
  const wc = (id, url) => { const w = fakeWC(id, url); all.push(w); app.emit("web-contents-created", {}, w); return w; };
  class WebContentsView { constructor() { this.visible = true; views.push(this); this.webContents = wc(1000 + views.length, "file://page"); } setBounds(b) { this.bounds = b; } getBounds() { return this.bounds; } setVisible(v) { this.visible = v; } setBackgroundColor() {} }
  const list = [], kids = { children: list, addChildView(v) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); list.push(v); }, removeChildView(v) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); } };
  const wins = [];
  const ses = () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, on() {} });
  const electron = { app, WebContentsView, session: { fromPartition: ses }, dialog: {}, safeStorage: { isEncryptionAvailable: () => false }, shell: { openExternal: async (u) => { opened.push(u); } }, Notification: { isSupported: () => false },
    ipcMain: { handle: (c, f) => { handlers[c] = f; }, removeHandler: (c) => { delete handlers[c]; } }, webContents: { getAllWebContents: () => all.filter((w) => !w.destroyed) }, BrowserWindow: { getAllWindows: () => wins } };
  const pending = {};
  const mgr = emitter({
    list: sessions, held: false, transcript: { messages: [{ type: "user", message: { content: "hello" } }], hasMore: true },
    permissionBroker: { getPendingRequestsForSession: (id) => pending[id], allowedOnlyOnCard: () => false },
    getAllSessions: async () => mgr.list, getTranscriptTail: async (id, n) => { calls.push(["tail", id, n]); return mgr.transcript; }, holdsSendsAfterError: () => mgr.held, getSessionRoute: (id) => "/epitaxy/" + id,
    sendMessage: async (...a) => { calls.push(["send", ...a]); return { delivered: true }; },
    respondToToolPermission(...a) { calls.push(["respond", ...a]); for (const id of Object.keys(pending)) { pending[id] = pending[id].filter((p) => p.requestId !== a[0]); if (!pending[id].length) delete pending[id]; mgr.emit("event", { type: "tool_permission_resolved", sessionId: id, request: { requestId: a[0] } }); } }
  });
  for (const s of sessions) if (s.pendingToolPermissions) pending[s.sessionId] = s.pendingToolPermissions;
  const ctx = vm.createContext({ require: (m) => (m === "electron" ? electron : nodeRequire(m)), process: { platform }, Buffer, URL, AbortController, setTimeout, clearTimeout, console, __cdbDiag: (m) => diags.push(m), __cdbCodeSessions: async () => mgr });
  ctx.__cdbNavigation = { getDispatcher: () => ({ dispatchNavigate: (r) => routes.push(r) }) };
  for (const f of ["js/sender_guard.js", "js/overlay_page_view.js", "js/overlay_page_host.js"]) vm.runInContext(read(f), ctx);
  vm.runInContext(JIRA, ctx); vm.runInContext(NEEDS, ctx);
  const claude = wc(2, "https://claude.ai/epitaxy/other");
  const claudeView = emitter({ webContents: claude, getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }) }); list.push(claudeView);
  const win = emitter({ webContents: wc(1, "about:blank"), contentView: kids, isDestroyed: () => false, focused: true, focus() {}, isFocused() { return this.focused; } });
  wins.push(win);
  const call = async (ch, sender, a) => plain(await handlers[ch]({ sender, senderFrame: { parent: null } }, a));
  const show = (id) => { claude.url = "https://claude.ai/epitaxy/" + id; claude.emit("did-navigate-in-page", {}, claude.url, true); };
  const w = { dir, ctx, handlers, call, claude, win, app, views, mgr, pending, calls, diags, opened, routes, all, wc, show };
  w.open = async () => { const r = await call("cdb-needs-you:open", claude, RECT); assert.equal(r.ok, true); w.page = views[views.length - 1].webContents; return w.page; };
  w.items = async () => (await call("cdb-needs-you:list", w.page || await w.open())).items;
  w.kinds = async () => Object.fromEntries((await w.items()).map((i) => [i.id, i.kind]));
  w.badge = () => { const b = claude.js.map((j) => /\.badge\((\d+)\)/.exec(j)).filter(Boolean); return b.length ? Number(b[b.length - 1][1]) : null; };
  w.update = (s) => { mgr.list = mgr.list.filter((x) => x.sessionId !== s.sessionId).concat([s]); if (s.pendingToolPermissions) pending[s.sessionId] = s.pendingToolPermissions; else delete pending[s.sessionId]; mgr.emit("event", { type: "session_updated", sessionId: s.sessionId, session: s }); };
  return w;
}
const OLD = { since: 1, sessions: {} };

try {
  await test("win32: nothing is registered", () => { assert.deepEqual(Object.keys(world("win", { platform: "win32" }).handlers), []); });
  await test("switch off: no listener, no row, every inbox channel refused, no state file; on and off again live (criterion 9)", async () => {
    const w = world("off", { enabled: false, sessions: [sess("a", { pendingToolPermissions: [ask()], isRunning: true })], state: OLD });
    await sleep(20);
    assert.equal(w.mgr.count("event"), 0); assert.equal(fs.existsSync(path.join(w.dir, "cdb-needs-you-state.json")), false);
    for (const ch of Object.keys(w.handlers).filter((c) => c.startsWith("cdb-needs-you:"))) assert.equal((await w.call(ch, w.claude, {})).ok, false, ch);
    assert.equal(w.views.length, 0);
    assert.equal((await w.call("cdb-needs-you-pref:read", w.claude)).enabled, false);
    assert.equal((await w.call("cdb-needs-you-pref:set", w.claude, { enabled: true })).ok, true);
    await sleep(350);
    assert.equal(w.mgr.count("event"), 1); assert.equal(w.badge(), 1); assert.ok(w.claude.js.some((j) => j.includes("needs you: installed")));
    await w.open();
    await w.call("cdb-needs-you-pref:set", w.claude, { enabled: false });
    assert.equal(w.mgr.count("event"), 0); assert.equal(w.app.count("browser-window-focus"), 0); assert.ok(w.claude.js.some((j) => j.endsWith(".remove()"))); assert.equal(w.page.destroyed, true);
    assert.equal(fs.existsSync(path.join(w.dir, "cdb-needs-you-state.json")), false);
    assert.equal((await w.call("cdb-needs-you:open", w.claude, RECT)).ok, false);
  });
  await test("two sessions wait and one finished: badge 2, three items in the right sections (criterion 1)", async () => {
    const w = world("list", { state: OLD, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] }), sess("b", { standingAsk: {} }), sess("c"), sess("d", { isArchived: true })] });
    await sleep(350);
    assert.equal(w.badge(), 2);
    assert.deepEqual(Object.fromEntries((await w.items()).map((i) => [i.id, i.section])), { a: "waiting", b: "waiting", c: "finished" });
  });
  await test("switching on lists a pending request, but no session that ended before (criterion 7)", async () => {
    const w = world("fresh", { enabled: false, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] }), sess("b", { standingAsk: {} }), sess("c"), sess("e", { error: "x" })] });
    await w.call("cdb-needs-you-pref:set", w.claude, { enabled: true });
    assert.deepEqual(await w.kinds(), { a: "permission" });
    w.update(sess("c", { lastTurnEdgeAt: Date.now() + 5 })); assert.equal((await w.kinds()).c, "finished");
  });
  await test("senders: claude.ai cannot call page channels, the page cannot call claude.ai channels, a foreign site nothing", async () => {
    const w = world("sender", { state: OLD, sessions: [sess("a")] }); await w.open();
    const evil = w.wc(9, "https://evil.test/");
    for (const ch of ["list", "select", "answer", "reply", "resume", "later", "read", "open-session", "open-external"]) for (const s of [w.claude, evil]) assert.match((await w.call("cdb-needs-you:" + ch, s, {})).error, /unrecognized sender/, ch);
    for (const s of [w.page, evil]) { assert.match((await w.call("cdb-needs-you:open", s, RECT)).error, /unrecognized sender/); assert.match((await w.call("cdb-needs-you-pref:set", s, { enabled: false })).error, /unrecognized sender/); }
  });
  await test("detail and Allow once: the item leaves after the app closed the request; logs hold no command and no text (criterion 2)", async () => {
    const w = world("answer", { state: OLD, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] })] }); await w.open(); await w.items();
    const d = await w.call("cdb-needs-you:select", w.page, { id: "a" });
    assert.equal(d.ask.canAnswer, true); assert.deepEqual(d.ask.fields, [{ name: "command", text: "echo top-secret" }]); assert.deepEqual(d.messages, [{ role: "you", text: "hello" }]); assert.equal(d.hasMore, true);
    assert.deepEqual(w.calls[0], ["tail", "a", 60]);
    assert.match((await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice: "allow" })).error, /just moved/); assert.ok(!w.calls.some((c) => c[0] === "respond"));
    await sleep(420);
    assert.deepEqual(await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice: "allow" }), { ok: true });
    assert.deepEqual(w.calls[1].slice(0, 3), ["respond", "r1", "once"]);
    w.mgr.list = [sess("a", { isRunning: true })]; assert.deepEqual(await w.kinds(), {});
    const again = await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice: "allow" });
    assert.equal(again.gone, true); assert.equal(w.calls.filter((c) => c[0] === "respond").length, 1);
    await w.call("cdb-needs-you:reply", w.page, { id: "a", text: "private words" });
    assert.ok(!/top-secret|private words|hello/.test(w.diags.join("\n"))); assert.ok(w.diags.some((m) => m === "[cdb-needs-you] answer a allow: closed"));
  });
  await test("claude.ai cannot move or reopen the page under a click: every open and every new place restarts the wait, the same place does not", async () => {
    const w = world("steady", { state: OLD, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] })] }); await w.open(); await w.items();
    const go = async () => (await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice: "deny" })).ok;
    await sleep(420); await w.call("cdb-needs-you:bounds", w.claude, { ...RECT, x: 300, width: 900 }); assert.equal(await go(), false, "moved");
    await w.call("cdb-needs-you:close", w.claude); await sleep(420); assert.equal(await go(), false, "closed");
    w.page.sent.length = 0; await w.open(); assert.ok(w.page.sent.some((s) => s[0] === "cdb-needs-you:shown")); assert.equal(await go(), false, "just opened");
    await sleep(420); await w.call("cdb-needs-you:bounds", w.claude, RECT); assert.equal(await go(), true, "same place");
  });
  await test("live: a request adds the item and the badge, a new request elsewhere is pushed to the list only (criterion 5)", async () => {
    const w = world("live", { state: OLD, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] }), sess("b", { isRunning: true })] }); await w.open(); await w.items();
    await w.call("cdb-needs-you:select", w.page, { id: "a" }); await sleep(300); w.page.sent.length = 0;
    w.pending.b = [ask("r2")]; w.mgr.emit("event", { type: "tool_permission_request", sessionId: "b", request: w.pending.b[0] });
    await sleep(700);
    const lists = w.page.sent.filter((s) => s[0] === "cdb-needs-you:list");
    assert.equal(lists.length, 1); assert.equal(lists[0][1].items.length, 2); assert.equal(w.badge(), 2);
    assert.equal(w.page.sent.filter((s) => s[0] === "cdb-needs-you:detail").length, 0);
    w.mgr.emit("event", { type: "message", sessionId: "a", message: { type: "assistant" } }); w.mgr.emit("event", { type: "message", sessionId: "a", message: { type: "assistant" } });
    await sleep(500); assert.equal(w.page.sent.filter((s) => s[0] === "cdb-needs-you:detail").length, 0, "nothing new to show, nothing sent");
    w.mgr.transcript = { messages: [{ type: "user", message: { content: "more" } }], hasMore: false };
    w.mgr.emit("event", { type: "message", sessionId: "a", message: { type: "assistant" } }); w.mgr.emit("event", { type: "message", sessionId: "a", message: { type: "assistant" } });
    await sleep(500); assert.equal(w.page.sent.filter((s) => s[0] === "cdb-needs-you:detail").length, 1, "messages of the selected session, bundled");
    w.mgr.emit("event", { type: "deleted", sessionId: "b" }); await sleep(300); assert.equal(w.badge(), 1);
  });
  await test("seen: on screen in a focused window removes a finished session; unfocused, or behind a page of ours, it stays (criterion 6)", async () => {
    const w = world("seen", { state: OLD, sessions: [sess("a", { isRunning: true }), sess("b", { isRunning: true })] }); await sleep(30);
    const done = (id) => { w.update(sess(id, { lastTurnEdgeAt: Date.now() })); };
    w.show("a"); done("a"); await sleep(5); assert.deepEqual(await w.kinds(), {}, "finished in front of you");
    await w.call("cdb-needs-you:close", w.claude);
    w.show("b"); w.win.focused = false; w.app.emit("browser-window-blur"); await sleep(5); done("b"); await sleep(5);
    assert.deepEqual(await w.kinds(), { b: "finished" }, "finished while the window was not in front");
    await w.open(); w.win.focused = true; w.app.emit("browser-window-focus"); assert.deepEqual(await w.kinds(), { b: "finished" }, "our page covers it");
    await w.call("cdb-needs-you:close", w.claude); assert.deepEqual(await w.kinds(), { b: "finished" }, "not in the same moment"); await sleep(1100); assert.deepEqual(await w.kinds(), {}, "closing the page shows the session");
  });
  await test("the session behind the inbox is not seen by leaving it: Open session, a sidebar click, and the Jira row all close first", async () => {
    const w = world("behind", { state: OLD, sessions: [sess("x", { isRunning: true }), sess("y")] }); w.show("x"); await w.open(); await w.items();
    w.update(sess("x", { lastTurnEdgeAt: Date.now() })); assert.equal((await w.kinds()).x, "finished");
    await w.call("cdb-needs-you:open-session", w.page, { id: "y" }); await sleep(50); w.show("y"); await sleep(1100);
    assert.deepEqual(await w.kinds(), { x: "finished" }, "y was opened, x not");
    const v = world("behind2", { state: OLD, sessions: [sess("x", { isRunning: true })] }); v.show("x"); await v.open(); await v.items();
    v.update(sess("x", { lastTurnEdgeAt: Date.now() - 1 })); assert.equal((await v.kinds()).x, "finished");
    await v.call("cdb-needs-you:close", v.claude); await v.call("cdb-jira:open", v.claude, RECT); await sleep(1100); assert.equal((await v.kinds()).x, "finished", "inbox to Jira");
  });
  await test("order and badge: the longest wait first, the newest finished first, stopped sessions count", async () => {
    const at = (m) => ({ lastTurnEdgeAt: T0 - m * 60000 }), w = world("order", { state: OLD, sessions: [sess("w1", { standingAsk: {}, ...at(1) }), sess("w9", { standingAsk: {}, ...at(9) }), sess("f9", at(9)), sess("f1", at(1)), sess("e", { error: "x", ...at(3) })] });
    const all = w.mgr.list; await w.items(); await sleep(300); assert.equal(w.badge(), 3);
    for (let k = 0; k < all.length; k++) for (const l of [all, [...all].reverse()]) {
      w.mgr.list = l.slice(k).concat(l.slice(0, k)); const o = world("order" + k + (l === all), { state: OLD, sessions: w.mgr.list });
      assert.deepEqual((await o.items()).map((i) => i.id), ["w9", "w1", "e", "f1", "f9"]);
    }
  });
  await test("account change: the list is read again and the other account's marks stay; a deleted session loses its marks", async () => {
    const w = world("account", { state: { since: 1, sessions: { a: { seen: Date.now(), read: 0, later: null }, b: { seen: Date.now(), read: 0, later: null } } }, sessions: [sess("a"), sess("b")] });
    assert.deepEqual(await w.kinds(), {});
    const mine = w.mgr.list; w.mgr.list = [sess("z")]; w.mgr.emit("event", { type: "initialized", sessionId: "" }); await sleep(20); assert.deepEqual(await w.kinds(), { z: "finished" });
    w.mgr.list = mine; w.mgr.emit("event", { type: "initialized", sessionId: "" }); await sleep(20); assert.deepEqual(await w.kinds(), {}, "back on the first account");
    w.mgr.emit("event", { type: "deleted", sessionId: "a" }); await sleep(20); assert.deepEqual(await w.kinds(), { a: "finished" });
  });
  await test("a list read that began before an event does not undo it; off and on during a read reads again", async () => {
    const w = world("race", { state: OLD, sessions: [sess("a", { isRunning: true })] }); await w.open(); await w.items(); await sleep(20); let free; const real = w.mgr.getAllSessions;
    w.mgr.getAllSessions = async () => { const l = w.mgr.list; await new Promise((r) => { free = r; }); return l; };
    const read = w.call("cdb-needs-you:list", w.page); await sleep(5); w.mgr.getAllSessions = real; w.update(sess("a", { lastTurnEdgeAt: Date.now() })); w.update(sess("n", { standingAsk: {} })); free();
    assert.deepEqual(Object.fromEntries((await read).items.map((i) => [i.id, i.kind])), { a: "finished", n: "reply" });
    w.mgr.getAllSessions = async () => { const l = w.mgr.list; await new Promise((r) => { free = r; }); return l; }; w.mgr.emit("event", { type: "initialized", sessionId: "" }); await sleep(5); w.mgr.getAllSessions = real;
    await w.call("cdb-needs-you-pref:set", w.claude, { enabled: false }); await w.call("cdb-needs-you-pref:set", w.claude, { enabled: true }); free(); await sleep(400); assert.equal(w.badge(), 0);
    w.update(sess("n", { standingAsk: {}, lastTurnEdgeAt: Date.now() + 5 })); await sleep(300); assert.equal(w.badge(), 1, "the events arrive again");
  });
  await test("the switch set by hand in the file: the next page load brings the row and the badge", async () => {
    const w = world("byhand", { enabled: false, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] })] }); await sleep(1100);
    fs.writeFileSync(path.join(w.dir, "claude-desktop-extra.json"), '{"needsYouInbox":true}'); w.claude.emit("dom-ready"); w.claude.emit("did-finish-load"); await sleep(400);
    assert.equal(w.badge(), 1);
  });
  await test("while Computer Use holds the screen only Deny is sent", async () => {
    const w = world("held", { state: OLD, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] })] }); await w.open(); await w.items(); await sleep(420); w.ctx.__cdbCuLock = { currentHolder: "local_x" };
    assert.match((await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice: "allow" })).error, /Computer Use/); assert.match((await w.call("cdb-needs-you:reply", w.page, { id: "a", text: "x" })).error, /Computer Use/);
    assert.ok(!w.calls.some((c) => c[0] === "respond" || c[0] === "send")); assert.equal((await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice: "deny" })).ok, true);
    w.ctx.__cdbCuLock = { currentHolder: undefined }; assert.equal((await w.call("cdb-needs-you:reply", w.page, { id: "a", text: "x" })).ok, true);
  });
  await test("mark as read, Later and Bring back; a pending request cannot be marked as read, a changed session neither", async () => {
    const w = world("marks", { state: OLD, sessions: [sess("a", { isRunning: true, pendingToolPermissions: [ask()] }), sess("c")] }); await w.open();
    const by = async (id) => (await w.items()).find((i) => i.id === id), a = await by("a"), c = await by("c");
    assert.equal((await w.call("cdb-needs-you:read", w.page, { id: "a", key: a.key })).ok, false); assert.equal((await w.call("cdb-needs-you:read", w.page, { id: "c", key: "old" })).ok, false);
    assert.equal((await w.call("cdb-needs-you:read", w.page, { id: "c", key: c.key })).ok, true); assert.equal(await by("c"), undefined);
    await w.call("cdb-needs-you:later", w.page, { id: "a" }); assert.ok((await by("a")).later > Date.now()); await sleep(300); assert.equal(w.badge(), 0);
    await w.call("cdb-needs-you:later", w.page, { id: "a", off: true }); assert.equal((await by("a")).later, 0);
    for (const bad of [undefined, {}, { id: 1 }, { id: "nope" }]) assert.equal((await w.call("cdb-needs-you:later", w.page, bad)).ok, false);
  });
  await test("remote session: listed, no answer, no reply, Open session goes to it (criterion 8)", async () => {
    const w = world("remote", { state: OLD, sessions: [sess("a", { isRunning: true, sshConfig: { host: "h" }, pendingToolPermissions: [ask()] })] }); await w.open(); await w.items();
    const d = await w.call("cdb-needs-you:select", w.page, { id: "a" });
    assert.deepEqual([d.remote, d.ask.canAnswer, d.ask.canDeny, d.canReply, d.canResume], [true, false, false, false, false]);
    for (const choice of ["allow", "deny"]) assert.equal((await w.call("cdb-needs-you:answer", w.page, { id: "a", requestId: "r1", choice })).ok, false);
    assert.equal((await w.call("cdb-needs-you:reply", w.page, { id: "a", text: "x" })).ok, false); assert.ok(!w.calls.some((c) => c[0] !== "tail"));
    assert.equal((await w.call("cdb-needs-you:open-session", w.page, { id: "a" })).ok, true); assert.deepEqual(w.routes, ["/epitaxy/a"]); assert.equal(w.views[0].visible, false);
  });
  await test("stopped: Continue only for a session with an error and no held message", async () => {
    const w = world("stopped", { state: OLD, sessions: [sess("e", { error: "API Error: 400" }), sess("c")] }); await w.open(); await w.items();
    assert.match((await w.call("cdb-needs-you:resume", w.page, { id: "e" })).error, /just moved/); await sleep(420);
    assert.equal((await w.call("cdb-needs-you:select", w.page, { id: "e" })).canResume, true); assert.equal((await w.call("cdb-needs-you:resume", w.page, { id: "c" })).ok, false);
    w.mgr.held = true; assert.equal((await w.call("cdb-needs-you:select", w.page, { id: "e" })).canReply, false); assert.equal((await w.call("cdb-needs-you:resume", w.page, { id: "e" })).ok, false);
    w.mgr.held = false; assert.equal((await w.call("cdb-needs-you:resume", w.page, { id: "e" })).ok, true); assert.deepEqual(w.calls.filter((c) => c[0] === "send").map((c) => c[2]), ["Continue from where you stopped."]);
  });
  await test("links: https only, without credentials", async () => {
    const w = world("links", { state: OLD }); await w.open();
    for (const url of ["http://a.test", "file:///etc/passwd", "javascript:alert(1)", "https://u:p@a.test/", "x", undefined]) assert.equal((await w.call("cdb-needs-you:open-external", w.page, { url })).ok, false, String(url));
    assert.equal((await w.call("cdb-needs-you:open-external", w.page, { url: "https://a.test/x" })).ok, true); assert.deepEqual(w.opened, ["https://a.test/x"]);
  });
  await test("the page closes when the session behind it changes or Settings opens, and stays for another hash", async () => {
    const w = world("route", { state: OLD }), go = (url) => { w.claude.url = url; w.claude.emit("did-navigate-in-page", {}, url, true); };
    const at = "https://claude.ai/epitaxy/other";
    for (const [url, visible] of [[at + "#x", true], [at + "#settings/desktop", false], ["https://claude.ai/epitaxy/next", false]]) { go(at); await w.open(); go(url); assert.equal(w.views[0].visible, visible, url); }
  });
  await test("one page at a time: opening Jira closes the inbox and the reverse, and each row turns inactive (criterion 10)", async () => {
    const w = world("both", { state: OLD, sessions: [sess("s")] }); w.show("other"); await w.open(); w.claude.url = "https://claude.ai/epitaxy/s"; const inbox = w.views[0];
    assert.deepEqual(await w.kinds(), { s: "finished" });
    assert.equal((await w.call("cdb-jira:open", w.claude, RECT)).ok, true); const jira = w.views[1];
    assert.deepEqual([inbox.visible, jira.visible], [false, true]); assert.ok(w.claude.js.some((j) => j.includes("__cdbNeedsYouWeb.setActive(false)")));
    assert.equal((await w.call("cdb-needs-you:open", w.claude, RECT)).ok, true);
    assert.deepEqual([inbox.visible, jira.visible], [true, false]); assert.ok(w.claude.js.some((j) => j.includes("__cdbJiraWeb.setActive(false)"))); assert.equal(w.views.length, 2);
    assert.deepEqual(await w.kinds(), { s: "finished" }, "going from page to page shows no session in between");
  });

  const BIN = path.join(ROOT, "patches/community/add_feature_needs_you"), CORE = path.join(ROOT, "patches/core/add_session_page_captures");
  if (!fs.existsSync(BIN) || !fs.existsSync(CORE)) console.log("SKIP patch checks: compile the patches first (bash scripts/compile-nim-patches.sh)");
  else {
    const patch = (bin, text) => { const f = path.join(temp, "staged.js"); fs.writeFileSync(f, text); const r = spawnSync(bin, [f], { encoding: "utf8" }); return { status: r.status, out: r.stdout, text: fs.readFileSync(f, "utf8") }; };
    const used = [...read("patches/community/add_feature_needs_you.nim").split("USED = [")[1].split("]")[0].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
    const UP = '"use strict";/* ' + used.join(" ") + " */\n", staged = UP + "\n/*__CDB_SPLIT__index.chunk-a.js__*/\n" + read("scripts/tests/fixtures/jira-tracker-chunk.js");
    const once = patch(BIN, staged);
    await test("patch: applies, runs again without a change, fills every slot, and stands behind the page host the core patch adds later", () => {
      assert.equal(once.status, 0, once.out); const twice = patch(BIN, once.text); assert.equal(twice.status, 0); assert.equal(twice.text, once.text); assert.match(twice.out, /idempotent/);
      assert.ok(!/"__CDB_NEEDS_YOU_[A-Z_]+__"/.test(once.text));
      const both = patch(CORE, once.text); assert.equal(both.status, 0, both.out); assert.ok(both.text.indexOf("/*__CDB_OVERLAY_HOST__*/") < both.text.indexOf("/*__CDB_NEEDS_YOU__*/"));
      const wrong = patch(BIN, patch(CORE, staged).text); assert.notEqual(wrong.status, 0); assert.match(wrong.out, /would load after this module/);
    });
    await test(`patch: fails when upstream drops one of the ${used.length} names it relies on`, () => {
      assert.ok(used.length > 20);
      for (const name of used) { const r = patch(BIN, staged.split(name).join("gone")); assert.notEqual(r.status, 0, name); assert.match(r.out, /upstream no longer has/); }
    });
  }
  console.log(`PASS ${passed} Needs you main-process tests`);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
