// Talking Maps for Windows: what the window may ask of the background part. Everything that reaches the map
// and weather services, and everything kept on the computer, goes through here.
// Copyright (C) 2026 Josh. GPL-3.0-or-later.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("TM", {
  call: async (name, ...args) => {
    const r = await ipcRenderer.invoke("tm", name, args);
    if (r && r.error !== undefined) throw new Error(r.error);
    return r ? r.value : undefined;
  },
  isScreenReaderOn: () => ipcRenderer.sendSync("reader"),
  onGo: f => ipcRenderer.on("go", (_e, page) => f(page)),
  onCommand: f => ipcRenderer.on("command", (_e, c) => f(c)),
  onSound: f => ipcRenderer.on("sound", (_e, name, volume) => f(name, volume)),
  onSpeak: f => ipcRenderer.on("speak", (_e, texts) => f(texts)),
  onTold: f => ipcRenderer.on("told", () => f()),
});
