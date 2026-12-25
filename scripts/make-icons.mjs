// Draws the app icons (the hub's, and each tool's, matching their tab icons) into assets/ as PNG
// (windows) and ICO (taskbar, shortcut). Run with Electron: npm run icons
import { app, BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets");
const SIZE = 256;

const tile = (id, light, base, dark, glyph, size = 140, y = 176) => `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${light}"/><stop offset="0.55" stop-color="${base}"/><stop offset="1" stop-color="${dark}"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#${id})"/>
  <rect x="8.5" y="8.5" width="239" height="239" rx="55.5" fill="none" stroke="#fff" stroke-opacity="0.18"/>
  <text x="128" y="${y}" font-family="Georgia, serif" font-size="${size}" fill="#fff" text-anchor="middle">${glyph}</text>
</svg>`;

// Cerulean: the sun over the horizon, in a cerulean sky.
const hub = `
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="#5fd0f2"/><stop offset="0.5" stop-color="#0f8fc7"/><stop offset="1" stop-color="#0b3f78"/>
    </linearGradient>
    <clipPath id="above"><rect x="0" y="0" width="256" height="152"/></clipPath>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="56" fill="url(#sky)"/>
  <rect x="8.5" y="8.5" width="239" height="239" rx="55.5" fill="none" stroke="#fff" stroke-opacity="0.18"/>
  <circle cx="128" cy="152" r="58" fill="#fff" fill-opacity="0.96" clip-path="url(#above)"/>
  <rect x="44" y="160" width="168" height="8" rx="4" fill="#fff" fill-opacity="0.9"/>
  <rect x="76" y="182" width="104" height="7" rx="3.5" fill="#fff" fill-opacity="0.55"/>
  <rect x="104" y="202" width="48" height="6" rx="3" fill="#fff" fill-opacity="0.3"/>
</svg>`;

const ICONS = {
  hub,
  course: tile("course-g", "#ef5b5b", "#c92a2a", "#8f1d1d", "§", 150, 180),
  lean: tile("lean-g", "#6a86ff", "#3b5bdb", "#2a3f9e", "∀", 140, 176),
  flame: tile("flame-g", "#ff922b", "#d9480f", "#9c3409", "∇", 140, 178),
};

/** Draws all the icons side by side in one hidden window, and cuts them apart. */
async function renderAll(svgs) {
  const width = SIZE * svgs.length;
  const win = new BrowserWindow({ width, height: SIZE, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  win.webContents.setFrameRate(30);
  const html = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden;display:flex">${svgs.join("")}</body></html>`;
  const painted = new Promise((resolve) => {
    let loaded = false;
    win.webContents.on("did-finish-load", () => {
      loaded = true;
      setTimeout(() => win.webContents.invalidate(), 300);
    });
    win.webContents.on("paint", (_e, _dirty, image) => {
      if (loaded && !image.isEmpty() && image.getSize().width >= width) resolve(image);
    });
  });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  let strip = await painted;
  win.destroy();
  if (strip.getSize().width !== width) strip = strip.resize({ width, height: SIZE, quality: "best" });
  return svgs.map((_svg, i) => strip.crop({ x: i * SIZE, y: 0, width: SIZE, height: SIZE }));
}

/** An .ico holding PNG images at several sizes (Windows Vista and later read these). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, dir, ...images.map((i) => i.png)]);
}

// Each icon's window closes before the next opens; don't quit in between.
app.on("window-all-closed", () => undefined);

app.whenReady().then(async () => {
  fs.mkdirSync(ASSETS, { recursive: true });
  const images = await renderAll(Object.values(ICONS));
  for (const [i, name] of Object.keys(ICONS).entries()) {
    const image = images[i];
    fs.writeFileSync(path.join(ASSETS, `${name}.png`), image.toPNG());
    const sizes = [16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: (size === SIZE ? image : image.resize({ width: size, height: size, quality: "best" })).toPNG() }));
    fs.writeFileSync(path.join(ASSETS, `${name}.ico`), ico(sizes));
    console.log(`${name}: ${image.getSize().width}×${image.getSize().height}`);
  }
  app.quit();
});
