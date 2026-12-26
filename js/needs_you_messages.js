;/*__CDB_NEEDS_YOU_MESSAGES__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  var MAX_TEXT = 20000;
  var KINDS = { Edit: "edit", Write: "edit", MultiEdit: "edit", NotebookEdit: "edit", Bash: "run", Read: "read", Grep: "search", Glob: "search", WebSearch: "search", WebFetch: "page", Task: "agent", Agent: "agent", AskUserQuestion: "ask", ExitPlanMode: "plan" };
  var WORDS = {
    edit: ["edited %n file", "s"], run: ["ran %n command", "s"], read: ["read %n file", "s"], search: ["searched %n time", "s"], page: ["opened %n page", "s"],
    agent: ["started %n agent", "s"], ask: ["asked you %n time", "s"], plan: ["proposed %n plan", "s"], other: ["used %n other tool", "s"], denied: ["%n request denied", ""]
  };
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

  function summary(tools) {
    var seen = Object.create(null), order = [];
    tools.forEach(function (t, i) {
      var k = t.denied ? "denied" : (Object.prototype.hasOwnProperty.call(KINDS, t.name) ? KINDS[t.name] : "other"), input = isObj(t.input) ? t.input : {}, file = input.file_path || input.notebook_path;
      if (!seen[k]) { seen[k] = Object.create(null); order.push(k); }
      seen[k][(k === "edit" || k === "read") && typeof file === "string" ? "f" + file : "i" + i] = true;
    });
    var s = order.map(function (k) { var n = Object.keys(seen[k]).length; return WORDS[k][0].replace("%n", n) + (n === 1 ? "" : WORDS[k][1]); }).join(", ");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function userText(raw) {
    var cmd = /<command-name>\s*([^<]{1,200})<\/command-name>/.exec(raw);
    if (cmd) {
      var args = /<command-args>([\s\S]*?)<\/command-args>/.exec(raw);
      return (cmd[1].trim() + " " + (args ? args[1].trim() : "")).trim();
    }
    if (/^\s*<(?:local-command-|task-notification|bash-)/.test(raw)) return "";
    return raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  }
  function cutText(s) { return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + "\n…" : s; }

  // tool_use id -> was it denied; a call without a result has not run.
  function resultsOf(list) {
    var out = Object.create(null);
    list.forEach(function (m) {
      if (!isObj(m) || m.type !== "user" || !isObj(m.message) || !Array.isArray(m.message.content)) return;
      m.message.content.forEach(function (b) {
        if (!isObj(b) || b.type !== "tool_result") return;
        var c = Array.isArray(b.content) ? isObj(b.content[0]) && b.content[0].text : b.content;
        out[b.tool_use_id] = b.is_error === true && /^The user doesn't want to /.test(String(c || ""));
      });
    });
    return out;
  }
  // Raw transcript entries to what the pane shows: your text, Claude's text, and one line per run of tool calls.
  function reduce(messages, clean) {
    var list = Array.isArray(messages) ? messages : [], results = resultsOf(list), out = [], tools = [];
    function endRun() { if (tools.length) { out.push({ role: "tools", text: summary(tools) }); tools = []; } }
    function say(role, s) { s = clean(cutText(s)); if (s.trim()) { endRun(); out.push({ role: role, text: s }); } }
    list.forEach(function (m) {
      if (!isObj(m) || !isObj(m.message) || m.parent_tool_use_id || m.isSidechain === true || m.isMeta === true || m.isCompactSummary === true) return;
      var c = m.message.content, blocks = typeof c === "string" ? [{ type: "text", text: c }] : Array.isArray(c) ? c.filter(isObj) : [];
      if (m.type === "assistant") blocks.forEach(function (b) {
        if (b.type === "text" && typeof b.text === "string") say("claude", b.text);
        else if (b.type === "tool_use" && b.id in results) tools.push({ name: String(b.name || ""), input: b.input, denied: results[b.id] });
      });
      else if (m.type === "user" && !(isObj(m.origin) && m.origin.kind && m.origin.kind !== "human")) {
        var said = blocks.filter(function (b) { return b.type === "text" && typeof b.text === "string"; }).map(function (b) { return b.text; }).join("\n");
        if (/^\[Request interrupted by user/.test(said)) { endRun(); out.push({ role: "tools", text: "Interrupted" }); return; }
        say("you", userText(said));
      }
    });
    endRun();
    return out;
  }
  globalThis.__cdbNeedsYouMessages = { reduce: reduce };
})();
