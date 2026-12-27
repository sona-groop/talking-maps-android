// Talking Maps for Windows: the part that talks to the map and weather services and turns their answers into
// plain sentences. It is Core.java of Talking Maps for Android, sentence for sentence, in JavaScript.
// Copyright (C) 2026 Josh. GPL-3.0-or-later.
// It runs in the background part of the app (with Node, which reaches the map services) and in the window
// (for the sentences only).
(function (root) {
"use strict";

const UA = "TalkingMaps/1.2 (accessible maps and weather for Windows)";
class NetError extends Error {}

const CATEGORY_NAMES = ["Everything", "Restaurants", "Coffee and donuts", "Groceries", "Gas stations",
  "Pharmacies", "Hospitals and doctors", "Banks and ATMs", "Parks", "Bus and train stops", "Hotels", "Shopping",
  "Libraries and post offices", "Airports"];
const CATEGORY_GOOGLE = [[], ["restaurant", "fast_food_restaurant"], ["cafe", "coffee_shop", "donut_shop"],
  ["grocery_store", "supermarket", "convenience_store"], ["gas_station"], ["pharmacy", "drugstore"],
  ["hospital", "doctor"], ["bank", "atm"], ["park"],
  ["bus_stop", "bus_station", "train_station", "transit_station", "subway_station"], ["lodging"],
  ["shopping_mall", "department_store", "clothing_store", "store"], ["library", "post_office"], ["airport"]];
const CATEGORY_OSM = [
  ['["amenity"]', '["shop"]', '["leisure"="park"]', '["tourism"]'],
  ['["amenity"~"^(restaurant|fast_food|food_court)$"]'],
  ['["amenity"="cafe"]', '["shop"~"^(coffee|bakery)$"]', '["cuisine"~"donut|coffee"]'],
  ['["shop"~"^(supermarket|convenience|grocery|greengrocer)$"]'], ['["amenity"="fuel"]'],
  ['["amenity"="pharmacy"]', '["shop"="chemist"]'], ['["amenity"~"^(hospital|clinic|doctors)$"]'],
  ['["amenity"~"^(bank|atm)$"]'], ['["leisure"="park"]'],
  ['["highway"="bus_stop"]', '["railway"~"^(station|halt|tram_stop)$"]', '["public_transport"="station"]'],
  ['["tourism"~"^(hotel|motel|guest_house)$"]'], ['["shop"]'], ['["amenity"~"^(library|post_office)$"]'],
  ['["aeroway"="aerodrome"]["iata"]']];
const CATEGORY_WORDS = [["restaurant", "cafe", "supermarket", "pharmacy", "gas station", "park"],
  ["restaurant", "fast food"], ["cafe", "donut", "bakery"], ["supermarket", "convenience store"], ["gas station"],
  ["pharmacy"], ["hospital", "clinic", "doctor"], ["bank", "atm"], ["park"], ["bus stop", "train station"],
  ["hotel", "motel"], ["mall", "department store", "shop"], ["library", "post office"], ["airport"]];
const RADII_MILES = [0.5, 1, 2, 5, 10, 25];
const MODE_NAMES = ["Driving", "Walking", "Bicycling", "Bus and train (needs Google key)", "Flying (estimate)"];
const MODE_CODES = ["DRIVE", "WALK", "BICYCLE", "TRANSIT", "FLY"];
const US_STATES = {};
{
  const s = ["AL", "Alabama", "AK", "Alaska", "AZ", "Arizona", "AR", "Arkansas", "CA", "California", "CO", "Colorado",
    "CT", "Connecticut", "DE", "Delaware", "FL", "Florida", "GA", "Georgia", "HI", "Hawaii", "ID", "Idaho", "IL", "Illinois",
    "IN", "Indiana", "IA", "Iowa", "KS", "Kansas", "KY", "Kentucky", "LA", "Louisiana", "ME", "Maine", "MD", "Maryland",
    "MA", "Massachusetts", "MI", "Michigan", "MN", "Minnesota", "MS", "Mississippi", "MO", "Missouri", "MT", "Montana",
    "NE", "Nebraska", "NV", "Nevada", "NH", "New Hampshire", "NJ", "New Jersey", "NM", "New Mexico", "NY", "New York",
    "NC", "North Carolina", "ND", "North Dakota", "OH", "Ohio", "OK", "Oklahoma", "OR", "Oregon", "PA", "Pennsylvania",
    "RI", "Rhode Island", "SC", "South Carolina", "SD", "South Dakota", "TN", "Tennessee", "TX", "Texas", "UT", "Utah",
    "VT", "Vermont", "VA", "Virginia", "WA", "Washington", "WV", "West Virginia", "WI", "Wisconsin", "WY", "Wyoming",
    "DC", "District of Columbia", "PR", "Puerto Rico"];
  for (let i = 0; i < s.length; i += 2) US_STATES[s[i]] = s[i + 1];
}

// ---------- small helpers ----------
const str = (o, k) => (o == null || o[k] == null) ? "" : String(o[k]);
const has = (o, k) => o != null && o[k] != null;
const obj = (o, k) => (o && o[k] && typeof o[k] === "object" && !Array.isArray(o[k])) ? o[k] : {};
const arr = (o, k) => (o && Array.isArray(o[k])) ? o[k] : [];
const join = (sep, parts) => parts.filter(p => p != null && p !== "").join(sep);
const num = v => (v == null || v === "" || isNaN(Number(v))) ? NaN : Number(v);
const fmt1 = n => n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt0 = n => Math.round(n).toLocaleString("en-US");
const qs = p => Object.entries(p).map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(String(v))).join("&");

let nominatimLast = 0, nominatimQueue = Promise.resolve();
async function fetchBytes(url, params, body, type, headers, timeoutSec) {
  if (params && Object.keys(params).length) url += (url.includes("?") ? "&" : "?") + qs(params);
  let host;
  try { host = new URL(url).host; } catch (e) { host = url; }
  // OpenStreetMap's address search allows one request a second.
  if (host.includes("nominatim")) {
    const mine = nominatimQueue.then(async () => {
      const wait = nominatimLast + 1100 - Date.now();
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      nominatimLast = Date.now();
    });
    nominatimQueue = mine.catch(() => {});
    await mine;
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), (timeoutSec || 25) * 1000);
  let res;
  try {
    const h = Object.assign({ "User-Agent": UA }, headers || {});
    if (body != null) h["Content-Type"] = type;
    res = await fetch(url, { method: body != null ? "POST" : "GET", headers: h, body: body != null ? body : undefined, signal: ctl.signal });
  } catch (e) {
    throw new NetError("Couldn't reach " + host + ". Check the internet connection.");
  } finally { clearTimeout(timer); }
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.status >= 400) {
    let msg = "";
    try {
      let err = JSON.parse(buf.toString("utf8"));
      if (Array.isArray(err) && err.length) err = err[0];
      if (err && typeof err === "object") {
        const inner = err.error;
        if (inner && typeof inner === "object") msg = str(inner, "message");
        else if (typeof inner === "string") msg = inner;
        msg = msg || str(err, "reason") || str(err, "message") || str(err, "detail") || str(err, "title");
      }
    } catch (e) { /* not JSON */ }
    const who = host.includes("google") ? "Google" : host;
    throw new NetError(who + " said: " + (msg || res.statusText || "a problem") + " (error " + res.status + ")");
  }
  return buf;
}
async function json(url, params, data, headers, timeout) {
  let body = null, type = null;
  if (data && typeof data === "object") { body = JSON.stringify(data); type = "application/json"; }
  else if (typeof data === "string") { body = data; type = "application/x-www-form-urlencoded"; }
  const b = await fetchBytes(url, params, body, type, headers, timeout);
  try { return JSON.parse(b.toString("utf8")); }
  catch (e) { throw new NetError(url.replace(/^https?:\/\/([^/]+).*$/, "$1") + " sent something that isn't readable."); }
}
async function jobj(url, params, data, headers) {
  const r = await json(url, params, data, headers, 25);
  if (r && typeof r === "object" && !Array.isArray(r)) return r;
  throw new NetError("The map service sent an answer that isn't readable.");
}
async function jarr(url, params) {
  const r = await json(url, params, null, null, 25);
  if (Array.isArray(r)) return r;
  if (r && has(r, "error")) throw new NetError("OpenStreetMap said: " + str(r, "error"));
  return [];
}
const why = e => e instanceof NetError ? e.message : "Something went wrong: " + e;
const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
function milesBetween(aLat, aLon, bLat, bLon) {
  const r = 3958.8, p1 = rad(aLat), p2 = rad(bLat), dp = p2 - p1, dl = rad(bLon - aLon);
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}
function bearing(aLat, aLon, bLat, bLon) {
  const p1 = rad(aLat), p2 = rad(bLat), dl = rad(bLon - aLon);
  const x = Math.sin(dl) * Math.cos(p2), y = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (deg(Math.atan2(x, y)) + 360) % 360;
}
const DIRS8 = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const DIRS16 = ["north", "north northeast", "northeast", "east northeast", "east", "east southeast", "southeast",
  "south southeast", "south", "south southwest", "southwest", "west southwest", "west", "west northwest", "northwest", "north northwest"];
function compass(d, points = 8) {
  const names = points === 8 ? DIRS8 : DIRS16;
  return names[Math.floor((((d % 360) + 360) % 360) / (360 / points) + 0.5) % points];
}
const dirFrom = (a, b) => compass(bearing(a.lat, a.lon, b.lat, b.lon));
const miles = (a, b) => milesBetween(a.lat, a.lon, b.lat, b.lon);
function fmtDistance(mi, metric) {
  if (metric) {
    const km = mi * 1.609344;
    if (km < 1) return Math.round(km * 100) * 10 + " meters";
    return (km < 100 ? fmt1(km) : fmt0(km)) + " kilometers";
  }
  if (mi < 0.1) return Math.round(mi * 528) * 10 + " feet";
  if (mi < 100) { const n = mi.toFixed(1); return n === "1.0" ? n + " mile" : n + " miles"; }
  return fmt0(mi) + " miles";
}
const fmtMeters = (m, metric) => fmtDistance(m / 1609.344, metric);
function fmtDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "less than a minute";
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return join(" ", [h > 0 ? h + " hour" + (h !== 1 ? "s" : "") : "", m > 0 ? m + " minute" + (m !== 1 ? "s" : "") : ""]);
}
const fmtHour = h => ((h % 12) === 0 ? 12 : h % 12) + (h < 12 ? " AM" : " PM");

// ---- time zones: what the clock at a place shows, against this computer's ----
function offsetMinutes(zone, date) {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date);
    const g = t => +p.find(x => x.type === t).value;
    const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
    return Math.round((asUtc - date.getTime()) / 60000);
  } catch (e) { return null; }
}
const hereOffset = date => -date.getTimezoneOffset();
function clockName(zone, when = new Date()) {
  const o = offsetMinutes(zone, when);
  if (o == null || o === hereOffset(when)) return "";
  if (zone.includes("/") && !zone.startsWith("Etc/")) return zone.slice(zone.lastIndexOf("/") + 1).replace(/_/g, " ") + " time";
  return "local time there";
}
const DAYNAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const hm = (h, m) => `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
function fmtLocalTime(iso, zone, named) {
  if (!iso) return "unknown";
  const hasOffset = /([zZ]|[+-]\d\d:?\d\d)$/.test(iso);
  if (!hasOffset) {
    const m = iso.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/);
    if (!m) return iso;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return DAYNAMES[d.getDay()] + " " + hm(+m[4], +m[5]);
  }
  const t = new Date(iso);
  if (isNaN(t)) return iso;
  const o = zone ? offsetMinutes(zone, t) : null;
  if (o == null) {
    if (/[zZ]$|[+-]00:?00$/.test(iso)) return DAYNAMES[t.getDay()] + " " + hm(t.getHours(), t.getMinutes()) + (named ? " by this computer's clock" : "");
    const om = iso.match(/([+-])(\d\d):?(\d\d)$/);
    const off = om ? (om[1] === "-" ? -1 : 1) * (+om[2] * 60 + +om[3]) : 0;
    const there = new Date(t.getTime() + off * 60000);
    return DAYNAMES[there.getUTCDay()] + " " + hm(there.getUTCHours(), there.getUTCMinutes());
  }
  const there = new Date(t.getTime() + o * 60000);
  let text = DAYNAMES[there.getUTCDay()] + " " + hm(there.getUTCHours(), there.getUTCMinutes());
  if (named && o !== hereOffset(t)) { const c = clockName(zone, t); text += " " + (c || "local time there"); }
  return text;
}
const humanize = w => (w || "").replace(/_/g, " ").replace(/:/g, " ").trim().toLowerCase();
const placeKey = p => `${(+p.lat).toFixed(4)},${(+p.lon).toFixed(4)}`;
function stateName(p) {
  const s = str(p, "state"), c = str(p, "country").toUpperCase();
  if ((c === "US" || !c) && US_STATES[s.toUpperCase()]) return US_STATES[s.toUpperCase()];
  return s;
}
const key = s => str(s, "google_key").trim();

// ---------- finding addresses ----------
async function googleGeocode(k, address, lat, lon) {
  const p = { key: k };
  if (address != null) p.address = address; else p.latlng = lat + "," + lon;
  const d = await jobj("https://maps.googleapis.com/maps/api/geocode/json", p);
  const status = str(d, "status");
  if (status === "ZERO_RESULTS") return [];
  if (status !== "OK") throw new NetError("Google said: " + (str(d, "error_message") || status));
  return arr(d, "results").slice(0, 8).map(r => {
    const comps = {};
    for (const c of arr(r, "address_components")) for (const t of arr(c, "types")) if (!comps[t]) comps[t] = c;
    const comp = (short, ...types) => { for (const t of types) if (comps[t]) return str(comps[t], short ? "short_name" : "long_name"); return ""; };
    const loc = obj(obj(r, "geometry"), "location");
    return { address: str(r, "formatted_address"), lat: +loc.lat, lon: +loc.lng,
      city: comp(false, "locality", "postal_town", "sublocality", "administrative_area_level_3", "administrative_area_level_2"),
      state: comp(true, "administrative_area_level_1"), zip: comp(false, "postal_code"), country: comp(true, "country") };
  });
}
function osmPlace(r) {
  const a = obj(r, "address"), country = str(a, "country_code").toUpperCase(), iso = str(a, "ISO3166-2-lvl4");
  const state = country === "US" && iso.includes("-") ? iso.split("-", 2)[1] : str(a, "state");
  let city = "";
  for (const k of ["city", "town", "village", "hamlet", "suburb", "municipality", "county"]) { city = str(a, k); if (city) break; }
  const street = join(" ", [str(a, "house_number"), str(a, "road")]);
  let first = street || str(r, "name");
  if (first === city || first === str(a, "postcode")) first = "";
  let address = join(", ", [first, city, join(" ", [state, str(a, "postcode")])]);
  if (!address) address = str(r, "display_name");
  return { address, lat: +r.lat, lon: +r.lon, city, state, zip: str(a, "postcode"), country, full: str(r, "display_name") };
}
async function osmGeocode(address) {
  const q = address.trim(), p = { format: "jsonv2", addressdetails: 1, limit: 8 };
  if (/^\d{5}(-\d{4})?$/.test(q)) { p.postalcode = q.slice(0, 5); p.countrycodes = "us"; } else p.q = q;
  return (await jarr("https://nominatim.openstreetmap.org/search", p)).map(osmPlace);
}
async function osmReverse(lat, lon) {
  const d = await jobj("https://nominatim.openstreetmap.org/reverse", { lat, lon, format: "jsonv2", addressdetails: 1, zoom: 18 });
  if (has(d, "error")) throw new NetError("No address is known for that spot.");
  return osmPlace(d);
}
async function geocode(s, address) {
  const k = key(s);
  if (k) { try { return await googleGeocode(k, address, 0, 0); } catch (e) { /* fall back */ } }
  return osmGeocode(address);
}
async function reverse(s, lat, lon) {
  const k = key(s);
  if (k) { try { const got = await googleGeocode(k, null, lat, lon); if (got.length) return got[0]; } catch (e) { /* fall back */ } }
  return osmReverse(lat, lon);
}
/** Where this computer is, roughly, from its internet address. */
async function locateByInternet(s) {
  const k = key(s);
  if (k) {
    try {
      const d = await jobj("https://www.googleapis.com/geolocation/v1/geolocate", { key: k }, { considerIp: true });
      const loc = obj(d, "location");
      if (has(loc, "lat")) {
        const p = await reverse(s, loc.lat, loc.lng);
        p.how = "Google found you to within about " + fmtMeters(+d.accuracy || 0, s.metric) + ".";
        return p;
      }
    } catch (e) { /* next */ }
  }
  for (const url of ["https://ipapi.co/json/", "https://ipwho.is/"]) {
    try {
      const d = await jobj(url, null);
      if (has(d, "latitude")) {
        const p = await reverse(s, d.latitude, d.longitude);
        p.how = "This is worked out from your internet connection, so it may only be your city. Type your address for better results.";
        return p;
      }
    } catch (e) { /* next */ }
  }
  throw new NetError("Couldn't find your location. Type your address instead.");
}

// ---------- weather ----------
async function fetchAll(s, p, alerts) {
  const got = { weather: null, alerts: null, alertsAsked: false, weatherError: "", alertsError: "", when: 0 };
  try { got.weather = await getWeather(s, p.lat, p.lon); } catch (e) { got.weatherError = why(e); }
  if (alerts) {
    got.alertsAsked = true;
    try { got.alerts = await getAlerts(s, p, got.weather ? str(got.weather, "zone") : null); } catch (e) { got.alertsError = why(e); }
  }
  got.when = Math.floor(Date.now() / 1000);
  return got;
}
function couldnt(what, failed) {
  const byReason = new Map();
  for (const [name, reason] of failed) { if (!byReason.has(reason)) byReason.set(reason, []); byReason.get(reason).push(name); }
  const out = [];
  for (const [reason, n] of byReason) {
    const names = n.length === 1 ? n[0] : n.slice(0, -1).join(", ") + " and " + n[n.length - 1];
    out.push("Couldn't " + what + " " + names + ". " + reason.replace(/\.+$/, "") + ".");
  }
  return out;
}
const WMO = { 0: "clear sky", 1: "mostly clear", 2: "partly cloudy", 3: "cloudy", 45: "fog", 48: "freezing fog", 51: "light drizzle",
  53: "drizzle", 55: "heavy drizzle", 56: "light freezing drizzle", 57: "freezing drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
  66: "light freezing rain", 67: "freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light rain showers",
  81: "rain showers", 82: "heavy rain showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorms",
  96: "thunderstorms with hail", 99: "thunderstorms with heavy hail" };
const wmoText = c => WMO[c] || "unknown";
function wmoKind(c) {
  if (c === 0 || c === 1) return "clear";
  if (c === 2 || c === 3) return "cloudy";
  if (c === 45 || c === 48) return "fog";
  if ([71, 73, 75, 77, 85, 86].includes(c)) return "snow";
  if ([95, 96, 99].includes(c)) return "storm";
  if (c >= 51) return "rain";
  return "other";
}
function googleKind(t) {
  t = (t || "").toUpperCase();
  if (t.includes("THUNDER")) return "storm";
  if (t.includes("SNOW") || t.includes("FLURR") || t.includes("HAIL")) return "snow";
  if (t.includes("RAIN") || t.includes("SHOWER") || t.includes("DRIZZLE")) return "rain";
  if (t === "CLEAR" || t === "MOSTLY_CLEAR") return "clear";
  if (t.includes("CLOUD")) return "cloudy";
  if (t.includes("FOG") || t.includes("HAZE")) return "fog";
  return "other";
}
const wetKind = k => k === "rain" || k === "storm" || k === "snow";
function wetWord(kind, temp, unit) {
  if (kind === "snow") return "snow";
  const cold = unit === "°C" ? 3 : 37;
  if (!wetKind(kind || "") && typeof temp === "number" && temp <= cold) return "rain or snow";
  return "rain";
}
const cap = t => t ? t[0].toUpperCase() + t.slice(1) : t;
const gDeg = t => (t && has(t, "degrees")) ? Math.round(+t.degrees) : null;
const gChance = x => { const p = obj(x, "probability"); return has(p, "percent") ? +p.percent : null; };
function gCond(c) { const text = str(obj(c, "description"), "text") || humanize(str(c, "type")); return [text.toLowerCase(), googleKind(str(c, "type"))]; }
async function googleWeather(k, lat, lon, metric) {
  const base = "https://weather.googleapis.com/v1/";
  const p = { key: k, "location.latitude": lat, "location.longitude": lon, unitsSystem: metric ? "METRIC" : "IMPERIAL" };
  const cur = await jobj(base + "currentConditions:lookup", p);
  const hrs = await jobj(base + "forecast/hours:lookup", Object.assign({}, p, { hours: 24, pageSize: 24 }));
  const days = await jobj(base + "forecast/days:lookup", Object.assign({}, p, { days: 7, pageSize: 7 }));
  const tk = gCond(obj(cur, "weatherCondition")), zone = str(obj(cur, "timeZone"), "id"), wind = obj(cur, "wind");
  const speed = +obj(wind, "speed").value || 0, card = humanize(str(obj(wind, "direction"), "cardinal"));
  const unit = metric ? "kilometers an hour" : "miles an hour";
  const now = { text: tk[0], kind: tk[1], temp: gDeg(obj(cur, "temperature")), feels: gDeg(obj(cur, "feelsLikeTemperature")),
    humidity: has(cur, "relativeHumidity") ? Math.round(cur.relativeHumidity) : null,
    wind: !speed ? "calm" : "from the " + card + " at " + Math.round(speed) + " " + unit,
    rain_chance: gChance(obj(cur, "precipitation")), uv: has(cur, "uvIndex") ? +cur.uvIndex : null, is_day: cur.isDaytime !== false };
  const hours = arr(hrs, "forecastHours").map(h => {
    const c = gCond(obj(h, "weatherCondition")), ch = gChance(obj(h, "precipitation"));
    return { label: fmtHour(+obj(h, "displayDateTime").hours || 0), text: c[0], kind: c[1], temp: gDeg(obj(h, "temperature")), rain_chance: ch == null ? 0 : ch };
  });
  const outDays = arr(days, "forecastDays").map((d, i) => {
    const dd = obj(d, "displayDate");
    let label = "Day " + (i + 1);
    if (dd.year) { const x = new Date(dd.year, dd.month - 1, dd.day); label = DAYNAMES[x.getDay()] + ", " + MONTHS[x.getMonth()] + " " + x.getDate(); }
    const day = obj(d, "daytimeForecast"), night = obj(d, "nighttimeForecast"), c = gCond(obj(day, "weatherCondition")), sun = obj(d, "sunEvents");
    const a = gChance(obj(day, "precipitation")), b = gChance(obj(night, "precipitation"));
    const timeOnly = s => { const k2 = s.indexOf(" "); return k2 < 0 ? s : s.slice(k2 + 1); };
    return { label, text: c[0], kind: c[1], hi: gDeg(obj(d, "maxTemperature")), lo: gDeg(obj(d, "minTemperature")),
      rain_chance: Math.max(a || 0, b || 0),
      sunrise: has(sun, "sunriseTime") ? timeOnly(fmtLocalTime(str(sun, "sunriseTime"), zone, false)) : "",
      sunset: has(sun, "sunsetTime") ? timeOnly(fmtLocalTime(str(sun, "sunsetTime"), zone, false)) : "", uv: null };
  });
  return { now, hours, days: outDays, source: "Google Weather", unit: metric ? "°C" : "°F", zone };
}
function hhmm(iso) {
  try { const h = parseInt(iso.slice(11, 13), 10); if (isNaN(h)) return ""; return fmtHour(h).replace(" ", ":" + iso.slice(14, 16) + " "); }
  catch (e) { return ""; }
}
function need(v) { if (v == null || isNaN(+v)) throw new Error("missing"); return Math.round(+v); }
function wmoAt(codes, i) { if (i >= codes.length || codes[i] == null) return ["unknown", "other"]; const c = +codes[i]; return [wmoText(c), wmoKind(c)]; }
async function openMeteo(lat, lon, metric) {
  const p = { latitude: lat, longitude: lon, timezone: "auto", forecast_days: 7,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,is_day,precipitation",
    hourly: "temperature_2m,precipitation_probability,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max" };
  if (!metric) { p.temperature_unit = "fahrenheit"; p.wind_speed_unit = "mph"; }
  const d = await jobj("https://api.open-meteo.com/v1/forecast", p);
  try { return readOpenMeteo(d, metric); } catch (e) { throw new NetError("Open-Meteo sent a forecast with pieces missing."); }
}
function readOpenMeteo(d, metric) {
  const c = obj(d, "current"), hourly = obj(d, "hourly"), times = arr(hourly, "time"), ct = str(c, "time");
  const here = (ct.length >= 13 ? ct.slice(0, 13) : ct) + ":00";
  let start = 0;
  for (let i = 0; i < times.length; i++) if (String(times[i]) >= here) { start = i; break; }
  const unit = metric ? "kilometers an hour" : "miles an hour", speed = Math.round(+c.wind_speed_10m || 0);
  const pc = arr(hourly, "precipitation_probability"), dd = obj(d, "daily"), nc = wmoAt([c.weather_code], 0);
  const now = { text: nc[0], kind: nc[1], temp: need(c.temperature_2m), feels: has(c, "apparent_temperature") ? need(c.apparent_temperature) : null,
    humidity: has(c, "relative_humidity_2m") ? Math.round(c.relative_humidity_2m) : null,
    wind: speed === 0 ? "calm" : "from the " + compass(+c.wind_direction_10m || 0, 16) + " at " + speed + " " + unit,
    rain_chance: start < pc.length && pc[start] != null ? Math.round(pc[start]) : null, uv: null, is_day: (c.is_day == null ? 1 : +c.is_day) !== 0 };
  const codes = arr(hourly, "weather_code"), temps = arr(hourly, "temperature_2m"), hours = [];
  for (let i = start; i < Math.min(start + 24, times.length); i++) {
    const hc = wmoAt(codes, i);
    hours.push({ label: fmtHour(parseInt(String(times[i]).slice(11, 13), 10)), text: hc[0], kind: hc[1], temp: need(temps[i]),
      rain_chance: pc[i] == null ? 0 : Math.round(pc[i]) });
  }
  const dt = arr(dd, "time"), pmax = arr(dd, "precipitation_probability_max"), uv = arr(dd, "uv_index_max"), days = [];
  for (let i = 0; i < dt.length; i++) {
    const dc = wmoAt(arr(dd, "weather_code"), i), [y, m, dday] = String(dt[i]).split("-").map(Number), x = new Date(y, m - 1, dday);
    days.push({ label: DAYNAMES[x.getDay()] + ", " + MONTHS[x.getMonth()] + " " + x.getDate(), text: dc[0], kind: dc[1],
      hi: need(arr(dd, "temperature_2m_max")[i]), lo: need(arr(dd, "temperature_2m_min")[i]),
      rain_chance: pmax[i] == null ? 0 : Math.round(pmax[i]),
      sunrise: hhmm(String(arr(dd, "sunrise")[i] || "")), sunset: hhmm(String(arr(dd, "sunset")[i] || "")), uv: uv[i] == null ? null : +uv[i] });
  }
  return { now, hours, days, source: "Open-Meteo", unit: metric ? "°C" : "°F", zone: str(d, "timezone") };
}
async function getWeather(s, lat, lon) {
  const k = key(s), metric = !!s.metric;
  let note = "";
  if (k) {
    try { const w = await googleWeather(k, lat, lon, metric); w.at = Math.floor(Date.now() / 1000); return w; }
    catch (e) { note = "Google Weather didn't work (" + why(e) + "), so this is from Open-Meteo."; }
  }
  const w = await openMeteo(lat, lon, metric);
  w.note = note; w.at = Math.floor(Date.now() / 1000);
  return w;
}
async function googleAlerts(k, lat, lon, zone) {
  const d = await jobj("https://weather.googleapis.com/v1/publicAlerts:lookup", { key: k, "location.latitude": lat, "location.longitude": lon, languageCode: "en" });
  return arr(d, "weatherAlerts").map(a => {
    const title = str(obj(a, "alertTitle"), "text"), instr = a.instruction;
    const instruction = Array.isArray(instr) ? instr.join(" ") : (instr == null ? "" : String(instr));
    const id = str(a, "alertId");
    return { id: id || title, title: title || humanize(str(a, "eventType")), severity: humanize(str(a, "severity")), area: str(a, "areaName"),
      desc: str(a, "description"), instruction, ends: has(a, "expirationTime") ? fmtLocalTime(str(a, "expirationTime"), zone, true) : "" };
  });
}
async function nwsAlerts(lat, lon, zone) {
  const d = await jobj("https://api.weather.gov/alerts/active", { point: `${(+lat).toFixed(4)},${(+lon).toFixed(4)}` }, null, { Accept: "application/geo+json" });
  return arr(d, "features").map(f => {
    const p = obj(f, "properties"), ends = str(p, "ends") || str(p, "expires");
    return { id: str(p, "id") || str(f, "id"), title: str(p, "headline") || str(p, "event") || "Weather alert", event: str(p, "event"),
      severity: str(p, "severity").toLowerCase(), area: str(p, "areaDesc"), desc: str(p, "description").replace(/\n/g, " "),
      instruction: str(p, "instruction").replace(/\n/g, " "), ends: ends ? fmtLocalTime(ends, zone, true) : "" };
  });
}
/** A list (empty when there are none), or null when no service covers the place. */
async function getAlerts(s, place, zone) {
  const k = key(s), c = str(place, "country"), us = !c || c.toUpperCase() === "US";
  if (k) { try { return await googleAlerts(k, place.lat, place.lon, zone); } catch (e) { if (!us) throw e; } }
  if (!us) return null;
  return nwsAlerts(place.lat, place.lon, zone);
}
function alertsUnknown(s, p, got) {
  if (got && got.alertsError) return "Weather alerts for " + str(p, "name") + " couldn't be checked. " + got.alertsError;
  if (got && got.alertsAsked) return "Weather alerts aren't available for " + str(p, "name") + ". Outside the United States they need a Google key.";
  return "Still checking the weather alerts for " + str(p, "name") + ".";
}

// ---------- places nearby ----------
const categoryIndex = name => Math.max(0, CATEGORY_NAMES.indexOf(name));
const FUEL_NAMES = { REGULAR_UNLEADED: "regular", MIDGRADE: "mid-grade", PREMIUM: "premium", DIESEL: "diesel", E85: "E85", E80: "E80",
  E100: "E100", LPG: "propane", SP91: "unleaded 91", SP95: "unleaded 95", SP98: "unleaded 98", SP100: "unleaded 100",
  TRUCK_DIESEL: "truck diesel", METHANE: "methane", BIO_DIESEL: "biodiesel" };
function money(p) {
  const amount = (+p.units || 0) + (+p.nanos || 0) / 1e9, code = str(p, "currencyCode");
  const n = amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return code === "USD" ? "$" + n : (n + " " + code).trim();
}
const gasPrices = fuel => join(", ", arr(fuel, "fuelPrices").filter(f => f && has(f, "price")).map(f => (FUEL_NAMES[str(f, "type")] || humanize(str(f, "type"))) + " " + money(obj(f, "price"))));
async function googlePlaces(k, lat, lon, category, radiusM, query) {
  let fields = "places.displayName,places.formattedAddress,places.shortFormattedAddress,places.location,places.primaryTypeDisplayName,"
    + "places.rating,places.currentOpeningHours.openNow,places.nationalPhoneNumber";
  if (category === "Gas stations" || (query && /\bgas\b|fuel/i.test(query))) fields += ",places.fuelOptions";
  const head = { "X-Goog-Api-Key": k, "X-Goog-FieldMask": fields };
  const circle = { circle: { center: { latitude: lat, longitude: lon }, radius: Math.min(radiusM, 50000) } };
  let d;
  if (query) d = await jobj("https://places.googleapis.com/v1/places:searchText", null, { textQuery: query, pageSize: 20, locationBias: circle }, head);
  else {
    const body = { maxResultCount: 20, locationRestriction: circle, rankPreference: "DISTANCE" };
    const types = CATEGORY_GOOGLE[categoryIndex(category)];
    if (types.length) body.includedTypes = types;
    d = await jobj("https://places.googleapis.com/v1/places:searchNearby", null, body, head);
  }
  return arr(d, "places").filter(p => has(obj(p, "location"), "latitude")).map(p => {
    const loc = obj(p, "location"), hrs = obj(p, "currentOpeningHours");
    return { name: str(obj(p, "displayName"), "text") || "Unnamed place", kind: str(obj(p, "primaryTypeDisplayName"), "text").toLowerCase(),
      address: str(p, "shortFormattedAddress") || str(p, "formattedAddress"), lat: +loc.latitude, lon: +loc.longitude,
      open: has(hrs, "openNow") ? !!hrs.openNow : null, rating: has(p, "rating") ? +p.rating : null, phone: str(p, "nationalPhoneNumber"),
      hours: "", iata: "", gas: gasPrices(obj(p, "fuelOptions")) };
  });
}
async function nominatimPlaces(lat, lon, category, radiusM, query) {
  const dlat = radiusM / 111320, dlon = radiusM / (111320 * Math.max(0.1, Math.cos(rad(lat))));
  const box = `${lon - dlon},${lat + dlat},${lon + dlon},${lat - dlat}`;
  const words = query ? [query] : CATEGORY_WORDS[categoryIndex(category)];
  const out = [];
  for (const w of words) {
    const d = await jarr("https://nominatim.openstreetmap.org/search", { q: w, format: "jsonv2", addressdetails: 1, extratags: 1, limit: 40, bounded: 1, viewbox: box });
    for (const r of d) {
      if (!str(r, "name")) continue;
      const a = obj(r, "address"), x = obj(r, "extratags");
      const street = join(" ", [str(a, "house_number"), str(a, "road")]), city = str(a, "city") || str(a, "town") || str(a, "village");
      let name = str(r, "name"); if (str(x, "iata")) name += " (" + str(x, "iata") + ")";
      let kind = humanize(str(r, "type"));
      if (kind === "aerodrome" || kind === "yes") kind = str(r, "type") === "aerodrome" ? "airport" : humanize(str(r, "category"));
      out.push({ name, kind, address: join(", ", [street, city]), lat: +r.lat, lon: +r.lon, open: null, rating: null, phone: str(x, "phone"),
        hours: str(x, "opening_hours"), iata: str(x, "iata") });
    }
  }
  return out;
}
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
async function overpassPlaces(lat, lon, category, radiusM, query) {
  const r = Math.floor(Math.min(radiusM, 50000)), around = `(around:${r},${lat},${lon});`;
  let parts = "";
  if (query) {
    const pattern = query.replace(/[^\w\s'&-]/g, " ").trim().replace(/'/g, "").replace(/\s+/g, ".*");
    parts += `nwr["name"~"${pattern}",i]${around}nwr["brand"~"${pattern}",i]${around}`;
  } else for (const f of CATEGORY_OSM[categoryIndex(category)]) parts += `nwr${f}["name"]${around}`;
  const q = `[out:json][timeout:25];(${parts});out center tags 200;`;
  let d = null, last = null;
  for (const url of OVERPASS) {
    try { const got = await json(url, null, "data=" + encodeURIComponent(q), null, 40); if (got && !Array.isArray(got)) { d = got; break; } }
    catch (e) { last = e; }
  }
  if (!d) throw last || new NetError("The map database didn't answer.");
  const out = [];
  for (const el of arr(d, "elements")) {
    const t = obj(el, "tags"), la = has(el, "lat") ? +el.lat : +obj(el, "center").lat, lo = has(el, "lon") ? +el.lon : +obj(el, "center").lon;
    if (isNaN(la) || !str(t, "name")) continue;
    let kind = "";
    for (const k of ["amenity", "shop", "cuisine", "leisure", "tourism", "railway", "highway", "public_transport", "aeroway"]) {
      const v = str(t, k); if (v && v !== "yes") { kind = humanize(v).replace(/;/g, ", "); break; }
    }
    if (kind === "aerodrome") kind = "airport";
    let name = str(t, "name"); if (str(t, "iata")) name += " (" + str(t, "iata") + ")";
    out.push({ name, kind, address: join(", ", [join(" ", [str(t, "addr:housenumber"), str(t, "addr:street")]), str(t, "addr:city")]),
      lat: la, lon: lo, open: null, rating: null, phone: str(t, "phone"), hours: str(t, "opening_hours"), iata: str(t, "iata") });
  }
  return out;
}
async function osmPlaces(lat, lon, category, radiusM, query) {
  try { return await nominatimPlaces(lat, lon, category, radiusM, query); } catch (e) { return overpassPlaces(lat, lon, category, radiusM, query); }
}
/** Places near a point, nearest first. Returns {places, source, note}. */
async function findPlaces(s, lat, lon, category, radiusM, query) {
  const k = key(s);
  let found = null, note = "", source = "OpenStreetMap";
  if (k) {
    try { found = await googlePlaces(k, lat, lon, category, radiusM, query); source = "Google Places"; }
    catch (e) { note = "Google Places didn't work (" + e.message + "), so these are from OpenStreetMap."; }
  }
  if (!found) found = await osmPlaces(lat, lon, category, radiusM, query);
  const seen = new Set();
  let out = [];
  for (const p of found) {
    p.miles = milesBetween(lat, lon, p.lat, p.lon);
    p.dir = compass(bearing(lat, lon, p.lat, p.lon));
    const k2 = str(p, "name").toLowerCase() + `|${p.lat.toFixed(3)}|${p.lon.toFixed(3)}`;
    if (!seen.has(k2)) { seen.add(k2); out.push(p); }
  }
  out.sort((a, b) => a.miles - b.miles);
  if (query) { const close = out.filter(p => p.miles * 1609.344 <= radiusM * 1.5); if (close.length) out = close; }
  return { places: out.slice(0, 60), source, note };
}
const AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv";
let AIRPORTS = [];
function csv(line) {
  const out = []; let b = "", q = false;
  if (line == null) return out;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { b += '"'; i++; } else q = false; } else b += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { out.push(b); b = ""; }
    else b += ch;
  }
  out.push(b);
  return out;
}
/** Airports with passenger flights, from OurAirports (public domain). Downloaded once, kept for 90 days. */
async function airportList(cacheDir) {
  if (AIRPORTS.length) return AIRPORTS;
  const fs = require("fs"), path = require("path");
  const f = path.join(cacheDir, "airports.csv");
  const fresh = fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 90 * 86400 * 1000;
  if (!fresh) { const data = await fetchBytes(AIRPORTS_URL, null, null, null, null, 90); fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(f + ".new", data); fs.renameSync(f + ".new", f); }
  const lines = fs.readFileSync(f, "utf8").split(/\r?\n/);
  const head = csv(lines[0]), iType = head.indexOf("type"), iName = head.indexOf("name"), iLat = head.indexOf("latitude_deg"),
    iLon = head.indexOf("longitude_deg"), iCity = head.indexOf("municipality"), iSched = head.indexOf("scheduled_service"), iIata = head.indexOf("iata_code");
  for (const line of lines.slice(1)) {
    const c = csv(line);
    if (c.length <= Math.max(iIata, iSched, iCity)) continue;
    const type = c[iType];
    if (c[iSched] !== "yes" || !c[iIata]) continue;
    if (!["large_airport", "medium_airport", "small_airport"].includes(type)) continue;
    const la = +c[iLat], lo = +c[iLon];
    if (isNaN(la) || isNaN(lo)) continue;
    AIRPORTS.push({ name: c[iName] + " (" + c[iIata] + ")", iata: c[iIata], big: type === "large_airport", lat: la, lon: lo, city: c[iCity], kind: "airport" });
  }
  return AIRPORTS;
}
async function nearestAirports(s, cacheDir, lat, lon) {
  let ports = [];
  try { ports = await airportList(cacheDir); } catch (e) { ports = []; }
  if (ports.length) {
    const d = p => milesBetween(lat, lon, p.lat, p.lon);
    const near = ports.slice().sort((a, b) => d(a) - d(b));
    const out = near.slice(0, 3);
    const big = near.find(p => p.big);
    if (big && !out.includes(big) && d(big) < 250) out.push(big);
    return out;
  }
  for (const mi of [60, 120, 250]) {
    let got = [];
    try { got = (await findPlaces(s, lat, lon, "Airports", mi * 1609.344, null)).places; } catch (e) { got = []; }
    let big = got.filter(p => str(p, "iata") || (str(p, "kind") + str(p, "name")).toLowerCase().includes("airport"));
    const coded = big.filter(p => str(p, "iata") || /\([A-Z]{3}\)/.test(str(p, "name")));
    if (coded.length) big = coded;
    if (big.length) return big.slice(0, 3);
  }
  return [];
}

// ---------- directions ----------
const secs = s => { const v = parseFloat(String(s || "0").replace("s", "")); return isNaN(v) ? 0 : Math.floor(v); };
function decodePolyline(s) {
  const pts = []; let i = 0, lat = 0, lon = 0;
  try {
    while (i < s.length) {
      const vals = [0, 0];
      for (let n = 0; n < 2; n++) {
        let shift = 0, res = 0, b;
        do { if (i >= s.length) throw new Error("short"); b = s.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        vals[n] = (res & 1) ? ~(res >> 1) : res >> 1;
      }
      lat += vals[0]; lon += vals[1];
      pts.push([lat / 1e5, lon / 1e5]);
    }
  } catch (e) { /* a list cut short: keep the points read so far */ }
  return pts;
}
function metersAlong(geo) {
  const out = new Array(geo.length).fill(0);
  for (let i = 1; i < geo.length; i++) out[i] = out[i - 1] + milesBetween(geo[i - 1][0], geo[i - 1][1], geo[i][0], geo[i][1]) * 1609.344;
  return out;
}
const newRoute = () => ({ duration: 0, normal: null, meters: 0, summary: "", source: "", note: "", tolls: null, warnings: [], steps: [], geo: [],
  jams: [], ahead: [], aheadNote: "", looked: false, alts: [] });
const where = p => has(p, "lat") ? { location: { latLng: { latitude: p.lat, longitude: p.lon } } } : { address: str(p, "address") };
async function googleRoute(k, origin, dest, mode, metric, avoid, leaveAt, extras) {
  const body = { origin: where(origin), destination: where(dest), travelMode: mode, units: metric ? "METRIC" : "IMPERIAL", languageCode: "en-US" };
  if (extras && mode !== "TRANSIT") body.computeAlternativeRoutes = true;
  if (mode === "DRIVE") {
    body.routingPreference = "TRAFFIC_AWARE";
    if (extras) body.extraComputations = ["TOLLS", "TRAFFIC_ON_POLYLINE"];
    const mods = {};
    if (avoid) { if (avoid.tolls) mods.avoidTolls = true; if (avoid.highways) mods.avoidHighways = true; if (avoid.ferries) mods.avoidFerries = true; }
    if (Object.keys(mods).length) body.routeModifiers = mods;
  }
  if (leaveAt > Date.now() / 1000 + 120) body.departureTime = new Date(leaveAt * 1000).toISOString();
  const head = { "X-Goog-Api-Key": k, "X-Goog-FieldMask": "routes.duration,routes.staticDuration,routes.distanceMeters,routes.description,"
    + "routes.warnings,routes.polyline.encodedPolyline,routes.travelAdvisory,routes.legs.steps.navigationInstruction,routes.legs.steps.staticDuration,"
    + "routes.legs.steps.distanceMeters,routes.legs.steps.transitDetails" };
  const url = "https://routes.googleapis.com/directions/v2:computeRoutes";
  let d;
  try { d = await jobj(url, null, body, head); }
  catch (e) { if (!extras) throw e; delete body.extraComputations; delete body.computeAlternativeRoutes; d = await jobj(url, null, body, head); }
  const routes = arr(d, "routes");
  if (!routes.length) throw new NetError("Google found no route between those places.");
  const out = routes.slice(0, 3).map(r => {
    const x = newRoute();
    for (const leg of arr(r, "legs")) for (const st of arr(leg, "steps")) {
      let text = str(obj(st, "navigationInstruction"), "instructions");
      if (has(st, "transitDetails")) {
        const td = obj(st, "transitDetails"), line = obj(td, "transitLine"), name = str(line, "nameShort") || str(line, "name") || "the bus or train", stops = obj(td, "stopDetails");
        text = ("Take " + name + " from " + str(obj(stops, "departureStop"), "name") + " to " + str(obj(stops, "arrivalStop"), "name") + ", " + str(td, "stopCount") + " stops. " + text).trim();
      }
      if (text) x.steps.push({ text: text.replace(/\n/g, ". "), meters: +st.distanceMeters || 0, secs: secs(str(st, "staticDuration")) });
    }
    const normal = secs(str(r, "staticDuration"));
    x.duration = secs(str(r, "duration")); x.normal = normal || null; x.meters = +r.distanceMeters || 0; x.summary = str(r, "description");
    x.warnings = arr(r, "warnings").map(String);
    x.geo = decodePolyline(str(obj(r, "polyline"), "encodedPolyline"));
    const adv = obj(r, "travelAdvisory");
    if (has(adv, "tollInfo")) { const each = arr(obj(adv, "tollInfo"), "estimatedPrice").map(money); x.tolls = each.length ? each.join(" or ") : "price unknown"; }
    if (x.geo.length) {
      const along = metersAlong(x.geo);
      for (const iv of arr(adv, "speedReadingIntervals")) {
        const speed = str(iv, "speed");
        if (speed !== "SLOW" && speed !== "TRAFFIC_JAM") continue;
        const a = Math.min(+iv.startPolylinePointIndex || 0, along.length - 1), b = Math.min(iv.endPolylinePointIndex == null ? a : +iv.endPolylinePointIndex, along.length - 1);
        x.jams.push({ at: along[a], length: Math.max(0, along[b] - along[a]), kind: speed === "TRAFFIC_JAM" ? "traffic jam" : "slow traffic" });
      }
    }
    x.source = "Google Maps";
    return x;
  });
  out[0].alts = out.slice(1);
  return out[0];
}
function osrmStepText(step) {
  const m = obj(step, "maneuver"), kind = str(m, "type"), mod = str(m, "modifier"), name = str(step, "name") || str(step, "ref");
  const onto = name ? " onto " + name : "";
  switch (kind) {
    case "depart": return "Head " + compass(+m.bearing_after || 0) + (name ? " on " + name : "");
    case "arrive": return "Arrive at your destination" + (mod === "left" || mod === "right" ? ". It's on the " + mod : "");
    case "exit roundabout": case "exit rotary": return "Leave the roundabout" + onto;
    case "roundabout turn":
      if (mod) { const way = mod === "straight" ? "go straight" : mod === "uturn" ? "make a U-turn" : "turn " + mod; return "At the small roundabout, " + way + onto; }
      // falls through
    case "roundabout": case "rotary": { const ex = str(m, "exit"); return ex ? "At the roundabout, take exit " + ex + onto : "Go around the roundabout" + onto; }
    case "merge": return ("Merge " + mod + onto).replace("  ", " ");
    case "on ramp": if (mod === "straight") return "Take the ramp straight ahead" + onto; return mod ? "Take the ramp on the " + mod + onto : "Take the ramp" + onto;
    case "off ramp": if (mod === "straight") return "Take the exit straight ahead" + onto; return mod ? "Take the exit on the " + mod + onto : "Take the exit" + onto;
    case "fork": return "Keep " + mod + " at the fork" + onto;
    case "end of road": return "At the end of the road, turn " + mod + onto;
    case "continue": case "new name": if (mod !== "uturn") return "Continue" + (mod && mod !== "straight" ? " " + mod : "") + onto;
      // falls through
    default:
      if (mod === "uturn") return "Make a U-turn" + onto;
      if (mod === "straight") return "Go straight" + onto;
      return mod ? "Turn " + mod + onto : "Continue" + onto;
  }
}
async function osrmRoute(origin, dest, mode) {
  const profile = mode === "WALK" ? "routed-foot" : mode === "BICYCLE" ? "routed-bike" : "routed-car";
  const url = `https://routing.openstreetmap.de/${profile}/route/v1/driving/${origin.lon},${origin.lat};${dest.lon},${dest.lat}`;
  const d = await jobj(url, { overview: "full", geometries: "geojson", steps: "true", alternatives: "true" });
  if (str(d, "code") !== "Ok" || !arr(d, "routes").length) throw new NetError("No route was found between those places.");
  const out = arr(d, "routes").slice(0, 3).map(r => {
    const x = newRoute(), names = new Set();
    for (const leg of arr(r, "legs")) for (const st of arr(leg, "steps")) {
      x.steps.push({ text: osrmStepText(st), meters: +st.distance || 0, secs: +st.duration || 0 });
      if (str(st, "name") && (+st.distance || 0) > 1000 && names.size < 3) names.add(str(st, "name"));
    }
    for (const c of arr(obj(r, "geometry"), "coordinates")) if (Array.isArray(c) && c.length >= 2) x.geo.push([+c[1], +c[0]]);
    x.duration = Math.floor(+r.duration || 0); x.meters = +r.distance || 0; x.summary = [...names].join(", "); x.source = "OpenStreetMap";
    return x;
  });
  out[0].alts = out.slice(1);
  return out[0];
}
const avoidOf = s => ({ tolls: !!s.avoid_tolls, highways: !!s.avoid_highways, ferries: !!s.avoid_ferries });
async function route(s, origin, dest, mode, leaveAt) {
  const k = key(s), avoid = avoidOf(s);
  if (k) {
    try { return await googleRoute(k, origin, dest, mode, !!s.metric, avoid, leaveAt, true); }
    catch (e) {
      if (mode === "TRANSIT") throw e;
      const r = await osrmRoute(origin, dest, mode);
      r.note = "Google directions didn't work (" + e.message + "), so these are from OpenStreetMap.";
      return r;
    }
  }
  if (mode === "TRANSIT") throw new NetError("Bus and train directions need a Google key. Add one in Settings, or open the trip in Google Maps.");
  const r = await osrmRoute(origin, dest, mode);
  if (mode === "DRIVE" && (avoid.tolls || avoid.highways || avoid.ferries)) r.note = "Avoiding tolls, highways or ferries needs a Google key. These free directions may use them.";
  return r;
}

// ---------- what's ahead on the road ----------
function stepStarts(r) { const out = []; let total = 0; for (const st of r.steps) { out.push(total); total += st.meters; } return out; }
function stepAt(starts, m) { let n = 0; for (let i = 0; i < starts.length; i++) if (starts[i] <= m + 1) n = i; return n; }
function after(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >>> 1; if (a[mid] <= x) lo = mid + 1; else hi = mid; } return lo; }
function from(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const mid = (lo + hi) >>> 1; if (a[mid] < x) lo = mid + 1; else hi = mid; } return lo; }
function sharpCurves(r) {
  const out = [], geo = r.geo;
  if (geo.length < 3 || !r.steps.length) return out;
  const along = metersAlong(geo), starts = stepStarts(r);
  let skipTo = -1;
  for (let i = 1; i < geo.length - 1; i++) {
    const here = along[i];
    if (here < skipTo) continue;
    const n = stepAt(starts, here), st = r.steps[n];
    const fast = st.secs > 0 && st.meters / st.secs >= 13;
    const nearEnd = Math.min(Math.abs(here - starts[n]), Math.abs(here - (starts[n] + st.meters)));
    if (!fast || nearEnd < 120) continue;
    const j = after(along, here - 80) - 1, k = from(along, here + 80);
    if (j < 0 || k >= geo.length) continue;
    const pj = geo[j], pi = geo[i], pk = geo[k];
    const turn = ((bearing(pi[0], pi[1], pk[0], pk[1]) - bearing(pj[0], pj[1], pi[0], pi[1]) + 540) % 360) - 180;
    if (Math.abs(turn) >= 55) { out.push({ at: here, length: 0, kind: "sharp curve to the " + (turn > 0 ? "right" : "left") }); skipTo = here + 250; }
  }
  return out;
}
function simplify(geo, tol) {
  if (geo.length < 3) return geo.slice();
  const lat0 = rad(geo[0][0]), xs = geo.map(p => p[1] * 111320 * Math.cos(lat0)), ys = geo.map(p => p[0] * 110540);
  const keep = new Array(geo.length).fill(false); keep[0] = keep[geo.length - 1] = true;
  const todo = [[0, geo.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(), dx = xs[b] - xs[a], dy = ys[b] - ys[a], length = Math.max(1e-9, Math.hypot(dx, dy));
    let far = 0, worst = -1;
    for (let i = a + 1; i < b; i++) { const dist = Math.abs(dy * (xs[i] - xs[a]) - dx * (ys[i] - ys[a])) / length; if (dist > far) { far = dist; worst = i; } }
    if (far > tol && worst > 0) { keep[worst] = true; todo.push([a, worst], [worst, b]); }
  }
  return geo.filter((_, i) => keep[i]);
}
const HAZARD_TAGS = [['["highway"="speed_camera"]', "speed camera"], ['["railway"="level_crossing"]', "railroad crossing"],
  ['["traffic_calming"~"^(bump|hump|table|cushion)$"]', "speed bump"], ['["barrier"="toll_booth"]', "toll booth"]];
function hazardKind(tags) {
  if (str(tags, "highway") === "speed_camera") return "speed camera";
  if (str(tags, "railway") === "level_crossing") return "railroad crossing";
  if (/^(bump|hump|table|cushion)$/.test(str(tags, "traffic_calming"))) return "speed bump";
  if (str(tags, "barrier") === "toll_booth") return "toll booth";
  return null;
}
async function roadHazards(r, found) {
  const geo = r.geo;
  if (!geo.length) return "";
  if (r.meters > 250000) return "Speed cameras, railroad crossings and speed bumps are only looked for on trips under 150 miles.";
  let line = simplify(geo, 12);
  if (line.length > 2500) line = simplify(geo, 40);
  const coords = line.map(p => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(",");
  let parts = "";
  for (const h of HAZARD_TAGS) parts += `node${h[0]}(around:25,${coords});`;
  const q = `[out:json][timeout:12];(${parts});out body;`;
  let d = null;
  for (const url of OVERPASS) {
    try { const got = await json(url, null, "data=" + encodeURIComponent(q), null, 25); if (got && Array.isArray(got.elements)) { d = got; break; } } catch (e) { /* next */ }
  }
  if (!d) return "Couldn't check for speed cameras, railroad crossings and speed bumps: the free map database is busy. Try again later.";
  const along = metersAlong(geo), out = [];
  for (const el of arr(d, "elements")) {
    const kind = hazardKind(obj(el, "tags"));
    if (!kind || !has(el, "lat")) continue;
    const la = +el.lat, lo = +el.lon, c = Math.cos(rad(la));
    let best = 0, bestD = Infinity;
    for (let i = 0; i < geo.length; i++) { const dl = geo[i][0] - la, dn = (geo[i][1] - lo) * c, dd = dl * dl + dn * dn; if (dd < bestD) { bestD = dd; best = i; } }
    out.push({ at: along[best], length: 0, kind });
  }
  out.sort((x, y) => x.at - y.at);
  for (const h of out) { const last = found[found.length - 1]; if (last && last.kind === h.kind && h.at - last.at < 60) continue; found.push(h); }
  return "";
}
async function whatsAhead(r, mode, lookUp) {
  r.ahead = []; r.aheadNote = "";
  if (mode !== "DRIVE" && mode !== "BICYCLE") return;
  if (mode === "DRIVE") r.ahead.push(...sharpCurves(r));
  if (lookUp) { const hz = []; r.aheadNote = await roadHazards(r, hz); r.ahead.push(...hz); r.looked = true; }
  r.ahead.push(...r.jams);
  r.ahead.sort((x, y) => x.at - y.at);
}

// ---------- planning a drive ----------
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const LEAVE_EARLY = 5 * 60;
/** A time someone typed, like "5:30 pm", "17:30", "tomorrow 8 am" or "Friday 9", as a Date. null if it can't be read. */
function parseWhen(text, now = new Date()) {
  let t = text.trim().toLowerCase().replace(/\./g, "");
  let day = new Date(now.getFullYear(), now.getMonth(), now.getDate()), given = 0;
  if (t.startsWith("today")) { t = t.slice(5); given = 1; }
  else if (t.startsWith("tomorrow")) { t = t.slice(8); day.setDate(day.getDate() + 1); given = 1; }
  else {
    for (let i = 0; i < WEEKDAYS.length; i++) {
      const w = WEEKDAYS[i], whole = t.startsWith(w), shortName = t.length > 3 && t.slice(0, 3) === w.slice(0, 3) && !/[a-z]/.test(t[3]);
      if (whole || shortName) {
        const today = (now.getDay() + 6) % 7;
        day.setDate(day.getDate() + (((i - today) % 7) + 7) % 7);
        given = 2; t = whole ? t.slice(w.length) : t.slice(3);
        break;
      }
    }
  }
  t = t.trim();
  if (t.startsWith("at ")) t = t.slice(3).trim();
  if (t === "noon") t = "12 pm";
  if (t === "midnight") t = "12 am";
  const m = t.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = +m[1]; const mins = m[2] == null ? 0 : +m[2], ap = m[3];
  if (mins > 59 || h > 23 || (ap && (h < 1 || h > 12))) return null;
  if (ap) h = h % 12 + (ap.startsWith("p") ? 12 : 0);
  else if (h >= 1 && h < 7) h += 12;
  let when = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mins);
  if (!(when > now)) {
    const sameDay = when.toDateString() === now.toDateString();
    if (!ap && h < 12 && sameDay && new Date(when.getTime() + 12 * 3600000) > now) when = new Date(when.getTime() + 12 * 3600000);
    else if (given === 2) when.setDate(when.getDate() + 7);
    else if (given === 0) when.setDate(when.getDate() + 1);
  }
  return when;
}
function fmtClock(sec) {
  const when = new Date(sec * 1000), today = new Date(), t = hm(when.getHours(), when.getMinutes());
  if (when.toDateString() === today.toDateString()) return t;
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (when.toDateString() === tomorrow.toDateString()) return t + " tomorrow";
  return t + " " + DAYNAMES[when.getDay()];
}
const flightEstimate = mi => (mi / 500 + 0.5) * 3600;
const metersPerPixel = (lat, zoom) => 156543.03392 * Math.cos(rad(lat)) / Math.pow(2, zoom);

// ---------- turning answers into sentences ----------
const unit = (s, w) => str(w, "unit") || (s.metric ? "°C" : "°F");
const t = (o, k) => has(o, k) ? String(o[k]) : "unknown";
const wet = h => wetKind(str(h, "kind"));
const atLabel = (h, there) => (str(h, "label") + " " + there).trim();
function rainOutlook(s, w) {
  if (!w) return "";
  const n = obj(w, "now"), hours = arr(w, "hours"), u = unit(s, w), there = clockName(str(w, "zone"));
  if (wet(n)) {
    const ing = str(n, "kind") === "snow" ? "snowing" : "raining";
    let dry = null;
    for (let i = 1; i < Math.min(13, hours.length); i++) { const h = hours[i]; if (!wet(h) && (+h.rain_chance || 0) < 40) { dry = h; break; } }
    return "It's " + ing + " now, " + t(n, "temp") + u + "." + (dry ? " It should stop around " + atLabel(dry, there) + "." : " It looks like it will keep " + ing + " for a while.");
  }
  for (let i = 1; i < Math.min(13, hours.length); i++) {
    const h = hours[i];
    if (wet(h) || (+h.rain_chance || 0) >= 50)
      return cap(wetWord(str(h, "kind"), h.temp, u)) + " is likely around " + atLabel(h, there) + ", " + (+h.rain_chance || 0) + " percent chance, at about " + t(h, "temp") + u + ".";
  }
  const days = arr(w, "days"), none = wetWord("", days.length ? days[0].lo : null, u);
  for (let i = 1; i < days.length; i++) {
    const d = days[i];
    if ((+d.rain_chance || 0) >= 50)
      return "No " + none + " expected in the next 12 hours. The next day with " + wetWord(str(d, "kind"), d.lo, u) + " looks like " + str(d, "label") + ", " + (+d.rain_chance || 0) + " percent chance.";
  }
  return "No " + none + " expected in the next 12 hours or the coming days.";
}
function weatherLines(s, p, got) {
  const w = got.weather, alerts = got.alerts, lines = [], u = unit(s, w), there = clockName(str(w, "zone")), n = obj(w, "now");
  lines.push("Weather for " + str(p, "name") + ", " + str(p, "address") + ".");
  let now = "Now: " + str(n, "text") + ", " + t(n, "temp") + u + ".";
  if (has(n, "feels") && n.feels !== n.temp) now += " Feels like " + n.feels + u + ".";
  if (has(n, "humidity")) now += " Humidity " + n.humidity + " percent.";
  now += " Wind " + str(n, "wind") + ".";
  if (has(n, "rain_chance")) now += " Chance of " + wetWord(str(n, "kind"), n.temp, u) + " " + n.rain_chance + " percent.";
  if (has(n, "uv")) now += " UV index " + Math.round(n.uv) + ".";
  lines.push(now);
  if (str(n, "kind") === "clear" && n.is_day) lines.push("It's sunny right now.");
  lines.push("Rain outlook: " + rainOutlook(s, w));
  if (alerts && alerts.length) lines.push("Weather alerts: " + alerts.length + ". See Alerts.");
  if (got.alertsError) lines.push("The last check for weather alerts failed. See Alerts.");
  lines.push(there ? "Next 12 hours, " + there + ":" : "Next 12 hours:");
  for (const h of arr(w, "hours").slice(0, 12))
    lines.push(str(h, "label") + ": " + t(h, "temp") + u + ", " + str(h, "text") + ", " + (+h.rain_chance || 0) + " percent chance of " + wetWord(str(h, "kind"), h.temp, u) + ".");
  lines.push("Next 7 days:");
  arr(w, "days").forEach((d, i) => {
    const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : str(d, "label");
    let line = label + ": " + str(d, "text") + ". High " + t(d, "hi") + u + ", low " + t(d, "lo") + u + ". " + (+d.rain_chance || 0) + " percent chance of " + wetWord(str(d, "kind"), d.lo, u) + ".";
    if (i === 0 && has(d, "uv")) line += " Highest UV index " + Math.round(d.uv) + ".";
    if (i === 0 && str(d, "sunrise") && str(d, "sunset")) line += " Sunrise " + str(d, "sunrise") + ", sunset " + str(d, "sunset") + (there ? " " + there : "") + ".";
    lines.push(line);
  });
  lines.push("From " + str(w, "source") + ", at " + fmtClock(+w.at || got.when).replace(" tomorrow", "") + ".");
  if (got.weatherError) lines.push("The last update failed, so this may be out of date. " + got.weatherError);
  if (str(w, "note")) lines.push(str(w, "note"));
  return lines;
}
function weatherSummary(s, p, got) {
  if (!p) return "No weather yet.";
  let tail = "";
  if (got && got.alerts && got.alerts.length)
    tail = " " + got.alerts.length + " weather alert" + (got.alerts.length !== 1 ? "s" : "") + ": " + got.alerts.slice(0, 3).map(a => str(a, "title")).join("; ") + ".";
  if (got && got.alertsError) tail += " The last check for weather alerts failed.";
  if (!got || !got.weather) {
    if (got && got.weatherError) return "Couldn't get the weather for " + str(p, "name") + ". " + got.weatherError + tail;
    return "Still getting the weather for " + str(p, "name") + "." + tail;
  }
  const w = got.weather, n = obj(w, "now"), days = arr(w, "days");
  let text = str(p, "name") + ": " + str(n, "text") + ", " + t(n, "temp") + " degrees.";
  if (days.length) text += " High " + t(days[0], "hi") + ", low " + t(days[0], "lo") + ".";
  return text + " " + rainOutlook(s, w) + tail;
}
function alertLines(s, p, got) {
  const alerts = got ? got.alerts : null, err = got ? got.alertsError : "";
  if (alerts == null) return [alertsUnknown(s, p, got)];
  if (!alerts.length) return ["No weather alerts for " + str(p, "name") + " right now."];
  const out = [];
  if (err) out.push("The last check for weather alerts failed, so this may be out of date. " + err);
  for (const a of alerts) {
    const info = [];
    if (str(a, "severity")) info.push("Severity: " + str(a, "severity") + ".");
    if (str(a, "ends")) info.push("Until " + str(a, "ends") + ".");
    if (str(a, "area")) info.push("Area: " + str(a, "area") + ".");
    out.push(str(a, "title") + (info.length ? " " + info.join(" ") : ""));
    if (str(a, "desc")) out.push(str(a, "desc"));
    if (str(a, "instruction")) out.push("What to do: " + str(a, "instruction"));
  }
  return out;
}
function placeLine(n, metric) {
  let text = str(n, "name") + ", " + fmtDistance(+n.miles, metric) + " " + str(n, "dir");
  if (str(n, "kind")) text += ", " + str(n, "kind");
  if (str(n, "address")) text += ", " + str(n, "address");
  if (has(n, "open")) text += n.open ? ", open now" : ", closed now";
  if (has(n, "rating")) text += ", rated " + n.rating;
  if (str(n, "phone")) text += ", phone " + str(n, "phone");
  if (str(n, "hours")) text += ", hours " + str(n, "hours");
  if (str(n, "gas")) text += ", gas: " + str(n, "gas");
  return text;
}
const whereText = p => join(", ", [str(p, "city"), stateName(p)]);
const startName = a => str(a, "name") || str(a, "address");
function choiceLine(s, n, routes) {
  const m = !!s.metric, r = routes[n], best = routes[0];
  let line = "Route " + (n + 1);
  if (n === 0 && routes.length > 1) line += ", fastest";
  line += ": " + fmtDuration(r.duration);
  if (n > 0 && r.duration - best.duration >= 60) line += " (" + fmtDuration(r.duration - best.duration) + " longer)";
  line += ", " + fmtMeters(r.meters, m);
  if (r.summary) line += ", via " + r.summary;
  if (r.tolls != null) line += ", has tolls (" + r.tolls + ")";
  return line;
}
function aheadWords(h, fromM, metric) {
  let text = h.kind;
  if (h.length > 0) text += " for " + fmtMeters(h.length, metric);
  const gap = h.at - fromM;
  return text + (gap >= 30 ? ", " + fmtMeters(gap, metric) + " into this step" : ", right at the start of this step");
}
/** trip: {a, b, straight, routes, mode, others, arrive (Date or null), choice} */
function routeLines(s, trip) {
  const m = !!s.metric, r = trip.routes[trip.choice], a = trip.a, b = trip.b, mode = trip.mode;
  const verb = mode === "WALK" ? "Walking" : mode === "BICYCLE" ? "Bicycling" : mode === "TRANSIT" ? "By bus and train" : "Driving";
  const lines = [];
  let head = verb + " from " + startName(a) + " to " + str(b, "address") + ": " + fmtMeters(r.meters, m) + ", about " + fmtDuration(r.duration) + ".";
  if (trip.routes.length > 1) head = "Route " + (trip.choice + 1) + ". " + head;
  lines.push(head);
  const now = Math.floor(Date.now() / 1000);
  if (trip.arrive) {
    const arrive = Math.floor(trip.arrive.getTime() / 1000), leave = arrive - r.duration - LEAVE_EARLY;
    if (leave >= now) lines.push("Leave by " + fmtClock(leave) + " to get there by " + fmtClock(arrive) + ", with " + LEAVE_EARLY / 60 + " minutes to spare. Choose Remind me when to leave for a reminder.");
    else lines.push("To get there by " + fmtClock(arrive) + " you needed to leave at " + fmtClock(leave) + ". Leaving now, you'll get there about " + fmtClock(now + r.duration) + ".");
  } else lines.push("Leaving now, you'll get there about " + fmtClock(now + r.duration) + ".");
  if (r.normal != null && mode === "DRIVE") {
    const delay = r.duration - r.normal;
    lines.push(delay >= 120 ? "Traffic is adding " + fmtDuration(delay) + ". Without traffic it takes " + fmtDuration(r.normal) + "." : "Traffic is light.");
  }
  if (r.summary) lines.push("Main roads: " + r.summary + ".");
  if (r.tolls != null) lines.push("This route has tolls, about " + r.tolls + ".");
  else if (mode === "DRIVE" && r.source === "Google Maps") lines.push("No tolls on this route.");
  if (r.ahead.length) {
    const counts = new Map();
    for (const h of r.ahead) { const kind = h.kind.replace(/ to the (left|right)$/, ""); counts.set(kind, (counts.get(kind) || 0) + 1); }
    const said = [...counts].map(([kind, n]) => kind === "slow traffic" ? (n === 1 ? "1 stretch of slow traffic" : n + " stretches of slow traffic") : (n === 1 ? "1 " + kind : n + " " + kind + "s"));
    lines.push("What's ahead: " + said.join(", ") + ". Each one is under its step below.");
  } else if ((mode === "DRIVE" || mode === "BICYCLE") && !r.aheadNote) {
    lines.push(r.looked ? "What's ahead: no sharp curves, railroad crossings, speed cameras or speed bumps found."
      : "What's ahead: no sharp curves found. Still looking for railroad crossings, speed cameras and speed bumps.");
  }
  if (r.aheadNote) lines.push(r.aheadNote);
  lines.push("Straight-line distance: " + fmtDistance(trip.straight, m) + " " + dirFrom(a, b) + ".");
  if (str(a, "state") && str(b, "state") && str(a, "state") !== str(b, "state")) lines.push(str(b, "address") + " is in " + stateName(b) + ".");
  if (trip.straight > 250) lines.push("Flying would take about " + fmtDuration(flightEstimate(trip.straight)) + " in the air. Choose Flying to hear about airports.");
  for (const w of r.warnings) lines.push("Note: " + w);
  if (trip.routes.length > 1) {
    lines.push("Route choices. Pick one in the Route choice box:");
    trip.routes.forEach((_, i) => lines.push(choiceLine(s, i, trip.routes)));
  }
  lines.push("From: " + str(a, "address"));
  lines.push("To: " + str(b, "address"));
  lines.push("Turn-by-turn directions:");
  const starts = stepStarts(r);
  r.steps.forEach((st, i) => {
    let line = (i + 1) + ". " + st.text.replace(/\.+$/, "") + ".";
    if (st.meters > 0 && i < r.steps.length - 1) line += " Go " + fmtMeters(st.meters, m) + ".";
    lines.push(line);
    for (const h of r.ahead) if (stepAt(starts, h.at) === i) lines.push("Watch for: " + aheadWords(h, starts[i], m) + ".");
  });
  if (trip.others && trip.others.length) {
    lines.push("Other ones nearby:");
    for (const n of trip.others) lines.push(str(n, "name") + ", " + fmtDistance(+n.miles, m) + " " + str(n, "dir") + (str(n, "address") ? ", " + str(n, "address") : ""));
  }
  lines.push("Directions from " + r.source + ". Speed cameras, railroad crossings, speed bumps and toll booths come from OpenStreetMap and may be missing some. "
    + "Always check signs and the road around you; directions can be wrong.");
  if (r.note) lines.push(r.note);
  return lines;
}
function shareText(s, trip) {
  const r = trip.routes[trip.choice], now = Math.floor(Date.now() / 1000);
  let when;
  if (trip.arrive && Math.floor(trip.arrive.getTime() / 1000) - r.duration - LEAVE_EARLY > now) {
    const arrive = Math.floor(trip.arrive.getTime() / 1000);
    when = "I'm leaving about " + fmtClock(arrive - r.duration - LEAVE_EARLY) + " and should get there by " + fmtClock(arrive) + ".";
  } else when = "I'm on my way and should get there about " + fmtClock(now + r.duration) + ".";
  const link = `https://www.google.com/maps/dir/?api=1&origin=${trip.a.lat.toFixed(5)},${trip.a.lon.toFixed(5)}&destination=${trip.b.lat.toFixed(5)},${trip.b.lon.toFixed(5)}`;
  return "Heading to " + str(trip.b, "address") + ". " + when + " The trip is " + fmtMeters(r.meters, !!s.metric) + ", about " + fmtDuration(r.duration) + ". Map: " + link;
}
function flightLines(s, a, b, straight, fromPorts, toPorts) {
  const m = !!s.metric, lines = [];
  lines.push("Flying from " + startName(a) + " to " + str(b, "address") + ": " + fmtDistance(straight, m) + " in a straight line, about " + fmtDuration(flightEstimate(straight)) + " in the air.");
  const w = whereText(b);
  if (w) lines.push(str(b, "address") + " is in " + w + ", " + dirFrom(a, b) + " of you.");
  lines.push("This is an estimate from the distance, not a real flight schedule. Add time for getting to the airport, security and any change of planes.");
  for (const [title, here, ports] of [["Airports near you", a, fromPorts], ["Airports near where you're going", b, toPorts]]) {
    lines.push(title + ":");
    if (!ports.length) lines.push("None found within 250 miles.");
    for (const p of ports) lines.push(str(p, "name") + ", " + fmtDistance(miles(here, p), m) + " " + dirFrom(here, p) + ".");
  }
  if (straight < 300) lines.push("This trip is short; driving may be quicker than flying. Choose Driving to compare.");
  return lines;
}

const api = { UA, NetError, CATEGORY_NAMES, RADII_MILES, MODE_NAMES, MODE_CODES, US_STATES, str, has, why,
  milesBetween, bearing, compass, dirFrom, miles, fmtDistance, fmtMeters, fmtDuration, fmtHour, clockName, fmtLocalTime,
  humanize, placeKey, stateName, key, geocode, reverse, locateByInternet, fetchAll, couldnt, wetKind, wetWord, getWeather,
  getAlerts, alertsUnknown, findPlaces, nearestAirports, route, osrmStepText, whatsAhead, sharpCurves, simplify, decodePolyline,
  parseWhen, fmtClock, flightEstimate, metersPerPixel, rainOutlook, weatherLines, weatherSummary, alertLines, placeLine,
  whereText, startName, choiceLine, routeLines, shareText, flightLines, LEAVE_EARLY, reverseGeo: osmReverse, jobj, jarr, json, OVERPASS,
  googleRoute, googleGeocode, avoidOf, roadHazards, unit, wet, t, cap, join, airportList };
if (typeof module === "object" && module.exports) module.exports = api; else root.Core = api;
})(typeof window !== "undefined" ? window : globalThis);
