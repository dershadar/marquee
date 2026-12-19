// Marquee desktop app: one window showing the app, served by relay.cjs on 127.0.0.1.
const { app, BrowserWindow, shell, Menu, powerSaveBlocker } = require('electron');
const path = require('node:path');
const relay = require('./relay.cjs');

if (!app.requestSingleInstanceLock()) { app.quit(); }
let win = null, port = 0;

async function createWindow() {
  if (!port) ({ port } = await relay.start(path.join(__dirname, 'web')));
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#0b0a0c', title: 'Marquee', autoHideMenuBar: true, show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => win.show());
  // Trailers and other outside links open in your normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${port}/`)) { e.preventDefault(); shell.openExternal(url); } });
  // Keep the screen awake while a video is playing.
  let blocker = -1;
  win.webContents.on('media-started-playing', () => { if (blocker < 0) blocker = powerSaveBlocker.start('prevent-display-sleep'); });
  win.webContents.on('media-paused', () => { if (blocker >= 0) { powerSaveBlocker.stop(blocker); blocker = -1; } });
  win.loadURL(`http://127.0.0.1:${port}/`);
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  if (process.platform === 'darwin') Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
  else Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
