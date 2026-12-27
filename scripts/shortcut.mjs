// Puts Cerulean in the Start menu, where Windows search finds it: npm run shortcut
import { app, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { description } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const link = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Cerulean.lnk");

const made = shell.writeShortcutLink(link, {
  target: process.execPath,
  args: `"${ROOT}"`,
  cwd: ROOT,
  icon: path.join(ROOT, "assets", "hub.ico"),
  iconIndex: 0,
  description,
  appUserModelId: "Cerulean", // the start screen's own id (main.js), so a pinned icon and its window are one
});
console.log(made ? `Made ${link}` : `Couldn't make ${link}`);
app.exit(made ? 0 : 1);
