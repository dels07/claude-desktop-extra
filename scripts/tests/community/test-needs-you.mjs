#!/usr/bin/env node
// Needs you inbox: item rules, Allow rule, seen/later store, message reduction and the answer path (js/needs_you_*.js).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cdb-needs-you-"));
const plain = (x) => JSON.parse(JSON.stringify(x));
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("PASS " + name); };
const load = (files, extra = {}) => {
  const ctx = vm.createContext({ process: { platform: "linux" }, console, setTimeout, clearTimeout, ...extra });
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, "js", f), "utf8"), ctx);
  return ctx;
};
const R = load(["needs_you_rules.js"]).__cdbNeedsYouRules;
const M = load(["needs_you_messages.js"]).__cdbNeedsYouMessages;
const T = 1_800_000_000_000;
const ask = (o = {}) => ({ requestId: "r1", toolName: "Bash", input: { command: "ls" }, ...o });
const sess = (o = {}) => ({ sessionId: "s1", title: "Fix login", cwd: "/home/a/shop", isRunning: false, isArchived: false, lastTurnEdgeAt: T, lastActivityAt: T, ...o });
const item = (o, marks = {}, now = T + 1000) => plain(R.itemOf(R.slim(sess(o)), marks, {}, now));
const kind = (o, marks) => (item(o, marks) || {}).kind || null;

try {
  await test("kinds: permission, question, plan, app prompt, reply, stopped, finished", () => {
    assert.equal(kind({ isRunning: true, pendingToolPermissions: [ask()] }), "permission");
    assert.equal(kind({ isRunning: true, pendingToolPermissions: [ask({ toolName: "AskUserQuestion" })] }), "question");
    assert.equal(kind({ isRunning: true, pendingToolPermissions: [ask({ toolName: "ExitPlanMode" })] }), "plan");
    for (const k of ["pendingRefusalFallbackPrompt", "pendingAutoModeServerFallbackPrompt", "pendingSendToProjectRemoteControlOffer", "pendingLanyardConsent", "pendingViolinBowPrompt", "pendingCwdTrustPrompt"]) assert.equal(kind({ [k]: {} }), "app", k);
    assert.equal(kind({ standingAsk: { at: 1 } }), "reply");
    for (const c of ["blocked", "need_input"]) assert.equal(kind({ postTurnSummary: { status_category: c } }), "reply", c);
    assert.equal(kind({ error: "API Error: 400" }), "stopped");
    assert.equal(kind({ postTurnSummary: { status_category: "completed" } }), "finished");
  });
  await test("never listed: archived, running, never started, background work; a request in an archived session either", () => {
    for (const o of [{ isArchived: true }, { isRunning: true }, { turnRunning: true }, { neverStarted: true }, { lastTurnEdgeAt: 0, lastActivityAt: 0 }, { hasBackgroundWork: true }, { starting: true }, { isArchived: true, pendingToolPermissions: [ask()] }]) assert.equal(kind(o), null, JSON.stringify(o));
  });
  await test("upstream's exception: an app question beside a running turn does not make the session wait, unless its source holds the turn", () => {
    const beside = (o) => ask({ toolName: "AskUserQuestion", cliToolUseId: "confirm_1", input: { questions: [], ...o } });
    assert.equal(kind({ isRunning: true, pendingToolPermissions: [beside()] }), null);
    assert.equal(kind({ isRunning: false, pendingToolPermissions: [beside()] }), "question");
    assert.equal(kind({ isRunning: true, pendingToolPermissions: [beside({ metadata: { source: "chat_memory_read" } })] }), "question");
    assert.equal(kind({ isRunning: true, pendingToolPermissions: [ask({ cliToolUseId: "toolu_1" })] }), "permission");
  });
  await test("switch-on: what ended before counts as read, a pending request does not (criterion 7)", () => {
    const m = { since: T + 5 };
    assert.equal(kind({}, m), null); assert.equal(kind({ error: "x" }, m), null); assert.equal(kind({ standingAsk: {} }, m), null);
    assert.equal(kind({ pendingToolPermissions: [ask()] }, m), "permission"); assert.equal(kind({ pendingLanyardConsent: {} }, m), "app");
    assert.equal(kind({ lastTurnEdgeAt: T + 6 }, m), "finished");
  });
  await test("seen removes a finished session only; marked as read hides reply, stopped and finished until the session changes (criterion 6)", () => {
    assert.equal(kind({}, { seen: T }), null); assert.equal(kind({}, { seen: T - 1 }), "finished");
    assert.equal(kind({ standingAsk: {} }, { seen: T }), "reply"); assert.equal(kind({ error: "x", errorAt: T }, { seen: T }), "stopped");
    for (const o of [{}, { standingAsk: {} }, { error: "x", errorAt: T }]) { assert.equal(kind(o, { read: T }), null); assert.ok(kind({ ...o, lastTurnEdgeAt: T + 1, ...(o.error ? { errorAt: T + 1 } : {}) }, { read: T })); }
  });
  await test("automatic sessions are listed when they wait or stop, not when they finish", () => {
    for (const o of [{ scheduledTaskId: "t" }, { spawnedFrom: { sideSession: true } }]) {
      assert.equal(kind(o), null); assert.equal(kind({ ...o, error: "x" }), "stopped"); assert.equal(kind({ ...o, isRunning: true, pendingToolPermissions: [ask()] }), "permission");
    }
  });
  await test("later hides an item for its time, and returns early when the session asks something new", () => {
    const first = item({ pendingToolPermissions: [ask()] });
    const later = { until: T + 9000, key: first.key };
    assert.equal(item({ pendingToolPermissions: [ask()] }, { later }).later, T + 9000);
    assert.equal(item({ pendingToolPermissions: [ask({ requestId: "r2" })] }, { later }).later, 0);
    assert.equal(item({ pendingToolPermissions: [ask(), ask({ requestId: "r2" })] }, { later }).later, 0, "a second request beside the first");
    assert.equal(item({ pendingToolPermissions: [ask()] }, { later: { until: T + 9000, key: "ask:r1,r2" } }).later, T + 9000, "one of two answered elsewhere");
    assert.equal(item({ pendingToolPermissions: [ask()] }, { later }, T + 9001).later, 0);
  });
  await test("several requests are one item with a count, oldest first; remote sessions are marked", () => {
    const i = item({ pendingToolPermissions: [ask(), ask({ requestId: "r2", toolName: "Write" })], sshConfig: { host: "h" } });
    assert.equal(i.count, 2); assert.equal(i.key, "ask:r1,r2"); assert.equal(i.remote, true); assert.equal(i.reason, "Asks to use Bash"); assert.equal(i.project, "shop");
    assert.equal(item({ pendingToolPermissions: [ask({ toolName: "mcp__my_server__send_mail" })] }).reason, "Asks to use send mail (my server)");
  });

  await test("Allow once: only with a proven card answer, upstream's notification rule and our tool list (criterion 4)", () => {
    assert.equal(R.allowRule(ask(), false), true);
    for (const c of [true, undefined, null, 0]) assert.equal(R.allowRule(ask(), c), false, String(c));
    for (const k of ["noAllowOnNotification", "requiresUserInteraction", "defaultToNo", "onlyOnCard"]) assert.equal(R.allowRule(ask({ [k]: true }), false), false, k);
    for (const t of ["Bash", "Read", "Edit", "Write", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch", "mcp__a__b"]) assert.equal(R.allowRule(ask({ toolName: t }), false), true, t);
    for (const t of ["computer:click", "browser:navigate", "vm:ask", "device:request_access", "elicitation:ask", "SandboxNetworkAccess", "Workflow", "bash", "", "constructor"]) assert.equal(R.allowRule(ask({ toolName: t }), false), false, t);
    assert.equal(R.allowRule(ask({ toolName: "mcp__a__b", decisionReason: "why" }), false), false);
    assert.equal(R.allowRule(ask({ toolName: "mcp__a__b", decisionReason: "why", reasonFromApp: true }), false), true);
  });
  await test("the request is shown in full with hidden characters made visible; too long means no Allow, Deny stays", () => {
    const v = plain(R.askView(ask({ input: { command: "echo a\u202eb\u200b \u{e0041}", timeout: 5, nested: { x: "\u2066" } }, decisionReason: "outside", blockedPath: "/etc" }), false, false));
    assert.deepEqual(v.fields, [{ name: "command", text: "echo a\\u202eb\\u200b \\udb40\\udc41" }, { name: "timeout", text: "5" }, { name: "nested", text: '{\n  "x": "\\u2066"\n}' }, { name: "blocked path", text: "/etc" }]);
    assert.equal(v.canAnswer, true); assert.equal(v.canDeny, true); assert.equal(v.reason, "outside");
    const long = plain(R.askView(ask({ input: { description: "x", command: "a".repeat(70000), last: "rm -rf /" } }), false, false));
    assert.equal(long.cut, true); assert.equal(long.canAnswer, false); assert.equal(long.canDeny, true);
    const remote = plain(R.askView(ask(), false, true));
    assert.equal(remote.canAnswer, false); assert.equal(remote.canDeny, false);
  });

  const storeAt = (dir) => { fs.mkdirSync(dir, { recursive: true }); return load(["needs_you_store.js"]).__cdbNeedsYouStoreFactory({ fs, path, userData: () => dir }); };
  await test("no Allow for the app's own servers, as in upstream's notifications; other servers keep it", () => {
    const can = (toolName) => plain(R.askView(ask({ toolName, input: { a: 1 } }), false, false)).canAnswer;
    for (const n of ["mcp__claude-artifacts__delete_artifact", "mcp__claude-artifacts__publish_version", "mcp__cowork__allow_cowork_file_delete", "mcp__session_info__update_project_settings", "mcp__a b__c"]) assert.equal(can(n), false, n);
    for (const n of ["mcp__github__get_issue", "mcp__claude-artifacts-x__get"]) assert.equal(can(n), true, n);
  });
  await test("a server cannot take another server's name: split at the last __, and the raw name goes along", () => {
    const v = plain(R.askView(ask({ toolName: "mcp__github__issues__create_issue", input: {} }), false, false));
    assert.match(v.tool, /github__issues|github issues/); assert.ok(!/\(github\)/.test(v.tool), v.tool); assert.equal(v.name, "mcp__github__issues__create_issue");
  });
  await test("whatever is cut takes Allow away; look-alike spaces show in a command, not in a question", () => {
    for (const o of [{ input: { ["k".repeat(201)]: "x" } }, { blockedPath: "/" + "p".repeat(4096) }, { title: "t".repeat(301) }]) { const v = plain(R.askView(ask(o), false, false)); assert.deepEqual([v.cut, v.canAnswer], [true, false]); }
    for (const c of ["\u034f", "\u2800", "\u00a0", "\u202f", "\u3000", "\u{1d173}", "\u{1bca0}"]) assert.match(plain(R.askView(ask({ input: { command: "a" + c + "b" } }), false, false)).fields[0].text, /^a(\\u[0-9a-f]{4})+b$/);
    const q = (label) => ask({ toolName: "AskUserQuestion", input: { questions: [{ question: "Prix\u202f?", header: "", multiSelect: false, options: [{ label, description: "" }, { label: "B", description: "" }] }] } });
    const v = plain(R.askView(q("\u26a0\ufe0f Oui"), false, false)); assert.equal(v.questions[0].question, "Prix\u202f?"); assert.equal(v.questions[0].options[0].label, "\u26a0 Oui");
    assert.equal(R.questionRule(q("x".repeat(501)), false), false);
  });
  await test("a tool named like an object property does not break the messages", () => {
    const use = (name, id) => [{ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: {} }] } }, { type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } }];
    for (const n of ["constructor", "__proto__", "toString"]) assert.equal(plain(M.reduce(use(n, "t1"), R.visible)).length, 1, n);
  });
  await test("messages and questions keep emoji and joined scripts as they are; direction changes still show", () => {
    assert.equal(R.prose("\u26a0\ufe0f \u{1f468}\u200d\u{1f4bb} \u0646\u200c\u0645 \u202ex"), "\u26a0 \u{1f468}\u200d\u{1f4bb} \u0646\u200c\u0645 \\u202ex");
  });
  await test("store: off by default, .jsonc locks, times survive a restart in a 0600 file without any text, reset removes it", () => {
    const dir = path.join(temp, "store"), s = storeAt(dir), conf = path.join(dir, "claude-desktop-extra.json"), file = path.join(dir, "cdb-needs-you-state.json");
    assert.deepEqual(plain(s.prefRead()), { enabled: false, locked: false });
    fs.writeFileSync(conf, '{"themePicker":false}');
    assert.equal(s.prefWrite(true).ok, true); assert.deepEqual(JSON.parse(fs.readFileSync(conf, "utf8")), { themePicker: false, needsYouInbox: true });
    fs.writeFileSync(conf, "{ broken"); assert.match(s.prefWrite(false).error, /not valid JSON/); assert.equal(fs.readFileSync(conf, "utf8"), "{ broken");
    fs.writeFileSync(path.join(dir, "claude-desktop-extra.jsonc"), '{ "needsYouInbox": true, }');
    assert.deepEqual(plain(s.prefRead()), { enabled: true, locked: true }); assert.equal(s.prefWrite(false).ok, false);
    s.begin(T, true); s.see("a", T + 1); s.read("a", T - 40 * 86400000, T + 2); s.read("c", T - 40 * 86400000, T + 20 * 86400000); s.later("a", "ask:r1", T); s.see("b", T + 3); s.see("__proto__", 5); s.prune({ a: true }, T + 31 * 86400000); s.flush();
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const again = storeAt(dir); again.begin(T + 99, false);
    assert.deepEqual(plain(again.marks("a")), { since: T, seen: T + 2, read: T - 40 * 86400000, later: { until: T + 3600000, key: "ask:r1" } });
    assert.equal(again.marks("c").read, T - 40 * 86400000, "kept for 30 days after the click, however old the session is");
    assert.deepEqual(plain(again.marks("b")), { since: T, seen: 0, read: 0, later: null });
    again.begin(T + 99, true); assert.equal(again.marks("a").since, T + 99); assert.equal(again.marks("a").read, 0);
    again.reset(); assert.equal(fs.existsSync(file), false);
  });

  const a = (...content) => ({ type: "assistant", message: { role: "assistant", content } });
  const u = (content, o = {}) => ({ type: "user", message: { role: "user", content }, ...o });
  let n = 0;
  const tool = (name, input = {}) => ({ type: "tool_use", id: "t" + ++n, name, input });
  const done = (...ids) => u(ids.map((id) => ({ type: "tool_result", tool_use_id: id, content: "raw output" })));
  const denied = (id) => u([{ type: "tool_result", tool_use_id: id, is_error: true, content: "The user doesn't want to proceed with this tool use." }]);
  await test("messages: your text, Claude's text and one line per run of tool calls; thinking, results, meta and subagent entries stay out", () => {
    const got = plain(M.reduce([
      u("Fix it<system-reminder>secret</system-reminder>"), u("meta", { isMeta: true }), a({ type: "thinking", thinking: "hmm" }, { type: "text", text: "Looking." }), a(tool("Read", { file_path: "/a" })), done("t1"),
      a(tool("Edit", { file_path: "/a" }), tool("Edit", { file_path: "/a" }), tool("Write", { file_path: "/b" }), tool("Bash"), tool("mcp__x__y")), done("t2", "t3", "t4", "t5", "t6"), a(tool("Bash")), denied("t7"), { ...a({ type: "text", text: "sub" }), parent_tool_use_id: "t" }, { ...a({ type: "text", text: "side" }), isSidechain: true },
      u("auto", { origin: { kind: "task-notification" } }), { type: "system", subtype: "init" }, null, a({ type: "text", text: "Done." }), u("[Request interrupted by user]"), u("<command-name>/review</command-name><command-args>12</command-args>"), u("<local-command-stdout>x</local-command-stdout>"), a(tool("Bash", { command: "still waiting" }))
    ], (s) => s));
    assert.deepEqual(got, [{ role: "you", text: "Fix it" }, { role: "claude", text: "Looking." }, { role: "tools", text: "Read 1 file, edited 2 files, ran 1 command, used 1 other tool, 1 request denied" }, { role: "claude", text: "Done." }, { role: "tools", text: "Interrupted" }, { role: "you", text: "/review 12" }]);
    assert.deepEqual(plain(M.reduce(undefined, (s) => s)), []);
  });

  // A manager double with the behaviour measured on 20.3155.1: the resolved event follows within the call.
  function answerWorld(o = {}) {
    const calls = [], logs = [], state = { pending: [ask()], cardOnly: false, held: false, confirm: true, remote: false, ...o };
    const mgr = {
      permissionBroker: { getPendingRequestsForSession: (id) => (id === "s1" ? state.pending : undefined), allowedOnlyOnCard: () => state.cardOnly },
      respondToToolPermission(...args) { calls.push(["respond", ...args]); if (state.confirm) { state.pending = state.pending.filter((p) => p.requestId !== args[0]); w.resolved(args[0]); } },
      sendMessage: async (...args) => { calls.push(["send", ...args]); return state.result || { delivered: true }; }, holdsSendsAfterError: () => state.held
    };
    if (o.broker === null) mgr.permissionBroker = null;
    const fast = (fn, ms) => setTimeout(fn, Math.min(ms, 20));
    const w = load(["needs_you_rules.js", "needs_you_answer.js"], { setTimeout: fast });
    const f = w.__cdbNeedsYouAnswerFactory({ getManager: async () => mgr, rules: w.__cdbNeedsYouRules, log: (m) => logs.push(m), isRemote: () => state.remote });
    w.resolved = f.resolved;
    return { f, calls, logs, state, mgr };
  }
  const act = (w, o) => w.f.answer({ id: "s1", requestId: "r1", ...o }).then(plain);
  await test("Allow once and Deny: one call, never as upstream's card, ok only after the app closed the request (criterion 2)", async () => {
    for (const [choice, decision] of [["allow", "once"], ["deny", "deny"]]) {
      const w = answerWorld();
      assert.deepEqual(await act(w, { choice }), { ok: true });
      assert.equal(w.calls.length, 1); assert.deepEqual(w.calls[0].slice(0, 3), ["respond", "r1", decision]); assert.equal(w.calls[0].length <= 4 && w.calls[0][3], undefined);
      assert.ok(!w.logs.join().includes("ls"), "no command in the log");
    }
    const w = answerWorld({ confirm: false });
    const r = await act(w, { choice: "allow" });
    assert.equal(r.ok, false); assert.equal(r.unconfirmed, true); assert.match(r.error, /did not confirm/);
  });
  await test("nothing is sent for: a request already answered (criterion 3), another session, a remote session, a card-only request, no broker, a bad choice", async () => {
    let w = answerWorld({ pending: [] });
    const gone = await act(w, { choice: "allow" }); assert.equal(gone.gone, true); assert.match(gone.error, /no longer waiting/); assert.equal(w.calls.length, 0);
    for (const [o, req] of [[{}, { id: "s2", choice: "allow" }], [{ remote: true }, { choice: "deny" }], [{ cardOnly: true }, { choice: "allow" }], [{ broker: null }, { choice: "allow" }], [{ broker: null }, { choice: "deny" }], [{}, { choice: "always" }], [{}, { choice: "once" }],
      [{ pending: [ask({ toolName: "ExitPlanMode" })] }, { choice: "allow" }], [{ pending: [ask({ toolName: "AskUserQuestion" })] }, { choice: "allow" }], [{ pending: [ask({ toolName: "vm:ask" })] }, { choice: "allow" }], [{ pending: [ask({ input: { command: "x".repeat(70000) } })] }, { choice: "allow" }]]) {
      w = answerWorld(o); const r = await act(w, req);
      assert.equal(r.ok, false, JSON.stringify([o, req])); assert.equal(w.calls.length, 0, JSON.stringify([o, req]));
    }
    w = answerWorld({ cardOnly: true }); assert.deepEqual(await act(w, { choice: "deny" }), { ok: true }, "Deny works for a card-only request");
    w = answerWorld({ confirm: false }); const [x, y] = await Promise.all([act(w, { choice: "allow" }), act(w, { choice: "deny" })]);
    assert.equal(w.calls.length, 1, "a second answer while the first is on its way is not sent"); assert.match(y.error, /already on its way/); assert.equal(x.unconfirmed, true);
  });
  const Q = (o = {}) => ask({ toolName: "AskUserQuestion", input: { questions: [{ question: "Colour?", options: [{ label: "Red" }, { label: "Blue" }] }, { question: "__proto__", multiSelect: true, options: [{ label: "Cheese" }, { label: "Ham" }] }], ...o } });
  await test("questions: one, several and typed answers in the shape claude.ai sends; incomplete or impossible picks are refused", async () => {
    let w = answerWorld({ pending: [Q()] });
    assert.deepEqual(await act(w, { choice: "answer", picks: [{ options: [1] }, { options: [0, 1], text: " Egg " }] }), { ok: true });
    const input = w.calls[0][3];
    assert.equal(w.calls[0][2], "once"); assert.deepEqual(plain(input.questions), Q().input.questions);
    assert.equal(JSON.stringify(input.answers), '{"Colour?":"Blue","__proto__":"Cheese, Ham, Egg"}');
    w = answerWorld({ pending: [Q()] }); await act(w, { choice: "answer", picks: [{ text: "Green" }, { options: [1] }] }); assert.equal(w.calls[0][3].answers["Colour?"], "Green");
    for (const picks of [undefined, [], [{ options: [0] }], [{ options: [0] }, {}], [{ options: [0, 1] }, { options: [0] }], [{ options: [5] }, { options: [0] }], [{ options: [0], text: "x" }, { options: [0] }], [{ options: [0] }, { options: [0, 0] }], [{ options: ["0"] }, { options: [0] }]]) {
      w = answerWorld({ pending: [Q()] }); assert.equal((await act(w, { choice: "answer", picks })).ok, false); assert.equal(w.calls.length, 0, JSON.stringify(picks));
    }
    for (const p of [Q({ metadata: { source: "ship_local_put_up" } }), Q({ questions: [{ question: "A", options: [] }, { question: "A", options: [] }] })]) { w = answerWorld({ pending: [p] }); assert.equal((await act(w, { choice: "answer", picks: [{ text: "a" }, { text: "b" }] })).ok, false); assert.equal(w.calls.length, 0); }
  });
  await test("reply and Continue: sent as the user; refused for empty text, held messages, remote sessions and an unknown hold state", async () => {
    let w = answerWorld();
    assert.deepEqual(plain(await w.f.send("s1", "  go on ")), { ok: true, queued: false }); assert.deepEqual(plain(w.calls[0]), ["send", "s1", "go on", null, { initiator: "user" }]);
    await w.f.resume("s1"); assert.equal(w.calls[1][2], "Continue from where you stopped.");
    assert.ok(!w.logs.join().includes("go on"));
    w = answerWorld({ result: { delivered: true, queued: true } }); assert.equal((await w.f.send("s1", "x")).queued, true);
    w = answerWorld({ result: { delivered: false } }); assert.equal((await w.f.send("s1", "x")).ok, false);
    for (const o of [{ held: true }, { held: undefined }, { remote: true }]) { w = answerWorld(o); assert.equal((await w.f.send("s1", "x")).ok, false); assert.equal(w.calls.length, 0); }
    w = answerWorld(); assert.equal((await w.f.send("s1", "  ")).ok, false); assert.equal((await w.f.send("s1", "x".repeat(100001))).ok, false); assert.equal(w.calls.length, 0);
  });
  console.log(`PASS ${passed} Needs you rule and answer tests`);
} finally { fs.rmSync(temp, { recursive: true, force: true }); }
