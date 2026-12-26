(function () {
  "use strict";
  var api = window.cdbNeedsYou;
  if (!api) return;
  var GUARD_MS = 400;
  var SECTIONS = [["waiting", "Waiting for you"], ["stopped", "Stopped"], ["finished", "Finished"]];
  var ICONS = {
    permission: "M10 3l6 2.5v4c0 3.6-2.5 6.2-6 7.5-3.5-1.300-6-3.900-6-7.500v-4zM10 7v3.500M10 13v.01", question: "M7.500 7.500a2.500 2.500 0 1 1 3.500 2.300c-.700.300-1 .800-1 1.700M10 14.500v.01",
    plan: "M5 4h10v12H5zM7.500 7.500h5M7.500 10h5M7.500 12.500h3", app: "M4 4.500h12v11H4zM4 8h12", reply: "M4 5h12v8H9l-3 3v-3H4z", stopped: "M10 3.500l7 12.500H3zM10 8.500v3M10 13.700v.01", finished: "M4.500 10.500l3.500 3.500 7.500-8"
  };
  var items = [], loaded = false, current = null, selected = "", token = 0, askId = "", askAt = 0, askReq = "", mine = "", busy = false, drafts = Object.create(null);

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined && text !== null) n.textContent = text; return n; }
  function button(label, fn, primary) { var b = el("button", primary ? "btn primary" : "btn", label); b.type = "button"; b.addEventListener("click", fn); return b; }
  function icon(d) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 20 20"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.appendChild(p);
    return s;
  }
  function age(at) {
    var m = Math.max(0, Math.round((Date.now() - at) / 60000));
    return !at ? "" : m < 1 ? "now" : m < 60 ? m + "m" : m < 1440 ? Math.floor(m / 60) + "h" : Math.floor(m / 1440) + "d";
  }
  function until(at) { return "back in " + Math.max(1, Math.ceil((at - Date.now()) / 60000)) + "m"; }
  function tone(kind) { return kind === "stopped" ? "bad" : kind === "finished" ? "ok" : "wait"; }
  function call(fn) { return Promise.resolve().then(fn).then(function (r) { return r || { ok: false, error: "No answer from the app." }; }, function () { return { ok: false, error: "The app did not answer." }; }); }

  function row(it) {
    var b = el("button", "row"), tile = el("span", "tile " + tone(it.kind)), text = el("span", "text"), l1 = el("span", "line"), l2 = el("span", "line sub"), why = el("span", "cut");
    b.type = "button"; b.setAttribute("data-id", it.id);
    if (it.id === selected) b.setAttribute("aria-current", "true");
    tile.appendChild(icon(ICONS[it.kind] || ICONS.app));
    l1.appendChild(el("span", "cut name", it.title)); l1.appendChild(el("span", "sub", it.later ? until(it.later) : age(it.at)));
    why.appendChild(el("span", tone(it.kind), it.reason + (it.count > 1 ? " and " + (it.count - 1) + " more" : "")));
    if (it.project) why.appendChild(document.createTextNode(" · " + it.project));
    if (it.remote) why.appendChild(document.createTextNode(" · remote"));
    l2.appendChild(why); text.appendChild(l1); text.appendChild(l2); b.appendChild(tile); b.appendChild(text);
    b.addEventListener("click", function () { select(it.id); });
    return b;
  }
  function renderList() {
    var box = $("list"), top = box.scrollTop, focus = document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute("data-id") : null;
    box.textContent = "";
    var shown = items.filter(function (i) { return !i.later; }), later = items.filter(function (i) { return i.later; });
    SECTIONS.concat([["later", "Later"]]).forEach(function (s) {
      var list = s[0] === "later" ? later : shown.filter(function (i) { return i.section === s[0]; });
      if (!list.length) return;
      var sec = el("section"); sec.appendChild(el("h2", "", s[1]));
      list.forEach(function (i) { sec.appendChild(row(i)); });
      box.appendChild(sec);
    });
    var wait = shown.filter(function (i) { return i.section !== "finished"; }).length;
    $("summary").textContent = !loaded ? "" : wait === 1 ? "1 session waits for you" : wait + " sessions wait for you";
    if (!items.length) {
      var e = el("div", "empty"); e.appendChild(el("strong", "", loaded ? "Nothing needs you" : "Loading sessions"));
      if (loaded) e.appendChild(document.createTextNode("Sessions appear here when they wait for you, stop or finish."));
      box.appendChild(e);
    }
    box.scrollTop = top;
    if (focus) Array.prototype.forEach.call(box.querySelectorAll(".row"), function (r) { if (r.getAttribute("data-id") === focus) r.focus({ preventScroll: true }); });
    if (!selected) blank();
  }
  function blank() {
    ["head", "talk", "foot"].forEach(function (i) { $(i).hidden = true; });
    $("none").hidden = false;
    $("none").textContent = items.length ? "Select a session to read its last messages and answer it." : "";
  }

  function inline(box, text) {
    var re = /(`+)([\s\S]+?)\1(?!`)|\*\*(\S(?:[^*]*\S)?)\*\*|\[([^\]\n]{1,300})\]\((https:\/\/[^\s()<>]{1,2000})\)|(https:\/\/[^\s<>()\]"'`]{1,2000})/g, last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) box.appendChild(document.createTextNode(text.slice(last, m.index)));
      if (m[1]) box.appendChild(el("code", "", m[2]));
      else if (m[3]) box.appendChild(el("strong", "", m[3]));
      else link(box, m[4] || m[6], m[5] || m[6]);
      last = re.lastIndex;
    }
    if (last < text.length) box.appendChild(document.createTextNode(text.slice(last)));
  }
  function link(box, label, href) {
    var u; try { u = new URL(href); } catch (e) { box.appendChild(document.createTextNode(label)); return; }
    var a = el("a", "", label); a.href = u.href; a.title = u.href;
    a.addEventListener("click", function (ev) { ev.preventDefault(); call(function () { return api.openExternal(u.href); }); });
    box.appendChild(a);
    if (label !== href && label !== u.href) box.appendChild(document.createTextNode(" (" + u.host + ")"));
  }
  function markdown(box, text) {
    var lines = String(text).split("\n"), para = [], list = null;
    function flush() { if (para.length) { inline(box.appendChild(el("p")), para.join("\n")); para = []; } }
    for (var i = 0; i < lines.length; i++) {
      var fence = /^\s*(`{3,}|~{3,})/.exec(lines[i]), item = /^\s*(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/.exec(lines[i]), head = /^\s*#{1,6}\s+(.*)$/.exec(lines[i]);
      if (fence) {
        flush(); list = null;
        var code = [];
        while (++i < lines.length && lines[i].trim().indexOf(fence[1]) !== 0) code.push(lines[i]);
        box.appendChild(el("pre")).appendChild(el("code", "", code.join("\n")));
      } else if (item) {
        flush();
        var tag = item[1] ? "UL" : "OL";
        if (!list || list.tagName !== tag) { list = box.appendChild(el(tag)); if (item[2]) list.setAttribute("start", item[2]); }
        inline(list.appendChild(el("li")), item[3]);
      } else if (head) { flush(); list = null; inline(box.appendChild(el("p")).appendChild(el("strong")), head[1]); }
      else if (!lines[i].trim()) { flush(); list = null; }
      else if (list && /^\s+/.test(lines[i])) { list.lastChild.appendChild(document.createTextNode("\n")); inline(list.lastChild, lines[i].trim()); }
      else { list = null; para.push(lines[i]); }
    }
    flush();
  }

  function renderTalk(d, fresh) {
    var box = $("talk"), end = fresh || box.scrollHeight - box.scrollTop - box.clientHeight < 40, top = box.scrollTop, col = el("div", "col");
    if (d.hasMore) { var m = el("p", "note"); m.appendChild(button("Open session to read more", openSession)); col.appendChild(m); }
    if (!d.messages) col.appendChild(el("p", "note", "The messages of this session cannot be read here."));
    else if (!d.messages.length) col.appendChild(el("p", "note", "No messages yet."));
    (d.messages || []).forEach(function (m) {
      var n = el("div", "msg " + (m.role === "you" ? "you" : m.role === "tools" ? "tools" : "claude"));
      if (m.role === "claude") markdown(n, m.text); else n.textContent = m.text;
      col.appendChild(n);
    });
    box.textContent = ""; box.appendChild(col);
    box.scrollTop = end ? box.scrollHeight : top;
  }
  function field(name, text) { var f = el("div", "field"); f.appendChild(el("span", "", name)); var p = el("pre", "", text);
    p.tabIndex = 0; p.setAttribute("aria-label", name);
    p.addEventListener("scroll", function () { guard($("ask")); });
    f.appendChild(p); return f;
  }
  // A box or the card can scroll and hide a part of the request, so Allow waits until the end of every field was on screen.
  function unread() {
    var f = $("foot").getBoundingClientRect(), left = document.querySelectorAll("#ask .field pre:not([data-read])");
    return Array.prototype.filter.call(left, function (p) {
      var b = p.getBoundingClientRect().bottom, seen = p.scrollTop + p.clientHeight >= p.scrollHeight - 4 && b >= f.top && b <= f.bottom + 4;
      if (seen) p.setAttribute("data-read", "");
      return !seen;
    }).length > 0;
  }
  function guard(box) {
    var bs = box.querySelectorAll("button[data-answer]"), hint = box.querySelector("[data-unread]");
    function set() { var early = Date.now() - askAt < GUARD_MS, more = !!hint && (early || unread()); if (hint) hint.hidden = early || !more; Array.prototype.forEach.call(bs, function (b) { b.disabled = busy || early || (more && b.hasAttribute("data-allow")); }); return early; }
    if (set()) setTimeout(set, GUARD_MS - (Date.now() - askAt) + 10);
  }
  function answerButton(label, fn, primary) { var b = button(label, function () { if (!busy && Date.now() - askAt >= GUARD_MS) fn(); }, primary); b.setAttribute("data-answer", ""); return b; }

  function questionForm(card, a, d) {
    a.questions.forEach(function (q, i) {
      var f = el("fieldset"); f.appendChild(el("legend", "", q.question)); f.setAttribute("data-q", i);
      q.options.forEach(function (o, j) {
        var l = el("label", "opt"), input = el("input"), t = el("span");
        input.type = q.multi ? "checkbox" : "radio"; input.name = "q" + i; input.value = String(j); input.disabled = !a.canAnswer;
        if (!q.multi) input.addEventListener("change", function () { var x = f.querySelector(".other"); if (x) x.value = ""; });
        t.appendChild(el("b", "", o.label)); if (o.help) t.appendChild(el("div", "note", o.help));
        l.appendChild(input); l.appendChild(t); f.appendChild(l);
      });
      if (a.canAnswer) {
        var x = el("input", "other"); x.type = "text"; x.placeholder = "Type another answer"; x.setAttribute("aria-label", "Another answer to: " + q.question);
        if (!q.multi) x.addEventListener("input", function () { if (x.value) Array.prototype.forEach.call(f.querySelectorAll("input[type=radio]"), function (r) { r.checked = false; }); });
        f.appendChild(x);
      }
      card.appendChild(f);
    });
    if (a.canAnswer) return answerButton("Send answer", function () {
      var picks = a.questions.map(function (q, i) {
        var f = card.querySelector('[data-q="' + i + '"]');
        return { options: Array.prototype.map.call(f.querySelectorAll("input:checked"), function (n) { return Number(n.value); }), text: f.querySelector(".other").value };
      });
      if (picks.some(function (p) { return !p.options.length && !p.text.trim(); })) { say("Answer every question first.", "bad"); return; }
      act(function () { return api.answer(d.id, a.requestId, picks); }, "Answer sent", a.requestId);
    }, true);
    return null;
  }
  function renderAsk(d) {
    var box = $("ask"), a = d.ask, now = a ? a.requestId : "", id = a ? now : d.item ? d.item.key : "";
    if (askReq && now !== askReq && askReq !== mine) {
      if (now) { settled(box, d, now); return; }
      say("This request was answered or withdrawn elsewhere.");
    }
    askReq = now;
    if (id === askId && box.firstChild && box.getAttribute("data-shape") === shape(d)) { waits(box, d); guard(box); return; }
    if (id !== askId) { askAt = Date.now(); $("foot").scrollTop = 0; }
    askId = id;
    box.setAttribute("data-shape", shape(d));
    box.textContent = "";
    if (!a && !(d.item && ["app", "stopped"].indexOf(d.item.kind) >= 0)) return;
    var card = el("div", "card"), acts = el("div", "acts"), send = null;
    if (!a) {
      card.appendChild(el("div", "ask", d.item.kind === "app" ? "The app asks something in this session." : "This session stopped with an error."));
      if (d.item.kind === "stopped") card.appendChild(field("Error", d.error));
      if (d.canResume) acts.appendChild(answerButton("Continue", function () { act(function () { return api.resume(d.id); }, "Asked to continue"); }, true));
      else acts.appendChild(button("Open session", openSession, true));
    } else if (a.kind === "permission") {
      card.appendChild(el("div", "ask", a.title || "Claude asks to use " + a.tool));
      if (a.title || a.name !== a.tool) card.appendChild(el("div", "note", "Tool: " + a.name));
      a.fields.forEach(function (f) { card.appendChild(field(f.name, f.text)); });
      if (a.reason) card.appendChild(el("div", "note", a.reason));
      if (a.cut) card.appendChild(el("div", "note bad", "The request is too long to show in full here."));
      if (!a.canAnswer) card.appendChild(el("div", "note", "This request can only be allowed in the session."));
      if (a.canDeny) acts.appendChild(answerButton("Deny", function () { act(function () { return api.deny(d.id, a.requestId); }, "Answer sent", a.requestId); }));
      if (a.canAnswer) {
        var hint = el("div", "note", "Scroll to the end of the request to allow it."); hint.setAttribute("data-unread", ""); card.appendChild(hint);
        var allow = answerButton("Allow once", function () { if (unread()) { guard(box); return; } act(function () { return api.allow(d.id, a.requestId); }, "Answer sent", a.requestId); }, true);
        allow.setAttribute("data-allow", ""); acts.appendChild(allow);
      }
      else acts.appendChild(button("Open session", openSession, true));
    } else if (a.kind === "plan") {
      card.appendChild(el("div", "ask", "Claude has a plan ready."));
      if (a.plan) { var p = el("div", "msg"); markdown(p, a.plan); card.appendChild(p); }
      acts.appendChild(button("Open session to answer", openSession, true));
    } else {
      send = questionForm(card, a, d);
      if (!send) card.appendChild(el("div", "note", "This question can only be answered in the session."));
      acts.appendChild(send || button("Open session", openSession, true));
    }
    var more = el("div", "note"); more.setAttribute("data-more", ""); card.appendChild(more);
    card.appendChild(acts); box.appendChild(card);
    waits(box, d);
    guard(box);
  }
  // The request on screen went away without an answer from here: the next one must not slide under the pointer.
  function settled(box, d, now) {
    if (askId === "settled:" + now) return;
    askId = "settled:" + now;
    var card = el("div", "card"), acts = el("div", "acts");
    card.appendChild(el("div", "ask", "This request was answered or withdrawn elsewhere."));
    acts.appendChild(button("Show next request", function () { askReq = ""; renderAsk(current || d); }, true));
    card.appendChild(acts); box.textContent = ""; box.appendChild(card);
  }
  // Not part of the shape: a second request must not wipe a half-filled answer.
  function waits(box, d) {
    var n = box.querySelector("[data-more]");
    if (n) { n.hidden = !d.more; n.textContent = !d.more ? "" : d.more === 1 ? "1 more request waits after this one." : d.more + " more requests wait after this one."; }
  }
  $("foot").addEventListener("scroll", function () { guard($("ask")); });
  window.addEventListener("resize", function () { guard($("ask")); });
  function shape(d) { return JSON.stringify([d.ask, d.canResume, d.error, d.item && d.item.kind]); }
  function renderHead(d) {
    var box = $("head"), where = el("div", "where"), it = d.item;
    box.textContent = "";
    if (d.project) where.appendChild(el("span", "sub", d.project + " / "));
    where.appendChild(el("span", "name", d.title));
    if (d.running) where.appendChild(el("span", "sub", " · working"));
    box.appendChild(where);
    if (it && ["reply", "stopped", "finished"].indexOf(it.kind) >= 0) box.appendChild(button("Mark as read", function () { quiet(function () { return api.read(d.id, it.key); }, true); }));
    if (it) box.appendChild(button(it.later ? "Bring back" : "Later", function () { quiet(function () { return api.later(d.id, !!it.later); }, !it.later); }));
    if (!it && next()) box.appendChild(button("Next session", function () { select(next()); }));
    box.appendChild(button("Open session", openSession));
  }
  function render(d, fresh) {
    current = d;
    ["head", "talk", "foot"].forEach(function (i) { $(i).hidden = false; });
    $("none").hidden = true;
    renderHead(d);
    renderAsk(d);
    renderTalk(d, fresh);
    $("reply").hidden = !d.canReply;
    $("replynote").textContent = !d.canReply ? "Write to this session in the session itself." : d.ask ? "A reply does not answer the request above." : "";
  }
  function next() { var i = items.filter(function (x) { return !x.later && x.id !== selected; })[0]; return i ? i.id : ""; }

  function say(text, cls) { $("status").textContent = text; $("status").className = cls || ""; }
  function act(fn, done, requestId) {
    if (busy) return Promise.resolve(false);
    if (requestId) mine = requestId;
    var id = selected;
    busy = true; guard($("ask")); $("send").disabled = true; say("Sending");
    return call(fn).then(function (r) {
      busy = false; $("send").disabled = false; guard($("ask"));
      if (!r.ok && !r.unconfirmed && mine === requestId) mine = "";
      if (id !== selected) return r.ok;
      say(r.ok ? (r.queued ? "Sent. Claude reads it after the current step." : done) : r.error || "It did not work.", r.ok ? "ok" : "bad");
      refresh();
      return r.ok;
    });
  }
  function quiet(fn, leave) {
    call(fn).then(function (r) {
      if (!r.ok) { say(r.error || "It did not work.", "bad"); refresh(); return; }
      if (leave) { drafts[selected] = $("text").value; selected = ""; current = null; api.select(""); renderList(); } else refresh();
    });
  }
  function openSession() { var id = selected; call(function () { return api.openSession(id); }).then(function (r) { if (!r.ok) say(r.error, "bad"); }); }
  function refresh() {
    var id = selected, t = token;
    if (id) call(function () { return api.select(id); }).then(function (d) { if (t === token && id === selected && d.ok) render(d, false); });
  }
  function select(id) {
    if (selected) drafts[selected] = $("text").value;
    var turn = ++token;
    selected = id; askId = ""; askReq = ""; mine = ""; $("ask").textContent = "";
    say(""); $("text").value = drafts[id] || "";
    renderList();
    call(function () { return api.select(id); }).then(function (d) {
      if (turn !== token) return;
      if (!d.ok) { selected = ""; renderList(); $("none").textContent = d.error || ""; return; }
      render(d, true);
    });
  }

  $("reply").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var id = selected, text = $("text").value;
    if (!id || !text.trim() || busy) return;
    act(function () { return api.reply(id, text); }, "Reply sent").then(function (ok) {
      if (!ok) return;
      delete drafts[id];
      if (id === selected && $("text").value === text) $("text").value = "";
    });
  });
  $("text").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); $("reply").requestSubmit(); }
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.defaultPrevented || ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Escape") { ev.preventDefault(); api.hide(); return; }
    var rows = Array.prototype.slice.call(document.querySelectorAll("#list .row")), at = rows.indexOf(document.activeElement);
    if (at < 0 || (ev.key !== "ArrowDown" && ev.key !== "ArrowUp")) return;
    ev.preventDefault();
    var to = rows[at + (ev.key === "ArrowDown" ? 1 : -1)];
    if (to) to.focus();
  });
  function setItems(list) { items = Array.isArray(list) ? list : []; loaded = true; renderList(); if (current && selected) { current.item = items.filter(function (i) { return i.id === selected; })[0] || null; renderHead(current); } }
  api.onList(function (m) { if (m && typeof m === "object") setItems(m.items); });
  api.onDetail(function (d) { if (d && d.ok && d.id === selected) render(d, false); });
  window.__cdbPageShell(api);
  api.onShown(function () {
    askAt = Date.now();
    if (document.activeElement && document.activeElement.hasAttribute("data-answer")) document.activeElement.blur();
    guard($("ask"));
  });
  renderList();
  call(api.list).then(function (r) { if (r.ok) setItems(r.items); else { loaded = true; renderList(); } });
  setInterval(renderList, 60000);
})();
