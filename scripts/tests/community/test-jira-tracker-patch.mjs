#!/usr/bin/env node
// patches/community/add_feature_jira_tracker staged like scripts/apply_patches.py, with patches/core/add_session_page_captures applied after it.
// The captures themselves: scripts/tests/core/test-session-page-captures.mjs. Needs Node 24+.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tracker = path.join(root, "patches/community/add_feature_jira_tracker"), captures = path.join(root, "patches/core/add_session_page_captures");
const CHUNK = fs.readFileSync(path.join(root, "scripts/tests/fixtures/jira-tracker-chunk.js"), "utf8");
const DECOY = '"use strict";var zz=new Set;function iCi(e){return zz.add(e),()=>{zz.delete(e)}}async function qC(){return 0}globalThis.decoy=1;\n';
const marker = (name) => `\n/*__CDB_SPLIT__${name}__*/\n`;
const STAGED = '"use strict";globalThis.stub=1;\n' + marker("index.chunk-a.js") + CHUNK + marker("index.chunk-b.js") + DECOY;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "cdb-jira-tracker-patch-"));
const file = path.join(temporary, "staged.js");
const nodeRequire = createRequire(import.meta.url);
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log("PASS " + name); };

function patch(text, binary = tracker) {
  if (!fs.existsSync(binary)) throw new Error(`binary missing: ${binary} (run bash scripts/compile-nim-patches.sh)`);
  fs.writeFileSync(file, text);
  const run = spawnSync(binary, [file], { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout || "", stderr: run.stderr || "", text: fs.readFileSync(file, "utf8") };
}
function split(text) {
  const pieces = text.split(/\n\/\*__CDB_SPLIT__([^*\n]+?)__\*\/\n/);
  const parts = [{ name: "index.js", text: pieces[0] }];
  for (let i = 1; i < pieces.length; i += 2) parts.push({ name: pieces[i], text: pieces[i + 1] });
  return parts;
}
function nodeCheck(parts) {
  for (const part of parts) {
    const out = path.join(temporary, part.name);
    fs.writeFileSync(out, part.text);
    const check = spawnSync(process.execPath, ["--check", out], { encoding: "utf8" });
    assert.equal(check.status, 0, part.name + ": " + check.stderr.slice(-300));
  }
}
try {
  const once = patch(STAGED);
  const [index, chunkA, chunkB] = split(once.text);
  await test("applies: exit 0, no 'already' on a first run, node --check per part", () => {
    assert.equal(once.status, 0, once.stdout + once.stderr);
    assert.ok(once.stdout.includes("[OK] module injected"));
    assert.ok(!/already/i.test(once.stdout));
    nodeCheck(split(once.text));
  });
  await test("placement: the module leads index.js; every other part is untouched", () => {
    assert.ok(index.text.startsWith('"use strict";;/*__CDB_JIRA_ADF__*/'));
    assert.equal(index.text.split("/*__CDB_JIRA_TRACKER__*/").length - 1, 1);
    assert.equal(chunkA.text, CHUNK);
    assert.equal(chunkB.text, DECOY);
    for (const slot of ["__CDB_JIRA_PAGE_HTML__", "__CDB_JIRA_PAGE_JS__", "__CDB_JIRA_ADF_SRC__", "__CDB_JIRA_PRELOAD__", "__CDB_JIRA_WEB_SRC__"]) assert.ok(!once.text.includes('"' + slot + '"'), slot);
  });
  await test("idempotent: the second run changes nothing and reports it as already present", () => {
    const twice = patch(once.text);
    assert.equal(twice.status, 0, twice.stdout); assert.equal(twice.text, once.text);
    assert.equal((twice.stdout.match(/already present \(idempotent\)/g) || []).length, 1);
  });
  await test("with the page host patched in, the module loads and registers its channels", async () => {
    const handlers = [];
    const electron = { app: { getPath: () => temporary, on() {}, whenReady: () => Promise.resolve() }, ipcMain: { handle: (ch) => handlers.push(ch), removeHandler() {} },
      safeStorage: { isEncryptionAvailable: () => false }, BrowserWindow: { getAllWindows: () => [] }, webContents: { getAllWebContents: () => [] }, dialog: {}, shell: {} };
    const ctx = vm.createContext({ require: (m) => (m === "electron" ? electron : nodeRequire(m)), process: { platform: "linux", env: {} }, Buffer, URL, AbortController, setTimeout, clearTimeout, console });
    const both = patch(once.text, captures); assert.equal(both.status, 0, both.stdout);
    vm.runInContext(split(both.text)[0].text, ctx);
    assert.deepEqual(handlers.sort(), ["cdb-jira-pref:read", "cdb-jira-pref:set", "cdb-jira-pref:test", "cdb-jira:attachment", "cdb-jira:board", "cdb-jira:bounds", "cdb-jira:children", "cdb-jira:close", "cdb-jira:cover", "cdb-jira:details", "cdb-jira:download", "cdb-jira:drop", "cdb-jira:hide", "cdb-jira:issue", "cdb-jira:move",
      "cdb-jira:open", "cdb-jira:open-external", "cdb-jira:open-settings", "cdb-jira:projects", "cdb-jira:query-delete", "cdb-jira:query-save", "cdb-jira:search",
      "cdb-jira:send", "cdb-jira:sidebar-read", "cdb-jira:sidebar-set", "cdb-jira:state", "cdb-jira:theme", "cdb-jira:transition", "cdb-jira:transitions"]);
  });
  await test("rejects: a page host that is already patched in would load after this module", () => {
    const host = patch(STAGED, captures); assert.equal(host.status, 0, host.stdout);
    const r = patch(host.text);
    assert.notEqual(r.status, 0); assert.match(r.stdout, /would load after this module/); assert.equal(r.text, host.text);
  });
  await test("without the page host the module only logs it: no channel, no throw", () => {
    const handlers = [], ctx = vm.createContext({ require: (m) => (m === "electron" ? { app: { getPath: () => temporary, on() {} }, ipcMain: { handle: (ch) => handlers.push(ch), removeHandler() {} } } : nodeRequire(m)),
      process: { platform: "linux", env: {} }, Buffer, URL, setTimeout, clearTimeout, console });
    vm.runInContext(index.text, ctx);
    assert.deepEqual(handlers, []);
  });
  await test("rejects: another build's module (exit != 0, file untouched)", () => {
    const text = once.text.replace("__cdbJiraTrackerMain = true", "__cdbJiraTrackerMain = 1");
    assert.notEqual(text, once.text);
    const r = patch(text);
    assert.notEqual(r.status, 0, r.stdout); assert.equal(r.text, text);
  });
  console.log(`PASS ${passed} Jira tracker patch tests`);
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
