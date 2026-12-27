// Talking Maps for Windows: the window. Every screen of the phone version, as a page of plain labelled controls
// with headings, so NVDA, JAWS and Narrator read each one and say what it is. Results are one paragraph per
// line, so the Down arrow reads them one at a time. The status line at the top says what Talking Maps is doing.
// Copyright (C) 2026 Josh. GPL-3.0-or-later.
"use strict";
const $ = id => document.getElementById(id);
const C = window.Core, str = C.str;
let s = {};
const call = (name, ...args) => window.TM.call(name, ...args);
async function reload() { s = await call("settings"); return s; }

// ---------- telling you things ----------
let flip = false;
function say(text, sound) {
  if (sound) Sounds.play(s, sound);
  flip = !flip;
  $("status").textContent = text + (flip ? " " : "");
  // Without a screen reader, the status is spoken with a Windows voice.
  if (!window.TM.isScreenReaderOn()) { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); }
}
window.TM.onSound((name, volume) => Sounds.play({ sounds: true, sound_volume: volume }, name));
window.TM.onSpeak(texts => { for (const t of texts) speechSynthesis.speak(new SpeechSynthesisUtterance(t)); });

// ---------- building pages ----------
/** Fill a group with lines of text, one paragraph each. The lines already there are written over rather than
 *  taken away, so someone reading them stays on the line they were on when new weather comes in. */
function lines(g, list) {
  const keep = list.filter(l => l);
  while (g.children.length > keep.length) g.lastElementChild.remove();
  keep.forEach((line, i) => {
    const head = line.endsWith(":") && line.length < 60, tag = head ? "H3" : "P";
    let el = g.children[i];
    if (!el || el.tagName !== tag) {
      const fresh = document.createElement(tag); fresh.tabIndex = -1;
      if (el) el.replaceWith(fresh); else g.append(fresh);
      el = fresh;
    }
    if (el.textContent !== line) el.textContent = line;
  });
}
/** Fill a group with things to pick; picking one runs onPick with its number. */
function rows(g, items, empty, onPick) {
  g.textContent = "";
  if (!items.length) { const p = document.createElement("p"); p.tabIndex = -1; p.textContent = empty; g.append(p); return; }
  items.forEach((t, i) => { const b = document.createElement("button"); b.textContent = t; b.onclick = () => onPick(i); g.append(b); });
}
const focusFirst = g => { if (g.firstElementChild) g.firstElementChild.focus(); };
function dialog(title, build) {
  return new Promise(done => {
    const d = $("dlg"), body = $("dlg-body");
    $("dlg-title").textContent = title; body.textContent = "";
    let result = null;
    const finish = v => { result = v; d.close(); };
    d.onclose = () => { const back = d.back; done(result); if (back && back.isConnected) back.focus(); };
    d.back = document.activeElement;
    build(body, finish);
    d.showModal();
    const first = body.querySelector("input, button"); if (first) first.focus();
  });
}
function choose(title, items) {
  return dialog(title, (body, finish) => {
    items.forEach((t, i) => { const b = document.createElement("button"); b.textContent = t; b.onclick = () => finish(i); body.append(b); });
    const c = document.createElement("button"); c.textContent = "Cancel"; c.onclick = () => finish(-1); body.append(c);
  }).then(v => v == null ? -1 : v);
}
function ask(title, label, start) {
  return dialog(title, (body, finish) => {
    const l = document.createElement("label"), e = document.createElement("input");
    e.id = "dlg-input"; l.htmlFor = "dlg-input"; l.textContent = label; e.value = start || "";
    e.onkeydown = ev => { if (ev.key === "Enter") finish(e.value.trim()); };
    const ok = document.createElement("button"); ok.textContent = "OK"; ok.onclick = () => finish(e.value.trim());
    const c = document.createElement("button"); c.textContent = "Cancel"; c.onclick = () => finish(null);
    body.append(l, e, ok, c);
  });
}
const message = (title, text) => dialog(title, (body, finish) => {
  const p = document.createElement("p"); p.textContent = text;
  const ok = document.createElement("button"); ok.textContent = "OK"; ok.onclick = () => finish(true);
  body.append(p, ok);
});
function fillSelect(sel, items, selected) {
  sel.textContent = "";
  items.forEach((t, i) => { const o = document.createElement("option"); o.value = i; o.textContent = t; sel.append(o); });
  if (selected >= 0 && selected < items.length) sel.selectedIndex = selected;
}
const onEnter = (el, f) => el.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); f(); } });

// ---------- pages ----------
const PAGES = { main: showMain, weather: showWeather, alerts: showAlerts, explore: showExplore, nearby: showNearby,
  directions: showDirections, places: showPlaces, settings: showSettings, help: showHelp };
let page = "main";
async function go(name, arg) {
  if (!PAGES[name]) return;
  if ($("dlg").open) $("dlg").close();
  await reload();
  for (const p of document.querySelectorAll(".page")) p.hidden = p.id !== name;
  page = name;
  const h = $(name).querySelector("h1"); h.tabIndex = -1; h.focus();
  await PAGES[name](arg);
}
window.TM.onGo(p => go(p));
for (const b of document.querySelectorAll("[data-go]")) b.onclick = () => go(b.dataset.go);
for (const b of document.querySelectorAll(".back")) b.onclick = () => go("main");
const place = () => { const p = Array.isArray(s.places) ? s.places : []; if (!p.length) return null; const i = s.current | 0; return p[i >= 0 && i < p.length ? i : 0]; };
const fresh = got => got && Date.now() / 1000 - got.when < 600;
/** Get the weather and alerts for a place. An answer for a place that is no longer the chosen one is dropped:
 *  it must never be shown under the name of the place chosen now. */
async function loadWeather(p) {
  let got;
  try { got = await call("loadWeather", p); } catch (e) { got = { weather: null, alerts: null, weatherError: e.message, alertsError: "", when: 0 }; }
  await reload();
  const now = place();
  return now && C.placeKey(now) === C.placeKey(p) ? got : null;
}

// ----- the first screen -----
async function showMain() {
  const ps = Array.isArray(s.places) ? s.places : [];
  fillSelect($("m-loc"), ps.map(p => str(p, "name")), Math.min(s.current | 0, ps.length - 1));
  $("m-loc").disabled = !ps.length;
  await refreshMain(false);
}
$("m-loc").onchange = async () => { await call("set", "current", +$("m-loc").value); await reload(); refreshMain(false); };
$("m-refresh").onclick = () => refreshMain(true);
async function refreshMain(always) {
  const p = place();
  if (!p) { $("m-summary").textContent = "No place saved yet. Open Places to save your home or anywhere else, by typing an address or using where you are now."; return; }
  const c = await call("cached", p);
  $("m-summary").textContent = C.weatherSummary(s, p, c);
  if (!always && fresh(c)) return;
  if (always) say("Getting the weather...", "WORKING");
  const got = await loadWeather(p);
  if (!got) return;
  const text = C.weatherSummary(s, p, got);
  $("m-summary").textContent = text;
  if (always || !got.weather) say(text, got.weather ? "DONE" : "ERROR");
}

// ----- weather -----
$("w-refresh").onclick = () => showWeather(true);
async function showWeather(always) {
  const out = $("w-out"), p = place();
  if (!p) return lines(out, ["No place saved yet. Go back and open Places to save one."]);
  const c = await call("cached", p), shown = !!(c && c.weather);
  if (shown) { lines(out, C.weatherLines(s, p, c)); if (!always && fresh(c)) return; }
  else lines(out, ["Getting the weather for " + str(p, "name") + "..."]);
  say("Getting the weather for " + str(p, "name") + "...", "WORKING");
  const got = await loadWeather(p);
  if (!got || page !== "weather") return;
  if (!got.weather) { const l = "Couldn't get the weather for " + str(p, "name") + ". " + got.weatherError; lines(out, [l]); return say(l, "ERROR"); }
  lines(out, C.weatherLines(s, p, got));
  say(got.weatherError ? "Couldn't update the weather. " + got.weatherError : "Weather updated. The weather is below the Refresh button.", got.weatherError ? "ERROR" : "DONE");
  if (!shown || always === true) focusFirst(out);
}

// ----- alerts -----
async function showAlerts() {
  const out = $("a-out"), p = place();
  showHistory();
  if (!p) return lines(out, ["No place saved yet."]);
  const c = await call("cached", p);
  if (c && c.alertsAsked) { lines(out, C.alertLines(s, p, c)); if (fresh(c)) return; }
  else lines(out, ["Getting alerts for " + str(p, "name") + "..."]);
  const got = await loadWeather(p);
  if (got && page === "alerts") lines(out, C.alertLines(s, p, got));
}
async function showHistory() {
  const h = await call("history");
  lines($("a-history"), !h.length ? ["No notifications yet. Talking Maps tells you about severe weather, rain and snow, sunny days, traffic, and when to leave for trips you plan."]
    : h.slice().reverse().map(e => str(e, "when") + ": " + str(e, "title") + ". " + str(e, "body")));
}
window.TM.onTold(() => { if (page === "alerts") showHistory(); });
$("a-clear").onclick = async () => { await call("clearHistory"); showHistory(); say("History cleared.", "REMOVED"); };
$("a-check").onclick = checkNow;
async function checkNow() {
  say("Checking every place...", "WORKING");
  try {
    const said = await call("checkNow");
    if (said == null) say("A check is already running. Try again in a minute.");
    else say(said, "DONE");
  } catch (e) { say("Checking failed: " + e.message, "ERROR"); }
  if (page === "alerts") showAlerts();
  if (page === "directions") showRoutes();
}
window.TM.onCommand(c => { if (c === "check") checkNow(); });

// ----- explore the map -----
const ex = { lat: NaN, lon: NaN, zoom: 15, where: "", asked: 0 };
const MAP_H = 420;
const stepMeters = () => C.metersPerPixel(ex.lat, ex.zoom) * MAP_H / 3;
async function showExplore() {
  if (!isNaN(ex.lat)) return describe();
  if (!place()) return lines($("e-out"), ["No place saved yet. Use Go to where I am now, or save a place in Places."]);
  home();
}
function home() {
  const p = place();
  if (!p) return say("No place saved yet.", "NONE");
  Object.assign(ex, { lat: +p.lat, lon: +p.lon, zoom: 15, where: str(p, "address") });
  describe();
  say("At " + str(p, "name") + ", " + ex.where + ".", "DONE");
}
function move(dx, dy) {
  if (isNaN(ex.lat)) return say("Go to a place first.", "EDGE");
  const step = stepMeters();
  ex.lat -= dy * step / 111320;
  ex.lon += dx * step / (111320 * Math.cos(ex.lat * Math.PI / 180));
  ex.lon = ((ex.lon + 180) % 360 + 360) % 360 - 180;
  ex.where = "";
  Sounds.move(s, dx, dy);
  say((dy < 0 ? "North" : dy > 0 ? "South" : dx > 0 ? "East" : "West") + ", " + C.fmtMeters(step, !!s.metric) + ". Finding what's here...");
  whatsHere(true);
}
function zoomBy(d) {
  const z = Math.max(3, Math.min(19, ex.zoom + d));
  if (z === ex.zoom) return say("Can't zoom further.", "EDGE");
  ex.zoom = z; describe();
  say("Each move is now about " + C.fmtMeters(stepMeters(), !!s.metric) + ".", d > 0 ? "ZOOM_IN" : "ZOOM_OUT");
}
async function whatsHere(short) {
  if (isNaN(ex.lat)) return say("Go to a place first.", "EDGE");
  const mine = ++ex.asked, la = ex.lat, lo = ex.lon;
  let res;
  try { res = await call("reverse", la, lo); } catch (e) {
    if (mine !== ex.asked) return;
    ex.where = ""; describe();
    return say(short ? "Nothing with an address here." : "Couldn't tell what's here. " + e.message, short ? "NONE" : "ERROR");
  }
  if (mine !== ex.asked) return;   // you've moved on since
  ex.where = str(res, "address"); describe();
  if (short) return say("Near " + ex.where + ".");
  let extra = "";
  const p = place();
  if (p) {
    const d = C.milesBetween(+p.lat, +p.lon, la, lo);
    if (d > 0.01) extra = " That's " + C.fmtDistance(d, !!s.metric) + " " + C.compass(C.bearing(+p.lat, +p.lon, la, lo)) + " of " + str(p, "name") + ".";
  }
  say("Here: " + ex.where + "." + extra, "DONE");
}
function describe() {
  const m = !!s.metric, l = ["Middle of the map: " + (ex.where || "somewhere") + ".", "Each move goes about " + C.fmtMeters(stepMeters(), m) + "."];
  const p = place();
  if (p) {
    const d = C.milesBetween(ex.lat, ex.lon, +p.lat, +p.lon);
    l.push(d > 0.01 ? str(p, "name") + " is " + C.fmtDistance(d, m) + " " + C.compass(C.bearing(ex.lat, ex.lon, +p.lat, +p.lon)) + " of here." : "You're at " + str(p, "name") + ".");
  }
  lines($("e-out"), l);
}
$("e-n").onclick = () => move(0, -1); $("e-e").onclick = () => move(1, 0); $("e-s").onclick = () => move(0, 1); $("e-w").onclick = () => move(-1, 0);
$("e-in").onclick = () => zoomBy(1); $("e-out-z").onclick = () => zoomBy(-1);
$("e-here").onclick = () => whatsHere(false);
$("e-home").onclick = home;
$("e-me").onclick = () => whereAmI(p => { Object.assign(ex, { lat: +p.lat, lon: +p.lon, zoom: 17, where: str(p, "address") }); describe(); say("You are near " + ex.where + ". " + str(p, "how"), "DONE"); });
$("e-maps").onclick = () => isNaN(ex.lat) ? say("Go to a place first.", "EDGE") : openInMaps(ex.lat, ex.lon, null);
$("e-near").onclick = () => isNaN(ex.lat) ? say("Go to a place first.", "EDGE") : go("nearby", { address: ex.where || "the middle of the map", lat: ex.lat, lon: ex.lon });
$("explore").addEventListener("keydown", e => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.ctrlKey || e.altKey) return;
  const k = { ArrowUp: () => move(0, -1), ArrowDown: () => move(0, 1), ArrowLeft: () => move(-1, 0), ArrowRight: () => move(1, 0),
    "+": () => zoomBy(1), "=": () => zoomBy(1), "-": () => zoomBy(-1) }[e.key];
  if (k && e.target.closest("#e-moves")) { e.preventDefault(); k(); }
});

// ----- where am I -----
/** Where this computer is. Windows doesn't give its location to apps like this one, so it is worked out from
 *  the internet connection, which may only find your city. */
async function whereAmI(got) {
  say("Finding where you are from your internet connection...", "WORKING");
  try { got(await call("locate")); } catch (e) { say(e.message, "ERROR"); }
}
function openInMaps(lat, lon, mode) {
  const travel = mode == null ? null : mode === "WALK" ? "walking" : mode === "BICYCLE" ? "bicycling" : mode === "TRANSIT" ? "transit" : "driving";
  call("open", travel == null ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=${travel}`);
  say("Opening Google Maps in your web browser.");
}

// ----- nearby -----
let near = [], center = null, searches = 0, fromItems = [];
async function showNearby(c) {
  center = c || null;
  fromItems = [];
  if (center) fromItems.push(["The middle of the map: " + str(center, "address"), "center"]);
  const p = place();
  if (p) fromItems.push([str(p, "name"), "place"]);
  fromItems.push(["Where I am now", "me"]);
  fillSelect($("n-from"), fromItems.map(x => x[0]), 0);
  if (!$("n-kind").options.length) fillSelect($("n-kind"), C.CATEGORY_NAMES, 0);
  const keepR = $("n-radius").options.length ? $("n-radius").selectedIndex : 2;
  fillSelect($("n-radius"), C.RADII_MILES.map(r => "Within " + C.fmtDistance(r, !!s.metric)), keepR);
  if (center) search();
}
function search() {
  const pick = fromItems[$("n-from").selectedIndex];
  if (!pick) return;
  if (pick[1] === "me") whereAmI(searchAt);
  else searchAt(pick[1] === "center" ? center : place());
}
async function searchAt(at) {
  if (!at) return say("Save a place first, or choose Where I am now.");
  const cat = C.CATEGORY_NAMES[$("n-kind").selectedIndex] || "Everything", q = $("n-name").value.trim();
  const r = C.RADII_MILES[Math.max(0, $("n-radius").selectedIndex)] * 1609.344;
  say("Looking for " + (q || cat.toLowerCase()) + "...", "WORKING");
  const mine = ++searches;
  let res;
  try { res = await call("findPlaces", +at.lat, +at.lon, cat, r, q || null); }
  catch (e) { if (mine === searches) say("Couldn't look nearby. " + e.message, "ERROR"); return; }
  if (mine !== searches) return;
  near = res.places;
  rows($("n-out"), near.map(n => C.placeLine(n, !!s.metric)), "Nothing found. Try a bigger distance.", i => act(at, near[i]));
  say(near.length + " found, nearest first, from " + res.source + "." + (res.note ? " " + res.note : "") + (near.length ? " The list is below the Find button." : ""), near.length ? "DONE" : "NONE");
}
$("n-find").onclick = search;
onEnter($("n-name"), search);
async function act(at, n) {
  const items = ["Directions in Talking Maps", "Open in Google Maps"];
  if (str(n, "phone")) items.push("Call " + str(n, "phone"));
  items.push("Save as a place", "Details");
  const which = await choose(str(n, "name"), items);
  if (which < 0) return;
  const it = items[which], text = str(n, "name") + (str(n, "address") ? ", " + str(n, "address") : "");
  if (it.startsWith("Directions")) go("directions", { to: { address: text, lat: n.lat, lon: n.lon }, from: at, walk: n.miles < 0.7 });
  else if (it.startsWith("Open")) openInMaps(n.lat, n.lon, n.miles < 0.7 ? "WALK" : "DRIVE");
  else if (it.startsWith("Call")) { call("open", "tel:" + str(n, "phone").replace(/[^\d+]/g, "")); say("Asking Windows to call " + str(n, "phone") + ", for example with Phone Link."); }
  else if (it.startsWith("Save")) saveNear(n);
  else message(str(n, "name"), C.placeLine(n, !!s.metric) + ".");
}
async function saveNear(n) {
  let p;
  try { p = await call("reverse", n.lat, n.lon); }
  catch (e) { p = { address: str(n, "address") || str(n, "name"), city: "", state: "", zip: "", country: "" }; }
  p.lat = n.lat; p.lon = n.lon;
  const nm = await ask("Name for this place", "A name for this place", str(n, "name"));
  if (nm == null) return;
  const name = nm || str(n, "name"), used = await call("addPlace", name, p);
  await reload();
  say("Saved " + used + "." + (used === name ? "" : " " + name + " is already a saved place, so this one is called " + used + "."), "SAVED");
}

// ----- directions -----
const d = { fromPick: null, toPick: null, lastA: null, lastB: null, lastMode: null, trip: null };
async function showDirections(arg) {
  if (!$("d-mode").options.length) fillSelect($("d-mode"), C.MODE_NAMES, 0);
  for (const c of document.querySelectorAll("#directions [data-key]")) c.checked = !!s[c.dataset.key];
  showRoutes(); showTrips();
  if (arg && arg.to) {
    d.toPick = arg.to; $("d-to").value = str(arg.to, "address");
    if (arg.from) {
      d.fromPick = arg.from;
      const p = place();
      $("d-from").value = !p || C.miles(p, arg.from) > 0.01 ? str(arg.from, "address") : "";
    }
    if (arg.walk) $("d-mode").selectedIndex = 1;
    get(false);
  }
}
$("d-me").onclick = () => whereAmI(p => { d.fromPick = p; $("d-from").value = str(p, "address"); say("Starting from " + str(p, "address") + ". " + str(p, "how")); });
$("d-get").onclick = () => get(false);
$("d-nearest").onclick = () => $("d-to").value.trim() ? get(true) : say("Type a name in the To box first, such as Dunkin.");
onEnter($("d-to"), () => get(false)); onEnter($("d-arrive"), () => get(false));
async function get(nearest) {
  const frm = $("d-from").value.trim(), to = $("d-to").value.trim();
  if (!frm && !place()) return say("Type where you're starting from, or save a place first.");
  if (!to) return say("Type where you want to go.");
  const m = C.MODE_CODES[Math.max(0, $("d-mode").selectedIndex)], when = $("d-arrive").value.trim();
  let arrive = null;
  if (when && m !== "FLY") {
    arrive = C.parseWhen(when, new Date());
    if (!arrive) return say("Couldn't read the time " + when + ". Type it like 5:30 PM, tomorrow 8 AM, or Friday 9 AM. Or leave it empty to go now.");
  }
  say("Getting directions to " + to + "...", "WORKING");
  let res;
  try {
    res = await call("directions", { from: frm, to, fromPick: d.fromPick && frm === str(d.fromPick, "address") ? d.fromPick : null,
      toPick: d.toPick && to === str(d.toPick, "address") ? d.toPick : null, nearest, mode: m, arrive: arrive ? arrive.getTime() : null });
  } catch (e) {
    lines($("d-out"), ["Couldn't get directions. " + e.message]);
    return say(e.message, "ERROR");
  }
  d.lastA = res.a; d.lastB = res.b; d.lastMode = m;
  $("d-rname").value = "To " + str(res.b, "address").split(",")[0];
  d.trip = res.trip || null;
  fillChoices();
  if (!d.trip) { lines($("d-out"), res.flight); return say(res.flight[0] + " The rest is below the Remind me button.", "ROUTE"); }
  const l = C.routeLines(s, d.trip), n = d.trip.routes.length;
  lines($("d-out"), l);
  say(l[0] + (n > 1 ? " " + n + " route choices." : "") + " The steps are below the Remind me button.", "ROUTE");
  lookAhead(d.trip, 0);
}
async function lookAhead(t, n) {
  const r = t.routes[n];
  if (r.looked || r.asking || !(t.mode === "DRIVE" || t.mode === "BICYCLE")) return;
  r.asking = true;
  let res;
  try { res = await call("lookAhead", t, n); } catch (e) { r.asking = false; return; }
  r.asking = false;
  Object.assign(r, res.trip.routes[n], { asking: false });
  if (d.trip !== t || t.choice !== n) return;
  const l = C.routeLines(s, t);
  lines($("d-out"), l);
  if (res.found) for (const line of l) if (line.startsWith("What's ahead")) say(line.replace(" Each one is under its step below.", ""));
}
function fillChoices() {
  fillSelect($("d-choice"), d.trip ? d.trip.routes.map((_, i) => C.choiceLine(s, i, d.trip.routes)) : ["No route choices"], 0);
}
$("d-choice").onchange = () => {
  const t = d.trip, n = $("d-choice").selectedIndex;
  if (!t || n < 0 || n >= t.routes.length || n === t.choice) return;
  t.choice = n;
  lines($("d-out"), C.routeLines(s, t));
  say("Showing route " + (n + 1) + ", " + C.fmtDuration(t.routes[n].duration) + ". The directions below are for this route.");
  lookAhead(t, n);
};
$("d-share").onclick = () => {
  if (!d.trip) return say("Get directions first, then share the trip.");
  call("copy", C.shareText(s, d.trip));
  say("The trip is copied. Paste it into an email or a message to share it.", "DONE");
};
const keepOf = p => ({ address: str(p, "address"), lat: +p.lat, lon: +p.lon });
$("d-plan").onclick = async () => {
  const t = d.trip;
  if (!t) return say("Get directions first, with a time in Arrive by.");
  if (!t.arrive) { say("Type when you want to get there in the Arrive by box, such as 5:30 PM, then choose Get directions again."); return $("d-arrive").focus(); }
  const r = t.routes[t.choice], arrive = Math.floor(t.arrive.getTime() / 1000), leave = arrive - r.duration - C.LEAVE_EARLY;
  if (arrive <= Date.now() / 1000) return say("That time has already passed.");
  const name = $("d-rname").value.trim() || "To " + str(t.b, "address");
  await call("planTrip", { id: String(Date.now()), name, from: keepOf(t.a), to: keepOf(t.b), mode: t.mode, arrive, leave, secs: r.duration });
  showTrips();
  let told = "Planned. You'll hear a reminder 10 minutes before " + C.fmtClock(leave) + ", and again when it's time to leave.";
  if (C.key(s) && t.mode === "DRIVE") told += " The leaving time is checked against traffic first.";
  if (!s.keep_watching) told += " Keep watching is off in Settings, so the reminders only come while the window is open.";
  say(told, "SAVED");
};
async function showTrips() {
  const now = Date.now() / 1000, live = (await call("trips")).filter(t => t.arrive >= now);
  rows($("d-trips"), live.map(t => str(t, "name") + ": leave by " + C.fmtClock(t.leave) + ", get there by " + C.fmtClock(t.arrive) + ". " + str(t.to, "address")),
    "No trips planned.", async i => {
      const t = live[i];
      if (await choose(str(t, "name"), ["Cancel this planned trip"]) !== 0) return;
      await call("cancelTrip", t.id); showTrips();
      say("Canceled " + str(t, "name") + ".", "REMOVED");
    });
}
$("d-nav").onclick = async () => {
  if (d.lastB) return openInMaps(d.lastB.lat, d.lastB.lon, d.lastMode === "FLY" ? null : d.lastMode);
  const to = $("d-to").value.trim();
  if (!to) return say("Type where you want to go first.");
  try { const got = await call("geocode", to); if (!got.length) return say("Couldn't find " + to + ".", "NONE"); openInMaps(got[0].lat, got[0].lon, C.MODE_CODES[$("d-mode").selectedIndex]); }
  catch (e) { say(e.message, "ERROR"); }
};
$("d-watch").onclick = async () => {
  if (!d.lastA || d.lastMode !== "DRIVE") return say("Get driving directions first, then watch the route.");
  const name = $("d-rname").value.trim() || "To " + str(d.lastB, "address");
  await call("watchRoute", name, keepOf(d.lastA), keepOf(d.lastB));
  await reload(); showRoutes();
  say(C.key(s) ? "Watching " + name + " for traffic." : "Watching " + name + ". Traffic alerts need a Google key; add one in Settings.", "SAVED");
};
$("d-check").onclick = checkNow;
async function showRoutes() {
  const rs = Array.isArray(s.routes) ? s.routes : [], tr = await call("traffic");
  rows($("d-routes"), rs.map(r => str(r, "name") + ": " + str(r.to, "address") + (tr[r.name] ? ". " + tr[r.name] : "")), "No routes watched.", async i => {
    const r = rs[i];
    if (await choose(str(r, "name"), ["Stop watching this route"]) !== 0) return;
    await call("stopWatching", r.name); await reload(); showRoutes();
    say("Stopped watching " + str(r, "name") + ".", "REMOVED");
  });
}
for (const c of document.querySelectorAll("[data-key]")) c.onchange = async () => { await call("set", c.dataset.key, c.checked); await reload(); };

// ----- places -----
let results = [];
async function showPlaces() { rows($("p-found"), [], "", () => {}); $("p-found").textContent = ""; showSaved(); }
async function find() {
  const q = $("p-find").value.trim();
  if (!q) return say("Type an address, a city and state, or a zip code first.");
  say("Looking for " + q + "...", "WORKING");
  try { results = await call("geocode", q); } catch (e) { return say(e.message, "ERROR"); }
  showFound();
  say(results.length ? results.length + " found. They are below the Use where I am now button. Pick one to save it." : "Nothing found for " + q + ". Try adding the city and state.", results.length ? "DONE" : "NONE");
}
$("p-go").onclick = find; onEnter($("p-find"), find);
$("p-me").onclick = () => whereAmI(p => { results = [p]; showFound(); say("Found you: " + str(p, "address") + ". " + str(p, "how"), "DONE"); });
function showFound() {
  rows($("p-found"), results.map(f => { const full = str(f, "full"); return full && !full.startsWith(str(f, "address")) ? str(f, "address") + ". " + full : str(f, "address"); }),
    "Nothing found yet.", async i => {
      const f = results[i], which = await choose(str(f, "address"), ["Save this place", "Directions to here", "Open in Google Maps"]);
      if (which === 0) savePlace(f);
      else if (which === 1) go("directions", { to: f });
      else if (which === 2) openInMaps(f.lat, f.lon, null);
    });
}
async function savePlace(f) {
  const ps = Array.isArray(s.places) ? s.places : [];
  let name = await ask("Name for this place", "A name, such as Home or Work", ps.length ? "" : "Home");
  if (name == null) return;
  if (!name) name = str(f, "address");
  const used = await call("addPlace", name, f);
  await reload(); showSaved();
  say("Saved " + used + "." + (used === name ? "" : " " + name + " is already a saved place, so this one is called " + used + ".")
    + " It's now the place you're looking at, and it will get weather alerts.", "SAVED");
}
function showSaved() {
  const ps = Array.isArray(s.places) ? s.places : [], cur = Math.min(s.current | 0, ps.length - 1);
  rows($("p-saved"), ps.map((p, i) => str(p, "name") + ", " + str(p, "address") + (i === cur ? ". Chosen now" : "")), "No saved places yet.", async i => {
    const p = ps[i], which = await choose(str(p, "name"), ["Look at this place", "Rename", "Remove"]);
    if (which === 0) { await call("set", "current", i); await reload(); showSaved(); say("Now looking at " + str(p, "name") + "."); }
    else if (which === 1) {
      const name = await ask("New name", "A name, such as Home or Work", str(p, "name"));
      if (!name) return;
      await call("renamePlace", i, name); await reload(); showSaved(); say("Renamed to " + name + ".");
    } else if (which === 2) {
      const wasChosen = i === cur;
      await call("removePlace", i); await reload(); showSaved();
      const now = place();
      say("Removed " + str(p, "name") + "." + (wasChosen && now ? " " + str(now, "name") + " is the place you're looking at now." : ""), "REMOVED");
    }
  });
}

// ----- settings -----
async function showSettings() {
  for (const c of document.querySelectorAll("#settings [data-key]")) c.checked = !!s[c.dataset.key];
  $("s-every").value = String([15, 30, 60, 120].includes(+s.check_minutes) ? +s.check_minutes : 15);
  $("s-lo").value = s.nice_min_f; $("s-hi").value = s.nice_max_f; $("s-tm").value = s.traffic_minutes;
  fillSelect($("s-vol"), Sounds.VOLUMES, s.sound_volume | 0);
  $("s-key").value = C.key(s);
  const box = $("s-sounds");
  if (!box.children.length) {
    for (const name of Sounds.ALL) {
      const b = document.createElement("button"); b.textContent = Sounds.MEANING[name];
      b.onclick = () => { Sounds.play({ sounds: true, sound_volume: s.sound_volume }, name); say(Sounds.MEANING[name] + "."); };
      box.append(b);
    }
    for (const [label, dx, dy] of [["A step east, in your right ear", 1, 0], ["A step west, in your left ear", -1, 0], ["A step north, higher", 0, -1], ["A step south, lower", 0, 1]]) {
      const b = document.createElement("button"); b.textContent = label;
      b.onclick = () => Sounds.move({ sounds: true, sound_volume: s.sound_volume }, dx, dy);
      box.append(b);
    }
  }
}
$("s-every").onchange = async () => { await call("set", "check_minutes", +$("s-every").value); await reload(); say("Talking Maps checks " + $("s-every").selectedOptions[0].text.toLowerCase() + "."); };
$("s-vol").onchange = async () => { await call("set", "sound_volume", $("s-vol").selectedIndex); await reload(); Sounds.play(s, "DONE"); };
$("s-nums").onclick = async () => {
  const v = ["s-lo", "s-hi", "s-tm"].map(id => $(id).value.trim());
  if (!v.every(x => /^-?\d+$/.test(x))) return say("Type whole numbers only.");
  await call("setMany", { nice_min_f: +v[0], nice_max_f: +v[1], traffic_minutes: +v[2] }); await reload();
  say("Saved.");
};
$("s-winnote").onclick = () => { call("open", "ms-settings:notifications"); say("Opening the notification settings in Windows."); };
$("s-savekey").onclick = async () => {
  const k = $("s-key").value.replace(/\s+/g, "");
  $("s-key").value = k;
  await call("set", "google_key", k); await reload();
  if (!k) return say("Key removed. Talking Maps will use the free services.");
  say("Saved. Testing the key...");
  try { await call("testKey", k); say("The key works.", "DONE"); } catch (e) { say("The key was saved, but Google said no: " + e.message, "ERROR"); }
};

// ----- help -----
const HELP = [
  "Getting around:",
  "Talking Maps is made for NVDA, JAWS and Narrator. Press Tab and Shift+Tab to move between buttons and boxes, "
    + "or read with the arrow keys. Headings divide each page, so the H key in NVDA and JAWS jumps between them. "
    + "Results such as the weather or directions are one line each, so the Down arrow reads the next one. "
    + "The status line at the top says what Talking Maps is doing, and your screen reader reads it when it changes.",
  "The first screen has the Location choice box, to switch between your saved places, a short weather summary, and a "
    + "button for each section. The Go menu (Alt+G) opens each section: Control+1 Weather, Control+2 Alerts, Control+3 "
    + "Explore the map, Control+4 Nearby, Control+5 Directions, Control+6 Places, Control+7 Settings, F1 Help, and "
    + "Control+0 or Alt+Left Arrow for the first screen.",
  "Closing the window keeps Talking Maps watching in the notification area, by the clock on the taskbar. Its icon "
    + "there opens it again. To stop it, choose Exit Talking Maps in the File menu or on that icon. Escape hides the window.",
  "Getting started:",
  "Open Places. Type your address, a city and state, or a zip code, and choose Find. Or choose Use where I am now, "
    + "which works it out from your internet connection and may only find your city. Choose the right address in the "
    + "list, choose Save this place, and give it a name such as Home. Then the weather fills in.",
  "Weather:",
  "The weather now, the rain outlook, the next 12 hours and 7 days.",
  "Alerts:",
  "Weather alerts for this place, and your recent notifications. Talking Maps checks every saved place in the background, "
    + "every 15 minutes or as you choose in Settings. It tells you about severe weather, rain or snow starting or coming "
    + "soon, nice sunny days, traffic on routes you watch, and when to leave for trips you plan. It tells you with a "
    + "Windows notification, and by speaking aloud with a Windows voice. Turn either off in Settings. F5 checks every "
    + "place now. If a check fails, Alerts says so, and Talking Maps tells you when checks have been failing for half an hour.",
  "Explore the map:",
  "Move north, south, east and west, and Talking Maps says how far you went and what's there. On the move buttons, the "
    + "arrow keys move too, and Plus and Minus zoom. Zoom in for smaller moves, zoom out for bigger ones. Find places "
    + "near here looks around the spot you've moved to.",
  "Nearby:",
  "Pick a kind of place, or type a name such as Dunkin or Krispy Kreme, then choose Find. The list is nearest first, with "
    + "the distance and direction, and the phone number and opening hours when they're known. With a Google key, gas "
    + "stations include their prices. Choose a place for directions, Google Maps, calling it, or saving it.",
  "Directions:",
  "Type where to go, pick how to travel, then choose Get directions. Directions to the nearest one with this name finds "
    + "the nearest place with that name, such as the nearest Dunkin. For a city far away, choose Flying to hear the "
    + "straight-line distance, the nearest airports and about how long the flight takes. Open the trip in Google Maps "
    + "shows it in your web browser. Watch this route sends traffic alerts when the drive is slower than usual (needs a Google key).",
  "Trips, like the Waze app:",
  "Arrive by: type when you want to get there, such as 5:30 PM, tomorrow 8 AM or Friday 9 AM. The directions then say when "
    + "to leave, with 5 minutes to spare. Leave it empty to go now; the directions say when you'll get there.",
  "Remind me when to leave: after directions with an Arrive by time, this plans the trip. You hear a reminder 10 minutes "
    + "before it's time to leave, and again when it is. With a Google key, the leaving time is checked against traffic "
    + "ahead of time. Planned trips are listed at the bottom of Directions; choose one to cancel it.",
  "Route choice: when there's more than one way to go, pick one here. Each choice says how long it takes, how far it is, "
    + "the main roads, and any tolls.",
  "Avoid tolls, Avoid highways, Avoid ferries: for driving. These need a Google key; the free directions can't avoid them.",
  "What's ahead: the directions list sharp curves, railroad crossings, speed cameras, speed bumps and toll booths, each "
    + "under the step where it is. With a Google key they also list traffic jams and slow traffic, and what the tolls "
    + "cost. Crossings, cameras and bumps come from OpenStreetMap, are looked up a few seconds after the directions "
    + "appear, and only for trips under 150 miles.",
  "Share trip: copies where you're going, when you'll get there and a map link, to paste into an email or a message.",
  "Sound effects:",
  "Short sounds tell you what happened before the voice does: a soft tick when a search starts, a rising chime when "
    + "something is found, one low note when nothing is, and a falling buzz when something goes wrong. Three rising notes "
    + "mean a place is saved, two falling notes that something is removed, and a ding-ding that directions are ready.",
  "On Explore the map, each move is a footstep: east is heard in your right ear and west in your left, north is higher "
    + "and south lower. A sweep up or down means you zoomed in or out, and a dull thud that you can't go further.",
  "Alerts have their own sounds: a pulsing siren for severe weather, water drops for rain or snow, a bright chime for a "
    + "nice day, horn honks for traffic, and four rising notes when it's time to leave.",
  "In Settings, under Sound effects, turn them off or choose Quiet, Medium or Loud. Hear every sound plays each one with what it means.",
  "Where the information comes from:",
  "Without a Google key: OpenStreetMap, Open-Meteo weather, and US National Weather Service alerts. With a Google key, "
    + "added in Settings: Google's maps, places, directions and weather. Flight times are estimates from the distance, "
    + "not real flight schedules. Always check signs and the road around you; directions can be wrong.",
];
async function showHelp(first) {
  $("help-title").textContent = first === true ? "Welcome to Talking Maps" : "Help";
  lines($("h-out"), (first === true ? ["Weather, maps, places nearby, directions and alerts, made to work with NVDA, JAWS and Narrator."] : []).concat(HELP));
}
$("h-done").onclick = () => go("main");

// Escape hides the window, as long as no dialog is open (there it closes the dialog).
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("dlg").open && !e.defaultPrevented) call("hide"); });

// ---------- starting ----------
(async () => {
  await reload();
  const first = await call("seenHelp");
  if (first || s.help_at_start) go("help", true); else go("main");
})();
