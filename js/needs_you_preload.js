"use strict";
const { contextBridge, ipcRenderer } = require("electron");

const id = (v) => ({ id: String(v || "") });
const on = (channel, fn) => { if (typeof fn === "function") ipcRenderer.on(channel, (_event, value) => fn(value)); };
const picks = (list) => (Array.isArray(list) ? list : []).slice(0, 8).map((p) => ({
  options: (p && Array.isArray(p.options) ? p.options : []).slice(0, 20).map(Number),
  text: p && typeof p.text === "string" ? p.text : ""
}));

contextBridge.exposeInMainWorld("cdbNeedsYou", {
  list: () => ipcRenderer.invoke("cdb-needs-you:list"),
  onList: (fn) => on("cdb-needs-you:list", fn),
  select: (sessionId) => ipcRenderer.invoke("cdb-needs-you:select", id(sessionId)),
  onDetail: (fn) => on("cdb-needs-you:detail", fn),
  allow: (sessionId, requestId) => ipcRenderer.invoke("cdb-needs-you:answer", { ...id(sessionId), requestId: String(requestId || ""), choice: "allow" }),
  deny: (sessionId, requestId) => ipcRenderer.invoke("cdb-needs-you:answer", { ...id(sessionId), requestId: String(requestId || ""), choice: "deny" }),
  answer: (sessionId, requestId, list) => ipcRenderer.invoke("cdb-needs-you:answer", { ...id(sessionId), requestId: String(requestId || ""), choice: "answer", picks: picks(list) }),
  reply: (sessionId, text) => ipcRenderer.invoke("cdb-needs-you:reply", { ...id(sessionId), text: String(text || "") }),
  resume: (sessionId) => ipcRenderer.invoke("cdb-needs-you:resume", id(sessionId)),
  later: (sessionId, off) => ipcRenderer.invoke("cdb-needs-you:later", { ...id(sessionId), off: off === true }),
  read: (sessionId, key) => ipcRenderer.invoke("cdb-needs-you:read", { ...id(sessionId), key: String(key || "") }),
  openSession: (sessionId) => ipcRenderer.invoke("cdb-needs-you:open-session", id(sessionId)),
  openExternal: (url) => ipcRenderer.invoke("cdb-needs-you:open-external", { url: String(url || "") }),
  onShown: (fn) => on("cdb-needs-you:shown", fn),
  hide: () => ipcRenderer.invoke("cdb-needs-you:hide"),
  cover: () => ipcRenderer.invoke("cdb-needs-you:cover"),
  onCover: (fn) => on("cdb-needs-you:cover", (full) => { if (typeof full === "boolean") fn(full); }),
  theme: () => ipcRenderer.invoke("cdb-needs-you:theme"),
  onTheme: (fn) => on("cdb-needs-you:theme", (theme) => { if (theme && typeof theme === "object" && !Array.isArray(theme)) fn(theme); })
});
