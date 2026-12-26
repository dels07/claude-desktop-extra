# Needs you inbox

Opt-in Community feature: Settings -> Extra -> Community Features -> Code -> **Needs you inbox** (off by default, applies live). A **Needs you** row in the Code tab's sidebar carries a counter and opens a page over the content area: every local Code session that waits for you, stopped with an error, or finished since you last looked, with its last messages and the answer beside it.

Patch: [`add_feature_needs_you.nim`](../patches/community/add_feature_needs_you.nim), on top of the page host in [`add_session_page_captures.nim`](../patches/core/add_session_page_captures.nim). Anchors: [baseline/NEEDS_YOU_ANCHORS.md](../baseline/NEEDS_YOU_ANCHORS.md).

## What is listed

| Section | A session is here when |
|---|---|
| **Waiting for you** | it asks for a permission, has a question, wants a plan approved, shows a prompt that only the app can answer, or its last turn ended by asking you for input |
| **Stopped** | its last turn ended with an error |
| **Finished** | its last turn ended and you have not had it on screen since |
| **Later** | you pressed **Later** on it |

- The counter on the row is the number of sessions in **Waiting for you** and **Stopped**. In those two the longest wait stands first, in **Finished** the newest.
- Archived sessions and sessions that still work are not listed. Scheduled and side sessions are listed when they wait or stop, not when they finish.
- A finished session leaves the list once it was on screen in a window that has the focus. **Mark as read** does the same by hand, also for a stopped session or one that asks for input. A pending request cannot be marked as read.
- **Later** hides a session for one hour. It comes back early when it asks something new.
- Switching the inbox on treats every session that ended before that moment as read. Requests that wait at that moment are listed.

## Answers

| On the page | What happens |
|---|---|
| **Allow once** | allows this one request, never a rule for the future |
| **Deny** | denies the request |
| **Send answer** | answers Claude's questions: one or several choices, or your own text |
| **Reply** | sends your text to the session as your message. It does not answer a pending request |
| **Continue** | for a stopped session: sends "Continue from where you stopped." |
| **Open session** | closes the page and shows the session |

**Allow once** is not offered for every request:

- It follows Anthropic's own rule for the Allow button on desktop notifications. A request that the app wants answered on its card shows **Open session** instead.
- It is limited to `Bash`, `Read`, `Edit`, `Write`, `NotebookEdit`, `Glob`, `Grep`, `WebFetch`, `WebSearch` and connector tools. The app's own servers for artifacts, Cowork and project settings, Computer Use, browser, network-sandbox and plan requests are answered in the session.
- The page shows the complete input of the request. An input over 64 KB is cut, and then only **Deny** and **Open session** are offered. Hidden and direction-changing characters are written out (`\u202e`), so a command cannot look like a different one. When the input is longer than its box, **Allow once** stays inactive until you scrolled to the end.
- There is no "Always allow": upstream applies all of a request's suggestions at once, which can include a change of the permission mode.

While Computer Use controls the screen, only **Deny** is sent, because the click could be its own.

The page reports an answer as sent only after the app has closed the request. If the request was answered elsewhere in the meantime, nothing is sent and the page says so. Buttons under a request stay inactive for 0.4 s after it appears, so a click meant for the previous request does not answer the next one. <kbd>Enter</kbd> in the reply box sends the reply and never approves anything.

## Limits

- Local Code sessions only. SSH and other remote sessions are listed, but are answered in the session itself; Cowork, chat and cloud sessions are not listed.
- The page shows the last 60 transcript entries, reduced to your text, Claude's text and one line per run of tool calls. Thinking and tool results are not shown.
- Linux only.

## Data

`cdb-needs-you-state.json` in the profile's folder (`~/.config/Claude`, mode 0600) keeps session ids and times: when a session was seen, marked as read or put off. It holds no titles, messages or commands, and switching the inbox off deletes it. `logs/claude-patches.log` gets `[cdb-needs-you]` lines with session ids and results, never message or command text.

The page is a local file in its own view, without network access. claude.ai can open and close it, set its size and colors, and gets the number for the counter, but it cannot read the list or answer a request through this page. An answer that comes within 0.4 s after the page was opened or moved is refused, and the page is never transparent, also with a backdrop theme.

## Switch in the config file

```json
{ "needsYouInbox": true }
```

in `~/.config/Claude/claude-desktop-extra.json`. A value in `claude-desktop-extra.jsonc` wins and locks the switch.

## If the row does not appear

- The row exists on the Code tab only, in the main window.
- Read the `[cdb-needs-you]` lines in `logs/claude-patches.log`. `anchor:` lines mean that claude.ai changed its sidebar; `session manager not available` means that the app's session list could not be reached.
