// Cerulean: a start screen that opens Cherry and Iris, each in its own window, and Pearl.
//
// Opening a tool starts its server if it isn't running yet (building its page first when its code
// changed since the last build), then shows it in a window of its own, with its own taskbar icon.
// A server Cerulean started keeps running while Cerulean is open (so a run or sync in progress isn't
// cut off by closing a window) and is stopped when Cerulean quits, or with Stop on the start screen.
// A server you started yourself (npm start) is used as it is and never stopped by Cerulean.
// A desktop app (Pearl, "kind": "app" in tools.json) is a program of its own: opening it starts it,
// or brings its window forward, Stop closes its window, and it stays open when Cerulean quits.
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, screen, shell, WebContentsView } from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appWindows, closeAppWindows } from "./apps.js";
import { keepPictureCurrent } from "./thumbnail.js";
import { handleZoomKeys } from "./zoomKeys.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(ROOT, "assets");
const UI = path.join(ROOT, "ui");

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const SELFTEST_DIR = arg("selftest");

if (SELFTEST_DIR) {
  // A self-test keeps its settings and the windows' data apart from yours.
  app.setPath("userData", path.join(SELFTEST_DIR, "user-data"));
}
const LOG_DIR = path.join(app.getPath("userData"), "logs");
const START_TIMEOUT_MS = 120_000;

// The tools in tools.json that are on this computer. HUB_OVERRIDES (JSON, by tool id: { port, env, args }) is for testing
// on other ports with other data folders.
const overrides = process.env.HUB_OVERRIDES ? JSON.parse(process.env.HUB_OVERRIDES) : {};
const LISTED = JSON.parse(fs.readFileSync(path.join(ROOT, "tools.json"), "utf8"));
const TOOLS = LISTED.filter((t) => fs.existsSync(path.resolve(ROOT, t.dir, "package.json"))).map((t) => {
  const o = overrides[t.id] ?? {};
  const dir = path.resolve(ROOT, t.dir);
  // An app's command: its program and arguments, from its folder.
  const [program, ...args] = t.command ?? [];
  return {
    ...t,
    ...o,
    kind: t.kind ?? "server", // server | app
    dir,
    program: program ? path.resolve(dir, program) : null,
    args: [...args, ...(o.args ?? [])],
    iconFile: t.icon ? path.resolve(dir, t.icon) : null, // the app's own icon, in place of a glyph
    status: "stopped", // stopped | starting | running | error
    detail: "",
    child: null, // the server process, when Cerulean started it
    starting: null,
    window: null,
  };
});
const toolById = (id) => TOOLS.find((t) => t.id === id);

let launcher = null;
let launcherPicture = null; // what keepPictureCurrent did, for the self-test
let quitting = false;

// ---------------------------------------------------------------------------- state for the start screen

// An app's icon, small enough to send with each update.
const iconData = new Map();
function iconOf(t) {
  if (!t.iconFile) return null;
  if (!iconData.has(t.id)) {
    const image = nativeImage.createFromPath(t.iconFile);
    iconData.set(t.id, image.isEmpty() ? null : image.resize({ width: 128, quality: "best" }).toDataURL());
  }
  return iconData.get(t.id);
}

function publicState() {
  return TOOLS.map((t) => ({
    id: t.id,
    name: t.name,
    color: t.color,
    glyph: t.glyph,
    icon: iconOf(t),
    status: t.status,
    detail: t.detail,
    owned: !!t.child,
    // Stop: a server Cerulean started, or an app, however it was opened (Stop closes its window).
    stoppable: t.kind === "app" || !!t.child,
    // An app is running for as long as its window is open.
    open: t.kind === "app" ? t.status === "running" : !!t.window && !t.window.isDestroyed(),
  }));
}

function broadcast() {
  if (launcher && !launcher.isDestroyed()) launcher.webContents.send("hub:state", publicState());
}

function setStatus(tool, status, detail = "") {
  tool.status = status;
  tool.detail = detail;
  broadcast();
}

// ---------------------------------------------------------------------------- servers

/** Whether something answers on the tool's port. */
function isUp(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 1500 }, (res) => {
      res.resume();
      resolve(true);
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });
}

/** The newest modification time of the files under `p` (a file or a folder), skipping node_modules. */
function newest(p) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.mtimeMs;
  let max = 0;
  for (const e of fs.readdirSync(p, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    max = Math.max(max, newest(path.join(p, e.name)));
  }
  return max;
}

/** Whether the tool's page needs building: never built, or its client code changed since. */
function needsBuild(tool) {
  const built = newest(path.join(tool.dir, "dist", "client", "index.html"));
  if (!built) return true;
  const sources = ["client", "shared", path.join("core", "client"), path.join("core", "shared"), "vite.config.ts", "package.json"];
  return sources.some((s) => newest(path.join(tool.dir, s)) > built);
}

function runNode(tool, args, env, log) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", args, { cwd: tool.dir, env, stdio: ["ignore", log, log], windowsHide: true });
    child.on("error", (err) => reject(new Error(err.code === "ENOENT" ? "Node.js wasn't found. Install it from nodejs.org." : err.message)));
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

/** Starts the tool's server unless something already answers on its port. */
async function ensureServer(tool) {
  if (await isUp(tool.port)) {
    if (tool.status !== "running") setStatus(tool, "running");
    return;
  }
  tool.starting ??= startServer(tool).finally(() => (tool.starting = null));
  return tool.starting;
}

async function startServer(tool) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const log = fs.openSync(path.join(LOG_DIR, `${tool.id}.log`), "w");
  const env = { ...process.env, PORT: String(tool.port), ...(tool.env ?? {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    if (!fs.existsSync(path.join(tool.dir, "package.json"))) throw new Error(`${tool.dir} isn't there. Check tools.json.`);
    if (needsBuild(tool)) {
      setStatus(tool, "starting", "Building its page…");
      const code = await runNode(tool, [path.join("node_modules", "vite", "bin", "vite.js"), "build"], env, log);
      if (code !== 0) throw new Error("Building its page failed.");
    }
    setStatus(tool, "starting", "Starting…");
    const child = spawn("node", [path.join("node_modules", "tsx", "dist", "cli.mjs"), path.join("server", "index.ts")], {
      cwd: tool.dir,
      env,
      stdio: ["ignore", log, log],
      windowsHide: true,
    });
    tool.child = child;
    let exited = false;
    child.on("error", () => (exited = true));
    child.on("exit", () => {
      exited = true;
      if (tool.child === child) tool.child = null;
      if (!quitting && tool.status === "running") setStatus(tool, "stopped");
    });
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!(await isUp(tool.port))) {
      if (exited) throw new Error("Its server stopped while starting.");
      if (Date.now() > deadline) throw new Error("Its server didn't start in time.");
      await new Promise((r) => setTimeout(r, 300));
    }
    setStatus(tool, "running");
  } catch (err) {
    await stopServer(tool);
    setStatus(tool, "error", err.message);
    throw err;
  } finally {
    fs.closeSync(log);
  }
}

/** Stops the tool's server and everything it started (Lean, Claude Code), if Cerulean started it. */
function stopServer(tool) {
  const child = tool.child;
  if (!child) return Promise.resolve();
  tool.child = null;
  return new Promise((resolve) => {
    const done = () => resolve();
    if (child.exitCode !== null) return done();
    child.once("exit", done);
    if (process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
    else child.kill("SIGTERM");
    setTimeout(done, 5000);
  });
}

// ---------------------------------------------------------------------------- desktop apps

/** Opens a desktop app: starts its program, which shows its window, or, when it's already running,
    brings that window forward (a second start hands over to the first, which shows itself). */
function openApp(tool) {
  tool.starting ??= startApp(tool).finally(() => (tool.starting = null));
  return tool.starting;
}

async function startApp(tool) {
  const running = appWindows(tool.program).length > 0;
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const log = fs.openSync(path.join(LOG_DIR, `${tool.id}.log`), running ? "a" : "w");
  const env = { ...process.env, ...(tool.env ?? {}) };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    if (!fs.existsSync(tool.program)) throw new Error(`${tool.program} isn't there. Run npm install in ${tool.dir}.`);
    if (!running) setStatus(tool, "starting", "Starting…");
    // A program of its own, not Cerulean's: it stays open when Cerulean quits.
    const child = spawn(tool.program, tool.args, { cwd: tool.dir, env, detached: true, stdio: ["ignore", log, log] });
    child.unref();
    let exit = null;
    child.on("exit", (code) => (exit = code ?? 1));
    await new Promise((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    // Running once its window shows.
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!appWindows(tool.program).length) {
      if (exit !== null) throw new Error(`It closed while starting (exit code ${exit}).`);
      if (Date.now() > deadline) throw new Error("Its window didn't open in time.");
      await new Promise((r) => setTimeout(r, 200));
    }
    setStatus(tool, "running");
  } catch (err) {
    setStatus(tool, "error", err.message);
  } finally {
    fs.closeSync(log);
  }
}

/** Closes a desktop app as its own close button does, and waits (a while) for its windows to go. */
async function stopApp(tool) {
  if (!closeAppWindows(tool.program)) return;
  const deadline = Date.now() + 5000;
  while (appWindows(tool.program).length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
}

// ---------------------------------------------------------------------------- tool windows

const icon = (name) => nativeImage.createFromPath(path.join(ASSETS, `${name}.png`));

async function openTool(id) {
  const tool = toolById(id);
  if (!tool) return;
  if (tool.kind === "app") return void (await openApp(tool));
  if (tool.window && !tool.window.isDestroyed()) {
    if (tool.window.isMinimized()) tool.window.restore();
    tool.window.focus();
    return tool.window;
  }
  try {
    await ensureServer(tool);
  } catch {
    return null; // the start screen shows why
  }
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 720,
    minHeight: 480,
    title: tool.name,
    icon: icon(tool.id),
    show: false,
    backgroundColor: "#ffffff",
    webPreferences: { spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  if (process.platform === "win32") {
    // Its own taskbar button and icon; pinning it opens this tool through Cerulean.
    win.setAppDetails({
      appId: `Cerulean.${tool.id}`,
      appIconPath: path.join(ASSETS, `${tool.id}.ico`),
      relaunchCommand: `"${process.execPath}" "${ROOT}" --open=${tool.id}`,
      relaunchDisplayName: tool.name,
    });
  }
  tool.window = win;
  win.once("ready-to-show", () => {
    if (!SELFTEST_DIR) win.show();
  });
  win.on("closed", () => {
    tool.window = null;
    broadcast();
  });
  broadcast();
  await win.loadURL(`http://127.0.0.1:${tool.port}/`).catch(() => undefined);
  return win;
}

/** Same-app addresses: the tools' own servers. Everything else opens in the default browser. */
function isToolUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) && TOOLS.some((t) => String(t.port) === u.port);
  } catch {
    return false;
  }
}

function openOutside(url) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

app.on("web-contents-created", (_e, wc) => {
  // Ctrl with +, − and 0 zoom the window, on any keyboard (the menu's Ctrl+Plus needs Shift on most).
  handleZoomKeys(wc);
  // Links to Canvas and the web open in your browser; the tools' own pages (a guide's print view)
  // open in a window like theirs.
  wc.setWindowOpenHandler(({ url }) => {
    if (isToolUrl(url)) {
      const owner = BrowserWindow.fromWebContents(wc);
      const tool = TOOLS.find((t) => t.window === owner);
      return {
        action: "allow",
        overrideBrowserWindowOptions: { icon: tool ? icon(tool.id) : undefined, backgroundColor: "#ffffff", autoHideMenuBar: true, webPreferences: { spellcheck: false } },
      };
    }
    openOutside(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (url.startsWith("file:") && wc === launcher?.webContents) return;
    if (!isToolUrl(url)) {
      e.preventDefault();
      openOutside(url);
    }
  });
  wc.on("context-menu", (_e, p) => {
    const items = [];
    if (p.linkURL && /^https?:/.test(p.linkURL) && !isToolUrl(p.linkURL)) {
      items.push({ label: "Open link in browser", click: () => openOutside(p.linkURL) }, { label: "Copy link", click: () => clipboard.writeText(p.linkURL) }, { type: "separator" });
    }
    if (p.isEditable) {
      items.push(
        { role: "undo", enabled: p.editFlags.canUndo },
        { role: "redo", enabled: p.editFlags.canRedo },
        { type: "separator" },
        { role: "cut", enabled: p.editFlags.canCut },
        { role: "copy", enabled: p.editFlags.canCopy },
        { role: "paste", enabled: p.editFlags.canPaste },
        { role: "selectAll" },
      );
    } else if (p.selectionText.trim()) {
      items.push({ role: "copy" });
    }
    while (items.length && items[items.length - 1].type === "separator") items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
});

// ---------------------------------------------------------------------------- find in page (Ctrl+F)

// A small bar of its own over the page's top right corner, so it never finds its own text.
const finders = new Map(); // window id -> { view, win }

function openFind(win) {
  if (!win || win === launcher || win.isDestroyed()) return;
  let f = finders.get(win.id);
  if (!f) {
    const view = new WebContentsView({ webPreferences: { preload: path.join(ROOT, "find-preload.cjs") } });
    view.setBackgroundColor("#00000000");
    void view.webContents.loadFile(path.join(UI, "find.html"));
    win.contentView.addChildView(view);
    const place = () => {
      const [w] = win.getContentSize();
      view.setBounds({ x: Math.max(0, w - 392), y: 10, width: 380, height: 52 });
    };
    place();
    win.on("resize", place);
    const onFound = (_e, r) => {
      if (!view.webContents.isDestroyed()) view.webContents.send("find:result", { active: r.activeMatchOrdinal, total: r.matches });
    };
    win.webContents.on("found-in-page", onFound);
    win.once("closed", () => finders.delete(win.id));
    f = { view, win };
    finders.set(win.id, f);
  }
  f.view.setVisible(true);
  f.view.webContents.focus();
  f.view.webContents.send("find:open");
  return f;
}

const finderOf = (sender) => [...finders.values()].find((f) => f.view.webContents === sender);

ipcMain.on("find:query", (e, { text, forward = true, next = false }) => {
  const f = finderOf(e.sender);
  if (!f) return;
  if (!text) {
    f.win.webContents.stopFindInPage("clearSelection");
    e.sender.send("find:result", { active: 0, total: 0 });
    return;
  }
  f.win.webContents.findInPage(text, { forward, findNext: !next });
});

ipcMain.on("find:close", (e) => {
  const f = finderOf(e.sender);
  if (!f) return;
  f.win.webContents.stopFindInPage("keepSelection");
  f.view.setVisible(false);
  f.win.webContents.focus();
});

// ---------------------------------------------------------------------------- weather

// From Open-Meteo (open-meteo.com: free, no account or key). Only the place you choose is sent: its
// name while you search, then its coordinates. Kept for 15 minutes.
const PREFS_FILE = path.join(app.getPath("userData"), "settings.json");
const WEATHER_TTL_MS = 15 * 60_000;

function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(PREFS_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writePrefs(p) {
  fs.mkdirSync(path.dirname(PREFS_FILE), { recursive: true });
  fs.writeFileSync(PREFS_FILE, JSON.stringify(p, null, 2));
}

/** °F where that's what people use (the US, Liberia, Myanmar), °C elsewhere. */
const defaultUnit = () => (["US", "LR", "MM"].includes(app.getLocaleCountryCode()) ? "F" : "C");

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`The weather service answered ${res.status}.`);
  return res.json();
}

const US_STATES = Object.fromEntries(
  "AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming"
    .split(",")
    .map((s) => [s.slice(0, 2).toLowerCase(), s.slice(3).toLowerCase()]),
);

/** Places matching "Cambridge", "Cambridge, MA" or "Cambridge, UK": the part after the comma ranks them. */
async function searchPlaces(query) {
  const [name, ...rest] = String(query ?? "").split(",");
  if (name.trim().length < 2) return [];
  const j = await getJson(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: name.trim(), count: "10", language: "en", format: "json" })}`);
  const hint = rest.join(",").trim().toLowerCase();
  const fits = (r) => {
    if (!hint) return true;
    const region = (r.admin1 ?? "").toLowerCase();
    const country = (r.country ?? "").toLowerCase();
    const code = (r.country_code ?? "").toLowerCase();
    // Two letters are a code ("MA" is Massachusetts, not Maryland); longer, the start of a name.
    if (hint.length <= 2) return US_STATES[hint] === region || code === hint || (hint === "uk" && code === "gb");
    return region.startsWith(hint) || country.startsWith(hint);
  };
  const results = (j.results ?? []).map((r) => ({ r, fits: fits(r) }));
  return results
    .sort((a, b) => Number(b.fits) - Number(a.fits))
    .slice(0, 6)
    .map(({ r }) => ({ name: r.name, region: r.admin1 ?? "", country: r.country ?? "", latitude: r.latitude, longitude: r.longitude }));
}

let weatherCache = null; // { key, data }

/** The weather at the chosen place: now, today's high, low and chance of rain, and the hours ahead. */
async function getWeather(force = false) {
  const w = readPrefs().weather ?? {};
  const unit = w.unit === "C" || w.unit === "F" ? w.unit : defaultUnit();
  // Hidden, the place is kept (as `saved`) to show it again in one click.
  if (!w.place || w.hidden) return { place: null, unit, saved: w.place ?? null };
  const key = `${w.place.latitude},${w.place.longitude},${unit}`;
  if (!force && weatherCache?.key === key && Date.now() - weatherCache.data.at < WEATHER_TTL_MS) return weatherCache.data;
  try {
    const q = new URLSearchParams({
      latitude: String(w.place.latitude),
      longitude: String(w.place.longitude),
      current: "temperature_2m,apparent_temperature,weather_code,is_day",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      hourly: "temperature_2m,weather_code,precipitation_probability,is_day",
      temperature_unit: unit === "F" ? "fahrenheit" : "celsius",
      timezone: "auto",
      timeformat: "unixtime",
      forecast_days: "1",
      // From the current hour: enough that five are still ahead when the answer is 15 minutes old.
      forecast_hours: "7",
    });
    const j = await getJson(`https://api.open-meteo.com/v1/forecast?${q}`);
    const data = {
      place: w.place,
      unit,
      at: Date.now(),
      now: { temp: j.current.temperature_2m, feels: j.current.apparent_temperature, code: j.current.weather_code, day: !!j.current.is_day },
      today: { high: j.daily.temperature_2m_max[0], low: j.daily.temperature_2m_min[0], code: j.daily.weather_code[0], rain: j.daily.precipitation_probability_max?.[0] ?? null },
      // The place's time zone, for the hours' names.
      timeZone: j.timezone,
      hours: (j.hourly?.time ?? []).map((t, i) => ({
        at: t * 1000,
        temp: j.hourly.temperature_2m[i],
        code: j.hourly.weather_code[i],
        day: !!j.hourly.is_day[i],
        rain: j.hourly.precipitation_probability?.[i] ?? null,
      })),
    };
    weatherCache = { key, data };
    return data;
  } catch (err) {
    // Offline for a moment: keep showing the last reading, marked as old.
    if (weatherCache?.key === key) return { ...weatherCache.data, stale: true };
    return { place: w.place, unit, error: err.name === "TimeoutError" ? "The weather service didn't answer." : "Couldn't get the weather." };
  }
}

/** The name in the greeting: "name" in settings.json, or none. */
ipcMain.handle("hub:name", () => {
  const { name } = readPrefs();
  return typeof name === "string" ? name.trim().slice(0, 40) : "";
});

ipcMain.handle("weather:get", (_e, force) => getWeather(!!force));
ipcMain.handle("weather:search", (_e, query) => searchPlaces(query));
ipcMain.handle("weather:set", (_e, patch) => {
  const prefs = readPrefs();
  const w = { ...(prefs.weather ?? {}) };
  if (patch && "place" in patch) {
    const p = patch.place;
    w.place =
      p && typeof p.name === "string" && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
        ? { name: p.name.slice(0, 80), region: String(p.region ?? "").slice(0, 80), country: String(p.country ?? "").slice(0, 80), latitude: p.latitude, longitude: p.longitude }
        : null;
    // A place just picked is shown.
    if (w.place) delete w.hidden;
  }
  if (patch?.hidden === true) w.hidden = true;
  if (patch?.hidden === false) delete w.hidden;
  if (patch?.unit === "C" || patch?.unit === "F") w.unit = patch.unit;
  writePrefs({ ...prefs, weather: w });
  return getWeather(true);
});

// ---------------------------------------------------------------------------- the start screen

function showLauncher() {
  if (launcher && !launcher.isDestroyed()) {
    if (launcher.isMinimized()) launcher.restore();
    launcher.show();
    launcher.focus();
    return launcher;
  }
  launcher = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 760,
    minHeight: 540,
    title: "Cerulean",
    icon: icon("hub"),
    frame: false,
    show: false,
    // What shows before the page draws: its background, dark at night (8 PM to 5 AM, as in ui/app.js).
    backgroundColor: new Date().getHours() >= 20 || new Date().getHours() < 5 ? "#061629" : "#ffffff",
    // Keep drawing when Chromium thinks the window is hidden (as after it's brought back from minimized
    // behind other windows), so the clock in Alt+Tab and on the taskbar stays right. The page holds its
    // sky still while another window has the focus, so this costs about a frame a minute (ui/app.js).
    webPreferences: { preload: path.join(ROOT, "preload.cjs"), backgroundThrottling: false },
  });
  // And while it's minimized, when Windows shows the picture it took at that moment instead.
  launcherPicture = keepPictureCurrent(launcher);
  void launcher.loadFile(path.join(UI, "index.html"));
  launcher.once("ready-to-show", () => {
    if (!SELFTEST_DIR) launcher.show();
  });
  launcher.on("closed", () => (launcher = null));
  // Back from an app's window (closed, say), the cards are brought up to date at once.
  launcher.on("focus", () => void refreshStatuses());
  launcher.on("maximize", () => launcher.webContents.send("hub:maximized", true));
  launcher.on("unmaximize", () => launcher.webContents.send("hub:maximized", false));
  return launcher;
}

ipcMain.handle("hub:state", () => publicState());
ipcMain.handle("hub:open", async (_e, id) => {
  await openTool(id);
  return publicState();
});
ipcMain.handle("hub:stop", async (_e, id) => {
  const tool = toolById(id);
  if (!tool) return publicState();
  if (tool.kind === "app") {
    await stopApp(tool);
    setStatus(tool, appWindows(tool.program).length ? "running" : "stopped");
    return publicState();
  }
  tool.window?.destroy();
  await stopServer(tool);
  setStatus(tool, (await isUp(tool.port)) ? "running" : "stopped");
  return publicState();
});
ipcMain.handle("hub:log", (_e, id) => shell.openPath(path.join(LOG_DIR, `${id}.log`)));
ipcMain.on("hub:window", (e, action) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  if (action === "minimize") win.minimize();
  else if (action === "maximize") (win.isMaximized() ? win.unmaximize() : win.maximize());
  else if (action === "close") win.close();
});

// Servers started or stopped outside Cerulean (npm start in a terminal), and apps opened or closed
// on their own, show as they are.
async function refreshStatuses() {
  for (const t of TOOLS) {
    if (t.starting) continue;
    const up = t.kind === "app" ? appWindows(t.program).length > 0 : await isUp(t.port);
    if (up && t.status !== "running") setStatus(t, "running");
    else if (!up && t.status === "running") setStatus(t, "stopped");
  }
}

// ---------------------------------------------------------------------------- menu and lifecycle

function buildMenu() {
  // Hidden (no menu bar is shown); it carries the keyboard shortcuts.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "File",
        submenu: [{ label: "Cerulean", accelerator: "CmdOrCtrl+Shift+H", click: () => showLauncher() }, { role: "close" }, { role: "quit" }],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
          { type: "separator" },
          { label: "Find…", accelerator: "CmdOrCtrl+F", click: (_item, win) => openFind(win) },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
    ]),
  );
}

if (!SELFTEST_DIR && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const id = argv.find((a) => a.startsWith("--open="))?.slice(7);
    if (id && toolById(id)) void openTool(id);
    else showLauncher();
  });

  app.whenReady().then(async () => {
    if (process.platform === "win32") app.setAppUserModelId("Cerulean");
    buildMenu();
    await refreshStatuses();
    setInterval(() => void refreshStatuses(), 5000).unref();
    if (SELFTEST_DIR) return void selftest(SELFTEST_DIR);
    const id = arg("open");
    if (id && toolById(id)) void openTool(id);
    else showLauncher();
  });

  // Quitting (the last window closed, or Quit) stops the servers Cerulean started.
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (e) => {
    if (quitting) return;
    const owned = TOOLS.filter((t) => t.child);
    if (!owned.length) return;
    e.preventDefault();
    quitting = true;
    void Promise.all(owned.map(stopServer)).finally(() => app.quit());
  });
}

// ---------------------------------------------------------------------------- self-test

/** Opens the start screen and each tool without showing them, saves pictures of each and a report, then quits. */
async function selftest(dir) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const report = { tools: {} };
  fs.mkdirSync(dir, { recursive: true });
  // The weather: finding a place, and the reading for it.
  // (Without the network, say so and go on: the rest doesn't need it.)
  try {
    const places = await searchPlaces("Cambridge, MA");
    report.search = places.slice(0, 3).map((p) => `${p.name}, ${p.region}, ${p.country}`);
    writePrefs({ weather: { place: places[0], unit: "F" } });
    const w = await getWeather(true);
    report.weather = w.now ? { place: w.place.name, now: w.now, today: w.today } : w;
  } catch (err) {
    report.weather = { error: `Couldn't reach Open-Meteo: ${err.message}` };
  }

  const hub = showLauncher();
  report.console = [];
  hub.webContents.on("console-message", (e) => report.console.push(`${e.level}: ${e.message}`));
  hub.webContents.on("preload-error", (_e, p, err) => report.console.push(`preload ${p}: ${err.message}`));
  // A hidden window doesn't run animations, so the cards would stay faded out: show the end state.
  let stillKey = null;
  const still = async () => (stillKey = await hub.webContents.insertCSS("*, *::before, *::after { animation: none !important; transition: none !important; }"));
  const shot = async (name) => fs.writeFileSync(path.join(dir, `${name}.png`), (await hub.webContents.capturePage()).toPNG());
  await new Promise((r) => hub.webContents.once("did-finish-load", r));
  await still();
  await sleep(1500);
  await shot("hub");
  report.hubCards = await hub.webContents.executeJavaScript("document.querySelectorAll('.tool').length");
  report.weatherShown = await hub.webContents.executeJavaScript("document.querySelector('.wx-now')?.textContent ?? null");
  // Each time of day's sky.
  for (const period of ["dawn", "day", "dusk", "night"]) {
    await hub.webContents.loadFile(path.join(UI, "index.html"), { query: { period } });
    await still();
    await sleep(1200);
    await shot(`hub-${period}`);
  }
  // The weather panel, searching for a place.
  await hub.webContents.executeJavaScript(`(async () => {
    document.querySelector('.wx-now').click();
    const i = document.querySelector('#wx-search');
    i.value = 'Cambridge, MA';
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  })()`);
  await sleep(2000);
  await shot("hub-weather-panel");
  report.panelResults = await hub.webContents.executeJavaScript("[...document.querySelectorAll('.wx-result')].map((b) => b.textContent)");
  // A state change (as when a tool opens) updates the cards in place: new ones would fade in again.
  await hub.webContents.executeJavaScript("window.__cards = [...document.querySelectorAll('.tool')]; true");
  hub.webContents.send("hub:state", publicState().map((t) => ({ ...t, status: "starting", detail: "Testing…" })));
  await sleep(300);
  const during = await hub.webContents.executeJavaScript("[...document.querySelectorAll('.tool .label')].map((l) => l.textContent)");
  hub.webContents.send("hub:state", publicState());
  await sleep(300);
  report.cardsKept = await hub.webContents.executeJavaScript(
    "(() => { const now = [...document.querySelectorAll('.tool')]; return now.length === window.__cards.length && now.every((c, i) => c === window.__cards[i]); })()",
  );
  report.cardsDuringUpdate = during;
  // Minimized, the start screen takes pictures of itself for Alt+Tab (shown off-screen here, out of sight).
  const offscreen = Math.max(...screen.getAllDisplays().map((d) => d.bounds.x + d.bounds.width)) + 200;
  hub.setBounds({ x: offscreen, y: 40, width: 900, height: 600 });
  hub.showInactive();
  await sleep(1000);
  hub.minimize();
  await sleep(2500);
  report.minimized = { ...launcherPicture };
  // Brought back without the focus (Chromium then counts it as hidden), it still draws, so Alt+Tab is
  // right, but only when something changes: with its animations on again, the sky holds still.
  await hub.webContents.removeInsertedCSS(stillKey);
  hub.restore();
  hub.blur(); // as if you'd gone back to another window (restoring can give it the focus)
  await hub.webContents.executeJavaScript(
    "window.__focus = []; for (const t of ['focus', 'blur']) window.addEventListener(t, () => window.__focus.push(t)); true",
  );
  await sleep(4000); // the start screen's entrance (up to 2.6 s), played again now that animations are back
  // Anything still moving here would keep it drawing behind other windows.
  const runningWhenQuiet = await hub.webContents.executeJavaScript(
    "document.getAnimations().filter((a) => a.playState === 'running').map((a) => `${a.animationName ?? a.transitionProperty} on ${a.effect.target.id || a.effect.target.className?.baseVal || a.effect.target.className}`)",
  );
  let frames = 0;
  hub.webContents.beginFrameSubscription(() => frames++);
  await sleep(3000);
  const quietFrames = frames;
  hub.webContents.send("hub:state", publicState().map((t) => ({ ...t, status: "starting", detail: "Testing…" })));
  await sleep(1500);
  hub.webContents.endFrameSubscription();
  report.restored = {
    visibility: await hub.webContents.executeJavaScript("document.visibilityState"),
    skyStill: await hub.webContents.executeJavaScript("document.body.classList.contains('idle')"),
    framesIn3sWithNothingChanging: quietFrames,
    drewAChange: frames > quietFrames,
    animationsRunningWhenQuiet: runningWhenQuiet,
    focusChanges: await hub.webContents.executeJavaScript("window.__focus"),
  };
  hub.webContents.send("hub:state", publicState());
  await still();
  hub.hide();
  if (!process.env.HUB_OVERRIDES) {
    // Without test ports and data folders, don't open the tools (they'd be your running ones).
    fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
    return app.quit();
  }
  // Only the tools given test settings in HUB_OVERRIDES: the others would be your own.
  for (const t of TOOLS.filter((x) => overrides[x.id])) {
    const started = Date.now();
    if (t.kind === "app") {
      // Opened, its window shows; opened again, that window stays the only one (the second start
      // hands over to it); stopped, its program ends and the card says so.
      await openTool(t.id);
      const first = appWindows(t.program);
      const r = (report.tools[t.id] = { status: t.status, detail: t.detail, windows: first.length, seconds: (Date.now() - started) / 1000 });
      await openTool(t.id);
      await sleep(2000);
      const again = appWindows(t.program);
      r.openedAgain = { status: t.status, windows: again.length, sameWindow: again.length === 1 && again[0].hwnd === first[0]?.hwnd };
      hub.webContents.send("hub:state", publicState());
      await sleep(500);
      fs.writeFileSync(path.join(dir, `hub-${t.id}-open.png`), (await hub.webContents.capturePage()).toPNG());
      // Its card's Stop, clicked.
      const pids = new Set(again.map((w) => w.pid));
      const stopped = Date.now();
      r.stopClicked = await hub.webContents.executeJavaScript(`(() => {
        const card = [...document.querySelectorAll('.tool')].find((c) => c.querySelector('.name').textContent === ${JSON.stringify(t.name)});
        const stop = [...(card?.querySelectorAll('.side button') ?? [])].find((b) => b.textContent === 'Stop');
        stop?.click();
        return !!stop;
      })()`);
      while (appWindows(t.program).length && Date.now() - stopped < 8000) await sleep(200);
      await sleep(1000);
      const alive = [...pids].filter((pid) => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      });
      const cardButtons = await hub.webContents.executeJavaScript(
        `[...([...document.querySelectorAll('.tool')].find((c) => c.querySelector('.name').textContent === ${JSON.stringify(t.name)})?.querySelectorAll('.side button') ?? [])].map((b) => b.textContent)`,
      );
      r.closed = { status: t.status, windows: appWindows(t.program).length, processesLeft: alive.length, cardButtons, seconds: (Date.now() - stopped) / 1000 };
      for (const pid of alive) process.kill(pid); // so a failed check doesn't leave it running
      continue;
    }
    const win = await openTool(t.id);
    const r = (report.tools[t.id] = { status: t.status, detail: t.detail, owned: !!t.child, seconds: (Date.now() - started) / 1000 });
    if (!win) continue;
    await sleep(2500);
    r.title = win.getTitle();
    r.url = win.webContents.getURL();
    fs.writeFileSync(path.join(dir, `${t.id}.png`), (await win.webContents.capturePage()).toPNG());
    // The find bar: type a word the page has, and read back the match count it shows.
    const f = openFind(win);
    await new Promise((res) => (f.view.webContents.isLoading() ? f.view.webContents.once("did-finish-load", res) : res()));
    const word = { course: "Course", lean: "Lean", flame: "Projects" }[t.id] ?? t.name;
    await f.view.webContents.executeJavaScript(`(() => { const i = document.querySelector('input'); i.value = ${JSON.stringify(word)}; i.dispatchEvent(new Event('input')); })()`);
    await sleep(1200);
    r.find = { word, shows: await f.view.webContents.executeJavaScript("document.querySelector('.count').textContent") };
  }
  hub.webContents.send("hub:state", publicState());
  await sleep(800);
  fs.writeFileSync(path.join(dir, "hub-after.png"), (await hub.webContents.capturePage()).toPNG());
  report.after = publicState().map(({ id, status, owned, open }) => ({ id, status, owned, open }));
  fs.writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  app.quit();
}
