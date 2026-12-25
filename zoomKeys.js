// Zooming a window with the keyboard: Ctrl with + (or =), − and 0, on the main keys or the number pad,
// whatever the keyboard layout. The menu's Zoom In shortcut is Ctrl+Plus, and on most keyboards + needs
// Shift, so plain Ctrl+= (what "Ctrl +" usually means) did nothing. These keys are caught before the
// page sees them, which also keeps the menu's own zoom shortcuts from acting a second time.

// Chromium zoom levels: each step is about 10%; from about 50% to about 300%.
const STEP = 0.5;
const MIN_LEVEL = -4;
const MAX_LEVEL = 6;

/** What a key press (Electron's before-input-event input) does to the zoom: "in", "out", "reset", or null. */
export function zoomKeyAction(input) {
  if (input.type !== "keyDown" || !(input.control || input.meta) || input.alt) return null;
  if (input.key === "+" || input.key === "=" || input.code === "NumpadAdd") return "in";
  if (input.key === "-" || input.key === "_" || input.code === "NumpadSubtract") return "out";
  if ((input.key === "0" && !input.shift) || input.code === "Numpad0") return "reset";
  return null;
}

/** Makes the zoom keys zoom `webContents`. */
export function handleZoomKeys(webContents) {
  webContents.on("before-input-event", (event, input) => {
    const action = zoomKeyAction(input);
    if (!action) return;
    event.preventDefault();
    const level = webContents.getZoomLevel();
    webContents.setZoomLevel(action === "reset" ? 0 : Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, level + (action === "in" ? STEP : -STEP))));
  });
}
