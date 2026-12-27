const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeImage, screen, session, shell } = require("electron");
const { spawn, execFileSync, execSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");

const UI_HOST = "127.0.0.1";
const UI_PORT = 3773;
const ICON_PATH = path.join(__dirname, "icon.png");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

let mainWindow = null;
let screensaverWindows = [];
let tray = null;
let staticServer = null;
let bridgeProcess = null;
let isQuitting = false;

function getSafeDataDir() {
  // Windows PowerShell Expand-Archive fails on paths containing a trailing dot (like "J.A.R.V.I.S.").
  const dir = path.join(app.getPath("appData"), "JarvisDesktop");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getUpdateConfigPath() {
  return path.join(getSafeDataDir(), "update-config.json");
}

function getLiveDistDir() {
  return path.join(getSafeDataDir(), "live-dist");
}

function readUpdateConfig() {
  try {
    return JSON.parse(fs.readFileSync(getUpdateConfigPath(), "utf8"));
  } catch {
    return {};
  }
}

function writeUpdateConfig(patch) {
  const next = { ...readUpdateConfig(), ...patch };
  fs.mkdirSync(path.dirname(getUpdateConfigPath()), { recursive: true });
  fs.writeFileSync(getUpdateConfigPath(), JSON.stringify(next, null, 2), "utf8");
  return next;
}

function getWebProjectDir() {
  const cfg = readUpdateConfig();
  const candidates = [
    cfg.webDir,
    process.env.JARVIS_WEB_DIR,
    path.join(app.getPath("home"), "Downloads", "J.A.R.V.I.S-main", "J.A.R.V.I.S-main"),
    path.join(app.getPath("home"), "Downloads", "J.A.R.V.I.S-main"),
    path.join(__dirname, ".."),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "package.json")) && fs.existsSync(path.join(dir, "src"))) {
      return dir;
    }
  }
  return candidates[0];
}

function detectGitHubRepoUrl(webDir) {
  const cfg = readUpdateConfig();
  if (cfg.repoUrl) return cfg.repoUrl;
  try {
    const remote = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd: webDir,
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
    }).trim();
    const cleaned = remote.replace(/\.git$/i, "").replace(/^git@github\.com:/i, "https://github.com/");
    if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i.test(cleaned)) return cleaned;
  } catch {
    // not a git clone or git not installed
  }
  return "";
}

function normalizeGitHubUrl(raw) {
  const s = String(raw || "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  const m = s.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2], url: `https://github.com/${m[1]}/${m[2]}` };
}

function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error("Too many redirects while downloading update."));
    const req = https.get(url, { headers: { "User-Agent": "JARVIS-Desktop-Updater" } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(downloadFile(res.headers.location, dest, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`GitHub download returned HTTP ${res.statusCode}. Check the repo URL and make sure it is public.`));
      }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve()));
      out.on("error", (err) => reject(err));
    });
    req.on("error", reject);
    req.setTimeout(30000, () => req.destroy(new Error("GitHub download timed out.")));
  });
}

function runPowerShell(script, envExtra = {}, cwd = undefined) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
      cwd,
      windowsHide: true,
      env: { ...process.env, ...envExtra },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `Update command failed with code ${code}.`));
    });
  });
}

async function performGitHubUpdate(rawRepoUrl) {
  const webDir = getWebProjectDir();
  const parsed = normalizeGitHubUrl(rawRepoUrl || detectGitHubRepoUrl(webDir));
  if (!parsed) {
    return { ok: false, error: "Enter a valid GitHub repo URL (e.g. https://github.com/you/J.A.R.V.I.S)." };
  }
  writeUpdateConfig({ repoUrl: parsed.url, webDir });

  const safeDir = getSafeDataDir();
  const tmpRoot = path.join(safeDir, "update-tmp");
  const zipPath = path.join(tmpRoot, "repo.zip");
  const extractDir = path.join(tmpRoot, "extract");
  const liveDist = getLiveDistDir();
  const liveDistTmp = path.join(safeDir, "live-dist-tmp");

  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.mkdirSync(tmpRoot, { recursive: true });

    const mainZipUrl = `https://github.com/${parsed.owner}/${parsed.repo}/archive/refs/heads/main.zip`;
    const masterZipUrl = `https://github.com/${parsed.owner}/${parsed.repo}/archive/refs/heads/master.zip`;
    try {
      await downloadFile(mainZipUrl, zipPath);
    } catch {
      await downloadFile(masterZipUrl, zipPath);
    }

    if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 100) {
      throw new Error("Downloaded GitHub archive was missing or empty.");
    }

    await runPowerShell(
      "Expand-Archive -LiteralPath $env:JARVIS_ZIP -DestinationPath $env:JARVIS_EXTRACT -Force",
      { JARVIS_ZIP: zipPath, JARVIS_EXTRACT: extractDir }
    );

    const entries = fs.readdirSync(extractDir).filter((n) => fs.statSync(path.join(extractDir, n)).isDirectory());
    if (!entries.length) throw new Error("Downloaded archive was empty.");
    const extractedRepo = path.join(extractDir, entries[0]);

    // Sync source files into local project folder while preserving node_modules and user secrets
    if (fs.existsSync(webDir)) {
      const skip = new Set(["node_modules", ".env", "dist", "electron/node_modules", "electron/dist-exe", "electron/app-dist"]);
      const copyRecursive = (src, dest, relBase = "") => {
        for (const item of fs.readdirSync(src)) {
          const rel = relBase ? `${relBase}/${item}` : item;
          if (skip.has(item) || skip.has(rel)) continue;
          const srcPath = path.join(src, item);
          const destPath = path.join(dest, item);
          const st = fs.statSync(srcPath);
          if (st.isDirectory()) {
            fs.mkdirSync(destPath, { recursive: true });
            copyRecursive(srcPath, destPath, rel);
          } else {
            fs.copyFileSync(srcPath, destPath);
          }
        }
      };
      copyRecursive(extractedRepo, webDir);
    }

    const buildDir = fs.existsSync(path.join(webDir, "node_modules")) ? webDir : extractedRepo;
    await runPowerShell(
      "$ErrorActionPreference = 'Stop'; " +
        "if (Get-Command fnm -ErrorAction SilentlyContinue) { fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression; fnm use 24 | Out-Null }; " +
        "if (-not (Test-Path 'node_modules')) { npm install --legacy-peer-deps }; " +
        "npm run build",
      {},
      buildDir
    );

    const builtDist = path.join(buildDir, "dist");
    if (!fs.existsSync(path.join(builtDist, "index.html"))) {
      throw new Error("Build finished without dist/index.html.");
    }

    // Atomic hot-swap into writable userData/live-dist (no .exe rebuild needed)
    fs.rmSync(liveDistTmp, { recursive: true, force: true });
    fs.cpSync(builtDist, liveDistTmp, { recursive: true, force: true });
    fs.rmSync(liveDist, { recursive: true, force: true });
    fs.renameSync(liveDistTmp, liveDist);
    fs.rmSync(tmpRoot, { recursive: true, force: true });

    const updatedAt = Date.now();
    writeUpdateConfig({ lastUpdatedAt: updatedAt, repoUrl: parsed.url });
    if (mainWindow) {
      mainWindow.webContents.reloadIgnoringCache();
    }
    return { ok: true, updatedAt, repoUrl: parsed.url };
  } catch (err) {
    fs.rmSync(liveDistTmp, { recursive: true, force: true });
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function getDistDir() {
  const liveDist = getLiveDistDir();
  if (fs.existsSync(path.join(liveDist, "index.html"))) return liveDist;
  const packaged = path.join(__dirname, "app-dist");
  if (fs.existsSync(path.join(packaged, "index.html"))) return packaged;
  return path.join(__dirname, "..", "dist");
}

function getJarvisDir() {
  const candidates = [
    process.env.JARVIS_DIR,
    path.join(app.getPath("home"), "Downloads", "Jarvis"),
    "C:\\Users\\evan\\Downloads\\Jarvis",
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "jarvis_ui_bridge.py"))) return dir;
  }
  return candidates[0];
}

function killOldBridgeOnWindows() {
  if (process.platform !== "win32") return;
  try {
    execSync(
      'powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'python.exe\'\\" | Where-Object { $_.CommandLine -like \'*jarvis_ui_bridge*\' -or $_.CommandLine -like \'*jarvis.py*\' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"',
      { stdio: "ignore", windowsHide: true, timeout: 4000 }
    );
  } catch {
    // ignore if none running
  }
}

function startBridge() {
  stopBridge();
  const jarvisDir = getJarvisDir();
  const bridgeScript = path.join(jarvisDir, "jarvis_ui_bridge.py");
  if (!fs.existsSync(bridgeScript)) {
    console.warn("jarvis_ui_bridge.py not found in:", jarvisDir);
    return;
  }
  killOldBridgeOnWindows();
  const venvPy = path.join(jarvisDir, "venv", "Scripts", "python.exe");
  const pythonExe = fs.existsSync(venvPy) ? venvPy : process.platform === "win32" ? "python" : "python3";

  bridgeProcess = spawn(pythonExe, [bridgeScript], {
    cwd: jarvisDir,
    windowsHide: true,
    stdio: "ignore",
  });
  bridgeProcess.on("exit", () => {
    bridgeProcess = null;
  });
}

function stopBridge() {
  if (bridgeProcess && !bridgeProcess.killed) {
    try {
      bridgeProcess.kill();
    } catch {
      // ignore
    }
    bridgeProcess = null;
  }
  if (isQuitting) killOldBridgeOnWindows();
}

function startStaticServer() {
  const distDir = getDistDir();
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const relPath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      let filePath = path.join(distDir, relPath);
      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, "index.html");
      }
      try {
        const ext = path.extname(filePath).toLowerCase();
        const data = fs.readFileSync(filePath);
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    });
    server.on("error", reject);
    server.listen(UI_PORT, UI_HOST, () => {
      staticServer = server;
      resolve();
    });
  });
}

function closeScreensaverWindows() {
  const existing = screensaverWindows;
  screensaverWindows = [];
  for (const win of existing) {
    if (win && !win.isDestroyed()) {
      try {
        win.close();
      } catch {
        // ignore
      }
    }
  }
}

function launchScreensaver() {
  closeScreensaverWindows();
  const displays = screen.getAllDisplays();
  if (!displays.length) return { ok: false, count: 0 };

  // Largest display (e.g. 27" monitor) gets the 3D Holographic Core; smaller (laptop) gets Auxiliary Wing
  const sorted = [...displays].sort(
    (a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height
  );

  const icon = fs.existsSync(ICON_PATH) ? nativeImage.createFromPath(ICON_PATH) : undefined;
  sorted.forEach((disp, index) => {
    const role = index === 0 ? "primary" : "secondary";
    const { x, y, width, height } = disp.bounds;
    const win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      fullscreen: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      autoHideMenuBar: true,
      backgroundColor: "#060605",
      title: `J.A.R.V.I.S. Screensaver (${role})`,
      icon,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        preload: path.join(__dirname, "preload.cjs"),
      },
    });
    win.loadURL(`http://${UI_HOST}:${UI_PORT}/?screensaver=1&role=${role}`);
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) {
        win.setFullScreen(true);
        win.show();
      }
    });
    win.on("closed", () => {
      screensaverWindows = screensaverWindows.filter((w) => w !== win);
    });
    screensaverWindows.push(win);
  });
  return { ok: true, count: sorted.length };
}

function showWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  const icon = fs.existsSync(ICON_PATH) ? nativeImage.createFromPath(ICON_PATH) : undefined;
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 920,
    minHeight: 620,
    title: "J.A.R.V.I.S.",
    backgroundColor: "#0a0a0f",
    autoHideMenuBar: true,
    icon,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.loadURL(`http://${UI_HOST}:${UI_PORT}`);
  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function buildTrayMenu() {
  const loginSettings = app.getLoginItemSettings();
  return Menu.buildFromTemplate([
    { label: "Open J.A.R.V.I.S.", click: () => showWindow() },
    {
      label: "Launch Screensaver (All Displays)",
      accelerator: "CommandOrControl+Alt+J",
      click: () => launchScreensaver(),
    },
    { type: "separator" },
    {
      label: "Start on Windows Login",
      type: "checkbox",
      checked: Boolean(loginSettings.openAtLogin),
      click: (item) => {
        app.setLoginItemSettings({
          openAtLogin: item.checked,
          path: process.execPath,
        });
      },
    },
    {
      label: "Update from GitHub",
      click: async () => {
        showWindow();
        const res = await performGitHubUpdate();
        if (!res.ok) console.warn("GitHub update failed:", res.error);
      },
    },
    {
      label: "Restart Voice Bridge",
      click: () => startBridge(),
    },
    { type: "separator" },
    {
      label: "Quit J.A.R.V.I.S.",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function createTray() {
  const icon = fs.existsSync(ICON_PATH)
    ? nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("J.A.R.V.I.S.");
  tray.setContextMenu(buildTrayMenu());
  tray.on("double-click", () => showWindow());
  tray.on("click", () => showWindow());
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());

  app.whenReady().then(async () => {
    if (session.defaultSession) {
      session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
        callback(permission === "media" || permission === "notifications");
      });
    }
    ipcMain.handle("jarvis:get-update-info", () => {
      const cfg = readUpdateConfig();
      const webDir = getWebProjectDir();
      return {
        repoUrl: detectGitHubRepoUrl(webDir),
        webDir,
        lastUpdatedAt: cfg.lastUpdatedAt || null,
        usingLiveUpdate: fs.existsSync(path.join(getLiveDistDir(), "index.html")),
      };
    });
    ipcMain.handle("jarvis:update-from-github", async (_event, payload) => {
      return performGitHubUpdate(payload && payload.repoUrl);
    });
    ipcMain.handle("jarvis:restart-bridge", () => {
      startBridge();
      return { ok: true };
    });
    ipcMain.handle("jarvis:launch-screensaver", () => {
      return launchScreensaver();
    });
    ipcMain.handle("jarvis:exit-screensaver", () => {
      closeScreensaverWindows();
      return { ok: true };
    });
    ipcMain.handle("jarvis:get-displays", () => {
      return screen.getAllDisplays().map((d) => ({
        id: d.id,
        width: d.bounds.width,
        height: d.bounds.height,
        primary: d.id === screen.getPrimaryDisplay().id,
      }));
    });
    try {
      globalShortcut.register("CommandOrControl+Alt+J", () => {
        if (screensaverWindows.length > 0) closeScreensaverWindows();
        else launchScreensaver();
      });
    } catch {
      // ignore shortcut registration error
    }
    try {
      await startStaticServer();
    } catch {
      // already bound by existing instance
    }
    startBridge();
    createTray();
    createWindow();
  });

  app.on("before-quit", () => {
    isQuitting = true;
    closeScreensaverWindows();
    globalShortcut.unregisterAll();
    stopBridge();
    if (staticServer) {
      try {
        staticServer.close();
      } catch {
        // ignore
      }
      staticServer = null;
    }
  });

  app.on("window-all-closed", () => {
    // Keep alive in system tray for "Hey Jarvis"
  });
}
