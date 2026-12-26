# @patch-target: app.asar.contents/.vite/build/index.js
# @patch-type: nim
# Jira issue tracker over the main window's content area, behind the Community switch jiraTracker.
# The page host and the captures it uses come from patches/core/add_session_page_captures.nim.
# Anchors: baseline/JIRA_TRACKER_ANCHORS.md.

import std/[json, os, strutils]

const
  ADF_JS = staticRead("../../js/jira_tracker_adf.js")
  CLIENT_JS = staticRead("../../js/jira_tracker_client.js")
  STORE_JS = staticRead("../../js/jira_tracker_store.js")
  PROMPT_JS = staticRead("../../js/jira_tracker_prompt.js")
  SEND_JS = staticRead("../../js/jira_tracker_send.js")
  MAIN_JS = staticRead("../../js/jira_tracker_main.js")
  PAGE_HTML = staticRead("../../js/jira_tracker_page.html")
  PAGE_JS = staticRead("../../js/jira_tracker_page.js")
  PRELOAD_JS = staticRead("../../js/jira_tracker_preload.js")
  WEB_JS = staticRead("../../js/jira_tracker_web_page.js")
  MARKER = "/*__CDB_JIRA_TRACKER__*/"
  HOST_MARKER = "/*__CDB_OVERLAY_HOST__*/"
  STRICT = "\"use strict\";"

proc fail(msg: string) {.noreturn.} =
  echo "  [FAIL] jira tracker: " & msg
  quit(1)

proc slot(main: var string, name, value: string) =
  let quoted = "\"" & name & "\""
  if main.count(quoted) != 1:
    fail("js/jira_tracker_main.js must carry " & quoted & " exactly once")
  main = main.replace(quoted, escapeJson(value))

proc module(): string =
  if (ADF_JS & PAGE_JS).toLowerAscii.contains("</script"):
    fail("the page script must not contain </script")
  var main = MAIN_JS
  slot(main, "__CDB_JIRA_PAGE_HTML__", PAGE_HTML)
  slot(main, "__CDB_JIRA_PAGE_JS__", PAGE_JS)
  slot(main, "__CDB_JIRA_ADF_SRC__", ADF_JS)
  slot(main, "__CDB_JIRA_PRELOAD__", PRELOAD_JS)
  slot(main, "__CDB_JIRA_WEB_SRC__", WEB_JS)
  result = ADF_JS & CLIENT_JS & STORE_JS & PROMPT_JS & SEND_JS & main
  if result.count(MARKER) != 1:
    fail("the module must carry " & MARKER & " exactly once")

proc inject(s: var string, code: string) =
  let n = s.count(MARKER)
  if n == 1 and s.count(code) == 1:
    echo "  [OK] module already present (idempotent)"
    return
  if n != 0:
    fail(
      "a module marker is present but not this build's module; rebuild from a pristine extract"
    )
  if HOST_MARKER in s:
    fail("the page host is already in place and would load after this module; re-audit")
  if s.startsWith(STRICT):
    s = STRICT & code & s[STRICT.len .. ^1]
  else:
    s = code & s
  if s.count(MARKER) != 1 or s.count(code) != 1:
    fail("module not present after injection")
  echo "  [OK] module injected"

proc apply*(input: string): string =
  result = input
  inject(result, module())

when isMainModule:
  if paramCount() != 1:
    quit("Usage: add_feature_jira_tracker <path_to_index.js>", 1)
  let file = paramStr(1)
  if not fileExists(file):
    quit("  [FAIL] File not found: " & file, 1)
  let input = readFile(file)
  let output = apply(input)
  if output != input:
    writeFile(file, output)
  echo "  [PASS] Jira issue tracker"
