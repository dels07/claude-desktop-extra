# @patch-target: app.asar.contents/.vite/build/index.js
# @patch-type: nim
# Needs you inbox over the main window's content area, behind the Community switch needsYouInbox.
# The page host and the session-manager capture come from patches/core/add_session_page_captures.nim.
# Anchors and the upstream methods it calls: baseline/NEEDS_YOU_ANCHORS.md.

import std/[json, os, strutils]

const
  RULES_JS = staticRead("../../js/needs_you_rules.js")
  STORE_JS = staticRead("../../js/needs_you_store.js")
  MESSAGES_JS = staticRead("../../js/needs_you_messages.js")
  ANSWER_JS = staticRead("../../js/needs_you_answer.js")
  MAIN_JS = staticRead("../../js/needs_you_main.js")
  PAGE_HTML = staticRead("../../js/needs_you_page.html")
  PAGE_JS = staticRead("../../js/needs_you_page.js")
  PRELOAD_JS = staticRead("../../js/needs_you_preload.js")
  WEB_JS = staticRead("../../js/needs_you_web_page.js")
  MARKER = "/*__CDB_NEEDS_YOU__*/"
  HOST_MARKER = "/*__CDB_OVERLAY_HOST__*/"
  STRICT = "\"use strict\";"
  # Upstream text the module relies on by name; a rename must fail the build, not the inbox.
  USED = [
    "getAllSessions(", "getTranscriptTail(", "respondToToolPermission(",
    "getPendingRequestsForSession(", "allowedOnlyOnCard(", "holdsSendsAfterError(",
    "getSessionRoute(", "async sendMessage(", "type:\"tool_permission_resolved\"",
    "tool_permission_request", "type:\"session_updated\"", "pendingToolPermissions",
    "noAllowOnNotification", "requiresUserInteraction", "reasonFromApp", "defaultToNo",
    "lastTurnEdgeAt", "standingAsk", "status_category", "\"confirm_\"",
    "pendingRefusalFallbackPrompt", "pendingAutoModeServerFallbackPrompt",
    "pendingSendToProjectRemoteControlOffer", "pendingLanyardConsent",
    "pendingViolinBowPrompt", "pendingCwdTrustPrompt"
  ]

proc fail(msg: string) {.noreturn.} =
  echo "  [FAIL] needs you: " & msg
  quit(1)

proc slot(main: var string, name, value: string) =
  let quoted = "\"" & name & "\""
  if main.count(quoted) != 1:
    fail("js/needs_you_main.js must carry " & quoted & " exactly once")
  main = main.replace(quoted, escapeJson(value))

proc module(): string =
  if PAGE_JS.toLowerAscii.contains("</script"):
    fail("the page script must not contain </script")
  var main = MAIN_JS
  slot(main, "__CDB_NEEDS_YOU_PAGE_HTML__", PAGE_HTML)
  slot(main, "__CDB_NEEDS_YOU_PAGE_JS__", PAGE_JS)
  slot(main, "__CDB_NEEDS_YOU_PRELOAD__", PRELOAD_JS)
  slot(main, "__CDB_NEEDS_YOU_WEB_SRC__", WEB_JS)
  result = RULES_JS & STORE_JS & MESSAGES_JS & ANSWER_JS & main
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
  for name in USED:
    if name notin s:
      fail("upstream no longer has " & name & "; re-audit baseline/NEEDS_YOU_ANCHORS.md")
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
    quit("Usage: add_feature_needs_you <path_to_index.js>", 1)
  let file = paramStr(1)
  if not fileExists(file):
    quit("  [FAIL] File not found: " & file, 1)
  let input = readFile(file)
  let output = apply(input)
  if output != input:
    writeFile(file, output)
  echo "  [PASS] Needs you inbox"
