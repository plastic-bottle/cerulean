# Cerulean

A start screen for your tools: on white, a glowing cerulean sphere whose edge dissolves into
specks, and a big clock in the sphere's color that turns white where it crosses the sphere. The sphere
follows the time of day: pale aqua at dawn, bright cyan by day, deeper at dusk. At night (8 PM to 5 AM)
the screen turns dark: the sphere glows cerulean in a starry sky, its edge glitters, and the clock turns
night-blue where it crosses it. Everything fades from one to the next over two seconds. There's also the
weather, and a small card for each tool. Click a card (or press its number) and the tool opens in a
window of its own, with its own taskbar icon:

- **Cherry** (`../cherry`): Canvas courses, deadlines and study guides
- **Iris** (`../iris`): LaTeX, with the proofs checked by Lean
- **Pearl** (`../pearl`): an autoclicker, a desktop app with its own small window
- **Flame** (`../flame`): a dashboard for each research project

Each is a repository of its own. Put the ones you want next to Cerulean's folder, under those names; only
the ones that are there get a card. Cerulean is made for Windows.

## Running it

```sh
npm install           # once; if Electron's program wasn't downloaded: node node_modules/electron/install.js
npm run shortcut      # once: puts Cerulean in the Start menu, so Windows search finds it
npm start             # or open it from the Start menu
```

Each tool needs its own `npm install` done once.

To be greeted by name, put `"name": "…"` in `%APPDATA%\Cerulean\settings.json` (make the file if it isn't there:
`{ "name": "Ada" }`).

## What it does

- **Starting a tool.** If nothing answers on the tool's port (Cherry 3220, Iris 3210, Flame 3230),
  Cerulean starts its server, building its page first if its code changed since the last build, like
  `npm start` does. On the card, a dot on the icon shows the server running (green), starting (amber)
  or failed (red), and a bar under the icon shows the tool's window is open; the card says what it's
  doing while it starts, and if starting fails, **Log** opens the server's output (kept in
  `%APPDATA%\Cerulean\logs`). Hovering over a card says the rest.
- **A tool you started yourself** with `npm start` is used as it is: its card has no **Stop**, and
  Cerulean never stops it.
- **Pearl** is a program of its own (an Electron app), not a server. Its card starts it, or, when it's
  already open (however it was started), brings its window forward. While Pearl's window is open, its
  card has the green dot and the bar. **Stop** closes its window, as Pearl's own close button does, so
  Pearl quits and keeps your settings. It stays open when Cerulean quits. If it can't start, **Log**
  opens its output.
- **Stopping.** A server Cerulean started keeps running while Cerulean is open, so closing a tool's
  window doesn't cut off a sync or a formalization in progress, and reopening it is instant. **Stop** on
  its card stops it (and closes its window); quitting Cerulean (closing its last window) stops all the
  servers it started, including the Lean and Claude Code processes they run.
- **In a tool's window**: links to Canvas and the web open in your browser; **Ctrl+F** finds in the page
  (in Iris's editor, the editor's own search); right-click has copy and paste; **Ctrl+=** and
  **Ctrl+-** zoom, **Ctrl+R** reloads, **Ctrl+Shift+H** brings back the start screen. Pinning a tool's
  taskbar icon opens that tool through Cerulean next time.
- The tools' windows keep their own settings (pane layout and so on) apart from your browser's.
- **The weather** (top right): click **Add the weather**, type your city ("Cambridge, MA") and pick it.
  It shows the temperature now, the sky, today's high and low, and the chance of rain when it's 30% or
  more. Click it to change the place, switch between °F and °C, or hide it. It comes from
  [Open-Meteo](https://open-meteo.com) (free, no account): only the place you pick is sent, and it's
  asked again at most every 15 minutes. Your choice is kept in `%APPDATA%\Cerulean\settings.json`.
- **The clock in Alt+Tab** (and over the taskbar button) stays right:
  - **Behind other windows**, the start screen keeps drawing. Chromium would otherwise stop drawing it
    whenever it decides the window is hidden, such as after it's brought back from minimized without
    the focus. While another window has the focus, the sphere and its specks hold still, so it redraws
    only when the clock or the weather changes.
  - **Minimized**, Windows normally shows the picture it took when you minimized it. Cerulean instead
    hands Windows a new picture of the start screen each minute (`thumbnail.js`, through
    [koffi](https://koffi.dev)).

The tools, their folders and ports are in `tools.json`. The icons are drawn by `npm run icons`
(`scripts/make-icons.mjs`) into `assets/`.

## Checking it

`electron . --selftest=<folder>` runs Cerulean without showing windows, with its own data folder: it
looks up a place and the weather there, saves pictures of the start screen at each time of day and with
the weather panel open, checks that the cards are updated in place (so they don't fade in again) and
that the start screen, minimized off-screen, takes pictures of itself for Alt+Tab and, brought back
without the focus, still draws changes but holds still otherwise, and writes a report
(`report.json`), then quits. With `HUB_OVERRIDES` set it also opens each tool listed there (on test
ports and data folders, so your own aren't touched), pictures it, and tries the find bar, for example
`{"course":{"port":3321,"env":{"COURSE_DESK_DATA_DIR":"..."}},"lean":{"port":3311,"env":{"LLS_DATA_DIR":"..."}},"flame":{"port":3331,"env":{"RESEARCH_DESK_DATA_DIR":"..."}}}`.
For Pearl, `{"clicker":{"args":["--data-dir=..."]}}` checks that opening it shows its window, that opening
it again brings back the same window rather than a second copy, and that **Stop** closes it and the card
shows it closed.
`ui/index.html?period=dawn` shows that time of day's colors whatever the time.

## Files

```
main.js            Starts and stops the tools' servers, and starts and closes Pearl; the start screen, the tools' windows, the weather
apps.js            Whether a desktop app (Pearl) has a window open, and closing it
thumbnail.js       The start screen's Alt+Tab and taskbar pictures while it's minimized
preload.cjs        What the start screen may ask of main.js
find-preload.cjs   The same for the find bar
ui/                The start screen (index.html, style.css, app.js) and the find bar (find.html)
ui/fonts/          Jost, the start screen's lettering (SIL Open Font License, Jost-OFL.txt)
tools.json         The tools
assets/            Icons (PNG for windows, ICO for the taskbar and the shortcut)
scripts/           make-icons.mjs, shortcut.mjs
```

## License

[MIT](LICENSE). The font in `ui/fonts/`, Jost, is under the SIL Open Font License.
