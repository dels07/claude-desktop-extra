;/*__CDB_NEEDS_YOU_RULES__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  var PROMPTS = ["pendingRefusalFallbackPrompt", "pendingAutoModeServerFallbackPrompt", "pendingSendToProjectRemoteControlOffer", "pendingLanyardConsent", "pendingViolinBowPrompt", "pendingCwdTrustPrompt"];
  var ALLOW_TOOLS = ["Bash", "Read", "Edit", "Write", "NotebookEdit", "Glob", "Grep", "WebFetch", "WebSearch"];
  var APP_ASK_SOURCES = ["ship_local_put_up", "chat_memory_read", "chat_memory_confirm", "second_row_ask", "refusal_fallback_preference"];
  var WAITING = ["permission", "question", "plan", "app", "reply"];
  // Bidirectional and zero-width characters can make a command read differently from what runs.
  var HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb]|\udb40[\udc00-\udfff]/g;
  var MAX_INPUT = 65536;

  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function text(v, max) { return typeof v === "string" ? v.slice(0, max) : ""; }
  function visible(s) {
    return String(s).replace(HIDDEN, function (c) {
      return c.split("").map(function (u) { return "\\u" + ("000" + u.charCodeAt(0).toString(16)).slice(-4); }).join("");
    });
  }
  // Titles and labels drop those characters instead: emoji carry harmless ones.
  function label(s) { return String(s).replace(HIDDEN, "").trim(); }
  function base(p) { return String(p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || ""; }

  // An ask of the app itself that does not hold the running turn (upstream's exception in its needs_input rule).
  function besideTurn(e) {
    return typeof e.cliToolUseId === "string" && e.cliToolUseId.indexOf("confirm_") === 0 &&
      !(isObj(e.input) && isObj(e.input.metadata) && APP_ASK_SOURCES.indexOf(e.input.metadata.source) >= 0);
  }
  function pendingOf(list, running) {
    return (Array.isArray(list) ? list : []).filter(function (e) { return isObj(e) && typeof e.requestId === "string" && !(running && besideTurn(e)); });
  }
  function askKind(e) { return e.toolName === "AskUserQuestion" ? "question" : e.toolName === "ExitPlanMode" ? "plan" : "permission"; }

  function slim(s) {
    var running = s.isRunning === true || s.turnRunning === true;
    return {
      id: s.sessionId, title: text(s.title, 200), project: base(s.originCwd || s.cwd), archived: s.isArchived === true, running: running,
      busy: running || s.starting === true || s.cliBootPending === true || s.hasBackgroundWork === true || s.wakesSoon === true,
      error: s.error ? text(String(s.error), 300) : "", errorAt: Number(s.errorAt) || 0,
      edge: Number(s.lastTurnEdgeAt) || Number(s.lastActivityAt) || 0, started: s.neverStarted !== true && (Number(s.lastTurnEdgeAt) > 0 || Number(s.lastActivityAt) > 0),
      asks: !!s.standingAsk || (isObj(s.postTurnSummary) && (s.postTurnSummary.status_category === "blocked" || s.postTurnSummary.status_category === "need_input")),
      note: isObj(s.postTurnSummary) ? text(s.postTurnSummary.needs_action || s.postTurnSummary.status_detail, 200) : "",
      remote: !!(s.sshConfig || s.remoteTarget || s.wslConfig || s.isCloudRun),
      auto: !!s.scheduledTaskId || !!(isObj(s.spawnedFrom) && s.spawnedFrom.sideSession) || s.agentDispatched === true,
      prompt: PROMPTS.some(function (k) { return !!s[k]; }),
      pending: pendingOf(s.pendingToolPermissions, running).map(function (e) { return { requestId: e.requestId, tool: text(e.toolName, 120), kind: askKind(e) }; })
    };
  }

  var REASONS = { question: "Has a question", plan: "Plan to approve", app: "Needs an answer in the app", reply: "Waits for your reply", stopped: "Stopped with an error", finished: "Finished" };
  function toolLabel(tool) {
    var m = /^mcp__(.+?)__(.+)$/.exec(tool);
    return m ? m[2].replace(/_/g, " ") + " (" + m[1].replace(/_/g, " ") + ")" : tool;
  }

  // marks: { since, read, seen, later: { until, key } } for this session; asked: requestId -> time it was first seen.
  function itemOf(rec, marks, asked, now) {
    if (!rec || rec.archived) return null;
    var kind = "", key = "", at = rec.edge, first = rec.pending[0];
    if (first) { kind = first.kind; key = "ask:" + first.requestId; at = asked[first.requestId] || rec.edge; }
    else if (rec.prompt) { kind = "app"; key = "app:" + rec.edge; }
    else if (rec.running || !rec.started) return null;
    else {
      if (rec.error) { kind = "stopped"; at = rec.errorAt || rec.edge; }
      else if (rec.busy) return null;
      else kind = rec.asks ? "reply" : "finished";
      key = kind + ":" + at;
      if (at <= Math.max(marks.since || 0, marks.read || 0)) return null;
      if (kind === "finished" && (rec.auto || at <= (marks.seen || 0))) return null;
    }
    var later = marks.later && marks.later.until > now && marks.later.key === key ? marks.later.until : 0;
    return {
      id: rec.id, kind: kind, section: WAITING.indexOf(kind) >= 0 ? "waiting" : kind, key: key, at: at, later: later,
      title: label(rec.title) || "Untitled session", project: label(rec.project), remote: rec.remote, count: rec.pending.length,
      reason: kind === "permission" ? "Asks to use " + label(toolLabel(first.tool)) : REASONS[kind]
    };
  }

  // Upstream's rule for the Allow button on its own notification, plus our tool list. cardOnly must be a proven false.
  function allowRule(e, cardOnly) {
    if (cardOnly !== false || !isObj(e) || typeof e.toolName !== "string") return false;
    if (e.noAllowOnNotification === true || e.requiresUserInteraction === true || e.defaultToNo === true || e.onlyOnCard === true) return false;
    var mcp = e.toolName.indexOf("mcp__") === 0;
    if (mcp && e.reasonFromApp !== true && e.decisionReason) return false;
    return mcp || ALLOW_TOOLS.indexOf(e.toolName) >= 0;
  }
  function questionRule(e, cardOnly) {
    var qs = isObj(e) && isObj(e.input) ? e.input.questions : null;
    if (cardOnly !== false || e.onlyOnCard === true || !Array.isArray(qs) || !qs.length || qs.length > 8) return false;
    if (isObj(e.input.metadata) && e.input.metadata.source) return false;
    var seen = {};
    return qs.every(function (q) {
      if (!isObj(q) || typeof q.question !== "string" || !q.question || q.question.length > 4000 || seen["q:" + q.question]) return false;
      seen["q:" + q.question] = true;
      return Array.isArray(q.options) && q.options.length <= 20 && q.options.every(function (o) { return isObj(o) && typeof o.label === "string" && o.label !== ""; });
    });
  }

  function fieldsOf(input) {
    var out = [], left = MAX_INPUT, cut = false;
    if (!isObj(input)) return { fields: [], cut: input !== undefined && input !== null };
    Object.keys(input).forEach(function (k) {
      var v = input[k], s;
      try { s = typeof v === "string" ? v : JSON.stringify(v, null, 2); } catch (e) { cut = true; return; }
      if (s === undefined) return;
      s = visible(s);
      if (s.length + k.length > left) { cut = true; s = s.slice(0, Math.max(0, left - k.length)); }
      left = Math.max(0, left - s.length - k.length);
      if (s || !cut) out.push({ name: visible(k).slice(0, 200), text: s });
    });
    return { fields: out, cut: cut };
  }

  // What the page shows for the oldest pending request. canAnswer false means: Open session.
  function askView(e, cardOnly, remote) {
    var kind = askKind(e), out = { requestId: e.requestId, kind: kind, tool: label(toolLabel(text(e.toolName, 120))), canAnswer: false, canDeny: false };
    if (kind === "plan") { out.plan = visible(text(isObj(e.input) ? e.input.plan : "", MAX_INPUT)); return out; }
    if (kind === "question") {
      var qs = isObj(e.input) && Array.isArray(e.input.questions) ? e.input.questions.filter(isObj).slice(0, 8) : [];
      out.questions = qs.map(function (q) {
        return { question: visible(text(q.question, 4000)), header: label(text(q.header, 80)), multi: q.multiSelect === true,
          options: (Array.isArray(q.options) ? q.options : []).filter(isObj).slice(0, 20).map(function (o) { return { label: label(text(o.label, 500)), help: visible(text(o.description, 2000)) }; }) };
      });
      out.canAnswer = !remote && questionRule(e, cardOnly);
      return out;
    }
    var shown = fieldsOf(e.input);
    out.fields = shown.fields; out.cut = shown.cut;
    out.reason = visible(text(e.decisionReason, 1000));
    out.title = label(text(e.title, 300));
    if (typeof e.blockedPath === "string" && e.blockedPath) out.fields.push({ name: "blocked path", text: visible(e.blockedPath.slice(0, 4096)) });
    out.canDeny = !remote;
    out.canAnswer = !remote && !shown.cut && allowRule(e, cardOnly);
    return out;
  }

  globalThis.__cdbNeedsYouRules = { slim: slim, itemOf: itemOf, pendingOf: pendingOf, askKind: askKind, allowRule: allowRule, questionRule: questionRule, askView: askView, visible: visible, label: label, isWaiting: function (k) { return WAITING.indexOf(k) >= 0; } };
})();
