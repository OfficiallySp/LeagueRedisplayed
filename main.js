'use strict';
/**
 * Main process: window, tray, IPC, cache, wallpaper, rotation.
 */
const {
  app, BrowserWindow, Menu, Tray, Notification, dialog, ipcMain, nativeImage,
  protocol, shell, nativeTheme,
} = require('electron');
const fs = require('fs/promises');
const path = require('path');

const { Store } = require('./lib/store');
const { Cache } = require('./lib/cache');
const catalogBuilder = require('./lib/catalog');
const wallpaper = require('./lib/wallpaper');
const { Rotation, MIN_INTERVAL, MAX_INTERVAL } = require('./lib/rotation');

const IS_DEV = process.argv.includes('--dev');
const ASSETS = path.join(__dirname, 'assets');

// `lr-img` must be declared privileged before the app is ready, or the
// renderer will refuse to load images from it.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lr-img',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

/** @type {BrowserWindow|null} */
let mainWindow = null;
/** @type {Tray|null} */
let tray = null;
/** @type {Store} */
let store;
/** @type {Cache} */
let cache;
/** @type {Rotation} */
let rotation;
/** @type {object|null} */
let catalog = null;
/** @type {Promise<object>|null} */
let catalogPromise = null;
let isQuitting = false;

// Native window controls are drawn over our own titlebar on Windows and macOS.
// Linux has no equivalent, so it keeps the system frame instead.
const USE_OVERLAY = process.platform === 'win32' || process.platform === 'darwin';

// ------------------------------------------------------------------- catalogue

function ensureCatalog() {
  if (!catalogPromise) {
    catalogPromise = catalogBuilder
      .build(cache)
      .then((built) => {
        catalog = built;
        return built;
      })
      .catch((err) => {
        // Let the next request retry rather than caching the failure forever.
        catalogPromise = null;
        throw err;
      });
  }
  return catalogPromise;
}

// -------------------------------------------------------------- image protocol

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function registerImageProtocol() {
  protocol.handle('lr-img', async (request) => {
    let assetPath;
    try {
      assetPath = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
    } catch {
      return new Response('Bad request', { status: 400 });
    }

    try {
      const file = await cache.image(assetPath);
      const body = await fs.readFile(file);
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'cache-control': 'public, max-age=31536000, immutable',
        },
      });
    } catch (err) {
      if (IS_DEV) console.warn('[lr-img]', assetPath, err.message);
      return new Response('Not found', { status: 404 });
    }
  });
}

// ------------------------------------------------------------------- messaging

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  new Notification({
    title,
    body,
    icon: path.join(ASSETS, 'icon.png'),
    silent: true,
  }).show();
}

// ---------------------------------------------------------------------- window

function createWindow() {
  const saved = store.get('windowBounds');
  const options = {
    width: saved?.width ?? 1360,
    height: saved?.height ?? 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#06101f',
    icon: path.join(ASSETS, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  };
  if (saved?.x != null && saved?.y != null) {
    options.x = saved.x;
    options.y = saved.y;
  }
  if (USE_OVERLAY) {
    options.titleBarStyle = 'hidden';
    options.titleBarOverlay = { color: '#06101f', symbolColor: '#c8aa6e', height: 44 };
  }

  mainWindow = new BrowserWindow(options);
  mainWindow.loadFile(path.join(__dirname, 'src', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (saved?.maximized) mainWindow.maximize();
    if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  let boundsTimer = null;
  const rememberBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const maximized = mainWindow.isMaximized();
      store.patch({
        windowBounds: { ...(maximized ? store.get('windowBounds') : mainWindow.getBounds()), maximized },
      });
    }, 400);
  };
  mainWindow.on('resize', rememberBounds);
  mainWindow.on('move', rememberBounds);
  mainWindow.on('maximize', rememberBounds);
  mainWindow.on('unmaximize', rememberBounds);

  mainWindow.on('close', (event) => {
    if (!isQuitting && store.get('closeToTray') && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:$/.test(new URL(url).protocol)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // `will-navigate` fires for hash changes too; only block real navigations.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const sameDocument = url.split('#')[0] === mainWindow.webContents.getURL().split('#')[0];
    if (!sameDocument) event.preventDefault();
  });
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

// ------------------------------------------------------------------------ tray

function trayImage() {
  const image = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  if (process.platform === 'darwin') image.setTemplateImage(true);
  return image;
}

function buildTrayMenu() {
  const { enabled, intervalMinutes } = store.get('rotation');
  return Menu.buildFromTemplate([
    { label: 'Open League Redisplayed', click: showWindow },
    { type: 'separator' },
    {
      label: 'Next wallpaper now',
      click: async () => {
        try {
          const skin = await rotation.applyNext();
          notify('Wallpaper changed', skin.name);
        } catch (err) {
          notify('Could not change wallpaper', err.message);
        }
      },
    },
    {
      label: `Rotate every ${intervalMinutes} min`,
      type: 'checkbox',
      checked: enabled,
      click: (item) => {
        store.patch({ rotation: { enabled: item.checked } });
        rotation.sync();
        refreshTray();
        send('settings:changed', store.all);
      },
    },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

function refreshTray() {
  if (!tray) return;
  const { enabled, intervalMinutes } = store.get('rotation');
  tray.setToolTip(
    enabled
      ? `League Redisplayed | rotating every ${intervalMinutes} min`
      : 'League Redisplayed'
  );
  tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  try {
    tray = new Tray(trayImage());
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
    refreshTray();
  } catch (err) {
    console.error('[tray] unavailable:', err.message);
    tray = null;
  }
}

// ------------------------------------------------------------------- app menu

function createMenu() {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Next wallpaper now',
          accelerator: 'CmdOrCtrl+R',
          click: () => rotation.applyNext().catch((err) => send('toast', { kind: 'error', message: err.message })),
        },
        {
          label: 'Refresh art catalogue',
          click: async () => {
            await cache.clear();
            catalog = null;
            catalogPromise = null;
            send('catalog:invalidated');
          },
        },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Art data by Community Dragon',
          click: () => shell.openExternal('https://communitydragon.org/'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ------------------------------------------------------------------------- IPC

/** Wraps a handler so thrown errors reach the renderer as a plain message. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      if (IS_DEV) console.error(`[ipc] ${channel}:`, err);
      return { ok: false, error: err.message || String(err) };
    }
  });
}

function registerIpc() {
  handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    overlay: USE_OVERLAY,
    fitModes: wallpaper.supportedFitModes(),
    intervalBounds: { min: MIN_INTERVAL, max: MAX_INTERVAL },
  }));

  handle('catalog:get', () => ensureCatalog());

  handle('catalog:refresh', async () => {
    await cache.clear();
    catalog = null;
    catalogPromise = null;
    return ensureCatalog();
  });

  handle('settings:get', () => store.all);

  handle('settings:patch', (patch) => {
    const safe = { ...patch };
    delete safe.favorites;
    delete safe.windowBounds;

    store.patch(safe);

    if ('launchAtLogin' in safe && app.setLoginItemSettings) {
      app.setLoginItemSettings({
        openAtLogin: Boolean(safe.launchAtLogin),
        args: ['--hidden'],
      });
    }
    if ('rotation' in safe) rotation.sync();
    refreshTray();
    return store.all;
  });

  handle('favorites:toggle', (skinId) => ({
    favorited: store.toggleFavorite(skinId),
    favorites: store.get('favorites'),
  }));

  handle('wallpaper:apply', async (skinId) => {
    const skin = await rotation.apply(skinId);
    return { skinId: skin.id, name: skin.name };
  });

  handle('rotation:next', async () => {
    const skin = await rotation.applyNext();
    return { skinId: skin.id, name: skin.name };
  });

  handle('image:save', async ({ skinId, variant }) => {
    const built = await ensureCatalog();
    const skin = built.skins.find((s) => s.id === Number(skinId));
    if (!skin) throw new Error(`Unknown skin id ${skinId}`);

    const assetPath = skin[variant] || skin.uncentered;
    const source = await cache.image(assetPath);
    const safeName = `${skin.championName} - ${skin.name}`.replace(/[\\/:*?"<>|]/g, '');

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Save splash art',
      defaultPath: path.join(app.getPath('pictures'), `${safeName}.jpg`),
      filters: [{ name: 'JPEG image', extensions: ['jpg'] }],
    });
    if (canceled || !filePath) return { saved: false };

    await fs.copyFile(source, filePath);
    return { saved: true, filePath };
  });

  handle('image:reveal', async ({ skinId, variant }) => {
    const built = await ensureCatalog();
    const skin = built.skins.find((s) => s.id === Number(skinId));
    if (!skin) throw new Error(`Unknown skin id ${skinId}`);
    const file = await cache.image(skin[variant] || skin.uncentered);
    shell.showItemInFolder(file);
    return { revealed: true };
  });

  handle('cache:stats', () => cache.stats());

  handle('cache:clear', async () => {
    await cache.clear();
    catalog = null;
    catalogPromise = null;
    return cache.stats();
  });

  handle('window:minimize', () => {
    mainWindow?.minimize();
    return true;
  });
}

// ------------------------------------------------------------------- lifecycle

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark';

    store = new Store(path.join(app.getPath('userData'), 'config.json'));
    cache = new Cache(path.join(app.getPath('userData'), 'cache'));
    rotation = new Rotation({
      store,
      cache,
      getCatalog: () => catalog,
      onChange: (event) => {
        send('rotation:event', event);
        refreshTray();
      },
    });

    registerImageProtocol();
    registerIpc();
    createMenu();
    createTray();

    ensureCatalog()
      .then(() => rotation.sync())
      .catch((err) => console.error('[catalog] initial build failed:', err.message));

    // `--hidden` is passed by the launch-at-login entry.
    if (!process.argv.includes('--hidden')) createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!tray && process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    rotation?.stop();
    store?.flush();
  });
}
