;/*__CDB_NEEDS_YOU_ANSWER__*/(function () {
  "use strict";
  if (typeof process === "undefined" || process.platform !== "linux") return;
  var CONFIRM_MS = 3000, MAX_REPLY = 100000, CONTINUE = "Continue from where you stopped.";
  var GONE = "This request is no longer waiting. Nothing was sent.", IN_APP = "This can only be answered in the session.";
  function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
  function no(error) { return { ok: false, error: error }; }

  // Every answer goes through here. deps: getManager, isRemote(id), rules, log.
  function create(deps) {
    var rules = deps.rules, log = deps.log, waiting = new Map();

    function pendingNow(mgr, id) {
      var b = mgr && mgr.permissionBroker;
      try { return b && typeof b.getPendingRequestsForSession === "function" ? b.getPendingRequestsForSession(id) || [] : null; } catch (e) { return null; }
    }
    // Anything but a clear false means: only on its card.
    function cardOnly(mgr, requestId) {
      var b = mgr && mgr.permissionBroker;
      try { return b && typeof b.allowedOnlyOnCard === "function" ? b.allowedOnlyOnCard(requestId) : true; } catch (e) { return true; }
    }
    function questionInput(e, picks) {
      var qs = e.input.questions, answers = {};
      if (!Array.isArray(picks) || picks.length !== qs.length) return null;
      for (var i = 0; i < qs.length; i++) {
        var p = isObj(picks[i]) ? picks[i] : {}, chosen = Array.isArray(p.options) ? p.options : [], typed = typeof p.text === "string" ? p.text.trim() : "", parts = [];
        for (var j = 0; j < chosen.length; j++) {
          var o = Number.isInteger(chosen[j]) ? qs[i].options[chosen[j]] : null;
          if (!o || chosen.indexOf(chosen[j]) !== j) return null;
          parts.push(o.label);
        }
        if (typed) parts.push(typed.slice(0, MAX_REPLY));
        if (!parts.length || (parts.length > 1 && qs[i].multiSelect !== true)) return null;
        Object.defineProperty(answers, qs[i].question, { value: parts.join(", "), enumerable: true, configurable: true, writable: true });
      }
      return { questions: qs, answers: answers };
    }
    function confirmation(requestId) {
      return new Promise(function (resolve) {
        var t = setTimeout(function () { waiting.delete(requestId); resolve(false); }, CONFIRM_MS);
        waiting.set(requestId, function () { clearTimeout(t); waiting.delete(requestId); resolve(true); });
      });
    }

    function answer(a) {
      if (!isObj(a) || typeof a.id !== "string" || typeof a.requestId !== "string" || ["allow", "deny", "answer"].indexOf(a.choice) < 0) return Promise.resolve(no("bad answer"));
      return deps.getManager().then(function (mgr) {
        // From here to the call there is no pause, so the request cannot change in between.
        if (!mgr || typeof mgr.respondToToolPermission !== "function") return no(IN_APP);
        if (deps.isRemote(a.id)) return no(IN_APP);
        var list = pendingNow(mgr, a.id);
        if (!list) return no(IN_APP);
        var e = list.filter(function (x) { return isObj(x) && x.requestId === a.requestId; })[0];
        if (!e) return Object.assign(no(GONE), { gone: true });
        if (waiting.has(a.requestId)) return no("An answer to this request is already on its way.");
        var kind = rules.askKind(e), only = cardOnly(mgr, a.requestId), input;
        if (a.choice === "answer") {
          if (kind !== "question" || !rules.questionRule(e, only)) return no(IN_APP);
          input = questionInput(e, a.picks);
          if (!input) return no("Answer every question first.");
        } else if (kind !== "permission") return no(IN_APP);
        else if (a.choice === "allow" && !rules.askView(e, only, false).canAnswer) return no(IN_APP);
        var done = confirmation(a.requestId);
        try { Promise.resolve(mgr.respondToToolPermission(a.requestId, a.choice === "deny" ? "deny" : "once", input)).catch(function () { log("answer " + a.id + ": the app refused it"); }); }
        catch (err) { log("answer " + a.id + ": the app refused it"); }
        return done.then(function (ok) {
          log("answer " + a.id + " " + a.choice + ": " + (ok ? "closed" : "not confirmed"));
          return ok ? { ok: true } : Object.assign(no("The app did not confirm this answer. Open the session to check it."), { unconfirmed: true });
        });
      });
    }
    function canSend(mgr, id) {
      if (!mgr || typeof mgr.sendMessage !== "function" || typeof mgr.holdsSendsAfterError !== "function" || deps.isRemote(id)) return false;
      try { return mgr.holdsSendsAfterError(id) === false; } catch (e) { return false; }
    }
    function send(id, text) {
      var s = typeof text === "string" ? text.trim() : "";
      if (typeof id !== "string" || !s) return Promise.resolve(no("Write a message first."));
      if (s.length > MAX_REPLY) return Promise.resolve(no("The message is too long."));
      return deps.getManager().then(function (mgr) {
        if (!canSend(mgr, id)) return no("Messages to this session can only be sent in the session.");
        return Promise.resolve(mgr.sendMessage(id, s, undefined, { initiator: "user" })).then(function (r) {
          var ok = isObj(r) && r.delivered === true;
          log("send " + id + ": " + (ok ? (r.queued ? "queued" : "sent") : "not delivered"));
          return ok ? { ok: true, queued: r.queued === true } : no("The app did not accept the message. Open the session to check it.");
        }, function () { log("send " + id + ": failed"); return no("The app did not accept the message. Open the session to check it."); });
      });
    }
    return {
      answer: answer, send: send, resume: function (id) { return send(id, CONTINUE); }, canSend: canSend, pendingNow: pendingNow, cardOnly: cardOnly,
      resolved: function (requestId) { var f = waiting.get(requestId); if (f) f(); }
    };
  }
  globalThis.__cdbNeedsYouAnswerFactory = create;
})();
