// Windows shows a minimized window (in Alt+Tab, and over its taskbar button) as a picture it took
// when the window was minimized, so the start screen's clock would stay at that minute. While the
// start screen is minimized, Cerulean gives Windows its own pictures instead (the desktop window
// manager's "iconic" bitmaps, as Chromium does for its own windows): taken again at each new minute.
import koffi from "koffi";

const WM_DWMSENDICONICTHUMBNAIL = 0x0323;
const WM_DWMSENDICONICLIVEPREVIEWBITMAP = 0x0326;
const DWMWA_FORCE_ICONIC_REPRESENTATION = 7;
const DWMWA_HAS_ICONIC_BITMAP = 10;

let win32 = null;
function api() {
  if (win32) return win32;
  const dwm = koffi.load("dwmapi.dll");
  const gdi = koffi.load("gdi32.dll");
  const user = koffi.load("user32.dll");
  koffi.struct("BITMAPINFOHEADER", {
    biSize: "uint32_t",
    biWidth: "int32_t",
    biHeight: "int32_t",
    biPlanes: "uint16_t",
    biBitCount: "uint16_t",
    biCompression: "uint32_t",
    biSizeImage: "uint32_t",
    biXPelsPerMeter: "int32_t",
    biYPelsPerMeter: "int32_t",
    biClrUsed: "uint32_t",
    biClrImportant: "uint32_t",
  });
  win32 = {
    setAttribute: dwm.func("int32_t __stdcall DwmSetWindowAttribute(intptr_t hwnd, uint32_t attribute, _In_ int32_t *value, uint32_t size)"),
    setThumbnail: dwm.func("int32_t __stdcall DwmSetIconicThumbnail(intptr_t hwnd, intptr_t bitmap, uint32_t flags)"),
    setPeek: dwm.func("int32_t __stdcall DwmSetIconicLivePreviewBitmap(intptr_t hwnd, intptr_t bitmap, void *client, uint32_t flags)"),
    invalidate: dwm.func("int32_t __stdcall DwmInvalidateIconicBitmaps(intptr_t hwnd)"),
    createDib: gdi.func(
      "intptr_t __stdcall CreateDIBSection(intptr_t dc, _In_ BITMAPINFOHEADER *info, uint32_t usage, _Out_ void **bits, intptr_t section, uint32_t offset)",
    ),
    // Copies pixels in from a Buffer. (Electron's V8 doesn't allow a view onto memory outside its own,
    // so the bitmap's memory can't be written from JavaScript directly.)
    setDibits: gdi.func(
      "int __stdcall SetDIBits(intptr_t dc, intptr_t bitmap, uint32_t start, uint32_t lines, const void *pixels, _In_ BITMAPINFOHEADER *info, uint32_t usage)",
    ),
    deleteObject: gdi.func("int __stdcall DeleteObject(intptr_t object)"),
    getDC: user.func("intptr_t __stdcall GetDC(intptr_t hwnd)"),
    releaseDC: user.func("int __stdcall ReleaseDC(intptr_t hwnd, intptr_t dc)"),
  };
  return win32;
}

/** A 32-bit Windows bitmap of a picture (Chromium's pixels are already in Windows' BGRA order). */
function withBitmap(image, use) {
  const { width, height } = image.getSize();
  const pixels = image.toBitmap();
  if (!width || !height || pixels.length !== width * height * 4) return null;
  const w = api();
  // Top-down (negative height), 32 bits a pixel, uncompressed.
  const info = { biSize: 40, biWidth: width, biHeight: -height, biPlanes: 1, biBitCount: 32, biCompression: 0, biSizeImage: 0, biXPelsPerMeter: 0, biYPelsPerMeter: 0, biClrUsed: 0, biClrImportant: 0 };
  const bitmap = w.createDib(0, info, 0, [null], 0, 0);
  if (!bitmap) return null;
  try {
    const dc = w.getDC(0);
    const lines = w.setDibits(dc, bitmap, 0, height, pixels, info, 0);
    w.releaseDC(0, dc);
    if (lines !== height) return null;
    return use(bitmap);
  } finally {
    w.deleteObject(bitmap); // Windows keeps its own copy
  }
}

const fit = (image, maxWidth, maxHeight) => {
  const { width, height } = image.getSize();
  const scale = Math.min(maxWidth / width, maxHeight / height, 1);
  if (scale === 1) return image;
  return image.resize({ width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)), quality: "better" });
};

/** Keeps a window's Alt+Tab and taskbar pictures current while it's minimized. Returns what it did, for the self-test. */
export function keepPictureCurrent(win) {
  const stats = { pictures: 0, thumbnails: 0, peeks: 0, errors: [] };
  if (process.platform !== "win32") return stats;
  let w;
  try {
    w = api();
  } catch (err) {
    stats.errors.push(`Windows' window manager isn't available: ${err.message}`);
    return stats;
  }
  const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  let picture = null;
  let timer = null;
  let on = false;

  const setIconic = (value) => {
    for (const attribute of [DWMWA_FORCE_ICONIC_REPRESENTATION, DWMWA_HAS_ICONIC_BITMAP]) w.setAttribute(hwnd, attribute, Int32Array.of(value ? 1 : 0), 4);
  };

  /**
   * A minimized page draws only about once a second, and a picture is of the last frame it finished,
   * which can be a second or more old. So: ask it to draw, wait for that frame to begin (up to about a
   * second), and, for the new minute's picture, a little over a second more, by which time that frame
   * (or a later one) is finished. Just after minimizing, the last frame is current already.
   */
  async function takePicture({ settle = false } = {}) {
    if (win.isDestroyed()) return;
    win.webContents.invalidate();
    const frame = win.webContents.executeJavaScript("new Promise((r) => requestAnimationFrame(() => r(true)))", true);
    await Promise.race([frame.catch(() => false), new Promise((r) => setTimeout(r, 2000))]);
    if (settle) await new Promise((r) => setTimeout(r, 1100));
    if (win.isDestroyed()) return;
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) return;
    picture = image;
    stats.pictures++;
  }

  // Each new minute (just after the page's clock has changed), a new picture, and Windows is told to ask for it.
  function everyMinute() {
    const now = new Date();
    timer = setTimeout(async () => {
      if (!on) return;
      await takePicture({ settle: true });
      if (on) w.invalidate(hwnd);
      everyMinute();
    }, 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 250);
  }

  /** Hands Windows a picture, counting what it took (it answers 0) and noting the first few failures. */
  function give(kind, image, call) {
    let answer;
    try {
      answer = withBitmap(image, call);
    } catch (err) {
      answer = err.message;
    }
    if (answer === 0) stats[kind]++;
    else if (stats.errors.length < 5) stats.errors.push(`${kind}: ${answer ?? "no bitmap"}`);
  }

  // The thumbnail: no bigger than Windows asks (width in the high word, height in the low one).
  win.hookWindowMessage(WM_DWMSENDICONICTHUMBNAIL, (_wParam, lParam) => {
    if (!picture) return;
    const size = lParam.readUInt32LE(0);
    give("thumbnails", fit(picture, (size >>> 16) & 0xffff, size & 0xffff), (bitmap) => w.setThumbnail(hwnd, bitmap, 0));
  });
  // The full-size picture, shown when you point at the thumbnail.
  win.hookWindowMessage(WM_DWMSENDICONICLIVEPREVIEWBITMAP, () => {
    if (picture) give("peeks", picture, (bitmap) => w.setPeek(hwnd, bitmap, null, 0));
  });

  win.on("minimize", () => {
    on = true;
    setIconic(true);
    void takePicture().then(() => on && w.invalidate(hwnd));
    clearTimeout(timer);
    everyMinute();
  });
  win.on("restore", () => {
    on = false;
    clearTimeout(timer);
    setIconic(false);
    picture = null;
  });
  win.on("closed", () => clearTimeout(timer));
  return stats;
}
