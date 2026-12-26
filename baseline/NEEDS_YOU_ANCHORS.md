# Needs you inbox anchors (upstream 20.3155.1)

`patches/community/add_feature_needs_you.nim`, `patches/core/add_session_page_captures.nim` and `js/overlay_page_*.js` and `js/needs_you_*.js` depend on the facts below. Minified names and chunk names apply to 20.3155.1. The build fails when one of the names in the patch's `USED` list is gone; everything else on this page needs a look after an upstream update.

## Build-time anchors

| Patch | Anchor |
|---|---|
| `add_session_page_captures` | the export keys `getClaudeCodeSessionManager:()=>` and `onNativeViewAttached:()=>` (each once) with the function they name; history of the shapes in [JIRA_TRACKER_ANCHORS.md](JIRA_TRACKER_ANCHORS.md) |
| `add_feature_needs_you` | no code anchor: one module after `"use strict";`, plus the presence of every name in `USED` |

Order: the orchestrator applies patches by basename and each module goes to the front, so `add_session_page_captures` (page host) must sort after every `add_feature_*` patch that uses it. Both consumer patches stop the build when the host is already in place.

## Session manager calls

| Call | Relied on for |
|---|---|
| `getAllSessions()` | the list; items carry `sessionId, title, isRunning, isArchived, error, errorAt, lastTurnEdgeAt, lastActivityAt, pendingToolPermissions, standingAsk, postTurnSummary, scheduledTaskId, spawnedFrom, sshConfig` |
| `on("event", fn)` | `session_updated`, `tool_permission_request`, `tool_permission_resolved`, `message`, `archived`, `unarchived`, `deleted` |
| `permissionBroker.getPendingRequestsForSession(id)` | the requests at the moment of the answer; `undefined` when none waits |
| `permissionBroker.allowedOnlyOnCard(requestId)` | no **Allow once** when it is not exactly `false` |
| `respondToToolPermission(requestId, "once" \| "deny", input)` | the answer. A fourth argument `"card"` would claim that upstream's own card was used: never pass it |
| `sendMessage(id, text, undefined, {initiator:"user"})` | reply and **Continue**; answers `{delivered, queued?}` |
| `holdsSendsAfterError(id)` | no reply when it is not exactly `false` |
| `getTranscriptTail(id, n)` | `{messages, hasMore}` |
| `getSessionRoute(id)` | **Open session** (`/epitaxy/<id>`) |

## Rules copied from upstream

| Rule | Where to look | Our copy |
|---|---|---|
| A session waits when a request is pending, except an app question beside a running turn: `cliToolUseId` starts with `"confirm_"` and `input.metadata.source` is not one of `ship_local_put_up`, `chat_memory_read`, `chat_memory_confirm`, `second_row_ask`, `refusal_fallback_preference` | grep `needs_input` and `"confirm_"` | `itemOf` and `pendingOf`, `pendingOf` in `js/needs_you_rules.js` |
| Which requests get an Allow button on a notification: not `allowedOnlyOnCard`, `noAllowOnNotification`, `requiresUserInteraction`, nor a connector tool with a `decisionReason` that is not from the app | grep `noAllowOnNotification` | `allowRule` in `js/needs_you_rules.js` |
| The tools that function takes the button from by name (`q7r` in 20.3155.1): every `mcp__claude-artifacts__*` tool, eight `mcp__cowork__*` tools and `mcp__session_info__update_project_settings`. We refuse the three servers whole | grep `wants to permanently delete files in one of your folders` | `APP_SERVERS` in `js/needs_you_rules.js` |
| While Computer Use holds the screen, a button press other than Deny is ignored | grep `computer use is controlling the screen` | `screenHeld` in `js/needs_you_main.js`, on `globalThis.__cdbCuLock` |
| The turn asked for input: `postTurnSummary.status_category` is `blocked` or `need_input`, or `standingAsk` is set | grep `status_category` | `itemOf` in `js/needs_you_rules.js` |
| Prompts that only the app answers: `pendingRefusalFallbackPrompt`, `pendingAutoModeServerFallbackPrompt`, `pendingSendToProjectRemoteControlOffer`, `pendingLanyardConsent`, `pendingViolinBowPrompt`, `pendingCwdTrustPrompt` | `` grep -aoh 'pending[A-Z][A-Za-z]*\(Prompt\|Consent\|Offer\)' tmp/app.asar.contents/.vite/build/index*.js \| sort -u `` | the `app` kind in `js/needs_you_rules.js` |

A new entry in one of these lists is a session that waits unseen, or an Allow button that upstream would not show, on a green build. Read the upstream function again after an update.

Measured on 20.3155.1 with a local model (2026-12-27): Allow once, Deny, one and several questions with choices and typed text, two requests in a row, an unknown request id (ignored without an error), a reply while the turn runs, after an API error and after a restart. An answer that allows "always" applies every suggestion of the request, `setMode: acceptEdits` included; that is why the inbox does not offer it.

## Run-time anchors (remote claude.ai code, no build sees them)

- Code tab: the `frameMode` prop on the fiber of `[data-testid="sidebar"]`, else `aside[data-code-list]`, else the route (`/epitaxy`, `/code`).
- Place of the row: after `[data-cdb-sessions-row]`, else `[data-nav-item="search"]` or `[data-action="search"]` in the sidebar, else the row with the label "Search" or "New".
- Row to clone: the first of "Artifacts", "Scheduled", "Customize", "Plugins", "Projects", "Search", "New".
- Session on screen (for "seen"): the main view's path `/epitaxy/<id>` or `/code/<id>`.
- Page host: `.dframe-content-inner` is hidden while the page is open; sidebar edge and theme variables as in [JIRA_TRACKER_ANCHORS.md](JIRA_TRACKER_ANCHORS.md).

## Warning keys (`logs/claude-patches.log`)

| Line | Meaning |
|---|---|
| `[cdb-needs-you] page host missing` | the core patch did not load first |
| `[cdb-needs-you] session manager not available` | `getClaudeCodeSessionManager` gave nothing for two minutes |
| `[cdb-needs-you] session list not read (…)` | `getAllSessions` failed |
| `[cdb-needs-you] answer <id> <choice>: …` | result of an answer; "not confirmed" means that no `tool_permission_resolved` came within 3 s |
| `[cdb-needs-you] anchor:sidebar` / `anchor:content` | no row to stand next to / no sidebar edge |
| `[cdb-needs-you] row:error` | the row script failed |

## Check after an update

```bash
node scripts/tests/community/test-needs-you.mjs
node scripts/tests/community/test-needs-you-ipc.mjs
node scripts/tests/community/test-needs-you-dom.mjs
node scripts/tests/core/test-session-page-captures.mjs
```

Then, in a real install: switch the inbox on, let a session ask for a Bash permission, and answer it from the page.
