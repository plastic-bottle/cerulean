// Desktop apps Cerulean opens (Pearl) run as programs of their own, so Cerulean asks Windows which
// windows belong to the app's program (open or not, whoever started it), and asks them to close.
import koffi from "koffi";

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const GW_OWNER = 4;
const WM_CLOSE = 0x0010;

let win32 = null;
function api() {
  if (win32) return win32;
  const user = koffi.load("user32.dll");
  const kernel = koffi.load("kernel32.dll");
  const proc = koffi.proto("bool __stdcall CeruleanEnumWindowsProc(intptr_t hwnd, intptr_t lParam)");
  win32 = {
    enumWindows: user.func("bool __stdcall EnumWindows(CeruleanEnumWindowsProc *proc, intptr_t lParam)"),
    isWindowVisible: user.func("bool __stdcall IsWindowVisible(intptr_t hwnd)"),
    getWindow: user.func("intptr_t __stdcall GetWindow(intptr_t hwnd, uint32_t cmd)"),
    getWindowThreadProcessId: user.func("uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)"),
    postMessage: user.func("bool __stdcall PostMessageW(intptr_t hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)"),
    openProcess: kernel.func("intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)"),
    closeHandle: kernel.func("bool __stdcall CloseHandle(intptr_t handle)"),
    queryImageName: kernel.func("bool __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, _Out_ uint8_t *name, _Inout_ uint32_t *size)"),
  };
  return win32;
}

function processPath(pid) {
  const w = api();
  const handle = w.openProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (!handle) return "";
  try {
    const buf = Buffer.alloc(1024 * 2);
    const size = [1024];
    return w.queryImageName(handle, 0, buf, size) ? buf.toString("utf16le", 0, size[0] * 2) : "";
  } finally {
    w.closeHandle(handle);
  }
}

/** The visible main windows of the processes running `exe` (a full path): [{ hwnd, pid }]. */
export function appWindows(exe) {
  if (process.platform !== "win32") return [];
  const w = api();
  const want = exe.toLowerCase();
  const paths = new Map();
  const found = [];
  w.enumWindows((hwnd) => {
    if (!w.isWindowVisible(hwnd) || w.getWindow(hwnd, GW_OWNER)) return true;
    const out = [0];
    w.getWindowThreadProcessId(hwnd, out);
    const pid = out[0];
    if (!paths.has(pid)) paths.set(pid, processPath(pid).toLowerCase());
    if (paths.get(pid) === want) found.push({ hwnd: Number(hwnd), pid });
    return true;
  }, 0);
  return found;
}

/** Asks the app's windows to close, as their close buttons do, so the app quits in its own way
    (saving what it keeps). Returns how many it asked. */
export function closeAppWindows(exe) {
  const windows = appWindows(exe);
  for (const { hwnd } of windows) api().postMessage(hwnd, WM_CLOSE, 0, 0);
  return windows.length;
}
