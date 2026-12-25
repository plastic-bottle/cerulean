// The start screen: clock, greeting and sky by time of day, and a card per tool.
const $ = (sel) => document.querySelector(sel);
const api = window.hub;

// ------------------------------------------------------------------ time of day

/** For checking the look: index.html?period=dawn shows that sky whatever the time. */
const forcedPeriod = new URLSearchParams(location.search).get("period");
const periodOf = (h) => (h >= 5 && h < 8 ? "dawn" : h >= 8 && h < 17 ? "day" : h >= 17 && h < 20 ? "dusk" : "night");
const greetingOf = (h) => (h >= 5 && h < 12 ? "Good morning" : h >= 12 && h < 17 ? "Good afternoon" : "Good evening");
let name = ""; // from Cerulean's settings.json

// One a day, in order: mathematics, programming and ethics, taking turns.
const QUOTES = [
  ["There is no royal road to geometry.", "Euclid"],
  ["Programs must be written for people to read, and only incidentally for machines to execute.", "Harold Abelson"],
  ["The unexamined life is not worth living.", "Socrates"],
  ["We must know. We will know.", "David Hilbert"],
  ["Simplicity is prerequisite for reliability.", "Edsger W. Dijkstra"],
  ["Technology is neither good nor bad; nor is it neutral.", "Melvin Kranzberg"],
  ["The essence of mathematics lies in its freedom.", "Georg Cantor"],
  ["Beware of bugs in the above code; I have only proved it correct, not tried it.", "Donald Knuth"],
  ["Justice is the first virtue of social institutions, as truth is of systems of thought.", "John Rawls"],
  ["Mathematics is the queen of the sciences.", "Carl Friedrich Gauss"],
  ["To iterate is human, to recurse divine.", "L. Peter Deutsch"],
  ["The question is not, Can they reason? nor, Can they talk? but, Can they suffer?", "Jeremy Bentham"],
  ["A mathematician is a device for turning coffee into theorems.", "Alfréd Rényi"],
  ["Testing shows the presence, not the absence of bugs.", "Edsger W. Dijkstra"],
  ["The real question is not whether machines think but whether men do.", "B. F. Skinner"],
  ["The only way to learn mathematics is to do mathematics.", "Paul Halmos"],
  ["Everyone knows that debugging is twice as hard as writing a program in the first place.", "Brian Kernighan"],
  ["Act only according to that maxim whereby you can at the same time will that it should become a universal law.", "Immanuel Kant"],
  ["Premature optimization is the root of all evil.", "Donald Knuth"],
  ["There are only two hard things in Computer Science: cache invalidation and naming things.", "Phil Karlton"],
];

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/** Changes the page only when the text changes, so an unchanged clock doesn't redraw the window. */
function setText(sel, text) {
  const e = $(sel);
  if (e.textContent !== text) e.textContent = text;
}

function tick() {
  const now = new Date();
  const parts = timeFormat.formatToParts(now);
  setText(
    "#time",
    parts
      .filter((p) => p.type !== "dayPeriod")
      .map((p) => (p.type === "hour" ? p.value.padStart(2, "0") : p.value))
      .join("")
      .trim(),
  );
  setText("#ampm", parts.find((p) => p.type === "dayPeriod")?.value ?? "");
  setText("#greeting", [greetingOf(now.getHours()), name].filter(Boolean).join(", "));
  setText("#date", dateFormat.format(now));
  const period = forcedPeriod ?? periodOf(now.getHours());
  if (document.body.dataset.period !== period) document.body.dataset.period = period;
  placeKnockout();
  setTimeout(tick, 1000 - now.getMilliseconds() + 5);
}

// ------------------------------------------------------------------ the sphere

/** A repeatable random sequence, so the specks are in the same places every time. */
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The specks, in the sphere's own units: its center at 0,0, its radius 1, angles clockwise from the right. */
function drawDust() {
  const rand = seeded(20261106);
  const between = (lo, hi) => lo + rand() * (hi - lo);
  const mostlySmall = (lo, hi) => lo + rand() * rand() * (hi - lo);
  const at = (deg, d, r, kind) => {
    const a = (deg * Math.PI) / 180;
    return `<circle class="${kind}" cx="${(Math.cos(a) * d).toFixed(4)}" cy="${(Math.sin(a) * d).toFixed(4)}" r="${r.toFixed(4)}"/>`;
  };
  let edge = "";
  let sparkle = "";
  let motes = "";
  // Clusters of white specks just inside the left edge, from low on the left round to the top; some twinkle.
  for (let k = 0; k < 34; k++) {
    const deg = between(112, 262);
    const d = between(0.8, 0.97);
    for (let j = 0, n = 2 + Math.floor(rand() * 8); j < n; j++) {
      const s = at(deg + between(-3, 3), Math.min(0.99, d + between(-0.035, 0.035)), mostlySmall(0.003, 0.016), "speck");
      if (rand() < 0.3) sparkle += s;
      else edge += s;
    }
  }
  // A few loose ones further in.
  for (let k = 0; k < 36; k++) {
    const s = at(between(120, 250), between(0.45, 0.9), mostlySmall(0.002, 0.007), "speck");
    if (rand() < 0.5) sparkle += s;
    else edge += s;
  }
  // Specks of the sphere's color drifted off its right side (below the weather), and a few off its left.
  for (let k = 0; k < 18; k++) {
    const deg = between(-42, 18);
    const d = between(1.03, 1.28);
    for (let j = 0, n = 1 + Math.floor(rand() * 6); j < n; j++) motes += at(deg + between(-2.5, 2.5), d + between(-0.03, 0.03), mostlySmall(0.003, 0.014), "mote");
  }
  for (let k = 0; k < 12; k++) motes += at(between(150, 235), between(1.03, 1.12), mostlySmall(0.002, 0.008), "mote");
  $("#dust-edge").innerHTML = edge;
  $("#dust-sparkle").innerHTML = sparkle;
  $("#dust-motes").innerHTML = motes;
}

// The clock's fill is a circle of the background's color on the sphere's color: placed exactly over the
// sphere (where its soft edge meets the background), the clock takes the background's color where it
// crosses it. Placed again whenever either moves.
let knockout = "";
function placeKnockout() {
  const clock = $(".clock");
  const s = $("#sphere").getBoundingClientRect();
  const c = clock.getBoundingClientRect();
  const r = s.width / 2;
  // Its radius, and how far its center is from the sphere's (right and down), as fractions of the
  // sphere's radius (style.css).
  const style = getComputedStyle(document.body);
  const kr = parseFloat(style.getPropertyValue("--knock")) || 0.975;
  const kx = parseFloat(style.getPropertyValue("--knock-x")) || 0;
  const ky = parseFloat(style.getPropertyValue("--knock-y")) || 0;
  const x = (s.left + r * (1 + kx) - c.left).toFixed(1);
  const y = (s.top + r * (1 + ky) - c.top).toFixed(1);
  const k = (r * kr).toFixed(1);
  const key = `${x} ${y} ${k}`;
  if (key === knockout) return;
  knockout = key;
  clock.style.setProperty("--kx", `${x}px`);
  clock.style.setProperty("--ky", `${y}px`);
  clock.style.setProperty("--kr", `${k}px`);
}
window.addEventListener("resize", placeKnockout);
$(".hero").addEventListener("animationend", placeKnockout);
document.fonts.ready.then(placeKnockout);

// The start screen keeps drawing behind other windows (so Alt+Tab shows the right time); while another
// window has the focus, the sky holds still, so it only redraws when the clock or the weather changes.
const rest = () => document.body.classList.toggle("idle", !document.hasFocus());
window.addEventListener("focus", rest);
window.addEventListener("blur", rest);
rest();

function showQuote() {
  const now = new Date();
  const day = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 86400000);
  const [text, who] = QUOTES[day % QUOTES.length];
  const el = $("#quote");
  el.textContent = `“${text}”`;
  const by = document.createElement("span");
  by.className = "who";
  by.textContent = `— ${who}`;
  el.append(by);
}

// ------------------------------------------------------------------ tools

let tools = [];

/** What the card says: only while the tool starts or after it failed to (the dot and the bar under the
    icon show the rest), and in full, for its tooltip and its accessible name. */
function statusOf(t) {
  if (t.status === "starting") return { shown: t.detail || "Starting…", full: t.detail || "Starting…" };
  if (t.status === "error") return { shown: "Couldn't start", full: `Couldn't start: ${t.detail}` };
  if (t.status === "running") {
    if (t.open) return { shown: "", full: "Open in its own window" };
    return { shown: "", full: t.owned ? "Running" : "Running (started outside Cerulean)" };
  }
  return { shown: "", full: "" };
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Whether a color (#rrggbb) is light, so what's drawn on it or in it is dark. */
function isLight(color) {
  const n = parseInt(String(color).slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) > 180;
}

// The cards are made once and then only updated: a card put in the page again would play its
// entrance (fading in from nothing) each time a tool's state changes, as it does when you open one.
const cards = new Map();

function makeCard(t, i) {
  const card = el("div", "tool");
  card.style.setProperty("--i", i); // the cards rise one after another
  const open = el("button", "open");
  open.addEventListener("click", () => void openTool(t.id));
  // A glyph on a tile of the tool's color, or the app's own icon.
  const glyph = el(t.icon ? "img" : "span", "glyph");
  if (t.icon) glyph.alt = "";
  const icon = el("span", t.icon ? "icon pictured" : "icon");
  icon.setAttribute("aria-hidden", "true");
  icon.append(glyph, el("span", "dot"));
  const name = el("span", "name");
  const label = el("span", "label");
  const text = el("span", "text");
  text.append(name, label);
  // Keys 1 to 9 open the first nine.
  const key = i < 9 ? String(i + 1) : "";
  if (key) open.setAttribute("aria-keyshortcuts", key);
  open.append(icon, text, el("kbd", "", key));
  const side = el("div", "side");
  card.append(open, side);
  return { card, open, glyph, name, label, side, sideKey: null };
}

function render() {
  const root = $("#tools");
  const ids = new Set(tools.map((t) => t.id));
  for (const [id, c] of cards) {
    if (!ids.has(id)) {
      c.card.remove();
      cards.delete(id);
    }
  }
  tools.forEach((t, i) => {
    let c = cards.get(t.id);
    if (!c) {
      c = makeCard(t, i);
      cards.set(t.id, c);
      root.append(c.card);
    }
    const status = statusOf(t);
    c.card.dataset.status = t.status;
    c.card.toggleAttribute("data-open", t.open);
    c.card.style.setProperty("--tint", t.color);
    c.card.toggleAttribute("data-light", isLight(t.color));
    c.open.title = [t.open ? `Show ${t.name}` : `Open ${t.name}`, status.full].filter(Boolean).join("\n");
    c.open.setAttribute("aria-label", [t.name, status.full].filter(Boolean).join(", "));
    if (!t.icon) c.glyph.textContent = t.glyph;
    else if (c.glyph.src !== t.icon) c.glyph.src = t.icon;
    c.name.textContent = t.name;
    c.label.textContent = status.shown;

    // Stop (for a server Cerulean started, or an app) and Log (after a failed start).
    const canStop = t.status === "running" && t.stoppable;
    const failed = t.status === "error";
    const sideKey = `${canStop}/${failed}`;
    if (sideKey === c.sideKey) return;
    c.sideKey = sideKey;
    c.side.replaceChildren();
    if (canStop) {
      const stop = el("button", "", "Stop");
      stop.title = `Stop ${t.name} (and close its window)`;
      stop.addEventListener("click", () => void api.stop(t.id).then(update));
      c.side.append(stop);
    }
    if (failed) {
      const log = el("button", "", "Log");
      log.title = `Show ${t.name}'s server log`;
      log.addEventListener("click", () => void api.showLog(t.id));
      c.side.append(log);
    }
  });
}

function update(state) {
  tools = state;
  render();
  placeKnockout(); // the cards' height moves the clock
}

async function openTool(id) {
  const t = tools.find((x) => x.id === id);
  if (!t || t.status === "starting") return;
  update(await api.open(id));
}

// ------------------------------------------------------------------ window

for (const b of document.querySelectorAll("[data-win]")) b.addEventListener("click", () => api.window(b.dataset.win));
document.querySelector(".titlebar").addEventListener("dblclick", (e) => {
  if (!e.target.closest(".controls")) api.window("maximize");
});
api.onMaximized((on) => document.body.classList.toggle("maximized", on));

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.target.closest?.("input")) return;
  const n = Number(e.key);
  if (n >= 1 && n <= tools.length) void openTool(tools[n - 1].id);
});

// ------------------------------------------------------------------ weather

// Line icons in a 24×24 box, like the rest of the screen.
const CLOUD = "M7.2 18.5h9.6a3.9 3.9 0 0 0 .5-7.77 5.4 5.4 0 0 0-10.36-1.2A4.5 4.5 0 0 0 7.2 18.5z";
const RAISED_CLOUD = `<path d="${CLOUD}" transform="translate(0 -3)"/>`;
const SHAPES = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.35 5.35l1.5 1.5M17.15 17.15l1.5 1.5M5.35 18.65l1.5-1.5M17.15 6.85l1.5-1.5"/>',
  moon: '<path d="M19.6 14.6A7.8 7.8 0 0 1 9.4 4.4a7.8 7.8 0 1 0 10.2 10.2z"/>',
  cloud: `<path d="${CLOUD}"/>`,
  partlyDay:
    '<circle cx="8.2" cy="8.2" r="3"/><path d="M8.2 2.4v1.4M2.4 8.2h1.4M4.1 4.1l1 1M12.3 4.1l-1 1M4.1 12.3l1-1"/><path d="M10 20h7.6a3.3 3.3 0 0 0 .4-6.57 4.6 4.6 0 0 0-8.8-1A3.8 3.8 0 0 0 10 20z"/>',
  partlyNight: '<path d="M11.4 7.1A4.6 4.6 0 0 1 5.3 1.9a4.6 4.6 0 1 0 6.1 5.2z"/><path d="M10 20h7.6a3.3 3.3 0 0 0 .4-6.57 4.6 4.6 0 0 0-8.8-1A3.8 3.8 0 0 0 10 20z"/>',
  rain: `${RAISED_CLOUD}<path d="M8.5 18.5l-1.2 2.6M12.5 18.5l-1.2 2.6M16.5 18.5l-1.2 2.6"/>`,
  snow: `${RAISED_CLOUD}<path d="M8 19.5v.01M12 21v.01M16 19.5v.01M10 22.5v.01M14 22.5v.01" stroke-width="2.4"/>`,
  storm: `${RAISED_CLOUD}<path d="M12.8 16.2l-2.3 3.6h3l-2.3 3.6"/>`,
  fog: '<path d="M4 8.5h16M6 12.5h12M4 16.5h16"/>',
};

/** What a WMO weather code (Open-Meteo's) says, and its icon. */
function describe(code, day) {
  const c = Number(code);
  if (c === 0) return { text: day ? "Sunny" : "Clear", shape: day ? "sun" : "moon" };
  if (c === 1) return { text: "Mostly clear", shape: day ? "sun" : "moon" };
  if (c === 2) return { text: "Partly cloudy", shape: day ? "partlyDay" : "partlyNight" };
  if (c === 3) return { text: "Cloudy", shape: "cloud" };
  if (c === 45 || c === 48) return { text: "Fog", shape: "fog" };
  if (c >= 51 && c <= 57) return { text: "Drizzle", shape: "rain" };
  if (c === 66 || c === 67) return { text: "Freezing rain", shape: "rain" };
  if (c >= 61 && c <= 65) return { text: c === 61 ? "Light rain" : c === 65 ? "Heavy rain" : "Rain", shape: "rain" };
  if (c >= 80 && c <= 82) return { text: "Showers", shape: "rain" };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { text: c === 71 ? "Light snow" : c === 75 ? "Heavy snow" : "Snow", shape: "snow" };
  if (c >= 95) return { text: "Thunderstorms", shape: "storm" };
  return { text: "", shape: "cloud" };
}

const svg = (shape, className = "") =>
  `<svg class="wx-icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${SHAPES[shape]}</svg>`;
const deg = (t) => `${Math.round(t)}°`;

let weather = null;
let panelOpen = false;
let results = [];
let searching = false;
let searchError = null;

function renderWeather() {
  const root = $("#weather");
  root.replaceChildren();
  const button = el("button", "wx-now");
  button.onclick = () => {
    panelOpen = !panelOpen;
    results = [];
    searchError = null;
    renderWeather();
    // With no forecast to look at, the panel is for picking a place.
    if (panelOpen && !weather?.now) $("#wx-search")?.focus();
  };
  if (!weather) {
    // still loading
  } else if (!weather.place && weather.saved) {
    // Hidden: back to the same place in one click.
    button.classList.add("wx-add");
    button.innerHTML = `${svg("partlyDay", "small")}<span>Show the weather</span>`;
    button.title = `Show the weather in ${weather.saved.name}`;
    button.onclick = () => void choose({ hidden: false });
  } else if (!weather.place) {
    button.classList.add("wx-add");
    button.innerHTML = `${svg("partlyDay", "small")}<span>Add the weather</span>`;
    button.title = "Show the weather where you are";
  } else if (!weather.now) {
    button.classList.add("wx-add");
    button.innerHTML = `${svg("cloud", "small")}<span></span>`;
    button.querySelector("span").textContent = `${weather.error ?? "No weather"} Click to try again.`;
    button.onclick = () => void loadWeather(true);
  } else {
    const d = describe(weather.now.code, weather.now.day);
    button.innerHTML = `${svg(d.shape)}<span class="wx-temp"></span><span class="wx-lines"><span class="wx-line1"></span><span class="wx-line2"></span></span>`;
    button.querySelector(".wx-temp").textContent = deg(weather.now.temp);
    const t = weather.today;
    button.querySelector(".wx-line1").textContent = [d.text, `H ${deg(t.high)}  L ${deg(t.low)}`].filter(Boolean).join(" · ");
    button.querySelector(".wx-line2").textContent = [weather.place.name, t.rain !== null && t.rain >= 30 ? `${t.rain}% chance of rain` : null, weather.stale ? "not updated lately" : null]
      .filter(Boolean)
      .join(" · ");
    button.title = `Feels like ${deg(weather.now.feels)}. From Open-Meteo. Click for the next few hours, or to change the place or units.`;
  }
  root.append(button);
  if (panelOpen) root.append(weatherPanel());
}

/** The next five hours after this one: each one's hour, sky, temperature, and chance of rain when it's likely. */
function hoursAhead() {
  const now = Date.now();
  const hours = (weather?.now ? weather.hours ?? [] : []).filter((h) => h.at > now).slice(0, 5);
  if (!hours.length) return null;
  let hourName;
  try {
    // The place's own hours, like the times it gives for today.
    hourName = new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: weather.timeZone });
  } catch {
    hourName = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
  }
  const row = el("div", "wx-hours");
  for (const h of hours) {
    const d = describe(h.code, h.day);
    const cell = el("div", "wx-hour");
    cell.title = d.text;
    cell.append(el("span", "wx-hour-time", hourName.format(h.at)));
    cell.insertAdjacentHTML("beforeend", svg(d.shape, "small"));
    cell.append(el("span", "wx-hour-temp", deg(h.temp)));
    if (h.rain !== null && h.rain >= 30) cell.append(el("span", "wx-hour-rain", `${h.rain}%`));
    row.append(cell);
  }
  return row;
}

function weatherPanel() {
  const panel = el("div", "wx-panel");
  const hours = hoursAhead();
  if (hours) panel.append(hours);
  const label = el("label", "wx-label", "Place");
  const input = el("input");
  input.id = "wx-search";
  input.placeholder = "City, like Cambridge, MA";
  input.spellcheck = false;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void search(input.value);
    if (e.key === "Escape") closePanel();
  });
  label.append(input);
  panel.append(label);
  if (searching) panel.append(el("div", "wx-note", "Looking…"));
  if (searchError) panel.append(el("div", "wx-note", searchError));
  if (results.length) {
    const list = el("div", "wx-results");
    for (const p of results) {
      const b = el("button", "wx-result");
      b.append(el("span", "", p.name), el("span", "wx-where", [p.region, p.country].filter(Boolean).join(", ")));
      b.addEventListener("click", () => void choose({ place: p }));
      list.append(b);
    }
    panel.append(list);
  }
  const foot = el("div", "wx-foot");
  const units = el("div", "wx-units");
  for (const u of ["F", "C"]) {
    const b = el("button", weather?.unit === u ? "on" : "", `°${u}`);
    b.addEventListener("click", () => void choose({ unit: u }));
    units.append(b);
  }
  foot.append(units);
  if (weather?.place) {
    const off = el("button", "wx-off", "Hide the weather");
    off.addEventListener("click", () => void choose({ hidden: true }));
    foot.append(off);
  }
  panel.append(foot, el("div", "wx-credit", "Weather from Open-Meteo. Only the place you pick is sent."));
  return panel;
}

function closePanel() {
  panelOpen = false;
  renderWeather();
}

async function search(query) {
  if (query.trim().length < 2) return;
  searching = true;
  searchError = null;
  renderWeather();
  try {
    results = await api.weather.search(query);
    if (!results.length) searchError = "No place by that name.";
  } catch {
    searchError = "Couldn't search right now.";
  }
  searching = false;
  renderWeather();
  const input = $("#wx-search");
  if (input) {
    input.value = query;
    input.focus();
  }
}

async function choose(patch) {
  weather = await api.weather.set(patch);
  if ("place" in patch || "hidden" in patch) panelOpen = false;
  results = [];
  renderWeather();
}

async function loadWeather(force = false) {
  try {
    weather = await api.weather.get(force);
  } catch {
    weather = { place: null, unit: "F" };
  }
  if (!panelOpen) renderWeather();
}

document.addEventListener("mousedown", (e) => {
  if (panelOpen && !e.target.closest("#weather")) closePanel();
});
// The service is asked at most every 15 minutes (Cerulean keeps the last answer that long).
setInterval(() => void loadWeather(), 5 * 60_000);
window.addEventListener("focus", () => void loadWeather());

drawDust();
tick();
showQuote();
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
api.onState(update);
api.state().then(update);
api.name().then((n) => {
  name = n;
  tick();
});
void loadWeather();
