// Talking Maps for Windows: your settings, saved places, watched routes and planned trips, and the watcher
// that checks them in the background (Checker.java and Store.java of the phone version). It looks at every
// saved place and watched route, then decides what to tell you about: severe weather, rain or snow starting
// or coming soon, a nice sunny day, and traffic. It also gives the reminders for planned trips, on time.
// Copyright (C) 2026 Josh. GPL-3.0-or-later.
"use strict";
const fs = require("fs");
const path = require("path");
const Core = require("./www/core.js");
const { str, has } = Core;

let dir = null, tell = null;   // where things are kept; how to tell you (set by main.js)
function init(folder, teller) { dir = folder; tell = teller; fs.mkdirSync(dir, { recursive: true }); }

// ---------- what is kept ----------
function defaults() {
  return { google_key: "", metric: false, check_minutes: 15, alert_severe: true, alert_rain: true, alert_sunny: true,
    alert_traffic: true, nice_min_f: 65, nice_max_f: 85, traffic_minutes: 10, speak_alerts: true, notify: true,
    keep_watching: true, help_at_start: false, places: [], current: 0, routes: [], avoid_tolls: false,
    avoid_highways: false, avoid_ferries: false, sounds: true, sound_volume: 1, start_with_windows: true };
}
function read(name, empty) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, name + ".json"), "utf8")); } catch (e) { return empty; }
}
function write(name, value) {
  const f = path.join(dir, name + ".json");
  fs.writeFileSync(f + ".new", JSON.stringify(value));
  fs.renameSync(f + ".new", f);
}
function settings() { return Object.assign(defaults(), read("settings", {})); }
function save(s) { write("settings", s); }
function set(key, value) { const s = settings(); s[key] = value; save(s); schedule(); return s; }
function state() {
  const st = read("state", {});
  for (const k of ["seen_alerts", "rain", "sunny", "traffic", "trips_told"]) if (!st[k] || typeof st[k] !== "object") st[k] = {};
  if (!Array.isArray(st.history)) st.history = [];
  return st;
}
function saveState(st) { if (st.history.length > 200) st.history = st.history.slice(-200); write("state", st); }
function trips() { const t = read("trips", []); return Array.isArray(t) ? t : []; }
function saveTrips(t) { write("trips", t); }
const places = s => Array.isArray(s.places) ? s.places : [];
function current(s) { const p = places(s); if (!p.length) return null; const i = s.current | 0; return p[i >= 0 && i < p.length ? i : 0]; }
/** Save a place and make it the chosen one. A different place may already have the name asked for: then this
 *  one gets a number after it, such as "Springfield 2". Returns the name it was saved under. */
function addPlace(name, f) {
  const s = settings();
  const p = { name, address: str(f, "address"), lat: +f.lat, lon: +f.lon, city: str(f, "city"), state: str(f, "state"),
    zip: str(f, "zip"), country: str(f, "country") };
  const list = places(s), named = n => list.some(x => str(x, "name").toLowerCase() === n.toLowerCase());
  for (const x of list) {
    if (str(x, "name").toLowerCase() === name.toLowerCase() && Core.placeKey(x) !== Core.placeKey(p)) {
      let n = 2; while (named(name + " " + n)) n++;
      p.name = name + " " + n; break;
    }
  }
  const keep = list.filter(o => str(o, "name").toLowerCase() !== p.name.toLowerCase());
  keep.push(p);
  s.places = keep; s.current = keep.length - 1;
  save(s); schedule();
  return p.name;
}
function removePlace(index) {
  const s = settings(), cur = s.current | 0, keep = places(s).filter((_, i) => i !== index);
  const now = cur === index ? 0 : cur > index ? cur - 1 : cur;
  s.places = keep; s.current = Math.max(0, Math.min(now, keep.length - 1));
  save(s); schedule();
}
function renamePlace(index, name) { const s = settings(); if (s.places[index]) s.places[index].name = name; save(s); }
const whenNow = () => new Date().toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" }).replace(",", "");

// ---------- what is known about each place ----------
const CACHE = new Map();     // the last weather and alerts got for each place, by place key
const TRAFFIC = new Map();   // what the traffic is like on each watched route, from the last check
/** Keep what a check got for a place, and return what is now known. A failed check never wipes out weather
 *  already known, and never becomes "no alerts": alerts already known stay, with the error. */
function keep(k, got) {
  const old = CACHE.get(k), now = Object.assign({}, got);
  if (old) {
    if (now.weather == null) now.weather = old.weather;
    if (now.alerts == null && now.alertsError && old.alerts && old.alerts.length) now.alerts = old.alerts;
    if (!now.alertsAsked && old.alertsAsked) { now.alerts = old.alerts; now.alertsAsked = true; now.alertsError = old.alertsError; }
  }
  CACHE.set(k, now);
  return now;
}
const cached = p => p ? CACHE.get(Core.placeKey(p)) || null : null;
async function loadWeather(p) { return keep(Core.placeKey(p), await Core.fetchAll(settings(), p, true)); }

// ---------- checking ----------
let checking = false;
/** Check everything now. Returns what to say about it, or null if a check was already going. */
async function checkAll(manual) {
  if (checking) return null;
  checking = true;
  try { return await check(manual); } finally { checking = false; }
}
async function check(manual) {
  const s = settings(), ps = places(s), rs = Array.isArray(s.routes) ? s.routes : [];
  if (!ps.length && !rs.length) return "There is nothing to check yet. Save a place first, in Places.";
  const got = new Map();
  for (const p of ps) got.set(Core.placeKey(p), [p, await Core.fetchAll(s, p, !!s.alert_severe)]);
  const routes = new Map(), key = Core.key(s);
  if (key && s.alert_traffic) {
    for (const r of rs) {
      // Google only. The free router knows nothing about traffic, so its answer must never be read as
      // "traffic is normal".
      try { routes.set(str(r, "name"), [r, await Core.googleRoute(key, r.from, r.to, "DRIVE", !!s.metric, null, 0, false), null]); }
      catch (e) { routes.set(str(r, "name"), [r, null, Core.why(e)]); }
    }
  }
  const told = [];
  const said = evaluate(s, got, routes, manual, told);
  speakAll(s, told);
  return said;
}
function evaluate(s, ps, routes, manual, out) {
  const st = state(), now = Math.floor(Date.now() / 1000), d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let told = 0;
  const noWeather = [], noAlerts = [], noTraffic = [];
  let nothing = ps.size > 0;
  for (const [k, [p, fresh]] of ps) {
    const name = str(p, "name") || str(p, "city") || "your place";
    if (fresh.weatherError) noWeather.push([name, fresh.weatherError]);
    if (fresh.alertsError) noAlerts.push([name, fresh.alertsError]);
    if (fresh.weather != null || fresh.alerts != null) nothing = false;
    const alerts = fresh.alerts, w = fresh.weather;
    keep(k, fresh);
    // Severe weather: tell about each alert once. An alert is remembered for two days after it was last there,
    // so it isn't told again when one check comes back empty by mistake, or another service answers.
    if (alerts != null) {
      const old = st.seen_alerts[k], seen = {};
      if (Array.isArray(old)) for (const id of old) seen[id] = now;
      else if (old && typeof old === "object") for (const id of Object.keys(old)) if (now - old[id] < 48 * 3600) seen[id] = old[id];
      for (const a of alerts) {
        const id = str(a, "id");
        if (!has(seen, id)) {
          let body = str(a, "title");
          if (str(a, "ends")) body += " Until " + str(a, "ends") + ".";
          const instr = str(a, "instruction");
          if (instr) body += " " + instr.slice(0, 300);
          const sev = str(a, "severity");
          out.push([`Weather alert for ${name}`, body, sev === "severe" || sev === "extreme"]);
          told++;
        }
        seen[id] = now;
      }
      st.seen_alerts[k] = seen;
    }
    if (w == null) continue;
    const n = w.now || {}, hours = Array.isArray(w.hours) ? w.hours : [], unit = Core.unit(s, w);
    // Rain or snow: tell when it starts, or is likely within 2 hours.
    if (s.alert_rain) {
      const r = st.rain[k] || (st.rain[k] = { active: false, at: 0 });
      const raining = Core.wet(n);
      let soon = null;
      for (let i = 1; i < Math.min(3, hours.length); i++) { const h = hours[i]; if (Core.wet(h) || (+h.rain_chance || 0) >= 60) { soon = h; break; } }
      if (raining || soon) {
        if (!r.active && now - (r.at || 0) > 3 * 3600) {
          let what, body;
          if (raining) {
            what = Core.wetWord(str(n, "kind"), n.temp, unit);
            body = "It's " + (what === "snow" ? "snowing" : "raining") + " at " + name + " now: " + str(n, "text") + ", " + Core.t(n, "temp") + unit + ".";
          } else {
            what = Core.wetWord(str(soon, "kind"), soon.temp, unit);
            const when = (str(soon, "label") + " " + Core.clockName(str(w, "zone"))).trim();
            body = Core.cap(what) + " is likely at " + name + " around " + when + ", " + (+soon.rain_chance || 0) + " percent chance, about "
              + Core.t(soon, "temp") + unit + ". Now it's " + Core.t(n, "temp") + unit + ".";
          }
          out.push([Core.cap(what) + " at " + name, body, false]);
          told++;
          r.active = true; r.at = now;
        }
      } else r.active = false;
    }
    // Sunny: once a day, when it's nice out.
    if (s.alert_sunny && st.sunny[k] !== today) {
      let lo = +s.nice_min_f || 65, hi = +s.nice_max_f || 85;
      if (unit === "°C") { lo = (lo - 32) * 5 / 9; hi = (hi - 32) * 5 / 9; }
      const dry = hours.slice(0, 3).every(h => (+h.rain_chance || 0) < 20), hour = d.getHours();
      if (n.is_day && str(n, "kind") === "clear" && has(n, "temp") && lo <= n.temp && n.temp <= hi && dry && hour >= 8 && hour <= 18) {
        out.push(["Nice day at " + name, "It's nice outside at " + name + ": " + str(n, "text") + " and " + n.temp + unit + ". No rain expected soon.", false]);
        told++;
        st.sunny[k] = today;
      }
    }
  }
  // Traffic on watched routes. Only what this check found is kept.
  let roads = [];
  TRAFFIC.clear();
  for (const [rname, [, res, err0]] of routes) {
    let err = err0;
    if (res && !err && res.normal == null) err = "Google sent no usual travel time to compare with";
    if (err || !res) { TRAFFIC.set(rname, "Couldn't check: " + err); noTraffic.push([rname, err || "No answer"]); continue; }
    const dur = res.duration, delay = Math.max(0, dur - res.normal);
    const line = Core.fmtDuration(dur) + " now" + (delay >= 60 ? ", " + Core.fmtDuration(delay) + " slower than usual" : ", traffic is normal");
    TRAFFIC.set(rname, line);
    roads.push(rname + ": " + line + ".");
    const t = st.traffic[rname] || (st.traffic[rname] = { at: 0, delay: 0 });
    if (delay >= (+s.traffic_minutes || 10) * 60) {
      if (now - t.at > 45 * 60 || delay > t.delay + 600) {
        out.push(["Traffic on " + rname, "The drive is " + Core.fmtDuration(delay) + " slower than usual. It takes " + Core.fmtDuration(dur) + " now"
          + (res.summary ? ", via " + res.summary : "") + ".", delay >= 20 * 60]);
        told++;
        t.at = now; t.delay = delay;
      }
    } else if (delay < 300) { t.at = 0; t.delay = 0; }
  }
  // What couldn't be checked, in plain sentences.
  const bad = [];
  if (nothing && noWeather.length) {
    const who = ps.size > 1 ? "any place" : noWeather[0][0];
    bad.push("Couldn't check " + who + ". " + noWeather[0][1].replace(/\.+$/, "") + ".");
  } else {
    bad.push(...Core.couldnt("get the weather for", noWeather), ...Core.couldnt("check the weather alerts for", noAlerts));
  }
  bad.push(...Core.couldnt("check the traffic on", noTraffic));
  // The watcher says so itself, once, when checks have been failing for half an hour, and once more when they
  // work again. Its silence must not be taken to mean there is nothing to tell.
  if (bad.length) {
    if (!st.trouble_since) st.trouble_since = now;
    if (!manual && !st.trouble_told && now - st.trouble_since >= 30 * 60) {
      out.push(["Talking Maps: some checks are failing", "Since " + Core.fmtClock(st.trouble_since) + ": " + bad.join(" "), false]);
      st.trouble_told = true;
    }
  } else {
    if (st.trouble_told && !manual) out.push(["Talking Maps can check again", "The checks that were failing work again.", false]);
    st.trouble_since = 0; st.trouble_told = false;
  }
  tellAll(s, st, out);
  if (!manual) return "";
  const count = told + " new alert" + (told === 1 ? "" : "s") + ".";
  if (Array.isArray(s.routes) && s.routes.length) {
    if (!Core.key(s)) roads = ["Traffic wasn't checked. It needs a Google key."];
    else if (!s.alert_traffic) roads = ["Traffic wasn't checked. Traffic alerts are turned off."];
  }
  const say = [];
  if (!bad.length) say.push("Checked every place. " + count);
  else { say.push(...bad); if (!nothing) say.push("Otherwise, " + count); }
  say.push(...roads);
  return say.join(" ");
}
/** The sound effect for an alert, from its title. */
function alertSound(title, urgent) {
  if (title.startsWith("Weather alert")) return "SEVERE";
  if (title.startsWith("Leave soon") || title.startsWith("Time to leave")) return "LEAVE";
  if (title.startsWith("Traffic on")) return "TRAFFIC";
  if (title.startsWith("Nice day")) return "SUNNY";
  if (title.startsWith("Talking Maps: some checks are failing")) return "ERROR";
  if (title.startsWith("Talking Maps can check again")) return "DONE";
  return urgent ? "SEVERE" : "RAIN";
}
/** Keep things told in the history, then show them and play their sounds. st is saved here. */
function tellAll(s, st, out) {
  const when = whenNow();
  for (const [title, body] of out) st.history.push({ when, title, body });
  saveState(st);
  for (const [title, body, urgent] of out) tell.show(s, title, body, urgent, alertSound(title, urgent));
}
function speakAll(s, out) { if (s.speak_alerts && out.length) tell.speak(out.map(m => m[0] + ". " + m[1])); }
function clearHistory() { const st = state(); st.history = []; saveState(st); }
const history = () => state().history;

// ---------- planned trips ----------
/** Planned trips: a reminder 10 minutes before it's time to leave, and another when it is. refresh: with a
 *  Google key, driving trips are checked against traffic 45 minutes ahead, and the time to leave is moved to fit. */
async function checkTrips(refresh) {
  const s = settings(), now = Math.floor(Date.now() / 1000), fresh = new Map(), asked = new Set(), told0 = state().trips_told;
  for (const t of trips()) {
    const id = str(t, "id"), k = told0[id];
    if (refresh && Core.key(s) && t.mode === "DRIVE" && !(k && k.fresh) && now >= t.leave - 45 * 60 && now < t.arrive) {
      asked.add(id);
      try { fresh.set(id, (await Core.googleRoute(Core.key(s), t.from, t.to, "DRIVE", !!s.metric, Core.avoidOf(s), Math.max(now, t.leave), false)).duration); }
      catch (e) { /* the plan stays as it was */ }
    }
  }
  const out = [], st = state(), told = st.trips_told, keepTrips = [], ids = new Set();
  let changed = false;
  for (const t of trips()) {
    const id = str(t, "id"), arrive = +t.arrive;
    if (now > arrive) { changed = true; continue; }
    const k = told[id] || (told[id] = { fresh: false, soon: false, now: false });
    if (asked.has(id)) {
      k.fresh = true;
      if (fresh.has(id)) { t.secs = fresh.get(id); t.leave = arrive - t.secs - Core.LEAVE_EARLY; changed = true; }
    }
    const leave = +t.leave, secs = +t.secs, to = str(t.to, "address"), name = str(t, "name");
    if (!k.soon && leave - 10 * 60 <= now && now < leave) {
      k.soon = true;
      out.push(["Leave soon: " + name, "Leave by " + Core.fmtClock(leave) + " to get to " + to + " by " + Core.fmtClock(arrive)
        + ". The trip takes about " + Core.fmtDuration(secs) + ".", false]);
    } else if (!k.now && now >= leave) {
      k.now = true; k.soon = true;
      const body = now - leave < 5 * 60 ? "Time to leave for " + to + ", to get there by " + Core.fmtClock(arrive) + "."
        : "You're running late for " + to + ". Leaving now, you'll get there about " + Core.fmtClock(now + secs)
          + ", and you wanted to be there by " + Core.fmtClock(arrive) + ".";
      out.push(["Time to leave: " + name, body, true]);
    }
    keepTrips.push(t); ids.add(id);
  }
  for (const id of Object.keys(told)) if (!ids.has(id)) delete told[id];
  if (changed) saveTrips(keepTrips);
  tellAll(s, st, out);
  speakAll(s, out);
  return out;
}
function planTrip(plan) {
  const all = trips(); all.push(plan); all.sort((x, y) => x.arrive - y.arrive); saveTrips(all); schedule();
}
function cancelTrip(id) { saveTrips(trips().filter(x => str(x, "id") !== id)); schedule(); }
function watchRoute(name, from, to) {
  const s = settings();
  s.routes = (s.routes || []).filter(r => str(r, "name") !== name);
  s.routes.push({ name, from, to });
  save(s); schedule();
}
function stopWatching(name) { const s = settings(); s.routes = (s.routes || []).filter(r => str(r, "name") !== name); save(s); schedule(); }
const traffic = () => Object.fromEntries(TRAFFIC);

// ---------- the timers ----------
let every = null, tripTimer = null, lastCheck = 0;
/** The background checks, every 15 minutes or as chosen, and the alarm for the next thing a planned trip needs. */
function schedule() {
  const s = settings();
  scheduleTrips();
  const any = places(s).length || (s.routes || []).length || trips().length;
  clearInterval(every); every = null;
  if (!s.keep_watching || !any) return;
  const minutes = Math.max(15, +s.check_minutes || 15);
  every = setInterval(background, 60 * 1000);   // looks each minute; checks when it's time (also after sleep)
  every.minutes = minutes;
}
async function background() {
  const minutes = every ? every.minutes : 15;
  if (Date.now() - lastCheck < minutes * 60 * 1000 - 5000) return;
  lastCheck = Date.now();
  try { await checkAll(false); } catch (e) { /* the next check tries again */ }
  try { await checkTrips(true); } catch (e) { /* the alarm tries again */ }
  scheduleTrips();
}
function scheduleTrips() {
  clearTimeout(tripTimer); tripTimer = null;
  const told = state().trips_told, now = Math.floor(Date.now() / 1000);
  let next = Infinity;
  for (const t of trips()) {
    const k = told[str(t, "id")];
    if (!k || !k.soon) next = Math.min(next, t.leave - 10 * 60);
    if (!k || !k.now) next = Math.min(next, t.leave);
    next = Math.min(next, t.arrive + 1);
  }
  if (next === Infinity) return;
  // Long waits are cut into pieces of at most 10 minutes, so the time is right again after the computer sleeps.
  const wait = Math.min(Math.max(next, now + 5) - now, 600) * 1000;
  tripTimer = setTimeout(async () => {
    if (Math.floor(Date.now() / 1000) >= next) { try { await checkTrips(false); } catch (e) { /* tried again below */ } }
    scheduleTrips();
  }, wait);
}
/** Start watching: the first check comes a minute after Talking Maps starts. */
function start() { lastCheck = Date.now() - (Math.max(15, +settings().check_minutes || 15) - 1) * 60 * 1000; schedule(); }

module.exports = { init, start, schedule, settings, save, set, state, saveState, trips, places, current, addPlace, removePlace,
  renamePlace, cached, loadWeather, checkAll, checkTrips, planTrip, cancelTrip, watchRoute, stopWatching, traffic,
  history, clearHistory, alertSound };
