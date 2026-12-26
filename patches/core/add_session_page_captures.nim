# @patch-target: app.asar.contents/.vite/build/index.js
# @patch-type: nim
# Shared plumbing for pages of ours over the main window's content area (Jira tracker, Needs you):
# A the page host, B the Code session manager, C the native-view attach registry. Changes nothing alone.
# The orchestrator applies patches in basename order and each one prepends its module, so this name has
# to sort after every consumer (add_feature_*) for the host to load before them; the consumers check that.
# Anchors: baseline/JIRA_TRACKER_ANCHORS.md.

import std/[json, os, strutils]
import regex

const
  VIEW_JS = staticRead("../../js/overlay_page_view.js")
  HOST_JS = staticRead("../../js/overlay_page_host.js")
  SHELL_JS = staticRead("../../js/overlay_page_shell.js")
  SHELL_SLOT = "\"__CDB_OVERLAY_PAGE_SHELL__\""
  MARKER = "/*__CDB_OVERLAY_HOST__*/"
  SESSIONS = "globalThis.__cdbCodeSessions="
  ATTACHED = "globalThis.__cdbOnNativeViewAttached="
  STRICT = "\"use strict\";"
  SPLIT = "\n/*__CDB_SPLIT__"
  EXPECTED_PATCHES = 3 # A page host, B session manager, C native view attach

let sessionsKeyRe = re2"""getClaudeCodeSessionManager:\(\)=>([\w$]+)"""
let sessionsDefRe =
  re2"""async function ([\w$]+)\(\)\{(?:let [\w$]+=[\w$]+\.peek\(\);)?if\(([\w$]+)\)return ([\w$]+);(?:let [\w$]+=[\w$]+\("LocalSessionManager"\);[\w$]+&&await [\w$]+;)?let\{claudeCodeSessionManager:([\w$]+)\}=await """
let attachKeyRe = re2"""onNativeViewAttached:\(\)=>([\w$]+)"""
let attachDefRe =
  re2"""function ([\w$]+)\(([\w$]+)\)\{return ([\w$]+)\.add\(([\w$]+)\),\(\)=>\{([\w$]+)\.delete\(([\w$]+)\)\}\}"""
let endStateRe = re2"""globalThis\.__cdb(CodeSessions|OnNativeViewAttached)=[\w$]+;"""

proc fail(msg: string) {.noreturn.} =
  echo "  [FAIL] session page captures: " & msg
  quit(1)

proc partOf(s: string, at: int): Slice[int] =
  let before = s.rfind(SPLIT, last = at)
  let first =
    if before < 0:
      0
    else:
      s.find("__*/\n", before) + 5
  let after = s.find(SPLIT, at)
  first .. (if after < 0: s.high else: after - 1)

proc locate(s: string, keyRe: Regex2, prefix, suffix, what: string): (string, int) =
  let keys = s.findAll(keyRe)
  if keys.len != 1:
    fail(what & " export found " & $keys.len & " times; re-audit")
  let name = s[keys[0].group(0)]
  let part = partOf(s, keys[0].boundaries.a)
  let text = s[part]
  let head = prefix & name & suffix
  if text.count(head) != 1:
    fail(
      what & " " & name & " is defined " & $text.count(head) &
        " times in its chunk; re-audit"
    )
  (name, part.a + text.find(head))

proc groupsAt(
    s: string, at, span, n: int, pattern: Regex2, what: string
): (seq[string], int) =
  let tail = s[at ..< min(s.len, at + span)]
  let hits = tail.findAll(pattern)
  if hits.len == 0 or hits[0].boundaries.a != 0:
    fail(what & " changed shape; re-audit")
  var groups: seq[string]
  for i in 0 ..< n:
    groups.add tail[hits[0].group(i)]
  (groups, hits[0].boundaries.b + 1)

proc patchA(s: var string, code: string): bool =
  let n = s.count(MARKER)
  if n == 1 and s.count(code) == 1:
    echo "  [OK] A module already present (idempotent)"
    return true
  if n != 0:
    fail(
      "A: a module marker is present but not this build's module; rebuild from a pristine extract"
    )
  if s.startsWith(STRICT):
    s = STRICT & code & s[STRICT.len .. ^1]
  else:
    s = code & s
  if s.count(MARKER) != 1 or s.count(code) != 1:
    fail("A: module not present after injection")
  echo "  [OK] A module injected"

proc patchB(s: var string): bool =
  let (name, at) =
    locate(s, sessionsKeyRe, "async function ", "(){", "B: getClaudeCodeSessionManager")
  let (g, _) = groupsAt(s, at, 400, 4, sessionsDefRe, "B: accessor " & name)
  if g[0] != name or g[1] != g[2]:
    fail("B: accessor " & name & " changed shape; re-audit")
  let stmt = SESSIONS & name & ";"
  let n = s.count(SESSIONS)
  if n == 1 and at >= stmt.len and s[at - stmt.len ..< at] == stmt:
    echo "  [OK] B session-manager accessor already captured (idempotent)"
    return true
  if n != 0:
    fail(
      "B: another session-manager capture is present; rebuild from a pristine extract"
    )
  if at == 0 or s[at - 1] notin {'}', ';'}:
    fail("B: the accessor no longer starts a statement; re-audit")
  s = s[0 ..< at] & stmt & s[at .. ^1]
  echo "  [OK] B session-manager accessor captured"

proc patchC(s: var string): bool =
  let (name, at) = locate(s, attachKeyRe, "function ", "(", "C: onNativeViewAttached")
  let (g, size) = groupsAt(s, at, 200, 6, attachDefRe, "C: registry " & name)
  if g[0] != name or g[1] != g[3] or g[1] != g[5] or g[2] != g[4]:
    fail("C: registry " & name & " changed shape; re-audit")
  let stop = at + size
  let stmt = ATTACHED & name & ";"
  let n = s.count(ATTACHED)
  if n == 1 and s.continuesWith(stmt, stop):
    echo "  [OK] C native-view attach registry already captured (idempotent)"
    return true
  if n != 0:
    fail("C: another native-view capture is present; rebuild from a pristine extract")
  s = s[0 ..< stop] & stmt & s[stop .. ^1]
  echo "  [OK] C native-view attach registry captured"

proc apply*(input: string): string =
  result = input
  if HOST_JS.count(SHELL_SLOT) != 1:
    fail("js/overlay_page_host.js must carry " & SHELL_SLOT & " exactly once")
  let code = VIEW_JS & HOST_JS.replace(SHELL_SLOT, escapeJson(SHELL_JS))
  if code.count(MARKER) != 1 or code.findAll(endStateRe).len != 0:
    fail("the module lost its marker or contains a capture end-state shape")
  var applied = 0
  let a = patchA(result, code)
  inc applied
  let b = patchB(result)
  inc applied
  let c = patchC(result)
  inc applied
  if a != b or a != c:
    fail(
      "partial injection (A " & $a & ", B " & $b & ", C " & $c &
        "); rebuild from a pristine extract"
    )
  if applied < EXPECTED_PATCHES:
    echo "  [FAIL] Only " & $applied & "/" & $EXPECTED_PATCHES & " patches applied"
    quit(1)

when isMainModule:
  if paramCount() != 1:
    quit("Usage: add_session_page_captures <path_to_index.js>", 1)
  let file = paramStr(1)
  if not fileExists(file):
    quit("  [FAIL] File not found: " & file, 1)
  let input = readFile(file)
  let output = apply(input)
  if output != input:
    writeFile(file, output)
  echo "  [PASS] Session page captures"
