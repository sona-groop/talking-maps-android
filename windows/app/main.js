// Talking Maps for Windows: weather, maps, places nearby, directions and alerts, made for NVDA, JAWS and Narrator.
// The same app as Talking Maps for Android. It keeps watching in the notification area (by the clock on the
// taskbar) after its window is closed, so weather alerts, traffic and trip reminders still come, as Windows
// notifications, with their sounds, and spoken aloud.
// Copyright (C) 2026 Josh. GPL-3.0-or-later.
"use strict";
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, shell, clipboard, Notification, session } = require("electron");
const path = require("path");
const fs = require("fs");
const Core = require("./www/core.js");
const W = require("./watcher.js");
const { str } = Core;
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
// The sounds and spoken alerts must work while the window is hidden.
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
if (!app.requestSingleInstanceLock()) app.quit();
const AUMID = "org.sona.TalkingMaps";
app.setAppUserModelId(AUMID);
let win = null, tray = null, quitting = false;
function show(page) {
  if (!win) return;
  win.show(); if (win.isMinimized()) win.restore(); win.focus();
  if (page) win.webContents.send("go", page);
}
app.on("second-instance", () => show());

// ---------- telling you ----------
const notes = [];   // notifications are kept, or Windows forgets their click
const teller = {
  show(s, title, body, urgent, sound) {
    if (win && s.sounds !== false) win.webContents.send("sound", sound, s.sound_volume);
    if (win) win.webContents.send("told");
    if (s.notify === false) return;
    if (Notification.isSupported()) {
      const n = new Notification({ title, body, urgency: urgent ? "critical" : "normal", silent: true,
        timeoutType: urgent ? "never" : "default", icon: path.join(__dirname, "icon.ico") });
      n.on("click", () => show("alerts"));
      n.on("close", () => { const i = notes.indexOf(n); if (i >= 0) notes.splice(i, 1); });
      notes.push(n); if (notes.length > 20) notes.shift();
      n.show();
    } else if (tray && process.platform === "win32") {
      tray.displayBalloon({ title, content: body, iconType: urgent ? "warning" : "info" });
    }
  },
  speak(texts) { if (win) win.webContents.send("speak", texts); },
};

// ---------- what the window can ask for ----------
let cacheDir = null;
async function resolve(s, text, pick, near) {
  if (pick && text === str(pick, "address")) return pick;
  const p = W.current(s);
  if (p && (!text || text === str(p, "address"))) return p;
  for (const sp of W.places(s)) {
    if (text.toLowerCase() === str(sp, "name").toLowerCase() || text.toLowerCase() === str(sp, "address").toLowerCase()) return sp;
  }
  const got = await Core.geocode(s, text);
  if (!got.length) throw new Core.NetError("Couldn't find " + text + ".");
  if (near) got.sort((a, b) => Core.miles(near, a) - Core.miles(near, b));
  return got[0];
}
const API = {
  settings: () => W.settings(),
  set: (k, v) => {
    const s = W.set(k, v);
    if (k === "start_with_windows") loginItem(s);
    return s;
  },
  setMany: o => { const s = W.settings(); Object.assign(s, o); W.save(s); W.schedule(); return s; },
  addPlace: (name, f) => W.addPlace(name, f),
  removePlace: i => W.removePlace(i),
  renamePlace: (i, name) => W.renamePlace(i, name),
  cached: p => W.cached(p),
  loadWeather: p => W.loadWeather(p),
  geocode: q => Core.geocode(W.settings(), q),
  reverse: (lat, lon) => Core.reverse(W.settings(), lat, lon),
  locate: () => Core.locateByInternet(W.settings()),
  findPlaces: (lat, lon, cat, r, q) => Core.findPlaces(W.settings(), lat, lon, cat, r, q),
  testKey: k => Core.googleGeocode(k, "1600 Pennsylvania Avenue, Washington DC", 0, 0).then(() => true),
  async directions(o) {
    const s = W.settings(), m = o.mode;
    const a = await resolve(s, o.from, o.fromPick, null);
    let b, others = [];
    if (o.nearest) {
      const found = (await Core.findPlaces(s, a.lat, a.lon, "Everything", 40000, o.to)).places;
      if (!found.length) throw new Core.NetError("No " + o.to + " found within 25 miles.");
      const n = found[0];
      b = { address: str(n, "name") + (str(n, "address") ? ", " + str(n, "address") : ""), lat: n.lat, lon: n.lon };
      others = found.slice(1, 3);
    } else b = await resolve(s, o.to, o.toPick, a);
    const straight = Core.miles(a, b);
    if (m === "FLY") {
      return { a, b, flight: Core.flightLines(s, a, b, straight, await Core.nearestAirports(s, cacheDir, a.lat, a.lon),
        await Core.nearestAirports(s, cacheDir, b.lat, b.lon)) };
    }
    let r = await Core.route(s, a, b, m, 0);
    if (o.arrive && Core.key(s) && m === "DRIVE" && r.source === "Google Maps") {
      const leave = Math.floor(o.arrive / 1000) - r.duration - Core.LEAVE_EARLY;
      if (leave > Date.now() / 1000 + 30 * 60) { try { r = await Core.route(s, a, b, m, leave); } catch (e) { /* keep the first */ } }
    }
    const routes = [r, ...r.alts];
    for (const x of routes) { x.alts = []; await Core.whatsAhead(x, m, false); }
    return { a, b, trip: { a, b, straight, mode: m, others, arrive: o.arrive ? new Date(o.arrive) : null, choice: 0, routes } };
  },
  async lookAhead(trip, n) {
    const r = trip.routes[n], hz = [];
    try { r.aheadNote = await Core.roadHazards(r, hz); }
    catch (e) { r.aheadNote = "Couldn't check for speed cameras, railroad crossings and speed bumps. " + Core.why(e); }
    r.looked = true;
    r.ahead.push(...hz);
    r.ahead.sort((x, y) => x.at - y.at);
    return { trip, found: hz.length };
  },
  trips: () => W.trips(),
  planTrip: plan => W.planTrip(plan),
  cancelTrip: id => W.cancelTrip(id),
  watchRoute: (name, from, to) => W.watchRoute(name, from, to),
  stopWatching: name => W.stopWatching(name),
  traffic: () => W.traffic(),
  history: () => W.history(),
  clearHistory: () => W.clearHistory(),
  checkNow: () => W.checkAll(true),
  open: url => { if (/^(https?:|tel:|ms-settings:)/i.test(String(url))) shell.openExternal(String(url)); },
  copy: text => clipboard.writeText(String(text)),
  reader: () => app.accessibilitySupportEnabled,
  hide: () => { if (win && W.settings().keep_watching) win.hide(); },
  seenHelp: () => { const st = W.state(), first = !st.seen_help; if (first) { st.seen_help = true; W.saveState(st); } return first; },
};
ipcMain.handle("tm", async (_e, name, args) => {
  if (!Object.prototype.hasOwnProperty.call(API, name)) return { error: "Unknown request " + name };
  try { return { value: await API[name](...(args || [])) }; } catch (e) { return { error: Core.why(e) }; }
});
ipcMain.on("reader", e => { e.returnValue = app.accessibilitySupportEnabled; });

function loginItem(s) {
  if (process.platform !== "win32" || !app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!s.start_with_windows, name: "Talking Maps", args: ["--hidden"] });
}
/** Windows only shows notifications from an app whose Start menu shortcut carries its name (AppUserModelID). */
function markShortcut() {
  if (process.platform !== "win32") return;
  const lnk = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Talking Maps.lnk");
  try { if (fs.existsSync(lnk)) shell.writeShortcutLink(lnk, "update", { appUserModelId: AUMID }); } catch (e) { /* notifications may not show */ }
}

app.whenReady().then(() => {
  cacheDir = path.join(app.getPath("userData"), "cache");
  W.init(path.join(app.getPath("userData"), "maps"), teller);
  markShortcut();
  loginItem(W.settings());
  // The window only ever loads its own files; all the map services are asked from here, not from the window.
  session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(file|blob|data|devtools):/.test(d.url) }));
  session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false));
  const go = (label, page, key) => ({ label, accelerator: key, click: () => show(page) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "&File", submenu: [
      { label: "Check all places &now", accelerator: "F5", click: () => win.webContents.send("command", "check") },
      { label: "&Hide the window (Talking Maps keeps watching)", click: () => win.hide() },
      { type: "separator" },
      { label: "E&xit Talking Maps", click: () => { quitting = true; app.quit(); } }] },
    { role: "editMenu" },
    { label: "&Go", submenu: [go("&First screen", "main", "Control+0"), go("&Weather", "weather", "Control+1"),
      go("&Alerts", "alerts", "Control+2"), go("&Explore the map", "explore", "Control+3"), go("&Nearby", "nearby", "Control+4"),
      go("&Directions", "directions", "Control+5"), go("&Places", "places", "Control+6"), go("&Settings", "settings", "Control+7"),
      go("&Help", "help", "F1")] },
    { label: "&View", submenu: [{ role: "zoomIn" }, { role: "zoomOut" }, { role: "resetZoom" }] }
  ]));
  win = new BrowserWindow({ width: 1000, height: 820, title: "Talking Maps", icon: path.join(__dirname, "icon.ico"), show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.on("close", e => {
    if (quitting) return;
    if (W.settings().keep_watching) { e.preventDefault(); win.hide(); } else { quitting = true; }
  });
  win.webContents.setWindowOpenHandler(d => { if (/^https?:/i.test(d.url)) shell.openExternal(d.url); return { action: "deny" }; });
  win.webContents.on("will-navigate", e => e.preventDefault());
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type === "keyDown" && (input.key === "BrowserBack" || (input.alt && input.key === "ArrowLeft"))) win.webContents.send("go", "main");
  });
  win.loadFile(path.join(__dirname, "www", "index.html"));
  if (!process.argv.includes("--hidden")) win.once("ready-to-show", () => show());
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "icon.ico")));
  tray.setToolTip("Talking Maps");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Talking Maps", click: () => show() },
    { label: "Weather", click: () => show("weather") },
    { label: "Alerts", click: () => show("alerts") },
    { label: "Check all places now", click: () => { show("alerts"); win.webContents.send("command", "check"); } },
    { type: "separator" },
    { label: "Exit Talking Maps", click: () => { quitting = true; app.quit(); } }]));
  tray.on("click", () => show());
  W.start();
});
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => app.quit());
