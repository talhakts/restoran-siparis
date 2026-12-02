import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeImage,
  Tray,
} from 'electron';

const require = createRequire(import.meta.url);

// Minimal embedded 16x16 PNG icon so Tray never fails on missing external files
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVR42mP4//8/AyWYiYGBgYGRkZGBgYGBkYGBgYERpIaRkZGBkYGBgQHGZGBkYGRgZGCEsRkYGRgZGBkYYWwGRgZGBkYGRhibgZGBkYGRgRHGZmBkoI0BAO9qBAf9i7aSAAAAAElFTkSuQmCC';

interface ReadyServerInfo {
  port: number;
  localIp: string;
  localUrl: string;
  lanUrl: string;
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverChild: ChildProcess | null = null;
let isQuitting = false;

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function getResourcePaths() {
  if (app.isPackaged) {
    return {
      nodeExe: path.join(process.resourcesPath, 'runtime', 'node.exe'),
      serverScript: path.join(process.resourcesPath, 'server', 'server.cjs'),
      webDistDir: path.join(process.resourcesPath, 'web-dist'),
      migrationsDir: path.join(process.resourcesPath, 'drizzle'),
    };
  }

  return {
    nodeExe: path.resolve(__dirname, 'runtime', 'node.exe'),
    serverScript: path.resolve(__dirname, 'server', 'server.cjs'),
    webDistDir: path.resolve(__dirname, '../../web/dist'),
    migrationsDir: path.resolve(__dirname, '../../server/drizzle'),
  };
}

function startSidecarServer(dataDir: string): Promise<ReadyServerInfo> {
  const paths = getResourcePaths();

  return new Promise((resolve, reject) => {
    const child = spawn(paths.nodeExe, [paths.serverScript], {
      cwd: path.dirname(paths.serverScript),
      env: {
        ...process.env,
        NODE_ENV: app.isPackaged ? 'production' : 'development',
        POS_DATA_DIR: dataDir,
        POS_WEB_DIST_DIR: paths.webDistDir,
        POS_MIGRATIONS_DIR: paths.migrationsDir,
        POS_PORT: '3001',
        POS_LOG: app.isPackaged ? '0' : '1',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    serverChild = child;
    let settled = false;
    let stderrBuffer = '';
    let stdoutBuffer = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Sunucu 15 saniye içinde hazır olmadı.\n${stderrBuffer}`));
      }
    }, 15_000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line.startsWith('POS_READY:')) {
          const jsonText = line.slice('POS_READY:'.length);
          try {
            const info = JSON.parse(jsonText) as ReadyServerInfo;
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(info);
            }
          } catch (err) {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(err);
            }
          }
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString('utf8');
    });

    child.once('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.once('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(`Sunucu beklenmedik şekilde kapandı (kod: ${code}).\n${stderrBuffer}`),
        );
      }
    });
  });
}

function stopSidecarServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!serverChild || serverChild.exitCode !== null) {
      serverChild = null;
      resolve();
      return;
    }

    const child = serverChild;
    const forceTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      serverChild = null;
      resolve();
    }, 3000);

    child.once('exit', () => {
      clearTimeout(forceTimer);
      serverChild = null;
      resolve();
    });

    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(forceTimer);
      serverChild = null;
      resolve();
    }
  });
}

function setupAutoUpdater(): void {
  if (!app.isPackaged) {
    return;
  }

  try {
    const { autoUpdater } = require('electron-updater') as {
      autoUpdater: {
        autoDownload: boolean;
        autoInstallOnAppQuit: boolean;
        on: (event: string, listener: (...args: unknown[]) => void) => void;
        checkForUpdates: () => Promise<unknown>;
        quitAndInstall: () => void;
      };
    };

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('update-downloaded', () => {
      void dialog
        .showMessageBox({
          type: 'info',
          title: 'Güncelleme Hazır',
          message:
            'Yeni AdisyonPOS sürümü indirildi. Şimdi yeniden başlatıp güncellemek ister misiniz?',
          buttons: ['Şimdi Güncelle', 'Daha Sonra'],
          defaultId: 0,
        })
        .then((res) => {
          if (res.response === 0) {
            isQuitting = true;
            void stopSidecarServer().finally(() => {
              autoUpdater.quitAndInstall();
            });
          }
        });
    });

    const checkSilently = () => {
      void autoUpdater.checkForUpdates().catch(() => {
        // Offline / LAN-only mode
      });
    };

    setTimeout(checkSilently, 10_000);
    setInterval(checkSilently, 30 * 60 * 1000).unref();
  } catch {
    // Ignore when update feed is not configured
  }
}

function createTray(server: ReadyServerInfo): void {
  const icon = nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
  tray = new Tray(icon);
  tray.setToolTip(`AdisyonPOS — Sunucu Aktif (${server.lanUrl})`);

  const buildMenu = () =>
    Menu.buildFromTemplate([
      {
        label: "AdisyonPOS'u Aç",
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: `Kasa Adresi: ${server.lanUrl} (Kopyala)`,
        click: () => {
          clipboard.writeText(server.lanUrl);
        },
      },
      { type: 'separator' },
      {
        label: 'Windows Açılışında Başlat',
        type: 'checkbox',
        checked: app.getLoginItemSettings().openAtLogin,
        click: (menuItem) => {
          app.setLoginItemSettings({ openAtLogin: menuItem.checked });
          tray?.setContextMenu(buildMenu());
        },
      },
      { type: 'separator' },
      {
        label: 'Tamamen Kapat (Sunucuyu Durdur)',
        click: async () => {
          const result = await dialog.showMessageBox({
            type: 'warning',
            title: 'AdisyonPOS Kapatılsın mı?',
            message:
              'Sunucu kapatılacak ve garson telefonlarının bağlantısı kesilecek. Emin misiniz?',
            buttons: ['Vazgeç', 'Evet, Kapat'],
            defaultId: 0,
            cancelId: 0,
          });

          if (result.response === 1) {
            isQuitting = true;
            await stopSidecarServer();
            app.quit();
          }
        },
      },
    ]);

  tray.setContextMenu(buildMenu());
  tray.on('double-click', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

function createMainWindow(url: string): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'AdisyonPOS — Kasa',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  void mainWindow.loadURL(url);
}

app.whenReady().then(async () => {
  try {
    const dataDir = path.join(app.getPath('userData'), 'data');
    const serverInfo = await startSidecarServer(dataDir);

    createTray(serverInfo);
    createMainWindow(serverInfo.localUrl);
    setupAutoUpdater();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    dialog.showErrorBox(
      'AdisyonPOS Başlatılamadı',
      `Yerel sunucu başlatılırken hata oluştu:\n${msg}`,
    );
    await stopSidecarServer();
    app.quit();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  void stopSidecarServer();
});
